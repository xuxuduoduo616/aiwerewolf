import React from 'react';
import { isAnalyticsOptedOut, setAnalyticsOptOut } from '../services/playerAnalytics';
import {
  AnalyticsAdminError,
  downloadCsvUrl,
  fetchDashboard,
  signInAnalytics,
  signOutAnalytics,
  updateAnalyticsPlayer,
  type AnalyticsDashboardData,
  type AnalyticsPlayerRow,
  type CountBucket,
  type ExcludeReason,
  type TrendBucket,
} from './analyticsAdmin';
import './analyticsDashboard.css';

type TabId = 'overview' | 'players' | 'matches' | 'history';

const fmtTime = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
};

const fmtClock = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
};

const fmtDur = (ms: number) => {
  if (!ms || ms <= 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
};

const shortId = (v: string | null | undefined) => (v ? v.slice(0, 8) : '—');

const Bars: React.FC<{ items: CountBucket[]; tone?: 'amber' | 'green' | 'red' }> = ({ items, tone = 'amber' }) => {
  if (!items.length) return <div className="an-empty">No rows yet.</div>;
  const max = Math.max(...items.map(i => i.count), 1);
  return (
    <div className="an-bars">
      {items.slice(0, 7).map(item => (
        <div key={item.key} className="an-bar">
          <span className="an-bar-name" title={item.key}>{item.key}</span>
          <div className="an-bar-bg">
            <div
              className={`an-bar-fg ${tone === 'amber' ? '' : tone}`}
              style={{ width: `${Math.max(4, Math.round((item.count / max) * 100))}%` }}
            />
          </div>
          <span className="an-bar-num">{item.count}</span>
        </div>
      ))}
    </div>
  );
};

const DailyChart: React.FC<{ buckets: TrendBucket[] }> = ({ buckets }) => {
  if (!buckets.length) return <div className="an-empty">No activity yet.</div>;
  const w = 640;
  const h = 172;
  const p = { t: 10, r: 10, b: 24, l: 28 };
  const iw = w - p.l - p.r;
  const ih = h - p.t - p.b;
  const max = Math.max(1, ...buckets.map(b => Math.max(b.started, b.finished, b.abandoned)));
  const slot = iw / buckets.length;
  const bw = Math.max(4, Math.min(16, slot * 0.27));

  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ minWidth: 420 }} role="img" aria-label="Daily matches">
          {[0, 0.5, 1].map(f => {
            const y = p.t + ih * (1 - f);
            return (
              <g key={f}>
                <line x1={p.l} y1={y} x2={w - p.r} y2={y} stroke="#1a1d24" />
                <text x={p.l - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#6b6f78">{Math.round(max * f)}</text>
              </g>
            );
          })}
          {buckets.map((b, i) => {
            const cx = p.l + i * slot + slot / 2;
            const hs = (b.started / max) * ih;
            const hf = (b.finished / max) * ih;
            const ha = (b.abandoned / max) * ih;
            return (
              <g key={b.key}>
                <title>{`${b.key} · ${b.started} started · ${b.finished} done · ${b.abandoned} quit`}</title>
                <rect x={cx - bw - 1} y={p.t + ih - hs} width={bw} height={hs} rx="1.5" fill="#d8b56b" opacity="0.88" />
                <rect x={cx} y={p.t + ih - hf} width={bw} height={hf} rx="1.5" fill="#54c499" />
                <rect x={cx + bw + 1} y={p.t + ih - ha} width={bw * 0.7} height={ha} rx="1.5" fill="#e2786e" opacity="0.8" />
                {(buckets.length <= 12 || i % Math.ceil(buckets.length / 10) === 0 || i === buckets.length - 1) && (
                  <text x={cx} y={h - 6} textAnchor="middle" fontSize="9.5" fill="#6b6f78">{b.key.slice(5)}</text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="an-legend">
        <span><i style={{ background: '#d8b56b' }} />Started</span>
        <span><i style={{ background: '#54c499' }} />Finished</span>
        <span><i style={{ background: '#e2786e' }} />Quit</span>
      </div>
    </>
  );
};

const AnalyticsDashboard: React.FC = () => {
  const [data, setData] = React.useState<AnalyticsDashboardData | null>(null);
  const [needsSignIn, setNeedsSignIn] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [tab, setTab] = React.useState<TabId>('overview');
  const [realOnly, setRealOnly] = React.useState(true);
  const [live, setLive] = React.useState(true);
  const [optedOut, setOptedOut] = React.useState(() => isAnalyticsOptedOut());
  const [playerFilter, setPlayerFilter] = React.useState<'all' | 'guest' | 'account' | 'never'>('all');
  const [matchFilter, setMatchFilter] = React.useState<'all' | 'finished' | 'abandoned' | 'started'>('all');
  const [noteDrafts, setNoteDrafts] = React.useState<Record<string, string>>({});

  const load = React.useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setData(await fetchDashboard());
      setNeedsSignIn(false);
    } catch (err) {
      if (err instanceof AnalyticsAdminError && err.code === 'UNAUTHORIZED') {
        setNeedsSignIn(true);
        setData(null);
      } else {
        setError(err instanceof Error ? err.message : 'Load failed.');
      }
    } finally {
      setBusy(false);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  React.useEffect(() => {
    if (!live || !data || needsSignIn) return undefined;
    const t = window.setInterval(() => { void load(); }, 30_000);
    return () => window.clearInterval(t);
  }, [live, data, needsSignIn, load]);

  const handleSignIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const secret = String(new FormData(event.currentTarget).get('secret') ?? '');
    setBusy(true);
    setError('');
    try {
      await signInAnalytics(secret);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
      setBusy(false);
    }
  };

  const toggleOptOut = () => {
    const next = !optedOut;
    setAnalyticsOptOut(next);
    setOptedOut(next);
  };

  const exportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `analytics-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const savePlayer = async (row: AnalyticsPlayerRow, isExcluded: boolean, reason: ExcludeReason) => {
    const note = (noteDrafts[row.player_key] ?? row.owner_note ?? '').trim() || null;
    setBusy(true);
    setError('');
    try {
      await updateAnalyticsPlayer(row.player_key, { isExcluded, excludeReason: reason, ownerNote: note });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
      setBusy(false);
    }
  };

  if (needsSignIn) {
    return (
      <main className="an-root">
        <form className="an-login" onSubmit={e => { void handleSignIn(e); }}>
          <h1>Analytics</h1>
          {error && <div className="an-notice err" style={{ marginTop: 0, marginBottom: 14 }} role="alert">{error}</div>}
          <label htmlFor="an-secret">Admin secret</label>
          <input id="an-secret" name="secret" type="password" autoComplete="current-password" required />
          <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <a className="an-btn" href="#/tickets">Tickets</a>
            <button type="submit" className="an-btn solid" disabled={busy}>Sign in</button>
          </div>
        </form>
      </main>
    );
  }

  const s = data?.summary ? (realOnly ? data.summary.realOnly : data.summary.all) : null;
  const sAll = data?.summary?.all ?? null;
  const tr = data?.trends ? (realOnly ? data.trends.realOnly : data.trends.all) : null;
  const bd = data?.breakdowns ? (realOnly ? data.breakdowns.realOnly : data.breakdowns.all) : null;

  const players = (data?.players ?? []).filter(p => {
    if (realOnly && p.is_excluded) return false;
    if (playerFilter === 'guest') return p.is_guest;
    if (playerFilter === 'account') return !p.is_guest;
    if (playerFilter === 'never') return (p.matches_started || 0) === 0;
    return true;
  });

  const matches = (data?.matches ?? []).filter(m => {
    if (realOnly && m.is_excluded) return false;
    if (matchFilter !== 'all' && m.status !== matchFilter) return false;
    return true;
  });

  const g1 = s?.passCohorts[0];
  const g3 = s?.passCohorts[2];

  const blobTotals = (data?.legacyBlobs ?? []).reduce(
    (acc, d) => {
      acc.started += d.counters.match_started || 0;
      acc.finished += d.counters.match_finished || 0;
      acc.abandoned += d.counters.match_abandoned || 0;
      acc.replays += d.counters.replay_opened || 0;
      return acc;
    },
    { started: 0, finished: 0, abandoned: 0, replays: 0 },
  );

  return (
    <main className="an-root">
      <div className="an-wrap">
        <header className="an-head">
          <div className="an-title-group">
            <h1 className="an-title">Analytics</h1>
            <span className="an-updated">
              <span className={`an-dot ${live ? '' : 'paused'}`} />
              {data ? `Updated ${fmtClock(data.generatedAt)}` : 'Loading'}
            </span>
          </div>
          <div className="an-actions">
            <button type="button" className={`an-btn ${realOnly ? 'on' : ''}`} onClick={() => setRealOnly(v => !v)}>
              {realOnly ? 'Real only' : 'All'}
            </button>
            <button type="button" className={`an-btn ${live ? 'on' : ''}`} onClick={() => setLive(v => !v)}>
              {live ? 'Live' : 'Paused'}
            </button>
            <button type="button" className={`an-btn ${optedOut ? 'warn' : ''}`} onClick={toggleOptOut}>
              {optedOut ? 'Browser ignored' : 'Ignore browser'}
            </button>
            <button type="button" className="an-btn" disabled={busy} onClick={() => { void load(); }}>Refresh</button>
            {data?.configured && (
              <>
                <a className="an-btn" href={downloadCsvUrl('players', !realOnly)}>CSV players</a>
                <a className="an-btn" href={downloadCsvUrl('matches', !realOnly)}>CSV matches</a>
                <button type="button" className="an-btn" onClick={exportJson}>JSON</button>
              </>
            )}
            <a className="an-btn" href="#/tickets">Tickets</a>
            <button
              type="button"
              className="an-btn"
              onClick={() => { void signOutAnalytics().finally(() => { setNeedsSignIn(true); setData(null); }); }}
            >
              Sign out
            </button>
          </div>
        </header>

        {error && <div className="an-notice err" role="alert">{error}</div>}
        {data && !data.configured && (
          <div className="an-notice">{data.message} Showing legacy logs under History.</div>
        )}

        <nav className="an-tabs" aria-label="Views">
          {([
            ['overview', 'Overview'],
            ['players', `Players (${players.length})`],
            ['matches', `Matches (${matches.length})`],
            ['history', 'History'],
          ] as [TabId, string][]).map(([id, label]) => (
            <button key={id} type="button" className={`an-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>

        {!data && !error && <div className="an-empty">Loading…</div>}

        {data && tab === 'overview' && s && sAll && tr && bd && (
          <>
            <section className="an-stats" aria-label="Summary">
              <div className="an-stat">
                <div className="an-stat-label">Players</div>
                <div className="an-stat-val amber">{s.uniquePlayers}</div>
                <div className="an-stat-sub">{s.guestPlayers} guest · {s.accountPlayers} account · {s.uniqueNetworks} nets</div>
              </div>
              <div className="an-stat">
                <div className="an-stat-label">Finished</div>
                <div className="an-stat-val green">{s.matchesFinished}</div>
                <div className="an-stat-sub">{s.completionRate}% done · {s.hiddenBeforeFinish} recovered</div>
              </div>
              <div className="an-stat">
                <div className="an-stat-label">Started / Quit</div>
                <div className="an-stat-val">{s.matchesStarted} <span style={{ fontSize: 15, color: '#e2786e' }}>/ {s.matchesAbandoned}</span></div>
                <div className="an-stat-sub">{s.matchesOpen} open · {s.neverPlayedPlayers} never played</div>
              </div>
              <div className="an-stat">
                <div className="an-stat-label">Returning (D1+)</div>
                <div className="an-stat-val amber">{s.returningPlayersCn}</div>
                <div className="an-stat-sub">Today {s.activeToday} · 7d {s.active7d} · UTC {s.returningPlayersUtc}</div>
              </div>
              <div className="an-stat">
                <div className="an-stat-label">Median match</div>
                <div className="an-stat-val">{fmtDur(s.medianDurationMs)}</div>
                <div className="an-stat-sub">Avg {s.avgRounds} rds · Win {s.winRate}%</div>
              </div>
              <div className="an-stat">
                <div className="an-stat-label">Pass (G1 → G3+)</div>
                <div className="an-stat-val">
                  {g1?.matches ? `${g1.matchPassRate}%` : '—'}
                  <span style={{ fontSize: 13, color: '#6b6f78', marginLeft: 5 }}>
                    → {g3?.matches ? `${g3.matchPassRate}%` : '—'}
                  </span>
                </div>
                <div className="an-stat-sub">All {sAll.uniquePlayers} · Replays {s.replaysOpened}</div>
              </div>
            </section>

            <div className="an-grid-main">
              <section className="an-panel">
                <div className="an-panel-head">
                  <h2>Daily matches</h2>
                  <span className="an-panel-note">{s.firstSeenAt ? `${s.firstSeenAt.slice(0, 10)} – ${s.lastSeenAt?.slice(0, 10)}` : 'UTC+8'}</span>
                </div>
                <DailyChart buckets={tr.daily} />
              </section>
              <section className="an-panel">
                <div className="an-panel-head">
                  <h2>Weekly</h2>
                  <span className="an-panel-note">Mon start</span>
                </div>
                <div className="an-table-wrap">
                  <table className="an-table">
                    <thead><tr><th>Week</th><th>Players</th><th>Start</th><th>Done</th><th>Quit</th></tr></thead>
                    <tbody>
                      {tr.weekly.length === 0 && <tr><td colSpan={5} className="an-empty">No data yet.</td></tr>}
                      {tr.weekly.map(w => (
                        <tr key={w.key}>
                          <td>{w.key}</td>
                          <td>{w.uniquePlayers}</td>
                          <td>{w.started}</td>
                          <td style={{ color: '#54c499' }}>{w.finished}</td>
                          <td style={{ color: '#e2786e' }}>{w.abandoned}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <div className="an-grid-2">
              <section className="an-panel">
                <div className="an-panel-head"><h3>Funnel</h3></div>
                <div className="an-funnel">
                  {[
                    { l: 'Visits', n: s.funnel.visits, b: s.funnel.visits },
                    { l: 'Lobby', n: s.funnel.enteredLobby, b: s.funnel.visits },
                    { l: 'Started', n: s.funnel.startedMatches, b: s.funnel.visits },
                    { l: 'Finished', n: s.funnel.finishedMatches, b: s.funnel.startedMatches },
                  ].map(step => (
                    <div key={step.l} className="an-fstep">
                      <div className="an-fstep-num">{step.n}</div>
                      <div className="an-fstep-lbl">{step.l}</div>
                      <div className="an-fstep-pct">{step.b > 0 ? `${Math.round((step.n / step.b) * 1000) / 10}%` : '—'}</div>
                    </div>
                  ))}
                </div>
              </section>
              <section className="an-panel">
                <div className="an-panel-head"><h3>Pass by game order</h3></div>
                <div className="an-table-wrap">
                  <table className="an-table">
                    <thead><tr><th>Game</th><th>Matches</th><th>w/ Pass</th><th>Match %</th><th>Turn %</th></tr></thead>
                    <tbody>
                      {s.passCohorts.map(c => (
                        <tr key={c.label}>
                          <td>{c.label}</td>
                          <td>{c.matches}</td>
                          <td>{c.matchesWithPass}</td>
                          <td>{c.matches ? `${c.matchPassRate}%` : '—'}</td>
                          <td>{c.totalTurns ? `${c.turnPassRate}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <div className="an-grid-3">
              <section className="an-panel"><div className="an-panel-head"><h3>Devices</h3></div><Bars items={bd.byDevice} /></section>
              <section className="an-panel"><div className="an-panel-head"><h3>Countries</h3></div><Bars items={bd.byCountry} tone="green" /></section>
              <section className="an-panel"><div className="an-panel-head"><h3>Quit phases</h3></div><Bars items={bd.byAbandonPhase} tone="red" /></section>
              <section className="an-panel"><div className="an-panel-head"><h3>OS</h3></div><Bars items={bd.byOs} /></section>
              <section className="an-panel"><div className="an-panel-head"><h3>Browsers</h3></div><Bars items={bd.byBrowser} /></section>
              <section className="an-panel">
                <div className="an-panel-head"><h3>Role win rate</h3></div>
                {s.roleWinRates.length === 0 ? <div className="an-empty">No finished matches yet.</div> : (
                  <div className="an-table-wrap">
                    <table className="an-table">
                      <thead><tr><th>Role</th><th>Games</th><th>Win %</th></tr></thead>
                      <tbody>
                        {s.roleWinRates.map(r => (
                          <tr key={r.role}><td>{r.role}</td><td>{r.games}</td><td style={{ color: '#54c499' }}>{r.winRate}%</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </>
        )}

        {data && tab === 'players' && (
          <section className="an-panel" style={{ marginTop: 18 }}>
            <div className="an-panel-head">
              <h2>Players</h2>
              <div className="an-filter-row">
                {(['all', 'guest', 'account', 'never'] as const).map(f => (
                  <button key={f} type="button" className={`an-btn ${playerFilter === f ? 'on' : ''}`} onClick={() => setPlayerFilter(f)}>
                    {f === 'never' ? 'Never played' : f[0].toUpperCase() + f.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className="an-table-wrap">
              <table className="an-table">
                <thead>
                  <tr>
                    <th>Identity</th><th>Type</th><th>Net</th><th>Device</th><th>Country</th>
                    <th>Visits</th><th>Start / Done / Quit</th><th>Last seen</th><th>Note</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {players.length === 0 && <tr><td colSpan={10} className="an-empty">No players yet.</td></tr>}
                  {players.map(p => (
                    <tr key={p.player_key} className={p.is_excluded ? 'muted' : ''}>
                      <td>
                        {p.account_email
                          ? <span title={p.player_key}>{p.account_email}</span>
                          : <span className="an-mono" title={p.player_key}>{shortId(p.player_key)}</span>}
                      </td>
                      <td><span className={`an-tag ${p.is_guest ? 'amber' : 'blue'}`}>{p.is_guest ? 'Guest' : 'Account'}</span></td>
                      <td className="an-mono">{p.ip_hash ? p.ip_hash.slice(0, 6) : '—'}</td>
                      <td>{p.last_device_type || '—'} · {p.last_os_family || '—'}</td>
                      <td>{p.last_country || '—'}</td>
                      <td>{p.visit_count}</td>
                      <td>{p.matches_started} / <span style={{ color: '#54c499' }}>{p.matches_finished}</span> / <span style={{ color: '#e2786e' }}>{p.matches_abandoned}</span></td>
                      <td>{fmtTime(p.last_seen_at)}</td>
                      <td>
                        <input
                          className="an-input"
                          placeholder="Label"
                          value={noteDrafts[p.player_key] ?? p.owner_note ?? ''}
                          onChange={e => setNoteDrafts(prev => ({ ...prev, [p.player_key]: e.target.value }))}
                        />
                      </td>
                      <td style={{ display: 'flex', gap: 4 }}>
                        {p.is_excluded ? (
                          <button type="button" className="an-btn" disabled={busy} onClick={() => { void savePlayer(p, false, null); }}>
                            Restore
                          </button>
                        ) : (
                          <>
                            <button type="button" className="an-btn" disabled={busy} onClick={() => { void savePlayer(p, true, 'owner'); }}>Owner</button>
                            <button type="button" className="an-btn" disabled={busy} onClick={() => { void savePlayer(p, true, 'test'); }}>Test</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && tab === 'matches' && (
          <section className="an-panel" style={{ marginTop: 18 }}>
            <div className="an-panel-head">
              <h2>Matches</h2>
              <div className="an-filter-row">
                {(['all', 'finished', 'abandoned', 'started'] as const).map(f => (
                  <button key={f} type="button" className={`an-btn ${matchFilter === f ? 'on' : ''}`} onClick={() => setMatchFilter(f)}>
                    {f === 'abandoned' ? 'Quit' : f[0].toUpperCase() + f.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className="an-table-wrap">
              <table className="an-table">
                <thead>
                  <tr>
                    <th>Started</th><th>Player</th><th>Status</th><th>Board</th>
                    <th>Role</th><th>Rds / Time</th><th>Pass / Send</th><th>End</th><th>Device / Geo</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.length === 0 && <tr><td colSpan={9} className="an-empty">No matches yet.</td></tr>}
                  {matches.map(m => (
                    <tr key={m.match_id} className={m.is_excluded ? 'muted' : ''}>
                      <td>{fmtTime(m.started_at)}</td>
                      <td>
                        {m.account_email
                          ? <span>{m.account_email}</span>
                          : <span className="an-mono" title={m.player_key}>{shortId(m.player_key)}</span>}
                      </td>
                      <td>
                        <span className={`an-tag ${m.status === 'finished' ? 'green' : m.status === 'abandoned' ? 'red' : 'amber'}`}>
                          {m.status === 'abandoned' ? 'quit' : m.status}
                        </span>
                        {m.was_hidden_before_finish && <span className="an-tag" style={{ marginLeft: 4 }}>recovered</span>}
                      </td>
                      <td>{m.board_id === '12-standard' ? '12p' : '9p'} · {m.difficulty}</td>
                      <td>{m.human_role || '—'}{m.human_result ? ` (${m.human_result === 'WIN' ? 'W' : 'L'})` : ''}</td>
                      <td>{m.rounds} / {fmtDur(m.duration_ms)}</td>
                      <td>{m.speech_pass_count} / {m.speech_send_count}</td>
                      <td>{m.status === 'abandoned' ? `${m.abandon_phase || '—'} · ${m.abandon_reason || '—'}` : (m.winner || '—')}</td>
                      <td>{m.device_type || '—'} · {m.country_code || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && tab === 'history' && (
          <div className="an-grid-2" style={{ marginTop: 18 }}>
            <section className="an-panel">
              <div className="an-panel-head">
                <h2>Saved game_records</h2>
                <span className="an-panel-note">{data.legacyGameRecords.length} rows</span>
              </div>
              <div className="an-table-wrap">
                <table className="an-table">
                  <thead><tr><th>Date</th><th>Account</th><th>Board</th><th>Role</th><th>Res</th><th>Rds</th></tr></thead>
                  <tbody>
                    {data.legacyGameRecords.map(r => (
                      <tr key={r.id}>
                        <td>{fmtTime(r.createdAt)}</td>
                        <td title={r.username}>{r.email}</td>
                        <td>{r.boardId === '12-standard' ? '12p' : '9p'}</td>
                        <td>{r.role}</td>
                        <td style={{ color: r.result === 'WIN' ? '#54c499' : '#e2786e' }}>{r.result}</td>
                        <td>{r.rounds}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="an-panel">
              <div className="an-panel-head">
                <h2>Blobs telemetry (Dec 3+)</h2>
                <span className="an-panel-note">{blobTotals.started} start · {blobTotals.finished} done · {blobTotals.abandoned} quit</span>
              </div>
              <div className="an-table-wrap">
                <table className="an-table">
                  <thead><tr><th>Day</th><th>Start</th><th>Done</th><th>Quit</th><th>LLM</th><th>Replays</th></tr></thead>
                  <tbody>
                    {data.legacyBlobs.map(d => (
                      <tr key={d.day}>
                        <td>{d.day}</td>
                        <td>{d.counters.match_started || 0}</td>
                        <td style={{ color: '#54c499' }}>{d.counters.match_finished || 0}</td>
                        <td style={{ color: '#e2786e' }}>{d.counters.match_abandoned || 0}</td>
                        <td>{d.counters.llm_calls || 0}</td>
                        <td>{d.counters.replay_opened || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
};

export default AnalyticsDashboard;
