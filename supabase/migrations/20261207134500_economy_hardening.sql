-- Migration: harden economy ledger cascade deletion, clock_timestamp UTC day
-- checks, one-time check-in milestone claims, and retired owned catalog items.
begin;

create or replace function public.economy_forbid_ledger_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1
    and not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  raise exception 'ECONOMY_LEDGER_APPEND_ONLY' using errcode = 'P0001';
end;
$$;

create or replace function public.economy_claim_check_in(p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_receipt record;
  v_state public.economy_player_state%rowtype;
  v_server_date date;
  v_streak integer;
  v_cycle_day integer;
  v_coins integer;
  v_crystals integer := 0;
  v_coin_event text := 'check_in';
  v_item_id text;
  v_unlocked jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  if v_user_id is null then raise exception 'ECONOMY_UNAUTHORIZED' using errcode = 'P0001'; end if;
  select * into v_receipt from public.economy_begin_receipt(
    'claim_check_in', p_idempotency_key, '{}'::jsonb
  );
  if v_receipt.replayed then return v_receipt.stored_result; end if;

  perform public.economy_ensure_user(v_user_id);
  select * into v_state from public.economy_player_state
  where user_id = v_user_id for update;
  v_server_date := (clock_timestamp() at time zone 'UTC')::date;
  if v_state.last_check_in_date > v_server_date then
    raise exception 'ECONOMY_INVALID_STATE' using errcode = 'P0001';
  end if;
  if v_state.last_check_in_date = v_server_date then
    raise exception 'ECONOMY_ALREADY_CLAIMED' using errcode = 'P0001';
  end if;
  v_streak := case
    when v_state.last_check_in_date = v_server_date - 1 then v_state.check_in_streak + 1
    else 1
  end;
  v_cycle_day := ((v_streak - 1) % 7) + 1;
  v_coins := (array[30, 40, 50, 60, 70, 100, 250])[v_cycle_day];

  if v_streak in (7, 14, 30, 60, 90) and not exists (
    select 1 from public.economy_check_in_claims claim
    where claim.user_id = v_user_id and claim.streak_day = v_streak
  ) then
    if v_streak = 7 then
      v_item_id := 'avatar-frame:ink-ring';
    elsif v_streak = 14 then
      v_coins := v_coins + 300;
      v_coin_event := 'check_in_milestone';
    elsif v_streak = 30 then
      v_crystals := 3;
    elsif v_streak = 60 then
      v_item_id := 'mist-wanderer';
    elsif v_streak = 90 then
      v_crystals := 8;
      v_item_id := 'avatar-frame:crimson-moon';
    end if;

    if v_item_id is not null then
      insert into public.economy_inventory (user_id, item_id, source, receipt_id)
      values (v_user_id, v_item_id, 'check_in_milestone', v_receipt.receipt_id)
      on conflict (user_id, item_id) do nothing;
      if found then v_unlocked := jsonb_build_array(v_item_id); end if;
    end if;
  end if;

  perform public.economy_apply_wallet_delta(
    v_user_id, 'coins', v_coins, v_coin_event,
    v_server_date::text, v_receipt.receipt_id
  );
  if v_crystals > 0 then
    perform public.economy_apply_wallet_delta(
      v_user_id, 'crystals', v_crystals, 'check_in_milestone',
      'streak-' || v_streak::text, v_receipt.receipt_id
    );
  end if;

  update public.economy_player_state
  set check_in_streak = v_streak, last_check_in_date = v_server_date, updated_at = now()
  where user_id = v_user_id;
  insert into public.economy_check_in_claims
    (user_id, server_date, streak_day, coins_awarded, crystals_awarded, receipt_id)
  values (v_user_id, v_server_date, v_streak, v_coins, v_crystals, v_receipt.receipt_id);

  v_result := jsonb_build_object(
    'action', 'claim_check_in', 'serverDate', v_server_date,
    'streak', v_streak, 'cycleDay', v_cycle_day,
    'awardedCoins', v_coins, 'awardedCrystals', v_crystals,
    'unlockedItemIds', v_unlocked,
    'wallet', public.economy_wallet_snapshot(v_user_id)
  );
  return public.economy_complete_receipt(v_user_id, v_receipt.receipt_id, v_result);
end;
$$;

create or replace function public.economy_claim_gameplay_reward(
  p_idempotency_key text,
  p_game_record_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_receipt record;
  v_eligibility public.economy_gameplay_eligibility%rowtype;
  v_state public.economy_player_state%rowtype;
  v_server_date date;
  v_reward integer;
  v_result jsonb;
begin
  if v_user_id is null then raise exception 'ECONOMY_UNAUTHORIZED' using errcode = 'P0001'; end if;
  select * into v_receipt from public.economy_begin_receipt(
    'claim_gameplay_reward', p_idempotency_key,
    jsonb_build_object('gameRecordId', p_game_record_id)
  );
  if v_receipt.replayed then return v_receipt.stored_result; end if;

  perform public.economy_ensure_user(v_user_id);
  select * into v_eligibility from public.economy_gameplay_eligibility
  where game_record_id = p_game_record_id and user_id = v_user_id
    and completed_at <= now()
  for share;
  if not found then
    raise exception 'ECONOMY_REWARD_UNAVAILABLE' using errcode = 'P0001';
  end if;

  select * into v_state from public.economy_player_state
  where user_id = v_user_id for update;
  v_server_date := (clock_timestamp() at time zone 'UTC')::date;
  if v_state.gameplay_server_date > v_server_date then
    raise exception 'ECONOMY_INVALID_STATE' using errcode = 'P0001';
  end if;
  if v_state.gameplay_server_date is distinct from v_server_date then
    update public.economy_player_state
    set gameplay_server_date = v_server_date,
        gameplay_claims_today = 0,
        gameplay_coins_today = 0,
        updated_at = now()
    where user_id = v_user_id
    returning * into v_state;
  end if;
  if v_state.gameplay_claims_today >= 5 or v_state.gameplay_coins_today >= 200 then
    raise exception 'ECONOMY_DAILY_LIMIT' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.economy_gameplay_claims
    where user_id = v_user_id and game_record_id = p_game_record_id
  ) then
    raise exception 'ECONOMY_ALREADY_CLAIMED' using errcode = 'P0001';
  end if;

  -- Fixed server rules: 40 completion + 20 win + 40 first UTC-day game,
  -- bounded by both five claims and 200 Coins per server UTC day.
  v_reward := 40
    + case when v_eligibility.outcome = 'WIN' then 20 else 0 end
    + case when v_state.gameplay_claims_today = 0 then 40 else 0 end;
  v_reward := least(v_reward, 200 - v_state.gameplay_coins_today);
  if v_reward <= 0 then raise exception 'ECONOMY_DAILY_LIMIT' using errcode = 'P0001'; end if;

  insert into public.economy_gameplay_claims
    (user_id, game_record_id, server_date, reward_coins, receipt_id)
  values (v_user_id, p_game_record_id, v_server_date, v_reward, v_receipt.receipt_id);
  perform public.economy_apply_wallet_delta(
    v_user_id, 'coins', v_reward, 'gameplay_reward',
    p_game_record_id::text, v_receipt.receipt_id
  );
  update public.economy_player_state
  set gameplay_claims_today = gameplay_claims_today + 1,
      gameplay_coins_today = gameplay_coins_today + v_reward,
      updated_at = now()
  where user_id = v_user_id;

  v_result := jsonb_build_object(
    'action', 'claim_gameplay_reward', 'gameRecordId', p_game_record_id,
    'serverDate', v_server_date, 'awardedCoins', v_reward,
    'wallet', public.economy_wallet_snapshot(v_user_id)
  );
  return public.economy_complete_receipt(v_user_id, v_receipt.receipt_id, v_result);
end;
$$;

create or replace function public.economy_get_state(
  p_ledger_limit integer default 25,
  p_ledger_cursor uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_server_date date := (current_timestamp at time zone 'UTC')::date;
  v_cursor_time timestamptz;
  v_result jsonb;
begin
  if v_user_id is null then raise exception 'ECONOMY_UNAUTHORIZED' using errcode = 'P0001'; end if;
  if p_ledger_limit is null or p_ledger_limit < 1 or p_ledger_limit > 100 then
    raise exception 'ECONOMY_INVALID_STATE' using errcode = 'P0001';
  end if;
  if p_ledger_cursor is not null then
    select created_at into v_cursor_time from public.economy_ledger
    where id = p_ledger_cursor and user_id = v_user_id;
    if not found then raise exception 'ECONOMY_NOT_FOUND' using errcode = 'P0001'; end if;
  end if;

  with ledger_rows as (
    select ledger.*
    from public.economy_ledger ledger
    where ledger.user_id = v_user_id
      and (p_ledger_cursor is null or (ledger.created_at, ledger.id) < (v_cursor_time, p_ledger_cursor))
    order by ledger.created_at desc, ledger.id desc
    limit p_ledger_limit + 1
  ), ledger_page as (
    select * from ledger_rows
    order by created_at desc, id desc
    limit p_ledger_limit
  )
  select jsonb_build_object(
    'catalog', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', catalog.id, 'name', catalog.name, 'itemKind', catalog.item_kind, 'tier', catalog.tier,
        'currency', catalog.currency, 'price', catalog.price, 'assetKey', catalog.asset_key,
        'purchaseEnabled', catalog.active and catalog.acquisition = 'purchase'
      ) || case when catalog.active then '{}'::jsonb else '{"retired":true}'::jsonb end
        order by catalog.tier, catalog.price, catalog.id)
      from public.economy_skin_catalog catalog
      where catalog.active or exists (
        select 1 from public.economy_inventory owned
        where owned.user_id = v_user_id and owned.item_id = catalog.id
      )
    ), '[]'::jsonb),
    'wallet', public.economy_wallet_snapshot(v_user_id),
    'inventory', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', catalog.id, 'name', catalog.name, 'itemKind', catalog.item_kind,
        'tier', catalog.tier, 'assetKey', catalog.asset_key,
        'source', inventory.source, 'acquiredAt', inventory.acquired_at
      ) order by inventory.acquired_at, catalog.id)
      from public.economy_inventory inventory
      join public.economy_skin_catalog catalog on catalog.id = inventory.item_id
      where inventory.user_id = v_user_id
    ), '[]'::jsonb),
    'equippedSkinId', (
      select equipped_skin_id from public.economy_player_state where user_id = v_user_id
    ),
    'checkIn', jsonb_build_object(
      'streak', coalesce((select check_in_streak from public.economy_player_state where user_id = v_user_id), 0),
      'lastClaimDate', (select last_check_in_date from public.economy_player_state where user_id = v_user_id),
      'serverDate', v_server_date,
      'claimedMilestoneDays', coalesce((
        select jsonb_agg(milestone.streak_day order by milestone.streak_day)
        from (
          select distinct claim.streak_day
          from public.economy_check_in_claims claim
          where claim.user_id = v_user_id
            and claim.streak_day in (7, 14, 30, 60, 90)
        ) milestone
      ), '[]'::jsonb)
    ),
    'onboarding', jsonb_build_object(
      'completed', coalesce((select onboarding_completed_at is not null from public.economy_player_state where user_id = v_user_id), false),
      'completedAt', (select onboarding_completed_at from public.economy_player_state where user_id = v_user_id)
    ),
    'ledger', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'currency', currency, 'amount', amount,
        'balanceAfter', balance_after, 'eventType', event_type,
        'referenceId', reference_id, 'createdAt', created_at
      ) order by created_at desc, id desc) from ledger_page
    ), '[]'::jsonb),
    'nextCursor', case when (select count(*) from ledger_rows) > p_ledger_limit
      then (select id from ledger_page order by created_at asc, id asc limit 1)
      else null end
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.economy_forbid_ledger_mutation() from public, anon, authenticated;
revoke all on function public.economy_get_state(integer, uuid) from public, anon, authenticated;
revoke all on function public.economy_claim_check_in(text) from public, anon, authenticated;
revoke all on function public.economy_claim_gameplay_reward(text, uuid) from public, anon, authenticated;

grant execute on function public.economy_get_state(integer, uuid) to authenticated;
grant execute on function public.economy_claim_check_in(text) to authenticated;
grant execute on function public.economy_claim_gameplay_reward(text, uuid) to authenticated;

commit;
