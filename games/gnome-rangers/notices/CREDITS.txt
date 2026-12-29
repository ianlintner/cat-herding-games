# Credits

Licence terms are in [`LICENSE-ASSETS.md`](LICENSE-ASSETS.md) (CC-BY-4.0 unless listed here).

## Generated assets

| Asset | Source | Notes |
| --- | --- | --- |
| `characters/gnome_ranger/` | Meshy (text-to-3d `meshy-7.1`, PBR refine, auto-rig, animation library) | Prompt in `manifest.yaml`. |
| `characters/grukk_orc_brute/` | Meshy (same pipeline) | Prompt in `manifest.yaml`. |
| `characters/cat_mount/` | Meshy (text-to-3d `meshy-7.1`, PBR refine; mesh + barding in one) rigged and animated headlessly in Blender by `tools/blender/rig_cat.py` | Meshy cannot rig quadrupeds. Source mesh in `source/`. No third-party rigged-cat fallback was used. |
| `props/trunk_giant_a`, `trunk_giant_b`, `root_arch`, `fallen_log`, `fern_cluster`, `mushroom_ring`, `rock_mossy` | Meshy (text-to-3d `meshy-7.1`, PBR refine; static, no rig) | Rootfall Hollow props (card 8). Prompts in `manifest.yaml`. |

Meshy output is used under the terms of the Meshy plan that generated it. Every paid task is
recorded in [`meshy-ledger.jsonl`](meshy-ledger.jsonl); clip substitutions are noted per clip in
[`manifest.yaml`](manifest.yaml).

## Third-party

All CC0 (public domain dedication), downloaded at 1K from [Poly Haven](https://polyhaven.com):

| Asset | Author | Used for |
| --- | --- | --- |
| [`forrest_ground_01`](https://polyhaven.com/a/forrest_ground_01) | Rob Tuytel | Rootfall Hollow terrain (`assets/textures/forrest_ground_01/`) |
| [`leaves_forest_ground`](https://polyhaven.com/a/leaves_forest_ground) | Dario Barresi (processing), Dimitrios Savva (photography) | Leaf-litter blended along the path by the forest-floor shader (`assets/textures/leaves_forest_ground/`) |

## Generated audio

All files below are original work synthesised locally by the checked-in stdlib scripts
(deterministic seeds, no downloads, no paid generation) and licensed CC-BY-4.0.

| Asset | Source | Notes |
| --- | --- | --- |
| `audio/forest_ambient_loop.wav` | `tools/audio/make_ambient_loop.py` | Filtered noise, CC-BY-4.0; placeholder for a CC0 recording. |
| `audio/boss_loop.wav` | `tools/audio/make_boss_music.py` (seed 604) | Grukk's boss theme: D Phrygian bass ostinato, war drums, iron clanks and a detuned lead, 60 s seamless loop, CC-BY-4.0. |
| `audio/skarn_loop.wav` | `tools/audio/make_skarn_music.py` (seed 605) | Skarn's boss theme: E Aeolian galloping ostinato and horn calls, 60 s seamless loop, CC-BY-4.0. |
| `audio/sfx/swing.wav` | `tools/audio/make_sfx.py` (seed 11) | Swept band-limited noise + tone. |
| `audio/sfx/flesh_hit.wav` | `tools/audio/make_sfx.py` (seed 12) | Low thud + crack transient. |
| `audio/sfx/armour_hit.wav` | `tools/audio/make_sfx.py` (seed 13) | Inharmonic ring + metallic transient. |
| `audio/sfx/arrow_loose.wav` | `tools/audio/make_sfx.py` (seed 14) | Noise snap + short twang. |
| `audio/sfx/arrow_impact.wav` | `tools/audio/make_sfx.py` (seed 15) | Sharp click + body thud. |
| `audio/sfx/whistle.wav` | `tools/audio/make_sfx.py` (seed 16) | Gliding sine call for the cat. |
| `audio/sfx/pounce.wav` | `tools/audio/make_sfx.py` (seed 17) | Noise rush + low growl. |
| `audio/sfx/grukk_roar.wav` | `tools/audio/make_sfx.py` (seed 18) | Detuned saw + noise, soft-clipped. |
| `audio/sfx/grukk_slam.wav` | `tools/audio/make_sfx.py` (seed 19) | Sub-bass boom + rumble. |
| `audio/sfx/ui_confirm.wav` | `tools/audio/make_sfx.py` (seed 20) | Two-tone rising blip. |
| `audio/sfx/ui_back.wav` | `tools/audio/make_sfx.py` (seed 21) | Descending blip. |
| `audio/sfx/mount_settle.wav` | `tools/audio/make_sfx.py` (seed 22) | Leather thump/creak + two buckle clinks, played on `mount_mounted`. |
| `audio/sfx/checkpoint_chime.wav` | `tools/audio/make_sfx.py` (seed 23) | Soft ascending C5-E5-G5 chime, played on `checkpoint_rested`. |
| `audio/sfx/flask_sip.wav` | `tools/audio/make_sfx.py` (seed 24) | Cork pop + three rising gulps, played on `flask_used`. |

Regenerate with `python3 tools/audio/make_sfx.py` (stdlib only, deterministic). SHA-256 of the
newest cues: `mount_settle.wav` `3ffb5b1df217eb510eb86e79bb0e0be4c003b48cde9cf35d0ebd7680ec99e5e0`,
`checkpoint_chime.wav` `dc468d8944b2bf4df7cff41d2e183f3716943b927d0f2bfc283f11bcd66c1d70`,
`flask_sip.wav` `ec30a445eadf34a2bbce353f92b3fd52a918b2ef9df423c840e0b5f42cd0dc52`.

