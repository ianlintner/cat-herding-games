# Instruction-manual format

Each game lives in `site/manuals/<slug>/`:

```
manual.json      # content (schema below)
img/             # emulator screenshots (PNG) or native browser captures (WebP)
map/             # optional world/level map PNGs (non-roguelike games only)
art/             # cartoon illustrations (generated centrally from art_requests; do not create)
```

`manuals.json` lists `{ "slug": "..." }` entries in shelf order. An entry may
carry an optional `shelfNote` string (shown under its shelf cover), used to flag
archive-only booklets that have no playable game on the site.

The viewer (`site/manuals/index.html`) renders it as a flip-through, full-colour,
late-80s Nintendo-style instruction booklet (portrait pages ~ 5.5in x 7.5in).

## manual.json

```jsonc
{
  "slug": "cat-herding",
  "title": "Cat Herding",
  "subtitle": "Instruction Booklet",
  "publisher": "Lintner Lab Games",        // fictional retro publisher line
  "model": "LLG-CH-USA",                    // retro product code, made up
  "players": "1 Player",
  "genre": "Action",                         // shown on cover badge
  "theme": { "primary": "#d8282f", "secondary": "#1d4fa8", "accent": "#ffd23f", "paper": "#fbf4e2" },
  "cover": { "art": "cover", "tagline": "Short punchy box tagline!" },
  "roguelike": false,                        // true => no fixed map pages
  "browser": {                              // optional, web editions only; replaces cartridge boilerplate
    "intro": "A short welcome.",
    "tips": ["Controller requirements", "How to start", "How to pause or save"]
  },
  "pages": [ Page, ... ],                    // 12-20 pages, in reading order, after the cover
  "art_requests": [ ArtRequest, ... ]        // cartoon illustrations wanted (4-8)
}
```

### Page

```jsonc
{ "title": "Story", "banner": "primary" | "secondary" | "accent", "blocks": [ Block, ... ] }
```

A page must FIT on one small booklet page: roughly <= 130 words of text plus one
image, or one grid of <= 6 items with 1-2 sentences each. Split long sections across
pages ("Enemies (1/2)", "Enemies (2/2)"). Write like a real 1988 NES manual: warm,
punchy, second person, a bit of humour, exact and correct about controls and rules.

### Block kinds

| kind | fields | notes |
|---|---|---|
| `h` | `text` | sub-heading inside a page |
| `p` | `text` | paragraph. `**bold**` allowed |
| `list` | `items: [string]`, `ordered?: bool` | |
| `img` | `src`, `caption?`, `frame: "screenshot"|"map"|"sprite"` | path relative to the manual dir, e.g. `img/title.png` |
| `art` | `id`, `caption?`, `float?: "left"|"right"` | cartoon from `art_requests` (rendered from `art/<id>.webp`) |
| `controller` | `buttons: { dpad, a, b, start, select }` (strings), `note?` | draws an NES pad with callouts |
| `grid` | `items: [{ name, img?, art?, text }]`, `cols?: 2|3` | characters, enemies, items, cards |
| `table` | `head: [string]`, `rows: [[string]]` | scoring, stats |
| `callout` | `tone: "tip"|"warning"|"note"`, `title?`, `text` | |
| `spacer` | | |

### ArtRequest

```jsonc
{ "id": "cover", "subject": "what to draw: characters, action, setting, mood", "aspect": "portrait"|"square"|"landscape" }
```

`cover` (portrait) is required. Others: hero character, a villain/boss, a
funny scene, a mid-booklet splash. Describe subjects concretely and in-canon (names,
colours, species, outfits from the game's actual sprites/design docs). The style
("80s NES manual cartoon illustration") is added centrally.

### Rules

- Facts (controls, rules, scoring, items, enemies, level names) must come from the
  game's source code/docs, not guesses. Prefer code over stale docs.
- Screenshots must be real frames of the current ROM or browser build. The
  `browser` option keeps web screenshots at their original aspect ratio.
- No Nintendo trademarks/seals/logos. The viewer draws its own parody "Lab Seal".
- Last page: "Credits & Warranty" (parody 90-day limited warranty, credits from repo).
