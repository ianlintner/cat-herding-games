---
version: alpha
name: Cat Herding Arcade
description: Dark 1980s blacklight arcade hall meets neon-trimmed synthwave cabinets — moody, tactile, high-contrast coin-op web hub for desktop and mobile.
colors:
  primary: "#FF2A85"
  secondary: "#00E5FF"
  tertiary: "#FFC83D"
  violet: "#B56BFF"
  acid: "#39FF88"
  danger: "#FF3B5C"
  void: "#07060F"
  surface: "#120F24"
  surface-raised: "#1B1633"
  bezel: "#0C0A16"
  ink: "#F7F3FF"
  muted: "#C4B9E3"
  line: "#3A2F63"
typography:
  h1:
    fontFamily: "Orbitron, Eurostile, Impact, system-ui, sans-serif"
    fontSize: 2.35rem
    fontWeight: 900
    lineHeight: 1.12
    letterSpacing: "0.03em"
  h2:
    fontFamily: "Orbitron, Eurostile, system-ui, sans-serif"
    fontSize: 1.4rem
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "0.06em"
  h3:
    fontFamily: "Orbitron, Eurostile, system-ui, sans-serif"
    fontSize: 1.2rem
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "0.04em"
  scoreboard:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: 0.78rem
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.14em"
  body-md:
    fontFamily: "Inter, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: 0.95rem
    fontWeight: 400
    lineHeight: 1.55
rounded:
  none: 0px
  sm: 6px
  md: 12px
  lg: 18px
  pill: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 40px
components:
  page-canvas:
    backgroundColor: "{colors.void}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
  cabinet-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "{spacing.md}"
  marquee-bar:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.tertiary}"
    typography: "{typography.h3}"
    rounded: "{rounded.sm}"
    padding: "{spacing.sm}"
  button-play:
    backgroundColor: "{colors.primary}"
    textColor: "#07060F"
    rounded: "{rounded.sm}"
    padding: "10px"
  button-play-hover:
    backgroundColor: "{colors.tertiary}"
    textColor: "#07060F"
  button-cabinet:
    backgroundColor: "{colors.secondary}"
    textColor: "#07060F"
    rounded: "{rounded.sm}"
    padding: "10px"
  button-cabinet-hover:
    backgroundColor: "{colors.ink}"
    textColor: "#07060F"
  tag-chip:
    backgroundColor: "{colors.bezel}"
    textColor: "{colors.secondary}"
    rounded: "{rounded.pill}"
    padding: "4px"
  filter-chip:
    backgroundColor: "{colors.bezel}"
    textColor: "{colors.muted}"
    rounded: "{rounded.pill}"
    padding: "{spacing.sm}"
  filter-chip-active:
    backgroundColor: "{colors.secondary}"
    textColor: "#07060F"
    rounded: "{rounded.pill}"
    padding: "{spacing.sm}"
  badge-featured:
    backgroundColor: "{colors.tertiary}"
    textColor: "#07060F"
    rounded: "{rounded.sm}"
    padding: "4px"
  coin-slot:
    backgroundColor: "{colors.bezel}"
    textColor: "{colors.danger}"
    typography: "{typography.scoreboard}"
    rounded: "{rounded.sm}"
    padding: "6px"
  status-online:
    backgroundColor: "{colors.bezel}"
    textColor: "{colors.acid}"
    typography: "{typography.scoreboard}"
    rounded: "{rounded.pill}"
    padding: "4px"
  footer-bar:
    backgroundColor: "{colors.bezel}"
    textColor: "{colors.muted}"
    padding: "{spacing.lg}"
  uv-accent-pill:
    backgroundColor: "{colors.bezel}"
    textColor: "{colors.violet}"
    rounded: "{rounded.pill}"
    padding: "4px"
  border-frame:
    backgroundColor: "{colors.line}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
---

## Overview

**Cat Herding Arcade** transforms `games.cat-herding.net` into a dimly lit, blacklight-drenched **1980s neighborhood arcade hall** where every game stands on the floor as its own physical upright cabinet—and opens in an interactive **In-Browser Arcade Cabinet** on desktop or a streamlined neon-bezel viewport on mobile.

### 80s Retro Arcade vs. Vaporwave / Outrun (Where They Overlap & Where We Draw the Line)

A common mistake in "retro 80s" web design is confusing **authentic 1980s coin-op arcades** with **2010s vaporwave**. This design system intentionally sits in the sweet spot where **real 1980s arcade materiality** meets **Outrun/synthwave neon energy**:

- **Authentic 1980s Arcade Anchors (Our Core):**
  - **The Blacklight Carpet:** Deep indigo-black floor (`#07060F`) patterned with UV-reactive neon confetti, squiggles, geometric triangles, and starbursts—subtle in opacity (6–10%) so foreground cabinets pop without hurting readability.
  - **Upright Cabinet Materiality:** Matte-black vinyl sides, recessed curved CRT screen bezels, bright colored **T-molding** strips (unique accent color per game), illuminated backlit marquees, pinball chrome/bulb trim, and glowing red `INSERT COIN / FREE PLAY` coin-return slots.
  - **Pinball & Coin-Op Lighting:** Warm incandescent amber-gold (`#FFC83D`) paired with cold neon glass tubes (`#FF2A85` hot magenta, `#00E5FF` electric cyan) and UV blacklight violet (`#9D4EDD`).
- **Overlap Borrowed from Outrun / Synthwave:**
  - Saturated neon tube glow (`box-shadow` halos tuned softly so text never blurs), subtle horizon perspective grid lines on the hero/cabinet floor, and metallic chrome sheen on marquee frames.
- **Explicitly Rejected from Vaporwave:**
  - No pastel daylight pinks/mints or low-contrast sun-bleached backgrounds.
  - No Greco-Roman marble busts, palm-tree ironies, or Windows 95 gray chrome.
  - Every interactive surface must stay **dark, moody, tactile, and WCAG AA legible**.

## Colors

- **Void (`#07060F`):** Pitch-dark blacklight arcade room backdrop and carpet base.
- **Surface (`#120F24`) & Surface Raised (`#1B1633`):** Matte cabinet body and marquee housing.
- **Bezel (`#0C0A16`):** Recessed CRT frame, control deck wells, and LED readout backing.
- **Primary (`#FF2A85`):** Hot Arcade Magenta — primary `PLAY` coin-op push-buttons and neon marquee tubes. Always paired with dark void ink (`#07060F`) on solid fills for high contrast.
- **Secondary (`#00E5FF`):** Electric Laser Cyan — `Cabinet view` action, the active filter, and vector-display highlights.
- **Tertiary (`#FFC83D`):** Pinball Amber Gold — Featured Cabinet spotlights, backlit marquee headlines, and incandescent rim glow.
- **Violet (`#9D4EDD`):** UV Blacklight Glow — ambient ceiling washes and carpet UV accents.
- **Acid (`#39FF88`):** CRT Phosphor Green — `FREE PLAY` / `ONLINE` status LEDs.
- **Danger (`#FF3B5C`):** Coin-Return Red — glowing coin slots and `INSERT COIN` indicators.
- **Ink (`#F7F3FF`) & Muted (`#C4B9E3`):** Crisp white-lavender primary copy and readable secondary copy on dark surfaces.
- **Line (`#3A2F63`):** Structural cabinet seams and T-molding borders.

### Per-Cabinet T-Molding Accents
Each game cabinet on the floor and in Cabinet Mode overrides `--cab-accent` to give every machine its own distinct silhouette:
- **Nyan Noodle:** `#FF2A85` (Neon Ramen Pink)
- **Monster League Arcade:** `#39FF88` (Slime Green)
- **Space Tycoon:** `#00E5FF` (Laser Cyan)
- **Primordial Swamp:** `#FFC83D` (Amber Volcano Gold)
- **Astrolog:** `#B56BFF` (Orbital UV Violet)
- **Cat Herding (NES):** `#FF4D4D` (Classic Famicom/Arcade Red)
- **8bitspace (NES):** `#9D4EFF` (Deep Space Purple)
- **PAWFALL (NES):** `#5FF5C2` (Mint)
- **Guild & Greed (NES):** `#FFB020` (Treasure Gold)
- **Void Relic:** `#D08741` (Old Bronze)
- **Shark City Showdown:** `#00E5FF` (Harbour Cyan)

## Typography

- **Display / Marquee (`h1`, `h2`, `h3`):** Bold geometric sci-fi / arcade display stack (`Orbitron`, `Eurostile`, `Impact`, system fallback) with wide uppercase tracking (`0.06em`–`0.08em`)—Orbitron ships with the site (`site/fonts/orbitron.woff2`), so the name looks the same everywhere; no font server is contacted, and text shows in a system face until it is there.
- **Scoreboard / Coin-Op Labels (`scoreboard`):** Tabular monospace (`ui-monospace`, `SFMono-Regular`, `Menlo`, `Consolas`) in all-caps with wide tracking (`0.14em`) for `INSERT COIN`, `FREE PLAY`, `CREDITS 99`, `1P`, and status LEDs.
- **Body Copy (`body-md`):** Clean humanist sans-serif (`Inter`, `Segoe UI`, `system-ui`) at `0.95rem` / `1.55` line-height so game descriptions remain effortless to read on both desktop and mobile.

## Layout

- **Max Arcade Hall Width:** `1220px` centered container with generous breathing room around each upright cabinet.
- **Arcade Floor Grid (Desktop & Mobile):**
  - The games come first: emblem, name and filter buttons share one slim header row, and the first cabinets start about 110px from the top.
  - Tablet and desktop (`>= 600px`): `repeat(auto-fill, minmax(340px, 1fr))` with `1.25rem` aisles, so two cabinets on a tablet, three on a laptop and four from `1640px`, where the hall widens to `1620px`.
  - The featured cabinet takes two places with a larger screen. Its sign keeps the size of its neighbours' signs, so all screens in a row line up.
  - Mobile (`< 600px`): one column. Each card is sign, screen, a short summary and one large `PLAY` button. Games with a booklet also have a thumb-sized `Manual` link beside `PLAY`. The sign leads to Cabinet view. Two whole cabinets fit below each other from 360x640 up once the header has scrolled away: a cabinet is never taller than half the screen, and on a low phone its picture gets smaller but keeps its shape. The first screen holds the header, the featured cabinet and the start of the next.
  - A phone held sideways (from 560px wide, at most 500px high) gets a single slim header row (54px), so the featured cabinet fits on the first screen.
- **In-Browser Arcade Cabinet Mode (`/cabinet/<slug>/`):**
  - **Desktop:** Full upright cabinet theater — glowing backlit marquee header with custom per-game cabinet art flanks, curved recessed CRT bezel housing the live game `<iframe>`, toggleable **CRT Scanlines** and **Blacklight Dimmer**, and a tactile coin-op control bar (`FREE PLAY`, `FULLSCREEN`, `DIRECT LINK`, `BACK TO ARCADE`).
  - **Mobile:** Automatically collapses side cabinet pillars into a compact **48px neon marquee top bar** so the playable game canvas fills the maximum available viewport without cramped bezels.

## Elevation & Depth

- **Floor Plane (z=0):** Blacklight UV carpet tile + faint radial overhead blacklight pools (`radial-gradient`).
- **Cabinet Chassis (z=1):** Deep drop shadow (`0 18px 40px rgba(0, 0, 0, 0.72)`) + 2px T-molding rim + inner top highlight simulating overhead neon bounce.
- **CRT Glass Recess (z=2):** Inset dark bezel shadow (`inset 0 0 24px rgba(0,0,0,0.85)`) with optional subtle `repeating-linear-gradient` scanlines (pointer-events none, toggleable, respects `prefers-reduced-motion`).
- **Backlit Marquee & Neon Buttons (z=3):** Tight dual-layer glow (`0 0 12px` inner + `0 0 28px` outer at <= 35% alpha) so elements feel genuinely lit in a dark room without washing out text.

## Shapes

- **Cabinet Outer Corners (`lg`, `18px` top / `12px` bottom):** Slightly rounded upright cabinet silhouette with a distinct angled/framed marquee header.
- **CRT Screen Bezel (`md`, `12px`):** Gentle curved-glass corner radius mimicking 1980s 4:3/16:9 arcade monitors.
- **Arcade Push-Buttons (`sm`, `6px`):** Chunky tactile coin-op buttons with a crisp 2px bottom bevel (`box-shadow: 0 3px 0`) that depresses on `:active`.
- **LED Tags & Status (`pill`, `999px`):** Compact glowing pills for genre tags and hardware labels (`NES HOMEBREW`, `PLAYABLE`).

## Components

- **`cabinet-card`:** One machine on the floor, from top to bottom like the real thing: the lit sign with the game's name (`site/signs/<slug>.webp`), the screen with a moment of real play (16:9), and the control deck with genre, one line of text and the buttons. Point at it, or reach it with the keyboard, and the screen plays a few seconds of the game (`site/clips/<slug>.webm`); never with reduced motion or data saving on.
- **`button-play` / `button-cabinet`:** Coin-op buttons with drawn icons and pressed-switch feedback (`>= 4.5:1` contrast). `Play` is the only filled button on a card; `Cabinet view` is outlined, so the main action is clear at a glance.
- **`filter-chip`:** Pills with the number of games in them, beside the name or, where there is little room, below it. The active one is filled cyan. Filtering never moves the page, and the choice stays in the address (`/?show=nes`).
- **`coin-slot`:** Decorative glowing red `FREE PLAY` badge in the cabinet deck of Cabinet Mode.
- **`marquee-bar`:** Glowing title header bar of Cabinet Mode with per-game `--cab-accent` neon border and pinball bulb dots.

## Do's and Don'ts

- **Do** keep the blacklight carpet pattern low-opacity (6–10%) behind solid dark cabinet panels so text contrast always exceeds WCAG AA.
- **Do** give every game its own custom generated cabinet image (`site/cabinets/<slug>.webp`), its sign AND per-game `--cab-accent` T-molding color.
- **Do** show play on every screen: characters large, something happening, bright enough to read at 380px. Crop to the action, without half-cut panels or text.
- **Do** keep CRT scanline overlays subtle and toggleable (never obscure pixel art or small game text) and disable flicker/pulse animations under `@media (prefers-reduced-motion: reduce)`.
- **Do** preserve `a.play` pointing directly to `/<slug>/` alongside Cabinet Mode (`/cabinet/<slug>/`; `/cabinet/?game=<slug>` keeps working) so direct links, bookmarks, and Playwright smoke checks keep working cleanly.
- **Don't** put white text on bright neon fills (`#00E5FF`, `#FFC83D`, `#FF2A85`); always use `#07060F` void ink on glowing neon buttons/badges.
- **Don't** waste mobile screen real estate on thick desktop cabinet side-pillars; collapse to the slim neon marquee bar below `768px`.
