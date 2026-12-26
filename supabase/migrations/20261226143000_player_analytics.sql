-- ============================================================
-- Privacy-safe player & match analytics (zero PII, zero IP, zero chat)
-- Tracks unique anonymous browser player_key (guest + account), coarse
-- device/OS/browser/country, visits (including never-played), full match
-- lifecycle (started / abandoned / finished, resilient to page-hidden > 20s),
-- and per-match pass/speech/replay counters.
-- ============================================================

create table if not exists public.analytics_players (
  player_key uuid primary key,
  is_guest boolean not null default true,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  visit_count integer not null default 0 check (visit_count >= 0),
  first_country text,
  last_country text,
  first_region text,
  last_region text,
  first_device_type text,
  last_device_type text,
  last_os_family text,
  last_browser_family text,
  last_screen_bucket text,
  last_language text,
  first_referrer_host text,
  last_referrer_host text,
  matches_started integer not null default 0 check (matches_started >= 0),
  matches_finished integer not null default 0 check (matches_finished >= 0),
  matches_abandoned integer not null default 0 check (matches_abandoned >= 0),
  is_excluded boolean not null default false,
  exclude_reason text check (exclude_reason is null or exclude_reason in ('owner', 'test', 'bot')),
  owner_note text check (owner_note is null or char_length(owner_note) <= 120),
  updated_at timestamptz not null default now()
);

create table if not exists public.analytics_matches (
  match_id uuid primary key,
  player_key uuid not null references public.analytics_players(player_key) on delete cascade,
  is_guest boolean not null default true,
  board_id text not null check (board_id in ('9-standard', '12-standard')),
  difficulty text not null check (difficulty in ('easy', 'normal', 'hard')),
  language text not null check (language in ('en', 'zh')),
  status text not null default 'started' check (status in ('started', 'abandoned', 'finished')),
  started_at timestamptz not null default now(),
  abandoned_at timestamptz,
  finished_at timestamptz,
  last_phase text,
  abandon_phase text,
  abandon_reason text check (abandon_reason is null or abandon_reason in ('leave-game', 'page-hidden', 'superseded')),
  was_hidden_before_finish boolean not null default false,
  winner text check (winner is null or winner in ('VILLAGERS', 'WEREWOLVES')),
  human_role text check (human_role is null or human_role in ('Villager', 'Werewolf', 'Seer', 'Witch', 'Hunter', 'Idiot')),
  human_result text check (human_result is null or human_result in ('WIN', 'LOSE')),
  rounds integer not null default 0 check (rounds >= 0 and rounds <= 100),
  duration_ms integer not null default 0 check (duration_ms >= 0 and duration_ms <= 86400000),
  speech_send_count integer not null default 0 check (speech_send_count >= 0 and speech_send_count <= 500),
  speech_pass_count integer not null default 0 check (speech_pass_count >= 0 and speech_pass_count <= 500),
  witch_pass_count integer not null default 0 check (witch_pass_count >= 0 and witch_pass_count <= 100),
  voice_input_count integer not null default 0 check (voice_input_count >= 0 and voice_input_count <= 500),
  replay_opened_count integer not null default 0 check (replay_opened_count >= 0 and replay_opened_count <= 500),
  share_card_count integer not null default 0 check (share_card_count >= 0 and share_card_count <= 500),
  device_type text,
  os_family text,
  browser_family text,
  screen_bucket text,
  country_code text,
  region_code text,
  referrer_host text,
  is_excluded boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  player_key uuid not null references public.analytics_players(player_key) on delete cascade,
  match_id uuid,
  event_type text not null check (event_type in (
    'visit',
    'guest_entered',
    'lobby_entered',
    'match_started',
    'match_abandoned',
    'match_finished',
    'replay_opened',
    'share_card_exported',
    'voice_input_used'
  )),
  phase text,
  reason text,
  device_type text,
  country_code text,
  is_guest boolean not null default true,
  is_excluded boolean not null default false,
  meta jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);

create index if not exists idx_analytics_players_last_seen
  on public.analytics_players(last_seen_at desc);
create index if not exists idx_analytics_players_segment
  on public.analytics_players(is_excluded, is_guest);

create index if not exists idx_analytics_matches_player_started
  on public.analytics_matches(player_key, started_at desc);
create index if not exists idx_analytics_matches_status_started
  on public.analytics_matches(status, started_at desc);
create index if not exists idx_analytics_matches_segment
  on public.analytics_matches(is_excluded, status, started_at desc);

create index if not exists idx_analytics_events_player_time
  on public.analytics_events(player_key, occurred_at desc);
create index if not exists idx_analytics_events_type_time
  on public.analytics_events(event_type, occurred_at desc);

-- Lock down all three tables: no direct anon or authenticated browser access.
alter table public.analytics_players enable row level security;
alter table public.analytics_matches enable row level security;
alter table public.analytics_events enable row level security;

revoke all on table public.analytics_players from public, anon, authenticated;
revoke all on table public.analytics_matches from public, anon, authenticated;
revoke all on table public.analytics_events from public, anon, authenticated;

grant select, insert, update, delete on table public.analytics_players to service_role;
grant select, insert, update, delete on table public.analytics_matches to service_role;
grant select, insert, update, delete on table public.analytics_events to service_role;
grant usage, select on sequence public.analytics_events_id_seq to service_role;

-- Atomic single-round-trip ingestion RPC called only by server-side service_role.
create or replace function public.record_analytics_event(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_event text := p_payload->>'event';
  v_player_key uuid := (p_payload->>'playerKey')::uuid;
  v_match_id uuid := nullif(p_payload->>'matchId', '')::uuid;
  v_is_guest boolean := coalesce((p_payload->>'isGuest')::boolean, true);
  v_board_id text := coalesce(nullif(p_payload->>'boardId', ''), '9-standard');
  v_difficulty text := coalesce(nullif(p_payload->>'difficulty', ''), 'normal');
  v_language text := coalesce(nullif(p_payload->>'language', ''), 'en');
  v_phase text := nullif(p_payload->>'phase', '');
  v_reason text := nullif(p_payload->>'reason', '');
  v_winner text := nullif(p_payload->>'winner', '');
  v_human_role text := nullif(p_payload->>'humanRole', '');
  v_human_result text := nullif(p_payload->>'humanResult', '');
  v_rounds integer := least(100, greatest(0, coalesce((p_payload->>'rounds')::integer, 0)));
  v_duration_ms integer := least(86400000, greatest(0, coalesce((p_payload->>'durationMs')::integer, 0)));
  v_speech_send integer := least(500, greatest(0, coalesce((p_payload->>'speechSendCount')::integer, 0)));
  v_speech_pass integer := least(500, greatest(0, coalesce((p_payload->>'speechPassCount')::integer, 0)));
  v_witch_pass integer := least(100, greatest(0, coalesce((p_payload->>'witchPassCount')::integer, 0)));
  v_voice_count integer := least(500, greatest(0, coalesce((p_payload->>'voiceInputCount')::integer, 0)));
  v_country text := nullif(p_payload->>'countryCode', '');
  v_region text := nullif(p_payload->>'regionCode', '');
  v_device text := nullif(p_payload->>'deviceType', '');
  v_os text := nullif(p_payload->>'osFamily', '');
  v_browser text := nullif(p_payload->>'browserFamily', '');
  v_screen text := nullif(p_payload->>'screenBucket', '');
  v_ref text := nullif(p_payload->>'referrerHost', '');
  v_meta jsonb := case when jsonb_typeof(p_payload->'meta') = 'object' then p_payload->'meta' else '{}'::jsonb end;
  v_is_excluded boolean := false;
begin
  if v_player_key is null or v_event is null then
    raise exception 'INVALID_ANALYTICS_PAYLOAD';
  end if;

  if v_board_id not in ('9-standard', '12-standard') then v_board_id := '9-standard'; end if;
  if v_difficulty not in ('easy', 'normal', 'hard') then v_difficulty := 'normal'; end if;
  if v_language not in ('en', 'zh') then v_language := 'en'; end if;
  if v_reason is not null and v_reason not in ('leave-game', 'page-hidden', 'superseded') then v_reason := null; end if;
  if v_winner is not null and v_winner not in ('VILLAGERS', 'WEREWOLVES') then v_winner := null; end if;
  if v_human_role is not null and v_human_role not in ('Villager', 'Werewolf', 'Seer', 'Witch', 'Hunter', 'Idiot') then v_human_role := null; end if;
  if v_human_result is not null and v_human_result not in ('WIN', 'LOSE') then v_human_result := null; end if;

  -- Upsert player profile; preserve owner-set exclusion flags and first-touch attributes.
  insert into public.analytics_players (
    player_key, is_guest, first_seen_at, last_seen_at,
    visit_count,
    first_country, last_country,
    first_region, last_region,
    first_device_type, last_device_type,
    last_os_family, last_browser_family, last_screen_bucket, last_language,
    first_referrer_host, last_referrer_host,
    updated_at
  ) values (
    v_player_key, v_is_guest, v_now, v_now,
    case when v_event = 'visit' then 1 else 0 end,
    v_country, v_country,
    v_region, v_region,
    v_device, v_device,
    v_os, v_browser, v_screen, v_language,
    v_ref, v_ref,
    v_now
  )
  on conflict (player_key) do update set
    -- Once a browser signs in as an account, remember that it is not guest-only.
    is_guest = case when public.analytics_players.is_guest = false or excluded.is_guest = false then false else true end,
    last_seen_at = v_now,
    visit_count = public.analytics_players.visit_count + case when v_event = 'visit' then 1 else 0 end,
    first_country = coalesce(public.analytics_players.first_country, excluded.first_country),
    last_country = coalesce(excluded.last_country, public.analytics_players.last_country),
    first_region = coalesce(public.analytics_players.first_region, excluded.first_region),
    last_region = coalesce(excluded.last_region, public.analytics_players.last_region),
    first_device_type = coalesce(public.analytics_players.first_device_type, excluded.first_device_type),
    last_device_type = coalesce(excluded.last_device_type, public.analytics_players.last_device_type),
    last_os_family = coalesce(excluded.last_os_family, public.analytics_players.last_os_family),
    last_browser_family = coalesce(excluded.last_browser_family, public.analytics_players.last_browser_family),
    last_screen_bucket = coalesce(excluded.last_screen_bucket, public.analytics_players.last_screen_bucket),
    last_language = coalesce(excluded.last_language, public.analytics_players.last_language),
    first_referrer_host = coalesce(public.analytics_players.first_referrer_host, excluded.first_referrer_host),
    last_referrer_host = coalesce(excluded.last_referrer_host, public.analytics_players.last_referrer_host),
    updated_at = v_now
  returning is_excluded into v_is_excluded;

  if v_match_id is not null and v_event = 'match_started' then
    insert into public.analytics_matches (
      match_id, player_key, is_guest, board_id, difficulty, language,
      status, started_at, last_phase,
      device_type, os_family, browser_family, screen_bucket,
      country_code, region_code, referrer_host, is_excluded, updated_at
    ) values (
      v_match_id, v_player_key, v_is_guest, v_board_id, v_difficulty, v_language,
      'started', v_now, coalesce(v_phase, 'NIGHT_START'),
      v_device, v_os, v_browser, v_screen,
      v_country, v_region, v_ref, v_is_excluded, v_now
    )
    on conflict (match_id) do nothing;
  elsif v_match_id is not null and v_event = 'match_abandoned' then
    insert into public.analytics_matches (
      match_id, player_key, is_guest, board_id, difficulty, language,
      status, started_at, abandoned_at, last_phase, abandon_phase, abandon_reason,
      rounds, duration_ms,
      speech_send_count, speech_pass_count, witch_pass_count, voice_input_count,
      device_type, os_family, browser_family, screen_bucket,
      country_code, region_code, referrer_host, is_excluded, updated_at
    ) values (
      v_match_id, v_player_key, v_is_guest, v_board_id, v_difficulty, v_language,
      'abandoned', v_now, v_now, v_phase, v_phase, v_reason,
      v_rounds, v_duration_ms,
      v_speech_send, v_speech_pass, v_witch_pass, v_voice_count,
      v_device, v_os, v_browser, v_screen,
      v_country, v_region, v_ref, v_is_excluded, v_now
    )
    on conflict (match_id) do update set
      -- Never downgrade a finished match back to abandoned!
      status = case when public.analytics_matches.status = 'finished' then 'finished' else 'abandoned' end,
      abandoned_at = case when public.analytics_matches.status = 'finished' then public.analytics_matches.abandoned_at else v_now end,
      last_phase = coalesce(excluded.last_phase, public.analytics_matches.last_phase),
      abandon_phase = case
        when public.analytics_matches.status = 'finished' then public.analytics_matches.abandon_phase
        when public.analytics_matches.abandon_reason = 'leave-game' then public.analytics_matches.abandon_phase
        else coalesce(excluded.abandon_phase, public.analytics_matches.abandon_phase)
      end,
      abandon_reason = case
        when public.analytics_matches.status = 'finished' then public.analytics_matches.abandon_reason
        when public.analytics_matches.abandon_reason = 'leave-game' then 'leave-game'
        else coalesce(excluded.abandon_reason, public.analytics_matches.abandon_reason)
      end,
      rounds = greatest(public.analytics_matches.rounds, excluded.rounds),
      duration_ms = greatest(public.analytics_matches.duration_ms, excluded.duration_ms),
      speech_send_count = greatest(public.analytics_matches.speech_send_count, excluded.speech_send_count),
      speech_pass_count = greatest(public.analytics_matches.speech_pass_count, excluded.speech_pass_count),
      witch_pass_count = greatest(public.analytics_matches.witch_pass_count, excluded.witch_pass_count),
      voice_input_count = greatest(public.analytics_matches.voice_input_count, excluded.voice_input_count),
      is_excluded = v_is_excluded,
      updated_at = v_now;
  elsif v_match_id is not null and v_event = 'match_finished' then
    -- Always promote to 'finished', even if previously marked 'abandoned' by page-hidden > 20s!
    insert into public.analytics_matches (
      match_id, player_key, is_guest, board_id, difficulty, language,
      status, started_at, finished_at, last_phase,
      was_hidden_before_finish, winner, human_role, human_result,
      rounds, duration_ms,
      speech_send_count, speech_pass_count, witch_pass_count, voice_input_count,
      device_type, os_family, browser_family, screen_bucket,
      country_code, region_code, referrer_host, is_excluded, updated_at
    ) values (
      v_match_id, v_player_key, v_is_guest, v_board_id, v_difficulty, v_language,
      'finished', v_now, v_now, 'GAME_OVER',
      coalesce((p_payload->>'wasHiddenBeforeFinish')::boolean, false),
      v_winner, v_human_role, v_human_result,
      v_rounds, v_duration_ms,
      v_speech_send, v_speech_pass, v_witch_pass, v_voice_count,
      v_device, v_os, v_browser, v_screen,
      v_country, v_region, v_ref, v_is_excluded, v_now
    )
    on conflict (match_id) do update set
      status = 'finished',
      finished_at = coalesce(public.analytics_matches.finished_at, v_now),
      last_phase = 'GAME_OVER',
      was_hidden_before_finish = public.analytics_matches.was_hidden_before_finish
        or public.analytics_matches.abandon_reason = 'page-hidden'
        or coalesce((p_payload->>'wasHiddenBeforeFinish')::boolean, false),
      winner = coalesce(excluded.winner, public.analytics_matches.winner),
      human_role = coalesce(excluded.human_role, public.analytics_matches.human_role),
      human_result = coalesce(excluded.human_result, public.analytics_matches.human_result),
      rounds = greatest(public.analytics_matches.rounds, excluded.rounds),
      duration_ms = greatest(public.analytics_matches.duration_ms, excluded.duration_ms),
      speech_send_count = greatest(public.analytics_matches.speech_send_count, excluded.speech_send_count),
      speech_pass_count = greatest(public.analytics_matches.speech_pass_count, excluded.speech_pass_count),
      witch_pass_count = greatest(public.analytics_matches.witch_pass_count, excluded.witch_pass_count),
      voice_input_count = greatest(public.analytics_matches.voice_input_count, excluded.voice_input_count),
      is_excluded = v_is_excluded,
      updated_at = v_now;
  elsif v_match_id is not null and v_event = 'replay_opened' then
    update public.analytics_matches
    set replay_opened_count = replay_opened_count + 1, updated_at = v_now
    where match_id = v_match_id;
  elsif v_match_id is not null and v_event = 'share_card_exported' then
    update public.analytics_matches
    set share_card_count = share_card_count + 1, updated_at = v_now
    where match_id = v_match_id;
  elsif v_match_id is not null and v_event = 'voice_input_used' then
    update public.analytics_matches
    set voice_input_count = voice_input_count + 1, updated_at = v_now
    where match_id = v_match_id;
  end if;

  -- Keep player match counters exact from actual match rows (idempotent).
  if v_event in ('match_started', 'match_abandoned', 'match_finished') then
    update public.analytics_players p set
      matches_started = c.started,
      matches_finished = c.finished,
      matches_abandoned = c.abandoned,
      updated_at = v_now
    from (
      select
        count(*)::integer as started,
        count(*) filter (where status = 'finished')::integer as finished,
        count(*) filter (where status = 'abandoned')::integer as abandoned
      from public.analytics_matches
      where player_key = v_player_key
    ) c
    where p.player_key = v_player_key;
  end if;

  insert into public.analytics_events (
    player_key, match_id, event_type, phase, reason,
    device_type, country_code, is_guest, is_excluded, meta, occurred_at
  ) values (
    v_player_key, v_match_id, v_event, v_phase, v_reason,
    v_device, v_country, v_is_guest, v_is_excluded, v_meta, v_now
  );

  return jsonb_build_object('ok', true, 'playerKey', v_player_key, 'excluded', v_is_excluded);
end;
$$;

revoke all on function public.record_analytics_event(jsonb) from public, anon, authenticated;
grant execute on function public.record_analytics_event(jsonb) to service_role;
