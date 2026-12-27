# NES manuals refresh — verification table

Facts below were re-checked against the ROMs currently committed under `games/`,
`sha256sum` recorded, and frames were captured with jsnes from those exact ROM
files in the shared hub player's engine. "Screen" is the frame that proves it.

| Manual | Corrected statement | Proof screen |
|---|---|---|
| Cat Herding | Title reads CAT HERDING, not CAT HEROES; tagline "A SUNNY LAKESIDE DAY"; controls "A JUMP B YARN"; goal is "REACH THE FLAG". | `site/manuals/cat-herding/img/title.png` (captured from `games/cat-herding/catherding.nes`) |
| Cat Herding | Six stages, not two: THE PARK, THE ALLEY, ROOFTOP RUN, LAKESIDE, FOUNDRY, MINE SHAFT. | `site/manuals/cat-herding/img/stage_intro.png` ("STAGE 1 THE PARK", "PRESS START TO SKIP"); names also printed verbatim in the ROM's text bank |
| Cat Herding | Score carries through all six stages; the win card reads "ALL 6 STAGES CLEAR" / "YOU WIN!"; BEST / NEW BEST are shown. | ROM text bank and the new "Finishing the Herd" page |
| Cat Herding | Current HUD is lives + 3 hearts + 4-digit score + yarn 00/01; opening frame replaced. | `site/manuals/cat-herding/img/park_start.png` |
| PAWFALL | Title legend reads "START PAUSE" and "SELECT SOUND"; SELECT toggles sound. | `site/manuals/pawfall/img/title.png` |
| PAWFALL | PAUSE appears in the status panel when START is pressed during play; START resumes. | `site/manuals/pawfall/img/pause.png` |
| PAWFALL | Top-out shows GAME OVER; START from there returns to the title screen (no separate on-screen return prompt). | `site/manuals/pawfall/img/game_over.png` and title frame after START |
| PAWFALL | Header has no battery flag (byte 6 = 0x00), so HI is not described as battery-saved. | ROM header of `games/pawfall/pawfall.nes` |
| Colin's Quest | Shelf now flags it as an archive-only private patch project with no game on this site; cover page says the same. | Shelf card note and first page of `site/manuals/colins-quest/manual.json` |
| Shared styling | Tips-page bullets no longer overlap the floated dragon art (`display: flow-root` isolates the list from the float). | `site/manuals/assets/manual.css`, Guild & Greed tips page at 390 px |

## Already fixed elsewhere

PR #25 (`9b10692`) refreshed the 8bitspace and Guild & Greed manuals on `main`.
This card leaves those two manual.json files untouched. The shared CSS tweak
above is the extra finding from that work and is still needed on `main`.

## Cabinet links

A per-game link from `site/cabinet/` to `site/manuals/<slug>/` cannot be added
without editing `site/cabinet/`, which this card forbids. A general
`/manuals/` link already exists in the cabinet footer. Parent epic: add a
per-game manual link in `site/cabinet/index.html` / its generator.

## Verification

- `npm install --no-audit --no-fund` — exit 0
- `npm run build` — exit 0
- `npm run test` — 22 passed, 0 failed
- `npm run typecheck` — exit 0
- `npm run smoke` — 58 passed, 3 failed; all 3 are pre-existing Shark City Showdown
  CSP inline-script errors from PR #26 (`af5919a`). The manuals spec passes.
  `git diff --name-only af5919a..HEAD` contains no Shark City or CSP files.
- Manual pages were visually checked at 390x844 and 1280x800; screenshots were
  inspected with the image viewer, not just asserted by layout tests.
- Emulated phones only: not tested on a real phone.
