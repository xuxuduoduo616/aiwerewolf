# Roadmap

This roadmap distinguishes shipped behavior from planned work. Planned dates are intentionally omitted until external-service, moderation, security, and data requirements are verified.

## v1.0 - Playable AI Werewolf

Status: complete and deployed.

- 9-player and 12-player boards
- Full day/night loop, voting, role actions, deaths, and win resolution
- Three difficulty levels and role-specific AI behavior profiles
- Belief tracking, action selection, AI dialogue, and offline fallback speech
- Responsive desktop, tablet, and mobile interface
- English application chrome
- Guest trial, email/password and email-code authentication, profiles, and game records
- Ink-wash arrival, village, Star Terrace, Village Folk, and Your Lodging
- Netlify production deployment and build verification

## v1.1 - AI Quality

Status: shipped (2026-11-13); scope of this release and deferred items are listed below.

Shipped in this release, with local verification boundaries documented in the [AI quality report](ai-quality-report.md):

- Post-game replay review: per-AI suspicion curves toward the human, vote reasons, werewolf night chat, and the final ranking, read from local replay data.
- Local replay benchmark and three-tier difficulty calibration: measured on local real-match samples, with the thresholds kept as regression guards rather than quality targets.
- Client-side share card: exports a 1080×1350 PNG of the AI's view of the human from the replay panel; nothing is uploaded.
- Click-to-record voice input: click to start, click again to stop, then transcribe through the same-origin `asr-transcribe` function; long recordings are split into short chunks and transcribed in parallel. The production `QWEN_API_KEY` is configured, but iOS real devices and full 60-second recordings remain unverified.

Deferred / still pending (not shipped in this release):

- Resolve residual generic player references in generated dialogue
- Improve fallback-language consistency without changing user-authored content
- Expand cloud text-to-speech beyond the eligible signed-in pilot behind the existing provider adapter and browser fallback
- Continue speech-corpus provenance and licensing review

Release gate: dialogue evaluation must preserve legal game knowledge, avoid invented facts, and degrade cleanly without an external provider.

## v1.2 - Social Foundation

Status: planned; current village social surfaces are previews only.

- User-owned profiles and privacy controls
- Friend requests, blocking, and reporting
- Direct or lobby messaging with rate limits and moderation boundaries
- Presence and basic party coordination
- Production verification of row-level security and backups

Release gate: every table and realtime channel must define ownership, read/write permissions, deletion behavior, abuse controls, and recovery procedures.

## v2.0 - Server-Authoritative Multiplayer

Status: planned.

- Private rooms, invitations, seating, ready state, and match start
- Server-validated commands and versioned match state
- Per-player projections for roles and other secret information
- Reconnect, retry, timeout, and abandoned-room handling
- Auditable match events and saved results

Release gate: clients cannot submit authoritative outcomes; duplicate, stale, unauthorized, or out-of-phase commands must be rejected without corrupting a match.

## Deferred Commerce

Payment controls remain disabled. Commerce will not open until a payment provider, merchant verification, signed webhooks, idempotent ledger, reconciliation, refund/dispute handling, monitoring, and production rollout plan are separately approved and tested.
