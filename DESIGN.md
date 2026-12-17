# AI Werewolf Design System

The one source of truth for how AI Werewolf looks and moves. The visual world is
an oriental ink-wash (水墨) wuxia village at night, anchored to the painted role
portraits in `public/assets/roles/*/portrait.webp`. Background reading:
`docs/ink-wash-art-direction.md` (art direction and scene pipeline) and
`docs/motion-transition-selection.md` (transition study).

**Owner:** only the `frontend-art` agent, or a person, edits this file. Change a
token here and in code in the same change.

## 1. Principles
1. **Ink on paper, moonlight on ink.** Depth comes from layered sumi washes,
   mist and rice-paper grain, not from gradients, glass or glow.
2. **Liubai (留白).** Negative space around portraits, seat rings, cards and
   type keeps text legible over painted scenes on desktop and mobile.
3. **Restraint, one bold move.** Each screen gets one memorable element (a brush
   wordmark, a moonlit portrait, a cinnabar seal). Everything else stays quiet.
4. **Color means something.** Cinnabar is danger, wolves and death. Lantern amber
   is the primary action and warmth. Mist is secondary. Nothing is decorative.
5. **Two moods, one world.** Village Night (default) and Village Day (Xuan paper)
   share structure and tokens; only the variables change.

## 2. Color tokens
Use the CSS variables, never loose hex values. Tailwind colors are themed
through `--tw-*` variables (`tailwind.config.js`), so Village Day only resets
variables in `src/styles/village-day.css`.

### Village Night (default; `index.css`)
| Role | Token | Value |
|---|---|---|
| Sumi base | `--ink-950` / `--ink-900` | `9 9 11` / `24 24 27` (art reference `#080a0e` to `#1b1f27`) |
| Ink steps | `--ink-800` `--ink-500` `--ink-300` `--ink-200` `--ink-100` | zinc steps, RGB triplets |
| Text | `--page-text` | `#eae8e1` (moon ivory) |
| Muted text | `--page-muted` | `#b9b3a9` |
| Primary accent | `--page-accent` | `#d4a662` (lantern amber) |
| Danger / wolf | `--wolf-red-900` `--wolf-red-600` `--wolf-red-400` | cinnabar family; art reference `#9b3733` / `#d47270` |
| Error text | `--page-error` | `#f0a49b` |
| Surfaces | `--page-card` / `--page-well` / `--page-option` | `rgba(11,13,18,.74)` / `rgba(8,10,14,.82)` / `#12141a` |
| Lines | `--page-line` / `--page-control-line` | `rgba(228,220,208,.14)` / `rgba(228,220,208,.36)` |
| Borders | `--border-subtle` / `--border-strong` | `rgba(113,113,122,.35)` / `rgba(244,244,245,.72)` |
| Mist (scene) | art reference | `#6f7782` to `#c8cdd2` |

### Village Day (`src/styles/village-day.css`)
| Role | Token | Value |
|---|---|---|
| Paper | `--day-page` / `--day-panel` / `--day-card` | `#e9e0cf` / `#f1e8d7` / `rgb(247 240 227 / .88)` |
| Ink text | `--day-ink` / `--day-muted` | `#2b2520` / `#4c4338` |
| Accents | `--day-red` `--day-gold` `--day-jade` `--day-blue` `--day-purple` | `#7d2521` `#5f3d06` `#215a44` `#28506f` `#62397f` |
| Lines | `--day-line` | `#a8977d` |
| Button | `--day-button` on `--day-on-button` | `#2f2821` on `#f8f1e4` |
In day mode `--page-accent` becomes `#7d2521` (cinnabar seal) and the `--ink-*`
steps invert to paper tones.

### Rules
- Accent budget: at most one amber primary action and one cinnabar signal in
  view at a time.
- Text over painted scenes sits on a scrim or well (`--page-card`,
  `--page-well`) and meets 4.5:1.
- Faction colors (jade, blue, purple in day mode) only encode roles or factions.

## 3. Typography
| Role | Token | Family | Use |
|---|---|---|---|
| Brush display | `--font-ink-brush` | Eagle Lake, Fondamento | wordmark, hero titles, match titles; with the `#ink-brush-edge` feibai SVG filter |
| Literary | `--font-ink-literary` | Fondamento, Kurale | section headings, CTAs, role names |
| UI / body | `--font-ink-ui` | Kurale, then PingFang SC / Noto Sans SC | body copy, controls, chat, logs |
| Chinese calligraphic | inline stack | STKaiti, Kaiti SC, Songti SC | rare Chinese display accents only |
| Mono | `ui-monospace` | system mono | debug and IDs only, never decoration |

Fonts load once in `index.html` (Google Fonts: Eagle Lake, Fondamento, Kurale;
Cinzel is a legacy fallback). Don't add families.

Observed scale; reuse it instead of inventing sizes:
- Display: `clamp(36px, 7.4vw, 120px)` (intro wordmark)
- Title: `clamp(30px, 4.3vw, 62px)`
- Section: `clamp(25px, 3.2vw, 34px)`
- Body: 15 to 16 px, line-height 1.6 (serif body needs the extra leading)
- UI and labels: 13 to 14 px; meta: 12 px minimum
- Line length under 75 characters for prose. Sentence case. Don't put every
  label in caps.

## 4. Layout rhythm
- Spacing on a 4 px base: 4, 8, 12, 16, 24, 32, 48, 64. Section gaps of 32 px and
  more; related controls 8 to 12 px.
- Radii by hierarchy: 6 px controls and chips, 8 px cards and panels (the house
  default), 12 px large dialogs, 999 px pills and avatars. Don't round everything
  the same.
- Elevation: `--shadow-panel` and `--shadow-hover` only; ink shadows are deep and
  soft, never a uniform grey drop shadow.
- `--blur-panel` (12 px) is for a few hero overlays, not every panel; on mobile
  prefer an opaque well.
- Composition: the scene is the background, content floats in liubai. Seat rings
  and portraits get clear space; lists and logs align left.
- Mobile first: check 375 px, safe-area insets, and touch targets of at least
  40 px (`src/styles/mobile-shell.css`, `game-responsive.css`).

## 5. Motion
Ink diffuses, mist drifts, lanterns breathe. Motion is slow-in, soft-out, and
rare.

| Token | Value | Use |
|---|---|---|
| `--motion-fast` | 180 ms | hover, press, small state changes |
| `--motion-base` | 320 ms | panels, dialogs, tab changes |
| `--motion-cinematic` | 1080 ms | phase changes, intro and match reveals |
| `--ease-out-soft` | `cubic-bezier(0.22, 1, 0.36, 1)` | default ease (exists in CSS) |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)` | reveals |
| `--ease-in-out-soft` | `cubic-bezier(0.65, 0, 0.35, 1)` | curtains and crossfades |
The three duration tokens and the last two easings come from the transition
study; define them in `index.css` the first time a change uses them.

- **Curtain transitions** (one state machine for full-screen changes): cover
  0.45 s, commit while fully covered, hold until a real readiness signal (at
  most 1.2 s, never a fixed timeout), reveal 0.55 s. Light transitions: cover
  0.12 s, reveal 0.18 s.
- Ambient life (shader clouds, particles, foliage sway) pauses when the tab is
  hidden.
- Animate `transform` and `opacity` only.
- `prefers-reduced-motion: reduce`: switch instantly or fade in 120 ms, no WebGL
  context, static 3K WebP backdrops.
- Never more than 3 flashes per second (WCAG 2.3.1).

## 6. Banned AI-slop anti-patterns
Reject a change that adds any of these, unless the user asked for it in words.
- [ ] Purple, indigo or violet gradients, gradient text, mesh-gradient washes.
- [ ] Inter, Roboto, Arial or bare `system-ui` as visible type, or any new font.
- [ ] Loose hex or RGB in components; stock Tailwind hues outside the themed set
      (`indigo-*`, `violet-*`, `slate-*`, `blue-500`).
- [ ] The SaaS card kit: grids of identical rounded cards, one radius on
      everything, grey `rgba(0,0,0,.1)` shadows, cards nested in cards.
- [ ] Glassmorphism by default: `backdrop-filter` on every panel.
- [ ] Template chrome: spaced-out caps eyebrow labels above every heading,
      `A · B · C` meta strings, `01 / 02 / 03` markers that encode nothing, emoji
      as icons, a lucide icon on every row.
- [ ] One word of a headline picked out in another color or italics.
- [ ] Fade-and-slide-up on every section, hover lift on every card, bouncy or
      overshoot easing in new work (two legacy overshoot curves remain; don't
      copy them), animating width, height, top or left.
- [ ] Neon glows, outer text glow, acid green or cyan on black; cyber, glitch
      or holographic looks outside a moment the user approved.
- [ ] Flat `#000`, flat grey or flat white backgrounds instead of sumi charcoal
      or Xuan paper with grain.
- [ ] Muted text on a painted scene without a scrim; contrast under 4.5:1.
- [ ] Generic copy: "Get started", "Submit", "Oops!", apologetic or vague errors.
      Name the action ("Join the village", "Cast vote") and say how to recover.
- [ ] Shipping without checking Village Day, reduced motion and 375 px.

## 7. Self-critique before handing off visual work
1. Would this screen look the same in any other product? If yes, it's a default:
   change it.
2. Is there exactly one bold element, with everything else quieter?
3. Are all colors, fonts, radii and durations tokens from this file?
4. Night, day, reduced motion and 375 px all checked?
5. Has every item in section 6 been checked?
