# AI Werewolf — Shadows of the Village

AI Werewolf is a browser-based social deduction game built around a **deterministic rules engine**, **visibility-isolated belief tracking**, and an **ink-wash Wuxia aesthetic**, where one human player faces strategic AI agents in complete 9-player and 12-player Werewolf matches.

[![Production build](https://github.com/xuxuduoduo616/aiwerewolf/actions/workflows/deploy.yml/badge.svg)](https://github.com/xuxuduoduo616/aiwerewolf/actions/workflows/deploy.yml)
[![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

**Live demo:** [ai-werewolf.net](https://ai-werewolf.net)

The project separates game rules from generated expression. A deterministic rules engine and belief/action layer decide what agents know and do; the language layer turns those decisions into characterful dialogue and falls back to a bundled speech library when the external AI provider is unavailable.

## Current interface

- The six-step new-player guide connects the lobby, Shop, Start Game, Single-Player, and match setup in one sequence, including when replayed. Prompts share a consistent bottom position; Next advances and Skip dismisses the current guide.
- Profile shows the skin inventory, including the permanent Default Outfit. Daily Check-In Coins can unlock Basic skins. Equip an owned skin from Shop or Profile to use its portrait in the lobby and its avatar in matches, or choose **Equip Default** in Profile to restore the original look.
- Layered ink-wash scenes connect the sign-in screen, village and match. The village has a movable music control, and the match score follows the current phase.
- Four floating role badges in the lobby reveal ink-wash character portraits on click or after a one-second hover. Click the same badge again to fade out its portrait.
- At the start of a match, the assigned role is introduced with its own portrait, badge and recorded English or Chinese voice line. Night actions use role-specific visual cues.
- The human Seer retains their check results across nights in the same match. Role knowledge badges show information available to the player's own role.
- Voice input requires the server-side `QWEN_API_KEY`. iOS Safari real devices, noise conditions, and full 60-second human recordings remain unverified.

## Features

- Complete single-player matches against AI-controlled players
- 9-player and 12-player boards with Villager, Werewolf, Seer, Witch, Hunter, and Idiot roles
- Three difficulty levels and role-specific AI behavior profiles
- Belief tracking, strategic action selection, wolf-team coordination, voting, last words, and win resolution
- Post-game replay review with suspicion curves, vote reasons, and werewolf night chat
- Client-side share card export for a finished match
- Click-to-record voice input with editable transcription
- Multi-AI Models matches with stable seat assignments across the fast verified pool (Claude Haiku 5.5, GPT-6 Luna, Grok 4.3, Gemini 3.6 Flash, Gemini 3.8 Flash, DeepSeek V4.1 Flash, and Doubao Seed routes), soft-tiered graceful cost degradation, a side-by-side Single-Model Options entry housing Gemini 2.5 Flash and DeepSeek V4 Pro, and truthful fallback badges
- Six role-agnostic Jianghu folk speech archetypes (Village Elder, Cold Swordsman, Wandering Scholar, Tavern Regular, Misty Hermit, Sharp-Eyed Ranger) unified across live LLM prompts and a 100% original bilingual (EN + ZH) fallback corpus
- Email OTP authentication, guest trial, local guest records, and player statistics
- Responsive desktop, tablet, and mobile layouts with keyboard and safe-area support
- English application interface with source-authored player and AI dialogue preserved
- Production hosting on Netlify with build verification through GitHub Actions

Multiplayer rooms, premium purchases, real rewards, and live payment processing are intentionally unavailable. Their visible UI is a roadmap preview and does not create rooms, charge users, or grant assets.

## Screenshots

### Lobby

![AI Werewolf desktop lobby](docs/images/lobby-desktop.jpg)

### Gameplay

![AI Werewolf desktop gameplay](docs/images/gameplay-desktop.jpg)

| Mobile lobby | Mobile gameplay |
| --- | --- |
| ![AI Werewolf mobile lobby](docs/images/lobby-mobile.jpg) | ![AI Werewolf mobile gameplay](docs/images/gameplay-mobile.jpg) |

### AI Conversation

![Werewolf team AI conversation](docs/images/ai-conversation.jpg)

## Technology Stack

| Area | Technology |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS |
| Game and AI logic | TypeScript rules engine, belief tracker, action selector, local speech library |
| AI provider | Claude Haiku 5.5 + GPT-6 Luna + Grok 4.3 + Gemini 3.6 Flash / 3.8 Flash + DeepSeek V4.1 Flash / V4 Pro + Doubao Seed Character / 2.1 Lite (legacy 1.6 Flash route retained); Gemini 2.5 Flash backup and local dialogue |
| Authentication and data | Supabase Auth and Postgres |
| Hosting | Netlify CDN and Functions |
| Continuous integration | GitHub Actions production-build verification |
| Testing | Vitest and Playwright |

## Current Development Status

| Feature | Status |
| --- | --- |
| Core 9-player and 12-player gameplay | Complete |
| AI decision and dialogue pipeline | Complete |
| Responsive desktop/mobile interface | Complete |
| English application interface | Complete |
| Guest trial, password, and email OTP authentication | Complete |
| Player profile and game-record integration | Complete; production data policy verification remains owner-operated |
| Social lobby surfaces | Preview only |
| Real-player multiplayer | Planned |
| Payment processing | Disabled; provider integration not configured |
| Cloud text-to-speech | Complete; public access with session-token/rate-limit/budget guards and browser fallback |
| Post-game replay review | Complete; local replay storage |
| Share card export | Complete; client-side PNG |
| Voice input | Complete; requires `QWEN_API_KEY` |

## Architecture

```text
React interface
  |-- game state hook --------------------+
  |                                       |
  +--> deterministic game engine          |
  +--> belief tracker + action selector   |-- complete match state
  +--> speech library + selected model ---+

Browser --> Netlify CDN / Functions --> Claude / GPT / Grok / Gemini / DeepSeek / Doubao
   |
   +--> Supabase Auth / Postgres
```

The browser can run a full match without an AI API key. In match setup, **Dialogue Model** presents **Multi-AI Models** on the left as the only top-level directly selectable mode and **Single-Model Options** on the right as an expandable single-model disclosure entry. **Multi-AI Models** uses the discovered subset of Claude Haiku 5.5, GPT-6 Luna, Gemini 3.6 Flash, Gemini 3.8 Flash, DeepSeek V4.1 Flash, Doubao Seed 1.6 Flash, Doubao Seed Character, Doubao Seed 2.1 Lite, and Grok 4.3. Expanding **Single-Model Options** lists Gemini 2.5 Flash (the safe single-model default and Gemini fallback) alongside Automatic · DeepSeek by difficulty and every discovered model (including DeepSeek V4 Pro); expanding or collapsing the list preserves the current selection and displays the active single model on the summary card when collapsed. Setup also provides an accessible participating-model list; read-only discovery proves metadata access (via direct Gemini model lookup or the Netlify AI Gateway provider catalog when `GOOGLE_GEMINI_BASE_URL` is injected, plus DeepSeek and Volcano Ark `/models`), not successful generation, client acceptance, or account balance. At start, AI seats receive stable round-robin routes, one model per vendor first, independently of personality, role, and difficulty. Daytime and private night chat use each speaker's assigned model. DeepSeek effort remains low/high/max for Beginner/Intermediate/Expert; it never changes a mixed-pool seat's model. Gemini 3.6 Flash uses minimal thinking and Gemini 3.8 Flash uses low thinking (both without sampling overrides and able to fall back to Gemini 2.5 Flash on direct-key runtimes); DeepSeek and Doubao routes make one bounded upstream call (with Doubao's single HTTP 400 minimal-body compatibility retry) before local fallback, within existing budgets and cancellation. Badges distinguish assigned routes, accepted actual models, and unverified sources. Speech that names a seat or player outside the current match is rejected and gets one corrected retry; when no model produces a usable reply, a seat-filled local role template is spoken under a neutral "AI player" badge instead of skipping the turn. Rules and actions remain deterministic. Provider keys and Supabase service-role credentials remain server-only. See [Architecture](docs/architecture.md), [DeepSeek integration](docs/deepseek-integration.md), [Doubao integration](docs/doubao-integration.md), and [Claude, GPT, and Grok integration](docs/gateway-models-integration.md).

## Local Development

Prerequisites: Node.js 20 and npm.

```bash
git clone https://github.com/xuxuduoduo616/aiwerewolf.git
cd aiwerewolf
npm install
npm run dev
```

The Vite development server uses local fallback dialogue. To exercise Netlify Functions locally, install or use the included Netlify CLI and run `npx netlify dev` after configuring the required environment variables.

```bash
npm run test:run
npm run build
```

Copy `.env.example` to `.env.local` for local configuration. Never commit `.env.local` or server credentials.

| Variable | Purpose |
| --- | --- |
| `API_KEY` / `GEMINI_API_KEY` | Server-side Gemini access (or injected by Netlify AI Gateway alongside `GOOGLE_GEMINI_BASE_URL` in Functions v2) |
| `DEEPSEEK_API_KEY` | Server-side DeepSeek access |
| `ARK_API_KEY` | Server-side Volcano Ark (Doubao) access |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `XAI_API_KEY` | Server-side Claude, GPT, and Grok access, injected by Netlify AI Gateway with matching `*_BASE_URL` values unless you set your own |
| `QWEN_API_KEY` | Server-side Qwen ASR voice-input access |
| `VITE_SUPABASE_URL` | Public Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Public Supabase anonymous key |
| `VITE_TURNSTILE_SITE_KEY` | Public Cloudflare Turnstile site key required by production builds |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase administration; never expose to the browser |
| `ALLOWED_ORIGIN` | Production CORS allowlist |

More detail is available in [Development](docs/development.md) and [Supabase setup](docs/supabase-setup.md).

## Product Scope

The released game is single-player with AI opponents. Social interaction and human multiplayer require further server-authoritative work; payment processing remains disabled. These boundaries apply to the demonstration and source distribution alike.

## Contributing

Bug reports and focused improvements are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or pull request. Security concerns should follow [SECURITY.md](SECURITY.md) rather than a public issue.

## License

This repository is currently source-available under the terms in [LICENSE](LICENSE); it is not yet released under an OSI-approved open-source license. All bundled bilingual speech fallback entries are 100% original to this project.
