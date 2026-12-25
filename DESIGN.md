# AI Werewolf Design System, v2: 墨 · 月 · 印 (ink, moon, seal)

The one source of truth for how AI Werewolf looks and moves: an ink-wash (水墨)
wuxia village, painted scenes first, interface second. Values live in
`src/styles/tokens.css`; atoms in `src/ui/`; `src/styles/styleBudget.test.ts`
fails the build when code drifts from this file.

**Owner:** only the `frontend-art` agent, or a person, edits this file. Change a
token here and in `tokens.css` in the same change.

**Decisions (user-approved 2026-12-18, Phase 1 proposal §2):** D1 = A, the font
replacement below (the user explicitly approved dropping Eagle Lake,
Fondamento, Kurale and Cinzel). D2 = A: the cinnabar seal is the single primary
action per view, paper is square, lantern amber is focus and selection light.
D3 = A: English UI, Chinese seal glyphs as visual accents.

## 1. Three materials, nothing else
1. **Scene (墨景).** The painting with its shader mist, water, lanterns and moon.
   Always the protagonist; at most one panel covers it at a time.
2. **Paper (纸).** Everything readable sits on paper: moonlit ink paper at night,
   Xuan paper by day. Paper is square and opaque enough to read; never glass.
3. **Seal (印).** The only emphasis. One cinnabar seal per view (the primary
   action). Roles and places are marked with CJK seal glyphs, not icons.

## 2. Space
- 4px base, nine steps: `--space-1..9` = 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96
  (0.25 to 6 rem). No spacing value off this ladder.
- Semantic rhythm: inside a control 8 to 12; between related controls 12; group
  to group 24; section to section 48. Page margin: desktop 48 (64 at ≥ 1280),
  tablet 32, phone 20 plus safe-area insets.
- Desktop match: round table beside a docked panel; grid only when cards would
  touch. The role badge sits in the header, never on the board; the phase title,
  timer and Pause stay pinned while the panel scrolls. Phones dock the badge.
- Desktop grid: 12 columns, 24 gutters. Columns 1 to 5 are the liubai (留白)
  columns, the misty left side of the paintings: HUD text lives there, the
  painting owns 6 to 12.
- Line-heights sit on 4px (16/24, 14/20, 18/28, 22/28). `--hit-min` (40px) is
  the smallest touch target.

## 3. Radii: paper is square
Three values only: `--radius-none` 0 (paper, panels, scroll mounts, plaques),
`--radius-cut` 2px (buttons, inputs, tags, square seals), `--radius-round` 50%
(round seals, avatars). No 6/8/12/16px cards, no pills.

## 4. Type
| Token | Family | Use |
|---|---|---|
| `--font-display` | Cormorant Garamond 500/600, then Noto Serif SC, Songti SC | titles at 22px and up only |
| `--font-ui` | Source Serif 4 (optical sizes, 400/600), then Noto Serif SC, Songti SC | body, controls, labels, Chinese running text |
| `--font-glyph` | Ma Shan Zheng, then STKaiti, Kaiti SC | one or two CJK characters: seals, place marks |
| `--font-ink-brush` | Eagle Lake, then Fondamento, Georgia | live-site heading face: village homepage text, “Night falls. Close your eyes.” |
| `Cinzel` (arrival exception) | Cinzel 400/700, then Fondamento, Georgia | arrival wordmark and intro chrome (`--intro-font-display`, `--intro-font-title`, `WORDMARK_FONT`) |

Loaded once in `index.html` from Google Fonts with `display=swap`. Don't add
families beyond this table. Legacy roles:
`--font-ink-ui` → ui,
Tailwind `font-cinzel` → display, `font-sans` → ui. Canvas can't read CSS
variables, so canvases name the families directly: the arrival
wordmark (`src/intro/introWordmark.ts`) uses Cinzel (with Fondamento
and Georgia fallbacks), and the share card (`src/services/shareCardImage.ts`,
which waits for `document.fonts.load` before drawing) uses Cormorant Garamond
for titles and Source Serif 4 for text.

Seven steps, all rem so the text-size setting scales them:
| Step | Size / line-height | Family, weight | Class |
|---|---|---|---|
| meta | 12 / 16 | ui 400 | `.t-meta` |
| ui | 14 / 20 | ui 400 (600 in controls) | `.t-ui` |
| body | 16 / 24 | ui 400 | `.t-body` |
| lead | 18 / 28 | ui 400 | `.t-lead` |
| h3 | 22 / 28 | display 600 | `.t-h3` |
| h2 | clamp(28, 1.2rem + 1.6vw, 36) / 1.2 | display 600 | `.t-h2` |
| h1 | clamp(40, 1.6rem + 3vw, 64) / 1.05 | display 500 | `.t-h1` |

Tokens: `--fs-<step>`, `--lh-<step>`. Legacy pages (economy, dialogs, match
intro, role reveal) now use these steps too. Titles track `--tracking-title` (+0.02em),
everything else 0. Sentence case. No caps eyebrows. Paragraphs use
`text-wrap: pretty`. Text size setting: `html[data-text-size='large']` 112.5%,
`'largest'` 125%. The village H1 is also capped at 9vh, so large text on a
short screen never pushes the liubai column under the HUD; the column scrolls
before it overlaps anything.

## 5. Colour
Night is the default on `:root`; day overrides under
`:root[data-village-time='day']`. Ratios are measured on the surface named.

| Token | Village Night | Village Day |
|---|---|---|
| `--surface-page` | `#0b0d11` | `#ece3d0` |
| `--surface-paper` | `#13161c` at 88% over the scene | `#f4ecdc` |
| `--surface-raised` | `#1d2129` | `#fbf6ea` |
| `--text-strong` | `#ece8df` (14.8:1 on paper) | `#2b2520` (11.9:1 on page) |
| `--text-muted` | `#b9b3a9` (8.7:1; 6.2:1 over a white scene) | `#574c3f` (6.6:1 on page) |
| `--line-soft` / `--line-strong` | moon ivory at 14% / 36% | ink at 22% / 60% |
| `--action` (seal fill) | `#b8433a` | `#9e2f27` |
| `--action-text` | `#f6efe2` (4.7:1 on action) | `#fbf6ea` (6.7:1) |
| `--action-press` | `#9c362e` | `#82241e` |
| `--focus` (lantern) | `#d4a662` (8.7:1 on page) | `#8a5a12` (4.6:1 on page) |
| `--danger` (text, lines) | `#d47270` (5.6:1 on paper) | `#8c2a23` |
| `--danger-fill` (fills only) | `#b8433a` | `#9e2f27` |
| `--moon` | `#e8e0cb` | `#fbf6ea` |
| `--scrim` / `--halo` | ink at 50% / amber lamplight | ink at 24% / ink pool |

Scroll-mount tokens: `--mount-silk` (天头/地头), `--mount-trim` (隔水, 惊燕),
`--mount-line` (round the painting), `--mount-edge`, `--mount-rod`. Night is
deep silk with a moon-ivory line; day is Xuan paper with a tea-brown line.

**Night scope.** Match-night phases (with their veil and banner) and the role
reveal (`.role-showcase-dialog`) keep the night tokens in Village Day: a scoped block
in `tokens.css` repeats them. Text over a night painting never takes day ink.

Semantics:
- **Cinnabar = the one primary action in view** (the seal). Never decoration.
- **Lantern amber = light falling on what you touch**: hover, focus, selected.
- **Danger and wolves = cinnabar plus a glyph or shape** (狼, a claw), never
  colour alone. Danger text uses `--danger`; `#b8433a` fails as text at night.
- Legacy tokens (`--page-*`, `--ink-*`, `--day-*`, `--tw-*`, `--shadow-*`,
  `--motion-*`) keep working, unchanged, until their screens are rebuilt. New
  code uses only the tokens above.
- *Standalone arrival exception:* the arrival page
  (`src/components/IntroView.tsx`, `src/styles/intro.css`, painted by
  `src/intro/`) is night at any village time and reads its own `--intro-*`,
  `--fs-intro-*` and `--z-intro-*` tokens in `src/styles/tokens.css`. The page
  stacks at `2/3/4/6`; `--z-intro-lamplight` (`-3`) sits only inside the
  button's own stack. `intro.css` holds no raw colour; the canvas painters name
  their pigments directly.
- *What the arrival page says:* a village of twelve lamps, one per player,
  sleeps by a lake under real mountains, whose twin summits stand like a wolf's
  ears if you care to see them. One rule: when every lamp is out, or someone
  touches the moon or looks into the crystal ball, the moon goes behind cloud,
  the lamps sink and the mist takes the mountains, until only the two summits
  stand clear. The mountain's wolf is suggested, never drawn: no face, no eyes.
  Anything added serves that rule. No human figures; the boat is empty.
- *Arrival mountains:* relief, not outlines. `src/intro/terrain.ts` raises and
  weathers the land, `wolfMountain.ts` lights it from the moon's side. No cones,
  no even rows of peaks, no two summits alike; they stay clear of the button.
- *Arrival village:* one building manner. The tall one is a timber watchtower on
  a stone foot with a lamp room under a single tiled roof, not a pagoda.
- *Arrival door:* the way in is red from the first screen, so a player learns
  once that the red seal starts the game. It is Start Game's cinnabar, deepened
  to lacquer, with an inlaid line that curls into an auspicious cloud (祥云) at
  each corner, jade to gold to rose. Only this door wears the clouds; the seals
  further in keep their plain corner marks. Its two leaves part on hover and
  focus, with lamplight behind them. The other reds here are the wolf's: the
  claws, the ball, its one lamp.

## 6. The value ladder (墨分五色) and contours
- Five values: 焦 scorched (foreground line, body text) → 浓 thick (interactive
  things) → 重 heavy (middle ground) → 淡 light (far hills) → 清 clear (mist,
  paper).
- Anything interactive sits at least two steps darker (day) or brighter (night)
  than the painting behind it. Near is dark and sharp; far is pale and soft.
- Contours are drawn as 白描 lines, not shadows or glow: a 1px `--line-strong`
  edge on paper, `--focus` when lit. Day: ink pool plus paper plaque plus 1px
  scorched-ink line. Night: lamplight plus ink-paper plaque plus 1px moon line.
- Don't bleach a painting to make text readable: put paper under the text in
  the liubai columns and leave the painting as painted.
- The lobby still and its inked day copy are scaled 1/0.988 about the centre
  to match the WebGL overscan (the shader samples `(uv - 0.5) * 0.988 + 0.5`),
  so DOM anchors and the painting stay registered.

## 7. Motion: quick, short, damped
| Token | Value | Use |
|---|---|---|
| `--dur-instant` | 120ms | press, toggle |
| `--dur-quick` | 180ms | hover, seal stamp, brush underline, in-place crossfade |
| `--dur-panel` | 280ms | drawer, panel, dialog |
| `--dur-cover` / `--dur-reveal` | 450 / 550ms | scene curtain cover / reveal |
| `--dur-breath` | 4s | ambient lantern breath (never on an active path; stopped, not shortened, under reduced motion) |
| `--ease-ink` | `cubic-bezier(.22,1,.36,1)` | everything that enters |
| `--ease-brush` | `cubic-bezier(.65,0,.35,1)` | curtains |

Three transition grammars, nothing else:
1. **Change scene → ink curtain** (cover, commit while covered, reveal; one
   state machine, hold for a real readiness signal of at most 1.2s).
2. **Open a panel → the scene stays still**; paper slides in `--panel-shift`
   (12px) and fades within `--dur-panel`. Interactive on the first frame.
3. **Change in place → 180ms crossfade.**

- Nothing on an active path takes longer than 600ms (the match intro is the
  exception and is skippable). No overshoot, no bounce.
- Press: `translateY(1px)` plus a darker fill in `--dur-instant`. Seal stamp:
  scale 1.08 → 1 with opacity in `--dur-quick`.
- Animate `transform` and `opacity` only. Ambient life (mist, lantern breath
  `--dur-breath`, parallax ≤ 12px) pauses when the tab is hidden or motion is
  reduced.
- Reduced motion: `prefers-reduced-motion: reduce` and
  `html[data-motion='reduced']` set every duration to 1ms and the panel shift
  to 0; `html[data-motion='full']` overrides the system setting (the player's
  choice wins). No WebGL under reduced motion. Script that times motion reads
  `isMotionReduced()` / `useReducedMotion()` from `src/settings/displaySettings.ts`,
  never the bare media query. Legacy stylesheets scope their reduced rules to
  `html:not([data-motion='full'])` inside the media query plus a
  `html[data-motion='reduced']` copy; one `!important` kill switch in
  `index.css` covers the legacy shell, dialogs and game room.

## 8. Layers
`--z-scene` 0 · `--z-scene-fg` 10 · `--z-hud` 20 · `--z-panel` 30 ·
`--z-dialog` 40 · `--z-toast` 50 · `--z-curtain` 60. No other z-index in new code.
Places (Folk, Lodging, Terrace) portal to `body` at `--z-panel`, so the HUD
never sits above an open place; the ink curtain portals to `body` at
`--z-curtain` above them. Children inside a layer may step up with
`calc(var(--z-…) + n)`. A panel that overlaps the HUD lays its paper over the
page colour (`linear-gradient(var(--surface-paper), var(--surface-paper)),
var(--surface-page)`) so nothing ghosts through the 88% night paper.

## 9. Atoms (`src/ui/`, import from `src/ui`)
- `Button`: `variant` seal (cinnabar fill, one per view) / ink (1px line) /
  text (brush underline on hover and focus); `size` md / lg; optional `sub`
  line, kept out of the accessible name. Forwards native props and ref.
- Match actions (`.action-button`): the phase's own action is the seal; beside
  another seal a danger action steps back to a cinnabar line; Pass, Skip, Send
  and the mic are ink. Each action carries one glyph (杀 卜 救 毒 射 票), role
  marks use 狼 卜 巫 猎 痴 民, and a dead seat sinks under an ink wash, no skull.
- Ink marks (`Seal` with `.ink-mark`): harm is a cinnabar line and glyph on
  paper, never a filled seal. 杀 the pack's target, 亡 stamped on a seat that just
  fell, 逐 the exiled row. 票 heads the vote tally; 药 is a potion kept.
- Phase banner: centred on the round table; with no table, on the header band
  between the names and the role badge (on a phone it covers the names).
  Never over the panel, a seat or the timer, and it never takes a click.
- `IconButton`: 40×40, required `label`; tooltip only on fine-pointer hover.
- `Seal`: `glyph`, `label` (or decorative), `shape` square / round, `tone` ink /
  cinnabar / paper, `size` xs 16 / sm 24 / md 32 / lg 48 (xs only for inline
  role tags on dense surfaces such as seat chips).
- `Panel`: paper surface, `as`, `tone` paper / raised.
- `Plaque`: a place label on the painting; seal, name, sub line; hover and focus
  light it (`--halo`, `--focus` edge, brush underline in `--dur-quick`).
- `ScrollMount`: hanging-scroll mount for the 3:4 role portraits. The painting
  is shown whole: no crop, no mask, moon intact. Size with `--scroll-width`.
  Sheet mode holds a written 3:4 sheet (rules, a letter) in the same mount
  instead of a painting.
- `Tabs` (roving tabindex, ←/→/Home/End), `Segmented` (radio group, arrows),
  `Drawer` (right edge, focus trap, Esc closes, focus returns to the trigger).
- Every interactive element, atom or legacy: focus ring 2px `--focus`, offset 3px.

- Back control: a text button "← Menu" or "← Village" (the `text` Button),
  top left of the sheet; Esc does the same. Icon-only back arrows are legacy.

## 10. Copy: plain verbs, wuxia nouns
Primary buttons say what they do in plain English and keep their names:
"Play as Guest", "Start Game". The jianghu voice goes into place names, sub
lines and results ("Star Terrace", "The night is over. You wake in your
lodging."). Name the action and how to recover; never "Submit" or "Oops".

## 11. Accessibility floor
Text 4.5:1 on its real background (a scrim over a painting counts), non-text
3:1; layouts hold at 375px; touch targets ≥ 40px; visible keyboard focus
everywhere; reduced motion respected; meaning never by colour alone; rem sizing
so the text-size setting works.

## 12. Banned
Reject a change that adds any of these unless the user asked for it in words.
- Purple, indigo or violet gradients; gradient text; mesh washes.
- Inter, Roboto, Arial or bare `system-ui` as visible type; any new font.
- Raw hex or rgb values outside `tokens.css`; stock Tailwind hues outside the
  themed set; Tailwind arbitrary colours (`text-[#…]`).
- The SaaS card kit: grids of identical cards, 8 to 16px rounded cards, one
  radius on everything, grey drop shadows, cards in cards.
- Glass: `backdrop-filter` on panels.
- Floating orbs or bubbles that belong to nothing in the painting.
- Lucide (or any stock) icons as role or place identity; use seal glyphs.
- Template chrome: spaced-out caps eyebrows, `A · B · C` meta strings, numbered
  markers that encode nothing, emoji as icons.
- Unavailable features ("coming soon", locked, preview) in primary navigation.
- One word of a headline in another colour or italics.
- Fade-and-slide-up on every section, hover lift on every card, bounce or
  overshoot easing, animating width, height, top or left.
- Neon or outer glow, cyber or holographic looks.
- Flat `#000`, grey or white backgrounds instead of sumi or Xuan paper.
- Bleaching a painting to fake contrast; cropping or masking a portrait.
- Shipping without checking Village Day, reduced motion and 375px.

## 13. Enforcement
`src/styles/styleBudget.test.ts` runs with `vitest`. It measures `index.css`,
every `src/**/*.css` and non-test `src/**/*.tsx` (not `tokens.css`): hex and
rgb/hsl literals (every occurrence, not distinct colours), distinct literal
border-radius, font-size and z-index values, `backdrop-filter`, `!important`,
inline styles that set more than custom properties, Tailwind arbitrary colours.
Token expressions (`var(--…)`) and 0 are free, so adopting tokens only lowers
the numbers. Each metric must stay at or below its baseline; lower the baseline
when you reduce a number, never raise it. Files in `src/ui/`
or under any `/village/` path must hold zero of the colour, `!important` and
glass metrics, set inline styles only for custom properties
(`style={{ '--name': value }}`), and take radius and font-size from tokens.

## 14. Before handing off visual work
1. Would this look the same in another product? Then it is a default: change it.
2. One seal, one bold element; everything else quieter?
3. Every colour, size, radius, duration and layer a token from this file?
4. Night, day, reduced motion, 375px and keyboard checked?
5. Section 12 checked, and the style budget green?
