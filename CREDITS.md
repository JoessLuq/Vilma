# Sound credits — Vilma

All sound effects in `sounds/` are real recordings except firefly, which is synthesized in-house (no real firefly recording exists — fireflies are silent). They were trimmed, normalized and converted to mono for the game; no other edits beyond that.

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
| steps | sounds/steps.* | "Walking on grass (Gravity Sound)" by Gravity Sound — CC BY 4.0 — https://commons.wikimedia.org/wiki/File:Walking_on_grass_(Gravity_Sound).wav |
| cat | sounds/cat.* | "Meow" by Dcrosby (original uploader) — CC BY-SA 3.0 — https://commons.wikimedia.org/wiki/File:Meow.ogg |
| door | sounds/door.* | "Door handle creaking" by stephan (PDSounds #171) — public domain — https://commons.wikimedia.org/wiki/File:Door_handle_creaking.ogg |
| car-engine | sounds/car-engine.* | "1997AccordSE enginestart" by X5DragonFire — CC0 — https://commons.wikimedia.org/wiki/File:1997AccordSE_enginestart.ogg |
| bee | sounds/bee.* | "Bee sounds near Cologne, Germany" by reinsamba (freesound.org/people/reinsamba/) — CC BY 3.0 — https://commons.wikimedia.org/wiki/File:Bee_sounds_near_Cologne%2C_Germany_-_reinsamba.wav |
| apple-nom | sounds/apple-nom.* | "Crunch (Gravity Sound)" by Gravity Sound — CC BY 4.0 — https://commons.wikimedia.org/wiki/File:Crunch_(Gravity_Sound).wav |
| chicken | sounds/chicken.* | "Chickens demanding food" by alys — public domain (PDSounds) — https://commons.wikimedia.org/wiki/File:Chickens_demanding_food.ogg |
| chicken-crazy | sounds/chicken-crazy.* | "Hen announcing she's lain an egg" by alys (PDSounds #542) — public domain — https://commons.wikimedia.org/wiki/File:Hen_announcing_shes_lain_an_egg.ogg |
| press | sounds/press.* | "Knocking on wood or door" by stephan (PDSounds #198) — public domain — https://commons.wikimedia.org/wiki/File:Knocking_on_wood_or_door.ogg |
| fence-break | sounds/fence-break.* | "Splinter of wood falls on ground" by stephan — public domain (PDSounds) — https://commons.wikimedia.org/wiki/File:Splinter_of_wood_falls_on_ground.ogg |
| firefly | sounds/firefly.* | synthesized in-house (no real recording exists — fireflies are silent); soft high-pitched insect hum with fundamental + gentle second harmonic, slight low-passed noise texture, ~5 Hz vibrato and a blinking pulse over the 2 s loop |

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
- v0.37: girl scaled down to 90% and given a red cape draped from her shoulders down her back (never over the head), with a gentle walk-sway animation. No sound files changed.
- v0.38: apples are now eaten automatically when you walk over them (no interaction button); the "You eat the apple — yum!" message is gone and the speech bubbles say "Yum" instead of "Nom"; auto-rotation to the furthest point runs at double speed; the center circle without rotation was halved in diameter (radius R/6). No sound files changed.
- v0.39: finishing game fixed — the day→night transition now requires BOTH the girl and the chicken to be inside the house with the door shut for 10 s continuously (previously only the girl was checked); the chicken also stays put instead of trying to wander out through a shut door. No sound files changed.
- v0.40: all sounds converted from OGG to MP3 (libmp3lame, VBR q=2 — high quality); WAV fallbacks deleted since MP3 is universally supported (Chrome/Edge/Firefox AND Safari/iOS). OGG files kept as a secondary source for ancient browsers that lack MP3 support. No gameplay changes.
- v0.41: OGG fallback sources removed — sounds are MP3 only now (universal support); all 17 .ogg files deleted from sounds/ and dropped from the service worker asset list. Window holes around the windows made 4% smaller (height 1.90→1.824, widths 3.00→2.88 / 2.50→2.40) so they sit tighter against the frames; door hole untouched. No gameplay changes.
- v0.42: bee volume raised 0.25 → 0.28; fence-break sound doubled (two overlapping layers at 0.9 each — a single call can't get louder since playSound clamps to 1.0); chicken no longer hops into the house footprint (falls back to normal collision-aware flee movement instead); moon moved down to the same height as the day sun (low over the big tree, y ≈ 9.03) and changed from a full disc to a quarter moon — pale semicircle lit on the right with a dark disc behind it, drawn once onto a canvas texture for a camera-facing sprite; light intensity unchanged.
- v0.43: moon changed from a quarter disc to a crescent — thin pale sliver lit on the right (~1/6 of the disc, dark cut-out circle shifted left by 30 px); light intensity unchanged. Window holes made another 4% smaller (height 1.824→1.751, widths 2.88→2.76 / 2.40→2.30) with frames scaled down proportionally to stay inside the holes with small positive margins (back frame w=2.50, side frame w=2.02, height 1.60→1.50); glass panes matched exactly to the new hole sizes. No gameplay changes.
- v0.44: six sounds replaced with better realistic recordings — car-engine (steady idle segment of "1997AccordSE enginestart" by X5DragonFire, CC0), steps (single clean footstep on grass from "Walking on grass (Gravity Sound)" by Gravity Sound, CC BY 4.0), door (wooden handle creak burst from "Door handle creaking" by stephan, public domain), chicken-crazy (rhythmic hen clucking burst from "Hen announcing she's lain an egg" by alys, public domain — a hen, not a rooster/voice), press (short knock on wood from "Knocking on wood or door" by stephan, public domain). firefly regenerated as an improved in-house synth (no real recording exists — fireflies are silent): soft high-pitched insect hum with fundamental + gentle second harmonic, slight low-passed noise texture, ~5 Hz vibrato and a blinking pulse over the 2 s loop. All peaks matched to previous values so game behavior is unchanged; all files re-encoded as mono MP3 q=2.
- v0.47: front wall hole 2% bigger (DOOR_HOLE_W 1.442→1.4714, DOOR_HOLE_TOP 2.266→2.3113) with the door frame left unchanged — its top bar still overlaps the header wall and covers the slit above the door panel; night mode fix — house starts unlocked at night (houseUnlocked = NIGHT at init and in resetView) so she can enter the house, get the key, drive to the fence, free Ozzy and trigger the day→night/night→day transition. No sound files changed.
- v0.48: sounds rewritten on the Web Audio API — every MP3 is fetched and decoded once at unlock time into an AudioBuffer (works on modern browsers via promise form, older Safari via callback form), then played through a BufferSource + GainNode with no per-call seeks or decodes. Looping sounds (bee/firefly hum, car engine) use one persistent looping source each with its gain set directly every frame instead of pause()/play() on an HTMLAudioElement. This removes the choppiness caused by currentTime=0 seeks and lazy Audio element creation mid-frame; game behavior unchanged — same files, volumes and proximity curves. No sound files changed.
