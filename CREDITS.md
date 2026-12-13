# Sound credits — Vilma

All sound effects in `sounds/` are real recordings (not synthesized). They were trimmed, normalized and converted to mono for the game; no other edits beyond that.

## Mixkit (https://mixkit.co — free royalty-free assets)
Source files downloaded from mixkit.co/active_storage/sfx/<id>/<id>.wav:

| Sound | File | Source title |
|---|---|---|
| jump | sounds/jump.* | player jumping in a video game (2043) |
| interact | sounds/interact.* | crystal chime (3108) |
| car-honk | sounds/car-honk.* | small car horn (717) |
| birds-ambient | sounds/birds-ambient.* | little birds singing in the trees (17) |
| win | sounds/win.* | fantasy game success notification (270) |

## Wikimedia Commons — CC BY 3.0 / public domain (attribution required where noted)
| Sound | File | Source title |
|---|---|---|
| steps | sounds/steps.* | "En-us-footsteps" by Neskaya — CC BY-SA 3.0 — https://commons.wikimedia.org/wiki/File:En-us-footsteps.ogg |
| cat | sounds/cat.* | "Meow" by Dcrosby (original uploader) — CC BY-SA 3.0 — https://commons.wikimedia.org/wiki/File:Meow.ogg |
| door | sounds/door.* | "En-us-hinge" by Sylvanmoon — CC BY-SA 4.0 — https://commons.wikimedia.org/wiki/File:En-us-hinge.ogg |
| car-engine | sounds/car-engine.* | "Open Corsa E model 2014 engine startup sound" by MKFI — public domain — https://commons.wikimedia.org/wiki/File:Open_Corsa_E_model_2014_engine_startup_sound.ogg |
| bee | sounds/bee.* | "Bee sounds near Cologne, Germany" by reinsamba (freesound.org/people/reinsamba/) — CC BY 3.0 — https://commons.wikimedia.org/wiki/File:Bee_sounds_near_Cologne%2C_Germany_-_reinsamba.wav |
| apple-nom | sounds/apple-nom.* | "Crunch (Gravity Sound)" by Gravity Sound — CC BY 4.0 — https://commons.wikimedia.org/wiki/File:Crunch_(Gravity_Sound).wav |
| chicken | sounds/chicken.* | "Chickens demanding food" by alys — public domain (PDSounds) — https://commons.wikimedia.org/wiki/File:Chickens_demanding_food.ogg |
| chicken-crazy | sounds/chicken-crazy.* | "En-au-cluck" by Commander Keane — CC BY-SA 4.0 — https://commons.wikimedia.org/wiki/File:En-au-cluck.ogg |
| press | sounds/press.* | "En-us-drop kick" by Paul2520 — CC0 — https://commons.wikimedia.org/wiki/File:En-us-drop_kick.ogg |
| fence-break | sounds/fence-break.* | "Splinter of wood falls on ground" by stephan — public domain (PDSounds) — https://commons.wikimedia.org/wiki/File:Splinter_of_wood_falls_on_ground.ogg |

## Changelog
- v0.23: apple-nom, chicken and chicken-crazy replaced with new Wikimedia Commons recordings (better quality); press added for the action button click. bee unchanged.
- v0.25: press replaced with "En-us-kick" by Dvortygirl (CC BY-SA 3.0) — short kick sound for the action button; chicken-crazy replaced with "Hen Golwyn" by Prosiect Wici Mon (CC BY-SA 4.0) — a hen, not a rooster; fence-break added ("Splinter of wood falls on ground" by stephan, public domain) for the car destroying the fence. bee unchanged.
- v0.26: no sound files changed; bee volume reduced slightly (max ~0.28 instead of 0.4) so it sits quieter under the other sounds.
- v0.30: no sound files changed; bee volume reduced further (max ~0.20 instead of 0.28) — still just a soft hum near you.
- v0.31: version bump only — auto-rotation rules unchanged from v0.30 (rotate to the furthest point, stop inside the center circle, loop after 2 s of stillness there).
- v0.32: steps, cat, door and car-engine replaced with new Wikimedia Commons recordings; press changed from a voice saying "kick" to an actual drop kick sound effect (CC0); chicken-crazy changed from "Hen Golwyn" to "En-au-cluck" — a short hen cluck, not a voice. steps volume halved (max ~0.22 instead of 0.45); bee volume back up to max 0.25. Auto-rotation now loops around her when she's inside the house too.
- v0.33: version bump only — no sound files changed in the day game (night variant got fireflies, crickets and a lit house).
- v0.35: day and night games fused into one — the game fades to black when girl + chicken stay inside the house for 15 s (then reloads as night), and back again after Ozzy is freed at night; no `night/` subfolder anymore. firefly and crickets sounds moved into the shared `sounds/` folder so both modes use them from one game.
- v0.36: choppiness fix — one-shot sounds (footsteps, press clicks, nom balloons) now reuse a small pool of pre-created Audio elements per sound name instead of creating new Audio/source nodes on every call; audio is warmed up once at first user gesture. No sound files changed.
