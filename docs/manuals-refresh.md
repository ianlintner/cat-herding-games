# NES manuals refresh — verification table

Facts below were re-checked against the ROMs currently committed under `games/`;
`sha256sum` recorded, and frames were captured with jsnes from those exact ROM
files in the shared hub player's engine. "Screen" is the frame that proves it.
The review-fix round re-ran the same checks and added the previously missing
before/after viewport pairs.

| Manual | Corrected statement | Proof screen |
|---|---|---|
| Cat Herding | Title reads CAT HERDING, not CAT HEROES; tagline "A SUNNY LAKESIDE DAY"; controls "A JUMP B YARN"; goal is "REACH THE FLAG". | `site/manuals/cat-herding/img/title.png` (captured from `games/cat-herding/catherding.nes`) |
| Cat Herding | Six stages, not two: THE PARK, THE ALLEY, ROOFTOP RUN, LAKESIDE, FOUNDRY, MINE SHAFT. | `site/manuals/cat-herding/img/stage_intro.png` ("STAGE 1 THE PARK", "PRESS START TO SKIP"); stage names also printed verbatim in the ROM text bank |
| Cat Herding | START pauses/resumes play; SELECT toggles background music. Neither button was described correctly before. | Controls page, `after-ch-controls-phone.png` / `after-ch-controls-desktop.png` |
| Cat Herding | Yarn is cleared by enemy contact, stage entry and respawn, not only enemy hits. | Items callout (`after-ch-controls-phone.png` is the controls page; yarn callout is on Items & Pickups, booklet page 9) and `after-ch-finishing-desktop.png` (Stages 3-6) |
| Cat Herding | Contact costs 1 heart (not a life) while a heart remains; the last heart costs a life. Entering a stage and respawning restore 3 hearts. Losing a life before the stage's checkpoint restarts the stage from its beginning and keeps the score; after the checkpoint you resume there and the score rolls back to the points held at the checkpoint. | `after-ch-health-phone.png` and `after-ch-health-desktop.png`; source `state_plan` respawn paths: `state_play.asm` `state_play_init` (clears checkpoint) / `checkpoint_restart` (`cp_score` restore), `state_menus.asm` `state_dead_update` (STATE_PLAY vs STATE_CHECKPOINT), `state_play.asm` `@die_contact` |
| Cat Herding | The final flag shows one win card ("ALL 6 STAGES CLEAR" / "YOU WIN!"), not a Stage Complete card followed by another screen. | ROM text bank `catherding.nes`; `after-ch-finishing-desktop.png` |
| Cat Herding | Score carries through all six stages; BEST / NEW BEST are shown. | ROM text bank and "Finishing the Herd" page in `after-ch-finishing-desktop.png` |
| Cat Herding | Current HUD is lives + 3 hearts + 4-digit score + yarn 00/01; opening frame replaced. | `site/manuals/cat-herding/img/park_start.png` |
| PAWFALL | Title legend reads "START PAUSE" and "SELECT SOUND"; SELECT toggles sound; START pauses/resumes and returns to title from Game Over. | `site/manuals/pawfall/img/title.png`, `img/pause.png`, `img/game_over.png` |
| PAWFALL | HI is stored in cartridge SRAM: ROM flags6 is 0x03 (battery bit set), and the game writes/reloads HI there. The hub player re-loads a fresh ROM on every page and never restores that SRAM, so HI resets there. | `games/pawfall/pawfall.nes` header byte 6; `after-pf-getting-started-phone.png` |
| PAWFALL | SELECT switches the sound, and the label at the bottom right follows every press. Up to ROM `dd567eb` it got stuck at SOUND OFF; the manual said so until `ccf81f4` replaced that ROM. | jsnes with `ccf81f4`: four presses on the title and four in play, the label changes each time |
| PAWFALL | NEXT preview is 4×2, not 4×4. | `site/manuals/pawfall/img/early_play.png`; `after-pf-screen-guide-phone.png` |
| PAWFALL | A 1–3-line clear also triggers Celebrate when it raises the level or when the block before it cleared a row too. The cat reacts after the 18-frame flash, not during it. | `after-pf-clearing-desktop.png` |
| Colin's Quest | Shelf still flags it as an archive-only private patch project with no game on this site; the first authored page says the same. The shelf link now announces that status to screen readers via both `aria-label` and `aria-describedby`. | `after-shelf-colins-phone.png` / `after-shelf-colins-desktop.png`; browser accessible name changed from "Open the COLIN'S QUEST manual" to "Open the COLIN'S QUEST manual. Archive only — private patch project, no game on this site" |
| Shared styling | Tips-page bullets no longer overlap the floated dragon art (`display: flow-root` isolates the list from the float). | `site/manuals/assets/manual.css`, Guild & Greed tips page at 390 px |

## Six older, now-unreferenced captures

The earlier commit stopped using six captures made against pre-PR-21 ROMs:
Cat Herding `yarn_throw.png`, `park_treats.png`, `death_pit.png`,
`park_turkey.png`, and PAWFALL `line_clear.png`, `higher_level.png`. They
remain in the tree but are no longer shown on any page, so they cannot present
stale UI to readers. Current-ROM frames cover every screen the revised manual
asserts (title, stage intro, park start, early play, pause, game over). The
transient action frames (a yarn ball in flight, a sparkling clear, a level-up
banner) were not reproducible deterministically from the committed ROMs in this
environment, so no new captures were substituted for them; the surrounding
text is now backed by the current-ROM screens and ROM text/source facts instead.

## Already fixed elsewhere

PR #25 (`9b10692`) refreshed the 8bitspace and Guild & Greed manuals on `main`.
This card leaves those two manual.json files untouched. The shared CSS tweak
above is the extra finding from that work and is still needed on `main`.

## Cabinet links

A per-game link from `site/cabinet/` to `site/manuals/<slug>/` cannot be added
without editing `site/cabinet/`, which this card forbids; no cabinet files were
changed. The general `/manuals/` link is on the arcade floor (the hub's
landing page), not in the cabinet footer. Parent epic: add a per-game manual
link in `site/cabinet/index.html` / its generator.

## Verification

- `npm install --no-audit --no-fund` — exit 0
- `npm run build` — exit 0
- `npm run test` — 23 passed, 0 failed
- `npm run typecheck` — exit 0
- `npm run smoke` — 62 passed, 0 failed (manuals spec: 4 passed). An earlier run
  had 3 Shark City Showdown CSP inline-script failures from PR #26 (`af5919a`);
  they did not reproduce here, and `git diff --name-only af5919a..HEAD` contains
  no Shark City or CSP files.
- Before/after screenshots are in
  `/home/lane/lab/artifacts/cat-herding-games/gh-refresh-review-fixes/` for
  both viewports (390×844 phone and 1280×800 desktop): `before-*` is the
  reviewed head 15e1029, `after-*` is this fix round. Each pair was inspected
  with the image viewer, not merely asserted by layout tests.
- Round 2 re-generated `after-ch-health-*` and `after-ch-finishing-*` from the
  rebuilt `dist/` after the respawn/last-heart wording change and confirmed the
  rendered pages at both viewports (page 10 "Health, Lives & Hazards", spread
  17-18 "Stages 3-6" / "Finishing the Herd").
- Emulated phones only: not tested on a real phone.
