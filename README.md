# Cat Herding Games

One Azure Static Web App (https://games.cat-herding.net) serving a small cat-themed index plus eleven games, each under its own subpath:

| Path | Game repo |
|---|---|
| `/nyan-noodle/` | [ianlintner/nyan-noodle](https://github.com/ianlintner/nyan-noodle) |
| `/monster-league-arcade/` | [ianlintner/monster-league-arcade](https://github.com/ianlintner/monster-league-arcade) |
| `/space-tycoon/` | [ianlintner/space-tycoon](https://github.com/ianlintner/space-tycoon) |
| `/primordial-swamp/` | [ianlintner/PrimordialSwamp](https://github.com/ianlintner/PrimordialSwamp) |
| `/astrolog/` | [ianlintner/Astrolog](https://github.com/ianlintner/Astrolog) (static, no build) |
| `/cat-herding/` | NES homebrew, private repo `ianlintner/cat-herding`; ROM committed here and played with [jsnes](https://github.com/bfirsh/jsnes) |
| `/8bitspace/` | NES roguelike RPG, private repo `ianlintner/8bitspace`; ROM committed here, shared jsnes player |
| `/guild-and-greed/` | NES push-your-luck guild deckbuilder, private repo `ianlintner/guild-and-greed`; ROM committed here, shared jsnes player |
| `/shark-city-showdown/` | Godot beat-'em-up, private repo `ianlintner/fission-city-brawl`; prebuilt web export committed here |
| `/pawfall/` | PAWFALL, a clean-room NES falling-block game, private repo `ianlintner/nes-tetris-spike`; ROM committed here, shared jsnes player |
| `/void-relic/` | Gothic roguelike deckbuilder, public repo `AI-Data-Slate/void-relic@main` pinned to reviewed commit `269ca35` via `buildSha` |

The games remain in separate repositories — this hub is a build-and-deploy orchestrator, not a monorepo.

## Architecture

```
games.json  ──▶ scripts/build-all.ts ──▶ dist/<slug>/   (one bundle)
     │                                        │
     └──▶ scripts/generate-site.mjs ──▶ dist/index.html, dist/cabinet/<slug>/
                                              │
                         Azure SWA deploy ◀───┘  (app_location: dist)
```

`scripts/build-all.ts` shallow-clones each game's `ref` (default `main`) into `.build/<slug>`, runs its `install` and `build` commands, passes `--base=/<slug>/` to Vite so no game repo needs editing for subpath hosting, then copies the declared `output` directory into `dist/<slug>/`. It writes `dist/versions.json` with each game's commit SHA and build time. Any failure aborts immediately — no half-built site is ever deployed. The total bundle size is checked against the SWA Free 250 MiB app limit (currently ~109 MiB).

Every page has its own link preview (Open Graph and Twitter tags) with a 1200x630 picture from `site/share/`. `scripts/share-tags.mjs` writes them: the generator uses it for the front page and the cabinet pages, the builder adds it to each game's `index.html` unless the game brings its own.

`staticwebapp.config.json` supplies security headers, cache rules, a 404 page, and immutable caching for hashed assets. All game repos use real static files rather than history-based client routing, so no per-game SPA fallback rewrite is needed.

Only repositories owned by `ianlintner`, or third-party owners explicitly allowlisted in `scripts/third-party-policy.mjs` (`THIRD_PARTY_OWNERS`), may be built. That policy is enforced by the builder itself before any clone, fetch, install or build runs — not only by the manifest test gate, which standalone builds do not run. Every third-party game must pin the reviewed commit in `buildSha` (40-character SHA). The builder fetches the manifest `ref` only to find that commit and checks out `buildSha` itself, detached; the branch tip is never built. An ordinary push to an upstream branch therefore neither publishes unreviewed code nor breaks the arcade build: the builder checks out the same reviewed `buildSha` and the build succeeds with the same game. (The scheduled upstream check in `.github/workflows/deploy.yml` still compares the branch tip with the live `versions.json`, and this card must not edit `.github/`, so such a push triggers a redundant rebuild of the unchanged pin rather than a no-op tick; pin-aware detection is a follow-up in the workflow file.) To upgrade, review the upstream diff, change `buildSha` in the same PR, and rebuild. The builder also copies every third-party *source* repo's `LICENSE` into `dist/<slug>/LICENSE.txt` and fails if there is none, because builds and selective file copies drop it and the MIT notice must accompany the redistributed bundle; third-party `nes-rom`/`godot-prebuilt` entries (which commit their artifacts and never clone a source) are rejected by the trust policy, and `tests/void-relic.spec.ts` asserts the deployed notice is the upstream text.

Known follow-up (tracked here, not only in a test): `/void-relic/` sets `cacheRoutes: false` in `games.json` because this card forbids changes to `staticwebapp.config.json`. With every other `assets/*` JS/CSS exception route absent for that prefix, requests fall through to `/*.{png,jpg,...,webm}` in `staticwebapp.config.json` (which lists no `.js`/`.css`), then `navigationFallback.exclude` lists `*.js`, `*.css` and `*.json`, and Azure's platform default applies — which is a `cache-control: no-cache`-style revalidation, not the generic 24-hour header the other games get. Azure may also let the default `max-age` compose with `no-cache`, so browsers revalidate; either way Void Relic's content-hashed `assets/*.js` and `*.css` are not cached `immutable`. If your deployment confirms a shorter cache, it can only help (hashed names revalidate cheaply). A follow-up card that may edit the SWA config should add the two `/void-relic/assets/*` routes, remove `cacheRoutes: false`, and let `tests/swa-config.test.mjs` enforce the invariant again.

## Game kinds

`kind` in `games.json` selects how a game is built (default `vite`):

- `vite`: clone, `install`, `build` with `--base=/<slug>/`, copy `output`.
- `static`: clone, no install/build; copy only the paths in `include` (relative to `workdir`) to `dist/<slug>/`. Used by **astrolog** (`index.html`, `game.js`, `src/`). Its page loads `src/game.js` and ES modules by relative URL and has no root-absolute references, so it works under `/astrolog/` with no source changes.
- `nes-rom`: the ROM and its `PROVENANCE.json` are **committed in this repo**; the build never clones the source repo (private). The **shared player** lives at `games/_nes-player/` — one copy of `index.html`, `player.js` and `player.css` for every NES game. Each game supplies `playerConfig` (e.g. `games/cat-herding/player.json`) with its ROM filename, title, badge text, controls legend and credits; the build writes that as `config.js` into `dist/<slug>/` and copies the shared player, ROM, provenance and `node_modules/jsnes/dist/jsnes.min.js` (+ its Apache-2.0 licence) alongside it. The build fails if the ROM's sha256 or size differs from `PROVENANCE.json`, or if the config's `slug`/`rom` disagree with the manifest. Cards may set `label` (shown as a badge) and `private: true` (hides the Source link).

- `godot-prebuilt`: a Godot 4.7.2 single-threaded web export committed under `games/<slug>/web/` (the source repo is private and never cloned from CI). `games/<slug>/PROVENANCE.json` records the source commit and the size and sha256 of every exported file; the build and `npm test` fail if any file differs or is unlisted. What the hub adds to an export lives outside `web/`: `notices` in `games.json` names a directory of licence files shipped beside the game, and `pageAdapter` a script loaded before the start script (Gnome Rangers uses both). Used by **shark-city-showdown** (source `ianlintner/fission-city-brawl@8f05515`). To update: run `tools/export_web.sh` in the source repo at the new commit, replace `games/<slug>/web/`, set `ref` in `games.json` to that commit, run `node scripts/godot-provenance.mjs <slug> --source-commit <sha>` (it refuses when `ref` differs), refresh the preview pictures if the game looks different now (see "Adding a game"; `/<slug>/?preview=fight` is a frozen fight with no touch controls), and open a PR. The bundle is about 65 MiB. The engine (38 MiB) stays the same from one update to the next, the `.pck` (27 MiB) does not, so every update adds about that much to the git history: commit an export once, not after every try. The total dist must stay under the 250 MiB SWA limit. The smoke test boots the export, presses Enter through Title and Character Select into gameplay, and checks that holding D moves player 1 (it opts into the game's `window.__fcb` state hook via `window.__fcbTelemetry`). `tests/shark-city.spec.ts` goes further: the game's own test player fights the last wave of each stage, a click chooses the way after Stage 1, and both ways must end with the victory screen. It also loads a save written by an older build and checks what the new build writes back. `SHARK_CITY_FULL=1 npm run smoke -- shark-city` plays each way in one go, from the title screen to the end (about five minutes each); do that for every new export.

Because the export is an opaque binary, `/shark-city-showdown/*` gets its own route-scoped Content-Security-Policy in `staticwebapp.config.json`: no `unsafe-eval` and no `unsafe-inline` scripts, only `wasm-unsafe-eval` and files from this site. Godot writes its start script into the page, with the sizes of the exported files in it, so that script changes with every export. The builder therefore moves it into a file of its own when it copies the export into `dist/` (`scripts/page-scripts.mjs`, which reads the page with an HTML parser, as a browser does): `inline-<hash of its content>.js`, loaded at the same place, after `index.js`. The committed files stay exactly what Godot exported, and a new export needs no change to the policy. Only the start script that somebody has checked moves: `startScript` in `games.json` is its fingerprint, taken without the line in which Godot writes its settings and the file sizes. An export with another start script fails `npm test` and the build, which print the new fingerprint: check that the script does the same from a file, then record it. Anything else that runs from inside the page stops the build too, and `npm test` and the smoke test check the result. (The sha256 that `staticwebapp.config.json` still lists for this route belongs to an older export and can go the next time that file changes.) `scripts/serve.ts` applies the same route headers locally, so the smoke test runs the game under production's policy.

## Touch controls (phones and tablets)

On a touch screen, Cabinet Mode (`/cabinet/<slug>/`, and the older `/cabinet/?game=<slug>`) drops the cabinet art and gives the game a large screen plus an on-screen arcade controller (`site/cabinet/pad.js`). Portrait puts the controller under the screen; landscape puts the stick on the left and the buttons on the right. The 🎮 button hides or shows it, and the choice is remembered. `?pad=1` / `?pad=0` forces it on or off for testing on a desktop.

The controller sends real `KeyboardEvent`s (with `code`, `key` and `keyCode`) into the same-origin game iframe, so games need no changes. Each game picks its layout with an optional `controls` entry in `games.json`:

- `nes-rom` games get the NES preset by default: stick → arrows, B → `KeyZ`, A → `KeyX`, Select → `ShiftRight`, Start → `Enter`.
- A custom layout lists `stick` (`up`/`down`/`left`/`right` → `KeyboardEvent.code`), up to four `buttons` and any `meta` pills, each `{ "label", "code" }`. No game needs one at the moment: Monster League has its own touch controls, and a second controller under them left no room for the game.
- No `controls` means a tap-driven game: the screen fills the page and no controller is shown.

The direct NES player page (`/<slug>/`) also scales to fill a phone screen and uses thumb-sized buttons. `tests/mobile-pad.spec.ts` checks the layouts on a Pixel 7 in both orientations and checks that the buttons reach the game.

## Adding or updating an NES ROM

The ROMs are build artifacts of private source repos (`ianlintner/cat-herding` → `catherding.nes`, `ianlintner/8bitspace` → `8bitspace.nes`, `ianlintner/guild-and-greed` → `guild-and-greed.nes`, `ianlintner/nes-tetris-spike` → `pawfall.nes`). To publish a new build:

1. Build it in the source repo and note the commit (`git rev-parse HEAD`).
2. Replace the committed ROM under `games/<slug>/`.
3. Update `games/<slug>/PROVENANCE.json` in the same commit: `sourceCommit`, `sha256` (`sha256sum <rom>`), `bytes`, `buildDate`. Keep `publicationApproval` naming the owner decision; add `buildNote` if the artifact is not from current `main`.
4. If the player text or controls changed, edit `games/<slug>/player.json` (never the shared player just for one game).
5. Open a PR (IkitClaw App) and let CI run. `npm test` and the build both verify the ROM/provenance agreement, and the smoke test checks that the ROM fetches with HTTP 200 and the canvas is non-blank after about 3 s of emulation. The per-game `romBytes` expectation comes from `PROVENANCE.json`, so a size change needs no test edit.

Never clone the private repo from CI. The shared player (`games/_nes-player/`) supports keyboard (arrows, Z/X, Enter, Shift), Gamepad API, on-screen touch buttons, integer nearest-neighbour scaling, click-to-start Web Audio and pausing when the tab is hidden. Both games use jsnes 3.0.0 with its Apache-2.0 licence included in each bundle.

Each ROM's source commit, hash and build note are in `games/<slug>/PROVENANCE.json`.

## Adding a game

1. Add one entry to `games.json` with `slug`, `title`, `repo`, `ref`, `workdir`, `install`, `build`, `output`, `thumbnail`, `blurb`, `status` and `tags`, and for its place on the arcade floor `genre`, `filters` (one or more of NES, Action, Strategy, Cozy) and `summary` (one line, at most 64 characters). Optionally set `env` (public build-time values), `submodules`, `baseEnv`, `smokePath` and, for third-party repos, `buildSha` (required; see the trust policy above). Set `cacheRoutes: false` only when a config change is explicitly out of scope and record the follow-up in this README. Set `compact: true` for a page-style game whose own layout needs the cabinet to inject its opt-in short-frame stylesheet (title and combat sizing on touch frames shorter than the desktop cabinet, e.g. `void-relic`). If a game needs extra rules inside the cabinet that cannot live in the game's upstream source, set `cabinetCss` to a reviewed `patches/<slug>-cabinet.css` file; the builder copies it into `dist/<slug>/` and links it from the game's `index.html`. Its selectors must be gated on the cabinet's `data-chg-compact` marker (or a short frame) and use `!important`, since the cabinet appends its own compact style after the game's stylesheets.
2. Run `npm run build` — the index page is regenerated from the manifest automatically.
3. Make its pictures. `python3 scripts/preview-media.py --help` (needs Pillow and `ffmpeg`) cuts them to the right size and folder, and `npm test` checks sizes and weights:
   - Record real play as single frames, 30 a second, and pick a moment that shows what the game is about. Crop to the action. `still` writes the preview `site/thumbnails/<slug>.webp`, `clip` the 3 to 6 second loop `site/clips/<slug>.webm` that plays on hover. `--lift 1.2` brightens a dark game a little.
   - An original cabinet illustration at `site/cabinets/<slug>.webp` (420x752 or 840x1504) with a dark, empty screen, and its marquee as a flat sign with the name on one line: `sign` writes `site/signs/<slug>.webp` (1040x200).
   - `share` draws all link previews from these files. It needs the Orbitron TTF from Google Fonts.

   Previews and clips are recorded play. Cabinets, signs and the emblem are illustrations made with an image model after the games' own art. The bundled font in `site/fonts/` is Orbitron, SIL Open Font License.
4. Add a short manual under `site/manuals/<slug>/` registered in `site/manuals/manuals.json`. Keep every game's accent color and CRT rect unique in `scripts/generate-site.mjs` (measure the rect against that cabinet's own artwork, never copy another cabinet's), and register the game's aspect in `site/cabinet/cabinet.js` if it is not a tall page-style game.
5. Commit and let CI build and smoke-test. For tap-driven games with no `controls` entry, check the cabinet at desktop and phone sizes; the `tests/void-relic.spec.ts` suite is the pattern: play a card with real touch input on a phone context, assert the card is consumed, reload and resume with Continue, and that the deployed bundle carries the upstream `LICENSE` notice. Storage-key namespacing is asserted with that game's own key prefix (the suite hard-codes `void-relic.save.v1`), so a new game needs its own literal in its own test; copying the pattern alone does not assert anything.

## Deploy triggers

`.github/workflows/deploy.yml`:

- **Pull requests**: build all games, serve `dist/` locally, run the Playwright smoke test (index, every card link, every game's canvas, asset requests and console errors). No deploy.
- **Push to `main`** / **workflow_dispatch**: build, smoke-test, upload the tested `dist/` as an artifact, deploy that exact artifact with the SHA-pinned `Azure/static-web-apps-deploy@v1` (`app_location: dist`, `skip_app_build: true`), then smoke-test the live URL.
- **Every 30 minutes**: compare each game's SHA at its manifest `ref` against the live `versions.json`; exit early when nothing changed, otherwise build/deploy/smoke as above.

Unit tests (`npm test`) and typecheck run on every workflow trigger before the build. Deploy runs share a non-cancelling concurrency group so a scheduled tick or PR push can never kill an in-flight SWA upload or live smoke test; PR runs may cancel superseded PR pushes. Third-party actions are pinned to commit SHAs.

The legacy hosts are served by two tiny redirect SWAs, both deployed from the same `redirects/` folder (identical host map): `cat-herding-redirects` (`dinosaur.cat-herding.net` → `/primordial-swamp/`, `space-tycoon.cat-herding.net` → `/space-tycoon/`; secret `AZURE_SWA_REDIRECTS_TOKEN`) and `cat-herding-redirects-2` (RG `nekoc`, `ashy-moss-03f23a610.6.azurestaticapps.net`; `astrolog.cat-herding.net` → `/astrolog/`; secret `AZURE_SWA_REDIRECTS_2_TOKEN`). Two SWAs are needed because Free SWAs allow only two custom domains each. `staticwebapp.config.json` in `redirects/` falls back all deep paths to `/index.html` so path-preserving JS runs on any legacy URL. The job warns and skips any SWA whose secret is absent. The 30-minute upstream-change check skips `nes-rom` games (committed ROM, private source).

> **Scheduled-workflow risk:** GitHub disables scheduled workflows after 60 days of repository inactivity. Pushes (including game-version rebuilds) and manual dispatches reset that clock. If the repo goes quiet for two months, re-enable the schedule in Actions settings or run a manual dispatch.

## Known upstream subpath blockers

One game still builds under `/<slug>/` but requests some assets at root-absolute paths from its own source. The hub deliberately does **not** patch game source; this is tracked for a follow-up card in that repo and encoded as allowed-missing prefixes in `games.json` so the smoke test still catches any *new* breakage:

- **primordial-swamp**: 42 game assets live in repo-root `assets/`, which Vite does not copy (only `public/` is copied), and runtime URLs are root-absolute. Required fix: move `assets/` into `public/assets/` (or set `publicDir: 'assets'`), and load them relative to `import.meta.env.BASE_URL`.

Until that fix lands, the game's JS bundle and canvas render correctly, but some sprites/audio/images fall back or stay blank.

## Local commands

```sh
npm ci
npm run build                      # builds all games into dist/
npm run serve                      # serves dist/ on 127.0.0.1:4173
npm run generate:site              # rewrites the front page and the cabinet pages from games.json
npm test                           # unit tests: manifest, generated pages, pictures
npm run smoke                      # Playwright smoke (needs a server or SMOKE_BASE_URL)
SMOKE_BASE_URL=https://games.cat-herding.net npm run smoke
npm run audit                      # whole-site audit of the live site (66 cases)
npm run audit -- --base http://127.0.0.1:4173   # same audit against a local build
```

`npm run audit` visits every game in `games.json`, direct and in its cabinet, at
1366x768 plus emulated phone portrait/landscape. It records console errors,
failed requests, load time, download bytes, sideways scroll, whether the first
start control is inside the window, the share of the window covered by the game
screen, and before/after screenshots. Output goes to a fresh timestamped
directory inside the gitignored `.audit/`: `audit-report.json` (incl. per-game
byte budgets) and a self-contained `contact-sheet.html` with every screenshot
embedded. It exits 1 on console errors, failed/HTTP-error requests, sideways
scroll (before or after starting, in the page or the cabinet frame), an
unreachable or obstructed start control, a start that does not reach the
game's declared end state, or a response body that does not finish reading
(an incomplete byte count). "Started" means the game's own state says so, not
just that a control was clicked: Shark City must reach `__fcb.mode === 'play'`,
each NES game `__nesPlayer.state === 'running'`, Monster League a play state
of `__mlf.mode`, and Space Tycoon `GameHUDScene` via its QA façade on
`?debug=1` (its canvas menu re-lays out per viewport, so the audit presses
the `__sft.list()` New Game / Launch widgets at their own mapped positions;
the cabinet embed auto-launches past the title menu, so only the remaining
presses run there); the DOM-only games must dismiss their start control while
the screen stays visible. Byte budgets are informational in the report and do not
change the exit code. Bytes are decoded `response.body()` bytes for every response;
when Chromium has already evicted a body, that response is counted from its
declared `Content-Length` (transfer size, not decoded) and the case lists the
fallback in `encodedFallbackBytes`, so the report never presents a mixed sum as
purely decoded. URLs in artifacts have userinfo and their whole
query/fragment redacted, including non-http and scheme-relative URLs, and the
audit refuses output paths through symlinks and writes every artifact with
`O_EXCL`. A host network-route reset (`net::ERR_NETWORK_CHANGED`) during the
initial page load reloads the page once and is recorded as `navigationRetry`;
every other failure is recorded as-is. Phones are emulated in Chromium, not real devices. The audit is not
in CI.
