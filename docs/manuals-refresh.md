# NES manuals refresh — verification table

Facts below were re-checked against the ROMs currently committed under `games/`;
`sha256sum` recorded, and frames were captured with jsnes from those exact ROM
files in the shared hub player's engine. "Screen" is the frame that proves it.
The review-fix round re-ran the same checks and added the previously missing
before/after viewport pairs.

| Manual | Corrected statement | Proof screen |
|---|---|---|
| Cat Herding | Title reads CAT HERDING, not CAT HEROES; tagline "A SUNNY LAKESIDE DAY"; controls "A JUMP  B POUNCE-YARN" (up to ROM `9887e96` "A JUMP   B YARN"); goal is "REACH THE FLAG". | `site/manuals/cat-herding/img/title.png` (captured from `games/cat-herding/catherding.nes`) |
| Cat Herding | Six stages, not two: THE PARK, THE ALLEY, ROOFTOP RUN, LAKESIDE, FOUNDRY, MINE SHAFT. | `site/manuals/cat-herding/img/stage_intro.png` ("STAGE 1 THE PARK", "PRESS START TO SKIP"); stage names also printed verbatim in the ROM text bank |
| Cat Herding | START pauses/resumes play; SELECT toggles background music. Neither button was described correctly before. | Controls page, `after-ch-controls-phone.png` / `after-ch-controls-desktop.png` |
| Cat Herding | Yarn is cleared by enemy contact, stage entry and respawn, not only enemy hits. | Items callout (`after-ch-controls-phone.png` is the controls page; yarn callout is on Items & Pickups, booklet page 9) and `after-ch-finishing-desktop.png` (Stages 3-6) |
| Cat Herding | Contact costs 1 heart (not a life) while a heart remains; the last heart costs a life. Entering a stage and respawning restore 3 hearts. Losing a life before the stage's checkpoint restarts the stage from its beginning and keeps the score; after the checkpoint you resume there and the score rolls back to the points held at the checkpoint. | `after-ch-health-phone.png` and `after-ch-health-desktop.png`; source `state_plan` respawn paths: `state_play.asm` `state_play_init` (clears checkpoint) / `checkpoint_restart` (`cp_score` restore), `state_menus.asm` `state_dead_update` (STATE_PLAY vs STATE_CHECKPOINT), `state_play.asm` `@die_contact` |
| Cat Herding | The final flag shows one win card ("ALL 6 STAGES CLEAR" / "YOU WIN!"), not a Stage Complete card followed by another screen. | ROM text bank `catherding.nes`; `after-ch-finishing-desktop.png` |
| Cat Herding | Score carries through all six stages; BEST / NEW BEST are shown. | ROM text bank and "Finishing the Herd" page in `after-ch-finishing-desktop.png` |
| Cat Herding | Current HUD is lives + 3 hearts + 4-digit score + yarn 00/01; opening frame replaced. | `site/manuals/cat-herding/img/park_start.png` |
| Cat Herding | B pounces without yarn and throws with it; DOWN+B pounces even with yarn. The lunge lasts 12 frames at 3.25 pixels each, more than twice the running speed, and knocks out the first critter it touches: no heart lost, +10 points. Once per jump; the next one 24 frames after the last began. | `site/manuals/cat-herding/img/pounce.png`; run on `2ce0188`: the rat goes at frame 6, score 0 to 10, 3 hearts; with yarn in hand DOWN+B moves the cat and no ball flies. Source `state_play.asm` `b_action_decide`, `combat.asm` `@hh_pounce_kill` |
| Cat Herding | After the lunge the cat slides on: 42 pixels of lunge, 80 in all. A running jump carries 52 pixels, with a pounce at its top 91. | Measured on `2ce0188` with the emulator |
| Cat Herding | Only fish and pounces score. A stomp and a ball of yarn score nothing. | `score_add` is called in two places only: the fish pickup and the pounce |
| Cat Herding | A stomp gives a small hop (9 pixels with A held, 2 without), not one "halfway back into the air". | Measured on `2ce0188`; a full jump is 38 pixels |
| Cat Herding | Stacked ledges are 32 pixels apart. A tap on A lifts 14, so the old tip to use short hops between ledges could not work. | Measured on `2ce0188`; ledge rows in `tools/gen_level.py` |
| Cat Herding | The turkey hops 8 pixels and never leaves its spot, so nobody can "dash under" it. The goose always flies to the right. The raccoon stops at walls and drops, not at tree trunks. | `behaviors.asm` `jump_tbl`, `behavior_flyer`, `step_right_safe` |
| Cat Herding | Every stage has one wall that no jump clears, with ledges just before it. The manual never said so. | The stage maps; `docs/ch_stages_pacing_slice_1.md` and the stage generators in the source repository |
| Cat Herding | The lake bridge is white, not blue, and the alley has window sills and door lintels, not blue awnings. Its only ball of yarn lies in the middle. | `site/manuals/cat-herding/map/stage1_park.png`, `stage2_alley.png` |
| Cat Herding | In the game the cat runs upright. It is golden orange with a white face and belly, and white and gold while it holds yarn; the old text said "brown, orange, and cream" and "black, white, and gold". The drawing of the cat walks on four paws, so the page now says so and shows both coats as the game draws them. | `site/manuals/cat-herding/img/two_coats.png`, from ROM `2ce0188` |
| Cat Herding | Stages 3 to 6 have pages of their own with maps, instead of a list of their names. Critters per stage: 10, 9, 5, 11, 20, 19. Fish: 32, 29, 17, 12, 9, 8. | `site/manuals/cat-herding/map/`; the spawn tables of the six stages |
| Cat Herding | BEST is kept on the cartridge's battery (header flags6 is 0x43). The hub player loads a fresh cartridge on every page, so here it lasts until the page is reloaded. | `games/cat-herding/catherding.nes` header byte 6 |
| PAWFALL | Title legend reads "START PAUSE" and "SELECT SOUND"; SELECT toggles sound; START pauses/resumes and returns to title from Game Over. | `site/manuals/pawfall/img/title.png`, `img/pause.png`, `img/game_over.png` |
| PAWFALL | HI is stored in cartridge SRAM: ROM flags6 is 0x03 (battery bit set), and the game writes/reloads HI there. The hub player re-loads a fresh ROM on every page and never restores that SRAM, so HI resets there. | `games/pawfall/pawfall.nes` header byte 6; `after-pf-getting-started-phone.png` |
| PAWFALL | SELECT switches the sound, and the label at the bottom right follows every press. Up to ROM `dd567eb` it got stuck at SOUND OFF; the manual said so until `ccf81f4` replaced that ROM. | jsnes with `ccf81f4`: four presses on the title and four in play, the label changes each time |
| PAWFALL | NEXT preview is 4×2, not 4×4. | `site/manuals/pawfall/img/early_play.png`; `after-pf-screen-guide-phone.png` |
| PAWFALL | A 1–3-line clear also triggers Celebrate when it raises the level or when the block before it cleared a row too. The cat reacts after the 18-frame flash, not during it. | `after-pf-clearing-desktop.png` |
| Colin's Quest | Shelf still flags it as an archive-only private patch project with no game on this site; the first authored page says the same. The shelf link now announces that status to screen readers via both `aria-label` and `aria-describedby`. | `after-shelf-colins-phone.png` / `after-shelf-colins-desktop.png`; browser accessible name changed from "Open the COLIN'S QUEST manual" to "Open the COLIN'S QUEST manual. Archive only — private patch project, no game on this site" |
| Shared styling | Tips-page bullets no longer overlap the floated dragon art (`display: flow-root` isolates the list from the float). | `site/manuals/assets/manual.css`, Guild & Greed tips page at 390 px |

## Pictures of the Cat Herding manual

All of them come from ROM `2ce0188`, run in the emulator the site ships
(jsnes 3.0.0) and saved frame by frame, so moments like a pounce or a ball of
yarn in flight are exact. The stage card did not change by a single pixel. The
six maps are put together from the running game: the bare stage first, then
fish, yarn and turkeys, each from a frame that shows it whole. They show the
first half of a stage above the second, because one long strip shrank to a
fifth of its size on the page.

Five captures of an older ROM that no page showed any more are gone:
`death_pit.png`, `park_dog.png`, `park_raccoon.png`, `park_treats.png`,
`park_turkey.png`. PAWFALL's `line_clear.png` and `higher_level.png` are still
in the tree and still not shown on any page.

## Station and sound update (29 December 2026)

- **8bitspace** `519b059`: start with a blank save and press Start. The opening message says to leave by the bottom airlock and return to the Bounty Board. The board repeats that hint before the first launch. The medic offers one service, PATCH UP (15 CR at the station). The station, shop and Med Bay pictures are fresh controller captures from this cartridge in jsnes 3.0.0, enlarged 2× without smoothing. The medic refuses a pilot already at full HP and AP.
- **Guild & Greed** `e8afe04`: Select in camp or the guild hall cuts the playing notes. Press it again to restart the current song. The cabinet's Mute button is independent. Both the booklet and controller legend describe the cartridge control.
- `tests/manuals.test.mjs` checks the station labels against the shipped bytes and rejects the old four-choice and stuck-note instructions. The SHA-256 of each cartridge is in its `games/<slug>/PROVENANCE.json`.

The six changed Guild & Greed screens (expedition, info bar, dragon warning, peek,
rest and guild hall) come from controller play on `e8afe04` in jsnes 3.0.0,
enlarged 2× without smoothing. The twelve portraits and the title, rules, dragon
attack and victory pictures still match. The cabinet thumbnail, share image and
preview clip use the new cartridge too, cropped to keep the dragon and padlocks
in view.

## Earlier update

PR #25 (`9b10692`) refreshed the 8bitspace and Guild & Greed manuals on `main`.
The subsequent Cat Herding and PAWFALL pass changed shared CSS but left those two booklets untouched.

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
