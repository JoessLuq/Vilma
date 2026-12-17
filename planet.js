/* ============================================================
   VILMA — a tiny storybook world you can walk around in
   as a little girl with blond hair and a braid on top of her head.

   Controls (desktop):
     W A S D / arrow keys ........ walk (always runs — no slow mode)
     Shift .................. interact: catch the chicken, collect eggs, fill the basket, open/close the door, pick up the key, hop in the car
     Space .................. jump
     Mouse drag ......... look around (third-person camera)
     R .................. reset position & camera angle
   ============================================================ */
(function () {
  'use strict';

  // ---------------- math helpers ----------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
  // shortest-path angle damping so a flying creature can turn around without spinning the long way round
  function dampAngle(a, b, lambda, dt) {
    let d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI;
    return a + d * (1 - Math.exp(-lambda * dt));
  }
  // ease-out cubic — fast start, gentle landing (used for the door swing)
  const easeOutCubic = k => 1 - Math.pow(1 - k, 3);
  const TAU = Math.PI * 2;

  // deterministic pseudo-random so the world looks the same every load
  let seed = 1234567;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const pick = arr => arr[Math.floor(rand() * arr.length)];

  // ----- day/night mode — ?mode=night selects the night version (moonlight, fireflies, lit house); default is day -----
  const MODE = new URLSearchParams(location.search).get('mode') === 'night' ? 'night' : 'day';
  const NIGHT = MODE === 'night';

  // ----- night level start positions — girl and Ozzy are both inside the house (door shut but unlocked), fence up and empty, car gone, rooster hidden -----
  const NIGHT_GIRL_START = new THREE.Vector3(-5.5, 0, -2.85);   // local to the house: dx=-0.7, dz=+0.75 — clear of Ozzy (the golden key is gone at night)
  const NIGHT_OZZY_HOME = new THREE.Vector3(-4.35, 0, -4.25);    // local to the house: dx=+0.45, dz=-0.65 — inside the footprint too
  const NIGHT_CHICKEN_START = new THREE.Vector3(-6.5, 0, 5.0);   // south-west of the house in open grass (away from the fence pen on the east side)
  const DAY_CHICKEN_START = new THREE.Vector3(-6.0, 0, 4.3);      // same idea by day — south-west of the house in open grass

  // night-only page tweaks — title, theme colour and the little "· Level 2" tag in the help card (day shows "· Level 1" statically)
  if (NIGHT) {
    document.title = 'Vilma — Level 2';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', '#14224d');
    document.body.classList.add('night');
    const nightTag = document.getElementById('nightTag');
    if (nightTag) {
      nightTag.textContent = '· Level 2';
      nightTag.style.display = '';
    }
  }

  // ----- day/night transitions — girl settled in the house with the door shut for 10 s (with the chicken by day / Ozzy at night) fades to black, holds 3 s, then reloads as the other mode -----
  let transitionStarted = false;
  function startTransition(nextMode) {
    if (transitionStarted) return;
    transitionStarted = true;
    const overlay = document.getElementById('fadeOverlay');
    if (overlay) overlay.classList.add('fading-to-black');   // CSS: opacity 0→1 over ~2.5 s, pointer-events all
    if (NIGHT && nextMode === 'day') {                       // night → day — big 'Game Over' during the black hold
      const gameOver = document.getElementById('gameOverText');
      if (gameOver) setTimeout(() => gameOver.classList.add('show'), 2500);   // appear once fully black — stays until the reload below
    }
    setTimeout(() => {                        // hold black for 3 s after the fade completes, then reload into the other mode
      try { sessionStorage.setItem('vilmaFadeIn', '1'); } catch (e) {}
      location.href = '?mode=' + nextMode;
    }, 2500 + 3000);                           // fade-to-black duration (2.5 s) + black hold (3 s) before reloading into the other mode
  }

  // ----- arriving via a day/night transition reload — start black and slowly fade in from it -----
  (function () {
    let flag = null;
    try { flag = sessionStorage.getItem('vilmaFadeIn'); if (flag) sessionStorage.removeItem('vilmaFadeIn'); } catch (e) {}
    if (!flag) return;
    const overlay = document.getElementById('fadeOverlay');
    if (!overlay) return;
    overlay.classList.add('black-instant');   // opacity 1, no transition — commit it before animating away
    void overlay.offsetWidth;
    setTimeout(() => {
      overlay.classList.remove('black-instant');
      overlay.classList.add('fading-in');     // CSS: opacity → 0 over ~2 s, pointer-events none
      setTimeout(() => overlay.classList.remove('fading-in'), 2200);
    }, 60);
  })();

  // boot paint is over — the overlay (or night backdrop) takes over from here on
  document.documentElement.classList.remove('boot-black');

  // ---------------- DOM / renderer ----------------
  const host = document.getElementById('scene');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  } catch (err) {
    host.innerHTML = '<div class="webgl-error">Sorry — this browser could not start WebGL. Try a recent version of Chrome or Edge.</div>';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = NIGHT ? 1.05 : 1.08;   // night — a touch darker than day but still readable
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(NIGHT ? 0x141d38 : 0xd6e9f5, 55, 170);   // night fog — dark blue so the island edge melts into the sky

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 500);

  // ---------------- sky dome (gradient) + sun / moon ----------------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(NIGHT ? 0x050a1c : 0x3f7fd6) },   // deep space navy at night / bright blue by day
      midColor: { value: new THREE.Color(NIGHT ? 0x14224d : 0xa8d9f2) },   // dark blue at night / light blue by day
      bottomColor: { value: new THREE.Color(NIGHT ? 0x35284f : 0xffe9c4) }  // dusky violet horizon glow at night / warm cream by day
    },
    vertexShader: `varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);}`,
    fragmentShader: `uniform vec3 topColor; uniform vec3 midColor; uniform vec3 bottomColor; varying vec3 vPos;
      void main(){ float h = normalize(vPos).y;
        vec3 col = mix(bottomColor, midColor, smoothstep(-0.18, 0.22, h));
        col = mix(col, topColor, smoothstep(0.18, 0.85, h));
        gl_FragColor = vec4(col,1.0); }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(240, 32, 16), skyMat);
  scene.add(sky);

  // low golden sun by day / pale crescent moon by night — both sit at the same height above the horizon (the old high full moon was replaced with a crescent moon matching the sun's elevation)
  const CELESTIAL_Y = 190 * (0.05 / Math.hypot(-0.95, 0.05, -0.45));   // ≈ 9.03 — exactly the day sun's height below
  // direction of the visible celestial body — used for both its position and the directional light (set in each branch below)
  let LIGHT_DIR;
  // night-only star field refs — guarded in the animation loop when null (day mode)
  let starsGroup = null, starsSmall = null, starsBright = null;

  if (NIGHT) {
    // ---------------- star field — two layers of soft round points on the upper hemisphere ----------------
    const starCanvas = document.createElement('canvas');
    starCanvas.width = starCanvas.height = 64;
    const sc2 = starCanvas.getContext('2d');
    const sgrad = sc2.createRadialGradient(32, 32, 0, 32, 32, 32);
    sgrad.addColorStop(0, 'rgba(255,255,255,1)');
    sgrad.addColorStop(0.35, 'rgba(220,230,255,0.85)');
    sgrad.addColorStop(1, 'rgba(200,215,255,0)');
    sc2.fillStyle = sgrad;
    sc2.fillRect(0, 0, 64, 64);
    const starTex = new THREE.CanvasTexture(starCanvas);

    function makeStars(count, sizePx, opacity) {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        // upper hemisphere biased toward the top — keep stars above the horizon line
        const a = rand() * TAU;
        const y = 0.06 + Math.pow(rand(), 0.7) * 0.94;   // 0.06..1.0 (biased up)
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        pos[i * 3] = Math.cos(a) * r * 225;
        pos[i * 3 + 1] = y * 225;
        pos[i * 3 + 2] = Math.sin(a) * r * 225;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      // sizeAttenuation:false → size is in pixels (stable regardless of camera distance)
      const mat = new THREE.PointsMaterial({ color: 0xffffff, size: sizePx, sizeAttenuation: false, map: starTex, transparent: true, opacity: opacity, depthWrite: false, alphaTest: 0.02, fog: false });
      return new THREE.Points(geo, mat);
    }

    starsGroup = new THREE.Group();
    starsSmall = makeStars(520, 2.0, 0.75);   // tiny dim background stars
    starsBright = makeStars(110, 4.5, 0.95);  // a few brighter larger ones
    starsGroup.add(starsSmall);
    starsGroup.add(starsBright);
    scene.add(starsGroup);

    // crescent moon disc + soft halo — low over the big tree, same height as the day sun, so it reads as "the moon by the tree"
    // (tree at x=3.1, z=-6.4 — same literals used elsewhere in this file).
    // NOTE: fog must be disabled on these materials — at distance ~170 they would otherwise be fully fogged out.
    const TREE_DIR = new THREE.Vector3(3.1, 0, -6.4).normalize();   // horizontal direction toward the tree
    const moonPos = new THREE.Vector3(TREE_DIR.x * 150, CELESTIAL_Y, TREE_DIR.z * 150);   // same height as the day sun — low over the big tree
    // proper crescent moon — a thin pale sliver on the right edge (tapered tips at top and bottom) over a much darker disc behind it, drawn once onto a canvas texture so it reads crisply at any distance (camera-facing sprite like the old sphere's look). The lit part is bounded by the outer arc of the disc itself, so nothing extends past the moon's edge.
    const qCanvas = document.createElement('canvas');
    qCanvas.width = qCanvas.height = 256;
    const qc = qCanvas.getContext('2d');
    // dark disc behind everything — much darker than the old #4a5570 so the night side reads as deep shadow
    qc.fillStyle = '#10151f';
    qc.beginPath(); qc.arc(128, 128, 112, 0, TAU); qc.fill();
    // lit crescent — outer arc from the upper tip through the rightmost point to the lower tip, then a quadratic curve back up with its control pulled toward the outer edge (terminator dips ~30 px inward at middle height)
    const xTip = 128 + 112 * Math.cos(1.35);        // tips sit near the top and bottom edges, slightly right of center
    const yTop = 128 - 112 * Math.sin(1.35);
    const yBot = 128 + 112 * Math.sin(1.35);
    qc.beginPath();
    qc.arc(128, 128, 112, -1.35, 1.35);             // upper tip -> rightmost point -> lower tip (canvas y is down, so negative angle = up)
    qc.quadraticCurveTo(182.5, 128, xTip, yTop);     // terminator back up to the upper tip — control pulled toward the outer edge keeps it thin
    qc.closePath();
    const litGrad = qc.createLinearGradient(240, 0, 165, 0);   // brightest at the outer edge, fading toward the terminator
    litGrad.addColorStop(0, '#f6f8fd');
    litGrad.addColorStop(1, '#d5dbe7');
    qc.fillStyle = litGrad;
    qc.fill();
    const moonCore = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(qCanvas), transparent: true, fog: false }));
    moonCore.scale.set(14, 14, 1);                   // same visual size as the old sphere (radius 7 → diameter 14)
    moonCore.position.copy(moonPos);
    scene.add(moonCore);
    const moonHalo = new THREE.Mesh(
      new THREE.SphereGeometry(11, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xcdd8ee, transparent: true, opacity: 0.22, depthWrite: false, fog: false })
    );
    moonHalo.position.copy(moonPos);
    scene.add(moonHalo);
    const moonGlow = new THREE.Mesh(                                     // wide soft outer glow for atmosphere
      new THREE.SphereGeometry(16, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x9fb4dd, transparent: true, opacity: 0.10, depthWrite: false, fog: false })
    );
    moonGlow.position.copy(moonPos);
    scene.add(moonGlow);

    LIGHT_DIR = moonPos;
  } else {
    // sun disc + soft halo — a low golden sun in the NW sky, placed ahead of the default camera
    // so it is visible in frame (the old high-elevation position sat above the top edge of the view).
    // NOTE: fog must be disabled on these materials — at distance ~190 they would otherwise be fully fogged out.
    const sunDir = new THREE.Vector3(-0.95, 0.05, -0.45).normalize();
    const sunPos = sunDir.clone().multiplyScalar(190);
    const sunCore = new THREE.Mesh(
      new THREE.SphereGeometry(7, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false })
    );
    sunCore.position.copy(sunPos);
    scene.add(sunCore);
    const sunHalo = new THREE.Mesh(
      new THREE.SphereGeometry(11, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.28, depthWrite: false, fog: false })
    );
    sunHalo.position.copy(sunPos);
    scene.add(sunHalo);

    LIGHT_DIR = sunDir;
  }

  // ---------------- lights ----------------
  const hemi = new THREE.HemisphereLight(NIGHT ? 0x33456e : 0xbfe3ff, NIGHT ? 0x1a2418 : 0x6f8a4d, NIGHT ? 0.5 : 0.85);   // dim steel-blue sky over a dark green ground at night
  scene.add(hemi);

  const sunlight = new THREE.DirectionalLight(NIGHT ? 0xcfe0ff : 0xfff2cf, NIGHT ? 1.25 : 1.9);   // cool moonlight at night — dimmer than the day sun but still readable
  sunlight.position.copy(LIGHT_DIR).normalize().multiplyScalar(70);   // light comes from the same direction as the visible celestial body
  sunlight.castShadow = true;
  sunlight.shadow.mapSize.set(2048, 2048);
  const sc = sunlight.shadow.camera;
  sc.left = -30; sc.right = 30; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 160;
  sunlight.shadow.bias = -0.0006;
  sunlight.shadow.normalBias = 0.02;
  scene.add(sunlight);
  scene.add(sunlight.target);

  // ---------------- material / geometry helpers ----------------
  function M(color, opts) {
    return new THREE.MeshStandardMaterial(Object.assign({ color: color, roughness: 0.85, metalness: 0 }, opts || {}));
  }
  function mesh(geo, material, parent, x, y, z) {
    const m = new THREE.Mesh(geo, material);
    if (x !== undefined) m.position.set(x, y, z);
    if (parent) parent.add(m);
    return m;
  }
  function box(w, h, d, mat, parent, x, y, z) {
    const m = mesh(new THREE.BoxGeometry(w, h, d), mat, parent, x, y, z);
    return m;
  }
  function cyl(rt, rb, h, seg, mat, parent, x, y, z) {
    const m = mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 12), mat, parent, x, y, z);
    return m;
  }
  function sphere(r, w, h, mat, parent, x, y, z) {
    const m = mesh(new THREE.SphereGeometry(r, w || 16, h || 12), mat, parent, x, y, z);
    return m;
  }
  function shadowed(obj) { obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); return obj; }

  // ---------------- the little planet / island ----------------
  const world = new THREE.Group();
  scene.add(world);

  // earthy body of the floating island (top at y=0, tapering down below)
  const earthMat = M(0x8a6b4f, { roughness: 1 });
  const earthSide = mesh(new THREE.CylinderGeometry(16, 12.5, 3, 64), earthMat, world, 0, -1.5, 0);
  shadowed(earthSide);
  // inverted-cone underside so it reads as a little planet floating in the sky
  const under = mesh(new THREE.CylinderGeometry(12.5, 1.6, 4.2, 48), M(0x6f5340, { roughness: 1 }), world, 0, -5.1, 0);
  shadowed(under);

  // grassy top with a hand-painted vertex colour variation
  const grassGeo = new THREE.CircleGeometry(16, 72);
  grassGeo.rotateX(-Math.PI / 2);
  {
    const pos = grassGeo.attributes.position;
    const colors = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const d = Math.sqrt(x * x + z * z) / 16;
      const n = (Math.sin(x * 1.7) * Math.cos(z * 2.3) + rand() - 0.5) * 0.10;
      const base = new THREE.Color(0x6fbf4a);
      const darker = new THREE.Color(0x4f9c38);
      const c = base.clone().lerp(darker, clamp(d * 0.55 + n, 0, 1));
      colors.push(c.r, c.g, c.b);
    }
    grassGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  const grass = mesh(grassGeo, M(0xffffff, { vertexColors: true, roughness: 1 }), world, 0, 0.02, 0);
  grass.receiveShadow = true;

  // a thin darker rim around the edge of the island
  const rim = mesh(new THREE.TorusGeometry(15.9, 0.22, 8, 72), M(0x3f7a2e, { roughness: 1 }), world, 0, -0.05, 0);
  rim.rotation.x = Math.PI / 2;

  // ---------------- winding stone path to the house ----------------
  const pathMat = M(0xd9cdb4, { roughness: 1 });
  function pathPoint(t) {
    // quadratic bezier from front edge up to the doorstep
    const p0 = new THREE.Vector2(1.6, 12.8), p1 = new THREE.Vector2(-3.4, 7.5), p2 = new THREE.Vector2(-4.72, -1.90);
    const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
    return new THREE.Vector2(a * p0.x + b * p1.x + c * p2.x, a * p0.y + b * p1.y + c * p2.y);
  }
  for (let i = 0; i < 17; i++) {
    const t = i / 16;
    const p = pathPoint(t);
    const side = Math.sin(i * 2.3) * 0.55;
    // two slightly different shades of warm grey so the stones do not look identical
    const stoneMat = i % 2 === 0 ? pathMat : M(0xc9bda6, { roughness: 1 });
    const r = 0.34 + rand() * 0.14;
    const stone = mesh(new THREE.CylinderGeometry(r, r + 0.04, 0.10 + rand() * 0.05, 9), stoneMat, world, p.x + side, 0.06, p.y);
    stone.rotation.y = rand() * TAU;
    shadowed(stone);
  }

  // ---------------- house ----------------
  const house = new THREE.Group();
  house.position.set(-4.8, 0, -3.6);
  world.add(house);
  house.userData.label = 'A little house';

  const wallMat = M(0xf5e3b8, { roughness: .92 });
  const frameMat = M(0x8a6b4f, { roughness: .85 });   // wooden frames — same warm brown as the fence and mailbox post
  // transparent glass so you can see the little girl inside through the windows — warm glowing panes at night (the house is lit from inside)
  const glassMatHouse = NIGHT
    ? new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffbe6e, emissiveIntensity: 1.15, transparent: true, opacity: 0.55, roughness: .4 })
    : new THREE.MeshStandardMaterial({ color: 0xbfe3f2, transparent: true, opacity: 0.30, roughness: .12, metalness: 0 });

  // ---- walls built from segments around REAL openings (so you can walk in and see inside) ----
  const WALL_H = 2.7, T = 0.18;                       // wall height / thickness
  const WIN_BOTTOM = 0.60, WIN_TOP = 2.10;            // sill & header heights on side + back walls (frame extents — kept at current size)
  const DOOR_W = 1.40 * 1.05, DOOR_H = 2.20 * 1.05;   // front doorway frame size — kept at current size (slightly narrower than the hole now); anchored cy=1.065 so its top bar overlaps the header wall and bottom edge stays buried below ground (door panel unchanged)
  const DOOR_HOLE_W = 1.4714, DOOR_HOLE_TOP = 2.3113;   // the actual hole in the wall — 2% bigger than before (1.442 → 1.4714 / 2.266 → 2.3113); the frame overlaps its edges
  const WIN_HOLE_BOTTOM = 0.5008, WIN_HOLE_TOP = 2.1992;   // window holes 3% smaller than before (1.751 → 1.6985) — frames stay at current size
  const WIN_HOLE_W_BACK = 2.6772;                     // back window hole width — 3% smaller than before (2.76 → 2.6772), frames stay at current size
  const WIN_HOLE_W_SIDE = 2.2310;                     // side window hole width — same 3% shrink (2.30 → 2.2310)

  // FRONT wall (z = +1.5): just a centered door opening — no windows here
  const SIDE_SEG_W = 1.8 - DOOR_HOLE_W / 2;                       // front-side wall segment width — inner edge exactly at the hole edge (no overlap with the header)
  box(SIDE_SEG_W, WALL_H, T, wallMat, house, -(DOOR_HOLE_W / 2 + SIDE_SEG_W / 2), WALL_H / 2, 1.5);   // left of the doorway (hole bigger than the frame so it sits proud of the wall)
  box(SIDE_SEG_W, WALL_H, T, wallMat, house, (DOOR_HOLE_W / 2 + SIDE_SEG_W / 2), WALL_H / 2, 1.5);    // right of the doorway
  box(DOOR_HOLE_W, WALL_H - DOOR_HOLE_TOP, T, wallMat, house, 0, (DOOR_HOLE_TOP + WALL_H) / 2, 1.5);   // header above the door

  // BACK wall (z = -1.5): one big window opening spanning most of its width
  const backStripW = 1.8 - WIN_HOLE_W_BACK / 2;                        // wall strip beside the window (back) — inner edge at the hole edge
  box(backStripW, WALL_H, T, wallMat, house, -(WIN_HOLE_W_BACK / 2 + backStripW / 2), WALL_H / 2, -1.5);     // left strip beside the window (hole bigger than the frame so it sits proud of the wall)
  box(backStripW, WALL_H, T, wallMat, house, WIN_HOLE_W_BACK / 2 + backStripW / 2, WALL_H / 2, -1.5);        // right strip beside the window
  box(WIN_HOLE_W_BACK, WIN_HOLE_BOTTOM, T, wallMat, house, 0, WIN_HOLE_BOTTOM / 2, -1.5);   // sill below the window (hole bigger than the frame so it sits proud of the wall)
  box(WIN_HOLE_W_BACK, WALL_H - WIN_HOLE_TOP, T, wallMat, house, 0, (WIN_HOLE_TOP + WALL_H) / 2, -1.5);   // header above it

  // LEFT & RIGHT walls (x = ±1.8): each with a big window opening in the middle of its length
  for (const side of [-1, 1]) {
    const x = side * 1.8;
    const sideStripD = 1.5 - WIN_HOLE_W_SIDE / 2;                       // wall strip beside the window (side) — inner edge at the hole edge
    box(T, WALL_H, sideStripD, wallMat, house, x, WALL_H / 2, WIN_HOLE_W_SIDE / 2 + sideStripD / 2);     // front strip beside the window (hole bigger than the frame so it sits proud of the wall)
    box(T, WALL_H, sideStripD, wallMat, house, x, WALL_H / 2, -(WIN_HOLE_W_SIDE / 2 + sideStripD / 2));   // back strip beside the window
    box(T, WIN_HOLE_BOTTOM, WIN_HOLE_W_SIDE, wallMat, house, x, WIN_HOLE_BOTTOM / 2, 0);   // sill below the window (hole bigger than the frame so it sits proud of the wall)
    box(T, WALL_H - WIN_HOLE_TOP, WIN_HOLE_W_SIDE, wallMat, house, x, (WIN_HOLE_TOP + WALL_H) / 2, 0);   // header above it
  }

  // ---- white frames around each opening + a transparent pane so the interior is visible ----
  function frameAround(cx, cy, cz, w, h, axis, withMullion = true, t = 0.10) {
    if (axis === 'z') {                                   // opening in a wall facing +/- z
      box(w + 2 * t, t, T + 0.06, frameMat, house, cx, cy - h / 2 - t / 2, cz);   // bottom bar
      box(w + 2 * t, t, T + 0.06, frameMat, house, cx, cy + h / 2 + t / 2, cz);   // top bar
      box(t, h, T + 0.06, frameMat, house, cx - w / 2 - t / 2, cy, cz);            // left bar
      box(t, h, T + 0.06, frameMat, house, cx + w / 2 + t / 2, cy, cz);            // right bar
      if (withMullion) box(w * 0.05, h, T + 0.08, frameMat, house, cx, cy, cz);   // center mullion
    } else {                                              // opening in a wall facing +/- x
      box(T + 0.06, t, w + 2 * t, frameMat, house, cx, cy - h / 2 - t / 2, cz);   // bottom bar (thick enough to match the vertical bars and the wall)
      box(T + 0.06, t, w + 2 * t, frameMat, house, cx, cy + h / 2 + t / 2, cz);   // top bar
      box(T + 0.06, h, t, frameMat, house, cx, cy, cz - w / 2 - t / 2);            // left bar
      box(T + 0.06, h, t, frameMat, house, cx, cy, cz + w / 2 + t / 2);            // right bar
      if (withMullion) box(T + 0.08, h, w * 0.05, frameMat, house, cx, cy, cz);   // center mullion
    }
  }
  function glassPane(cx, cy, cz, w, h, axis) {
    if (axis === 'z') return box(w, h, T + 0.02, glassMatHouse, house, cx, cy, cz);
    return box(T + 0.02, h, w, glassMatHouse, house, cx, cy, cz);
  }

  // front doorway frame + a wooden door panel that swings open once the basket is full
  frameAround(0, 1.065, 1.5, DOOR_W, DOOR_H, 'z', false);   // no center pole in the door — previous thickness (default 0.10), anchored so the top bar bottom edge touches the door panel top edge and overlaps the header wall (bottom buried below ground like before)
  const woodDoorMat = M(0x7d5a3c, { roughness: .9 });            // warm brown — matches the frames and fence
  const doorGroup = new THREE.Group();
  doorGroup.position.set(-DOOR_HOLE_W / 2, 0, 1.5);               // pivot at the left edge of the hole (local house coords)
  house.add(doorGroup);
  const doorPanel = box(1.52, 2.22, 0.09, woodDoorMat, doorGroup, DOOR_HOLE_W / 2 + 0.03, 1.11, 0);   // hardcoded size — slightly wider/taller than the hole so no slits show around it (bottom edge flush with the ground)
  // little wooden handle knob on the right edge of the panel
  sphere(0.055, 10, 8, M(0xffd23f, { roughness: .35, metalness: .65 }), doorGroup, DOOR_HOLE_W - 0.16, 1.02, 0.07);
  // door detail — vertical plank lines, a cross bar, and two hinge blocks on the pivot edge (all swing with the door)
  const doorDarkMat = M(0x6b4a33, { roughness: .9 });            // dark wood — same as the mailbox post
  box(0.13, 2.06, 0.025, doorDarkMat, doorGroup, DOOR_HOLE_W / 2 + 0.03 - 0.42, 1.11, 0.048);
  box(0.13, 2.06, 0.025, doorDarkMat, doorGroup, DOOR_HOLE_W / 2 + 0.03, 1.11, 0.048);
  box(0.13, 2.06, 0.025, doorDarkMat, doorGroup, DOOR_HOLE_W / 2 + 0.03 + 0.42, 1.11, 0.048);
  box(1.34, 0.12, 0.025, doorDarkMat, doorGroup, DOOR_HOLE_W / 2 + 0.03, 1.62, 0.048);
  box(0.09, 0.18, 0.13, doorDarkMat, doorGroup, DOOR_HOLE_W / 2 + 0.03 - 0.68, 1.75, 0.02);
  box(0.09, 0.18, 0.13, doorDarkMat, doorGroup, DOOR_HOLE_W / 2 + 0.03 - 0.68, 0.55, 0.02);

  // back wall window (big) — frame sits inside the hole; glass spans exactly the hole so it never overlaps the wall
  frameAround(0, (WIN_HOLE_BOTTOM + WIN_HOLE_TOP) / 2, -1.5, 2.50, WIN_TOP - WIN_BOTTOM, 'z');   // frames stay at current size — holes shrink around them
  glassPane(0, (WIN_HOLE_BOTTOM + WIN_HOLE_TOP) / 2, -1.5, WIN_HOLE_W_BACK, WIN_HOLE_TOP - WIN_HOLE_BOTTOM, 'z');
  // little wooden sills under each window frame (same warm brown as the frames)
  box(2.72, 0.09, 0.24, frameMat, house, 0, WIN_BOTTOM - 0.045, -1.5);

  // left & right wall windows (big) — same: frame inside the hole, glass exactly hole-sized
  for (const side of [-1, 1]) {
    const x = side * 1.8;
    frameAround(x, (WIN_HOLE_BOTTOM + WIN_HOLE_TOP) / 2, 0, 2.02, WIN_TOP - WIN_BOTTOM, 'x');   // frames stay at current size — holes shrink around them
    glassPane(x, (WIN_HOLE_BOTTOM + WIN_HOLE_TOP) / 2, 0, WIN_HOLE_W_SIDE, WIN_HOLE_TOP - WIN_HOLE_BOTTOM, 'x');
    box(0.24, 0.09, 2.24, frameMat, house, side * 1.8, WIN_BOTTOM - 0.045, 0);   // little wooden sill under the window
  }

  // interior floor so the little girl has something to stand on inside
  const floorMat = M(0xd9b98a, { roughness: .95 });
  box(3.40, 0.06, 2.80, floorMat, house, 0, -0.02, 0);           // top sits flush with the ground outside

  // a little round rug in the middle of the room for visual interest
  const rug = mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.03, 24), M(0xe8a1b4, { roughness: .9 }), house, 0, 0.02, -0.2);
  shadowed(rug);

  // warm lamp inside the room so it glows at night — no shadow casting (cheap) and short range so it stays a cozy pool of light
  if (NIGHT) {
    const houseLight = new THREE.PointLight(0xffc978, 12, 7.5, 2);
    houseLight.position.set(0, 1.9, 0);                       // local to the house group — hangs mid-room under the roof
    house.add(houseLight);
  }

  // ----- the little golden key lying on the floor inside the house (needed to hop into the car) — day level only; gone at night -----
  let keyGroup = null;
  if (!NIGHT) {
    keyGroup = new THREE.Group();
    keyGroup.position.set(1.15, 0.05, -0.95);                       // far corner of the room — off the rug so she has to walk over to it
    house.add(keyGroup);
    keyGroup.rotation.y = 0.5;
    keyGroup.userData.label = 'A golden key';
    const keyMat = M(0xffd23f, { roughness: .35, metalness: .65 });
    const keyRing = mesh(new THREE.TorusGeometry(0.09, 0.028, 8, 18), keyMat, keyGroup, -0.20, 0, 0);
    keyRing.rotation.x = Math.PI / 2;                                // lie flat on the floor
    const keyShaft = mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.30, 8), keyMat, keyGroup, 0.07, 0, 0);
    keyShaft.rotation.z = Math.PI / 2;                               // lie flat along X — starts at the ring's edge and runs to the tip
    box(0.05, 0.03, 0.09, keyMat, keyGroup, 0.16, 0, 0.045);          // teeth near the tip
    box(0.05, 0.03, 0.06, keyMat, keyGroup, 0.10, 0, -0.04);
    shadowed(keyGroup);
  }

  // gabled roof built as an extruded triangle prism (with overhanging eaves)
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-2.3, 0); roofShape.lineTo(2.3, 0); roofShape.lineTo(0, 1.65); roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 3.8, bevelEnabled: false });
  roofGeo.translate(0, 0, -1.9);
  const roofMat = M(0xc65b45, { roughness: .85 });
  mesh(roofGeo, roofMat, house, 0, 2.52, 0);

  // doorstep stone outside the open doorway (kept from before)
  const step = mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.16, 12), pathMat, world, -4.8, 0.08, -2.02);
  shadowed(step);

  // chimney + little smoke puffs
  box(0.5, 1.25, 0.5, M(0x9a6b52, { roughness: 1 }), house, 0.95, 3.55, -0.7);
  // little cap on top of the chimney (same warm brown as the chimney itself)
  box(0.64, 0.16, 0.64, M(0x9a6b52, { roughness: 1 }), house, 0.95, 4.255, -0.7);
  const smokePuffs = [];
  for (let i = 0; i < 7; i++) {
    const p = sphere(0.22 + rand() * 0.12, 10, 8, new THREE.MeshBasicMaterial({ color: NIGHT ? 0xb9c2d4 : 0xffffff, transparent: true, opacity: NIGHT ? .45 : .55 }), house, 0.95, 4.3, -0.7);   // moonlit smoke at night
    p.userData.phase = i / 7;
    smokePuffs.push(p);
  }
  shadowed(house);

  // ----- attic + long wooden pole over the front yard, with a hanging basket that opens the house door when full -----
  const woodMat = M(0x8a6b4f, { roughness: .95 });            // warm brown — same family as the frames and fence
  const darkWoodMat = M(0x6b4a33, { roughness: .95 });

  // little attic box attached to the front wall above the doorway (under the eave) — house centre is at (-4.8, -3.6)
  box(1.30, 0.44, 0.50, woodMat, world, -4.8, 2.72, -3.6 + 1.5 + 0.22);   // front face of the house is at z = -2.10

  // long wooden pole extending from the attic over the yard toward the path (spans z from -2.15 to +1.30 — ends at the outer basket rope)
  box(0.14, 0.12, 3.45, woodMat, world, -4.8, 2.92, -0.425);

  // hanging basket — ropes from the pole down to a little wooden bowl (world position of the hang point: over the front yard)
  const BASKET_X = -4.8, BASKET_Z = -3.6 + 4.60;                        // world position of the hang point
  const BASKET_HANG_Y = 1.95, BASKET_LOW_Y = 0.55;                       // resting height vs. fully-lowered height
  const basketGroup = new THREE.Group();
  basketGroup.position.set(BASKET_X, BASKET_HANG_Y, BASKET_Z);
  world.add(basketGroup);
  basketGroup.userData.label = 'A wooden basket';

  // ropes — two thin boxes from the pole underside down to the rim edges (updated every frame so they follow the basket)
  const ropeMat = M(0x5a3d2b, { roughness: .95 });
  const ropes = [];
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;                       // front / back rim edge in the z direction
    const r = mesh(new THREE.BoxGeometry(0.035, 1, 0.035), ropeMat, world, BASKET_X, 2.4, BASKET_Z + side * 0.42);
    r.userData.side = side;
    ropes.push(r);
  }

  // keep the two ropes glued to the pole underside and the basket rim as it lowers (called every frame)
  function updateRopes() {
    const topY = 2.86;                       // underside of the pole (pole center y=2.92, height 0.12)
    for (const r of ropes) {
      const side = r.userData.side;
      const bottomX = BASKET_X, bottomY = basketGroup.position.y + 0.16, bottomZ = BASKET_Z + side * 0.42;   // rim point on the basket
      const topX = BASKET_X, topZ = BASKET_Z + side * 0.30;                                                // underside of the pole
      const dir = new THREE.Vector3(topX - bottomX, topY - bottomY, topZ - bottomZ);
      const len = Math.max(0.05, dir.length());
      r.scale.y = len;
      r.position.set((bottomX + topX) / 2, (topY + bottomY) / 2, (bottomZ + topZ) / 2);
      r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    }
  }
  updateRopes();                       // start with the basket at its resting height

  // basket body — shallow wooden bowl with a darker rim
  const basketBody = mesh(new THREE.CylinderGeometry(0.50, 0.34, 0.32, 14), woodMat, basketGroup, 0, 0, 0);
  shadowed(basketBody);
  const basketRim = mesh(new THREE.TorusGeometry(0.50, 0.05, 8, 20), darkWoodMat, basketGroup, 0, 0.16, 0);
  basketRim.rotation.x = Math.PI / 2;

  // little eggs inside the basket — one appears per deposited egg (up to five)
  const basketEggs = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.4;
    const e = sphere(0.17, 10, 8, M(0xfdf6e3, { roughness: .55 }), basketGroup, Math.cos(a) * 0.24, 0.10, Math.sin(a) * 0.24);
    e.scale.set(1, 1.35, 1);
    e.visible = false;
    basketEggs.push(e);
  }

  // ---------------- mailbox closer to the house than before — interacting with it drops three hint letters nearby ----------------
  const MAILBOX_X = -2.29, MAILBOX_Z = -1.22;                     // one meter from the house footprint corner along its current direction
  const mailbox = new THREE.Group();
  mailbox.position.set(MAILBOX_X, 0, MAILBOX_Z);
  world.add(mailbox);
  mailbox.userData.label = 'A mailbox';

  const mbPostMat = M(0x6b4a33, { roughness: .95 });                // wooden post
  box(0.16, 1.05, 0.16, mbPostMat, mailbox, 0, 0.525, 0);
  const mbBodyMat = M(0xc0392b, { roughness: .55 });                // red body
  box(0.62, 0.34, 0.44, mbBodyMat, mailbox, 0, 1.22, 0);
  const mbCapMat = M(0xe74c3c, { roughness: .5 });                   // slightly lighter red cap — reads as the rounded lid at this scale
  box(0.70, 0.09, 0.50, mbCapMat, mailbox, 0, 1.42, 0);
  // thin dark slot on top of the cap where the letter goes in
  box(0.34, 0.05, 0.10, M(0x141a22, { roughness: .6 }), mailbox, 0, 1.47, 0);

  // leveler — small gauge on the front face of the body showing how many eggs are in the basket (0..5 → fill height)
  const LEVELER_BOTTOM = 1.12;                       // local y of the gauge's bottom edge (body spans y 1.05..1.39)
  const levelerFrame = box(0.10, 0.26, 0.03, M(0x141a22, { roughness: .6 }), mailbox, 0, 1.22, 0.235);
  const levelerFill = box(0.06, 1, 0.02, M(0xffd23f, { emissive: 0xffb347, emissiveIntensity: .5 }), mailbox, 0, LEVELER_BOTTOM + 0.001, 0.245);
  levelerFill.scale.y = 0.001;                       // start empty — the gauge fills as eggs go into the basket

  shadowed(mailbox);

  // NOTE: updateLeveler() is only called after eggsInBasket exists (in tryInteract / resetView) — never before, or it would hit a TDZ error
  function updateLeveler() {
    const frac = clamp(eggsInBasket / 5, 0, 1);
    const h = Math.max(0.001, frac * 0.20);                       // gauge interior height is 0.20 (frame spans y 1.09..1.35)
    levelerFill.scale.y = h;
    levelerFill.position.y = LEVELER_BOTTOM + h / 2;
  }

  // ---------------- big tree ----------------
  const tree = new THREE.Group();
  tree.position.set(3.1, 0, -6.4);
  world.add(tree);
  // scale the whole crown down a little so it fits inside the default camera frame instead of being cut off at the top edge
  tree.scale.setScalar(0.80);
  tree.userData.label = 'A big tree';

  const trunkMat = M(0x7a5238, { roughness: 1 });
  // slimmer tapered trunk with a slight lean so it feels organic rather than a straight pole
  const trunk = mesh(new THREE.CylinderGeometry(0.24, 0.40, 3.4, 10), trunkMat, tree, 0, 1.7, 0);
  trunk.rotation.z = -0.06;
  // flared roots at the base so the trunk sits into the ground instead of floating on it
  const rootGeo = new THREE.ConeGeometry(0.22, 0.55, 6);
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * TAU + 0.4;
    const root = mesh(rootGeo, trunkMat, tree, Math.cos(a) * 0.32, 0.18, Math.sin(a) * 0.32);
    root.rotation.set(Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55);   // tilt outward so the tip points away from the trunk
  }
  // branches reaching outward into the crown (visible against the sky)
  const branchGeo = new THREE.CylinderGeometry(0.09, 0.16, 2.6, 8);
  [[-1.05, 3.55, 0.45], [1.15, 3.65, -0.30], [0.10, 4.05, 0.95]].forEach(b => {
    const br = mesh(branchGeo, trunkMat, tree, b[0] * 0.55, b[1], b[2]);
    br.rotation.z = -b[0] * 0.85;
    br.rotation.x = b[2] * 0.45;
  });
  // chunky low-poly foliage clusters — overlapping so they read as one big leafy crown, not separate lollipops
  const leafMatA = M(0x3f8f3a, { roughness: .95, flatShading: true });
  const leafMatB = M(0x55a844, { roughness: .95, flatShading: true });
  const leafMatC = M(0x2f7d33, { roughness: .95, flatShading: true });
  function blob(r, mat, x, y, z) {
    const b = mesh(new THREE.IcosahedronGeometry(r, 1), mat, tree, x, y, z);
    b.rotation.set(rand() * TAU, rand() * TAU, rand() * TAU);
    // non-uniform scale so the crown reads as an organic mass rather than a perfect sphere
    b.scale.set(1 + (rand() - 0.5) * 0.35, 0.82 + rand() * 0.22, 1 + (rand() - 0.5) * 0.30);
    return b;
  }
  blob(2.45, leafMatA, 0, 5.15, 0);        // main crown mass
  blob(1.95, leafMatB, -1.80, 4.55, 0.30);   // lower-left shoulder
  blob(1.85, leafMatC, 1.85, 4.65, -0.35);    // lower-right shoulder
  blob(1.50, leafMatA, 0.15, 6.10, 0.55);     // top crown
  blob(1.40, leafMatB, -0.80, 4.25, 1.20);    // front-left lobe
  blob(1.20, leafMatC, 0.95, 4.35, 1.05);     // front-right lobe
  blob(1.15, leafMatB, -1.55, 5.35, -0.55);   // back-left lobe for a fuller silhouette
  blob(1.10, leafMatC, 1.35, 5.55, 0.30);     // back-right lobe for a fuller silhouette
  shadowed(tree);

  // ---------------- little car parked by the path ----------------
  const car = new THREE.Group();
  car.position.set(-1.9, 0, 7.4);
  car.rotation.y = Math.PI * 0.22; // nose pointing toward the camera / south-east
  world.add(car);
  if (NIGHT) car.visible = false;   // night level — the car is gone
  car.userData.label = 'A red car';

  const carBodyMat = M(0xd94f3d, { roughness: .45, metalness: .15 });
  box(1.75, 0.55, 3.25, carBodyMat, car, 0, 0.62, 0);           // lower body
  // rounded hood and rear so the body reads like a real little car, not a plain box (stays inside the collider footprint)
  const hood = sphere(0.86, 14, 10, carBodyMat, car, 0, 0.66, 1.02);
  hood.scale.set(0.88, 0.62, 0.60);
  const rearTrunk = sphere(0.86, 14, 10, carBodyMat, car, 0, 0.64, -1.08);
  rearTrunk.scale.set(0.88, 0.55, 0.60);
  // tinted windshield so you can see the little girl inside when she hops in
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xa8cfe4, transparent: true, opacity: 0.5, roughness: .12, metalness: 0 });
  // cabriolet: no roof — just a raked windshield and two visible seat backs
  const windshield = box(1.45, 0.62, 0.06, glassMat, car, 0, 1.28, 0.42);
  windshield.rotation.x = -0.38;                                // raked back toward the driver
  const seatBackMat = M(0x8a5a3b, { roughness: .9 });
  box(0.62, 0.55, 0.16, seatBackMat, car, -0.42, 1.02, -0.28);   // driver seat back
  box(0.62, 0.55, 0.16, seatBackMat, car, 0.42, 1.02, -0.28);    // passenger seat back
  // seat cushions in front of the backs
  box(0.58, 0.14, 0.50, seatBackMat, car, -0.42, 0.86, -0.05);
  box(0.58, 0.14, 0.50, seatBackMat, car, 0.42, 0.86, -0.05);
  // little steering wheel in front of the driver
  const steerWheel = mesh(new THREE.TorusGeometry(0.16, 0.03, 8, 16), seatBackMat, car, -0.42, 1.06, 0.12);
  steerWheel.rotation.x = -0.9;
  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.30, 16);
  const rubber = M(0x2b2b31, { roughness: .95 });
  const hubMat = M(0xd8d3c4, { metalness: .55, roughness: .35 });
  [[-0.82, 1.05], [0.82, 1.05], [-0.82, -1.05], [0.82, -1.05]].forEach(p => {
    const w = mesh(wheelGeo, rubber, car, p[0], 0.42, p[1]);
    w.rotation.z = Math.PI / 2;
    const hub = mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.32, 12), hubMat, car, p[0] * 1.02, 0.42, p[1]);
    hub.rotation.z = Math.PI / 2;
    const cap = sphere(0.07, 8, 6, hubMat, car, p[0] * 1.02, 0.42, p[1]);   // center cap
    cap.scale.set(1.1, 1.1, 0.55);
  });
  // headlights + tail lights
  const lightMat = M(0xfff3c4, { emissive: 0xffe08a, emissiveIntensity: .9 });
  const hl1 = sphere(0.13, 10, 8, lightMat, car, -0.55, 0.72, 1.60);
  hl1.scale.set(1, 1, 0.55);                                     // flatter against the body
  const hl2 = sphere(0.13, 10, 8, lightMat, car, 0.55, 0.72, 1.60);
  hl2.scale.set(1, 1, 0.55);
  const tailMat = M(0xff3b30, { emissive: 0xd21f14, emissiveIntensity: .7 });
  const tl1 = sphere(0.11, 10, 8, tailMat, car, -0.55, 0.72, -1.60);
  tl1.scale.set(1, 1, 0.55);
  const tl2 = sphere(0.11, 10, 8, tailMat, car, 0.55, 0.72, -1.60);
  tl2.scale.set(1, 1, 0.55);
  shadowed(car);

  // ---------------- the chicken (usually naps in open grass south-west of the house — day and night alike — but wanders around sometimes) ----------------
  const chicken = new THREE.Group();
  chicken.position.set(NIGHT ? NIGHT_CHICKEN_START.x : DAY_CHICKEN_START.x, 0, NIGHT ? NIGHT_CHICKEN_START.z : DAY_CHICKEN_START.z);
  world.add(chicken);
  chicken.userData.label = 'A chicken';
  // scale the whole animal down so it reads as a small pet in open grass
  chicken.scale.setScalar(0.58);

  const bodyMat = M(0xb08254, { roughness: .95 });        // light brown body
  const wingMat = M(0x8a5a33, { roughness: .95 });         // medium brown wings / tail fan
  // round haunches + chest (sitting pose)
  const haunch = sphere(0.42, 14, 10, bodyMat, chicken, 0, 0.34, -0.05);
  haunch.scale.set(1.15, 0.85, 1.25);
  const chest = sphere(0.33, 14, 10, bodyMat, chicken, 0, 0.62, 0.12);
  chest.scale.set(0.95, 1.15, 0.85);
  // dark brown wing ovals on the sides + a lower feather layer under each so the side profile reads layered
  const wingL = sphere(0.20, 10, 8, wingMat, chicken, -0.30, 0.55, 0.05);
  wingL.scale.set(0.45, 1.15, 0.85);
  const wingR = sphere(0.20, 10, 8, wingMat, chicken, 0.30, 0.55, 0.05);
  wingR.scale.set(0.45, 1.15, 0.85);
  const wingLowL = sphere(0.15, 9, 7, wingMat, chicken, -0.29, 0.42, 0.10);
  wingLowL.scale.set(0.42, 0.85, 0.75);
  const wingLowR = sphere(0.15, 9, 7, wingMat, chicken, 0.29, 0.42, 0.10);
  wingLowR.scale.set(0.42, 0.85, 0.75);
  // head + red comb bumps on top
  const head = sphere(0.34, 16, 12, bodyMat, chicken, 0, 1.02, 0.10);
  const combGeo = new THREE.SphereGeometry(0.09, 8, 6);
  for (let i = -1; i <= 1; i++) {
    const bump = mesh(combGeo, M(0xe23b3b, { roughness: .7 }), chicken, i * 0.13, 1.33 + Math.abs(i) * -0.03, 0.06);
    bump.scale.set(1, 1.35, 1);
  }
  // two-part beak — upper + lower cone for a real bird bill (same orange as the legs)
  const beakMat = M(0xff9f2e, { roughness: .6 });
  const beak = mesh(new THREE.ConeGeometry(0.075, 0.24, 8), beakMat, chicken, 0, 1.00, 0.44);
  beak.rotation.x = Math.PI / 2;
  const beakLower = mesh(new THREE.ConeGeometry(0.055, 0.18, 8), beakMat, chicken, 0, 0.955, 0.43);
  beakLower.rotation.x = Math.PI / 2;
  // dark eyes
  sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), chicken, -0.13, 1.08, 0.40);
  sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), chicken, 0.13, 1.08, 0.40);
  // two legs + proper bird feet (ankle sphere + three toe cones per foot) resting on the ground
  const legMat = M(0xff9f2e, { roughness: .7 });
  function chickenFoot(sideX) {
    cyl(0.045, 0.05, 0.22, 8, legMat, chicken, sideX, 0.11, 0.18);
    sphere(0.075, 8, 6, legMat, chicken, sideX, 0.035, 0.24);   // ankle ball
    for (let t = -1; t <= 1; t++) {                              // three toes spreading forward
      const toe = mesh(new THREE.ConeGeometry(0.028, 0.16, 6), legMat, chicken, sideX + t * 0.055, 0.035, 0.33);
      toe.rotation.x = Math.PI / 2 - 0.12;                       // point forward and slightly down
      toe.rotation.y = t * 0.38;                                 // fan the toes out sideways
    }
  }
  chickenFoot(-0.16);
  chickenFoot(0.16);
  // tail fan of cones on a pivot so it can wag
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.42, -0.40);
  chicken.add(tailPivot);
  for (let i = -2; i <= 2; i++) {                                   // five-feather fan — wider and taller than before
    const len = 0.50 + (1 - Math.abs(i) / 2) * 0.27;                // center feathers longest, outer ones shorter
    const cone = mesh(new THREE.ConeGeometry(0.10, len, 8), wingMat, tailPivot, i * 0.14, 0.18 + Math.abs(i) * -0.02, -0.12);
    cone.rotation.x = -Math.PI / 2 + 0.35;   // point backwards and slightly up
    cone.rotation.z = i * 0.38;              // fan out sideways
  }
  shadowed(chicken);

  // little floating "Zzz" letters that drift up while the chicken is resting (sleepy pose)
  const zzzCanvas = document.createElement('canvas');
  zzzCanvas.width = 64; zzzCanvas.height = 64;
  const zctx = zzzCanvas.getContext('2d');
  zctx.font = 'bold 44px "Trebuchet MS", sans-serif';
  zctx.fillStyle = 'rgba(255,255,255,0.95)';
  zctx.textAlign = 'center'; zctx.textBaseline = 'middle';
  zctx.fillText('z', 32, 34);
  const zzzTex = new THREE.CanvasTexture(zzzCanvas);
  const zzzSprites = [];
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: zzzTex, transparent: true, opacity: 0 }));
    sp.scale.setScalar(0.30 + i * 0.06);
    chicken.add(sp);
    zzzSprites.push(sp);
  }

  // -------------------- the rooster (always runs from you — it never stops and never lays eggs) --------------------
  const rooster = new THREE.Group();
  rooster.position.set(-7.8, 0, 2.6);   // west side of the island in open grass — away from the house/Ozzy (fenced area) and the chicken's south-west spot
  world.add(rooster);
  rooster.visible = false;                // both levels start with the rooster hidden — it leaps out from behind the tree once she jumps under it with Ozzy on her head
  rooster.userData.label = 'A rooster';
  // scale it up a touch so it reads as bigger than the little chicken next to it
  rooster.scale.setScalar(0.62);

  const rBodyMat = M(0xffffff, { roughness: .95 });        // white body — distinct from the cream chicken
  const rWingMat = M(0xd9d4c8, { roughness: .95 });         // soft grey wings / tail fan
  // round haunches + chest (sitting pose)
  const rHaunch = sphere(0.42, 14, 10, rBodyMat, rooster, 0, 0.34, -0.05);
  rHaunch.scale.set(1.15, 0.85, 1.25);
  const rChest = sphere(0.33, 14, 10, rBodyMat, rooster, 0, 0.62, 0.12);
  rChest.scale.set(0.95, 1.15, 0.85);
  // wing ovals on the sides + a lower feather layer under each so the side profile reads layered
  const rWingL = sphere(0.20, 10, 8, rWingMat, rooster, -0.30, 0.55, 0.05);
  rWingL.scale.set(0.45, 1.15, 0.85);
  const rWingR = sphere(0.20, 10, 8, rWingMat, rooster, 0.30, 0.55, 0.05);
  rWingR.scale.set(0.45, 1.15, 0.85);
  const rWingLowL = sphere(0.15, 9, 7, rWingMat, rooster, -0.29, 0.42, 0.10);
  rWingLowL.scale.set(0.42, 0.85, 0.75);
  const rWingLowR = sphere(0.15, 9, 7, rWingMat, rooster, 0.29, 0.42, 0.10);
  rWingLowR.scale.set(0.42, 0.85, 0.75);
  // head + bigger red comb bumps on top
  const rHead = sphere(0.34, 16, 12, rBodyMat, rooster, 0, 1.02, 0.10);
  const rCombGeo = new THREE.SphereGeometry(0.13, 8, 6);
  for (let i = -1; i <= 1; i++) {
    const bump = mesh(rCombGeo, M(0xe23b3b, { roughness: .7 }), rooster, i * 0.17, 1.34 + Math.abs(i) * -0.05, 0.06);
    bump.scale.set(1, 1.9, 1);
  }
  // two-part beak pointing forward + a wattle hanging under it (same orange as the legs)
  const rBeakMat = M(0xff9f2e, { roughness: .6 });
  const rBeak = mesh(new THREE.ConeGeometry(0.075, 0.26, 8), rBeakMat, rooster, 0, 1.00, 0.44);
  rBeak.rotation.x = Math.PI / 2;
  const rBeakLower = mesh(new THREE.ConeGeometry(0.055, 0.20, 8), rBeakMat, rooster, 0, 0.955, 0.43);
  rBeakLower.rotation.x = Math.PI / 2;
  const rWattle = mesh(new THREE.SphereGeometry(0.08, 8, 6), M(0xe23b3b, { roughness: .7 }), rooster, 0, 0.86, 0.40);
  rWattle.scale.set(1, 1.6, 1);
  // dark eyes
  sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), rooster, -0.13, 1.08, 0.40);
  sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), rooster, 0.13, 1.08, 0.40);
  // two legs + proper bird feet (ankle sphere + three toe cones per foot) resting on the ground
  const rLegMat = M(0xff9f2e, { roughness: .7 });
  function roosterFoot(sideX) {
    cyl(0.045, 0.05, 0.22, 8, rLegMat, rooster, sideX, 0.11, 0.18);
    sphere(0.075, 8, 6, rLegMat, rooster, sideX, 0.035, 0.24);   // ankle ball
    for (let t = -1; t <= 1; t++) {                              // three toes spreading forward
      const toe = mesh(new THREE.ConeGeometry(0.028, 0.16, 6), rLegMat, rooster, sideX + t * 0.055, 0.035, 0.33);
      toe.rotation.x = Math.PI / 2 - 0.12;                       // point forward and slightly down
      toe.rotation.y = t * 0.38;                                 // fan the toes out sideways
    }
  }
  roosterFoot(-0.16);
  roosterFoot(0.16);
  // longer tail fan of cones on a pivot so it can wag — pointing back and up
  const roosterTailPivot = new THREE.Group();
  roosterTailPivot.position.set(0, 0.42, -0.40);
  rooster.add(roosterTailPivot);
  for (let i = -3; i <= 3; i++) {                                   // seven-feather grand fan — center longest, outer ones slightly lower
    const len = 0.75 + (1 - Math.abs(i) / 3) * 0.33;                // up to ~1.08 at the center
    const cone = mesh(new THREE.ConeGeometry(0.11, len, 8), rWingMat, roosterTailPivot, i * 0.16, 0.22 + Math.abs(i) * -0.03, -0.14);
    cone.rotation.x = -Math.PI / 2 + 0.55;   // point backwards and more up than the chicken's fan
    cone.rotation.z = i * 0.42;              // fan out sideways
  }
  shadowed(rooster);

  // ----- little heart balloon that floats up when you pet the chicken -----
  const heartCanvas = document.createElement('canvas');
  heartCanvas.width = heartCanvas.height = 64;
  const hctx = heartCanvas.getContext('2d');
  hctx.fillStyle = '#ff4d6d';
  hctx.beginPath(); hctx.arc(20, 24, 12, 0, TAU); hctx.fill();                       // left lobe
  hctx.beginPath(); hctx.arc(44, 24, 12, 0, TAU); hctx.fill();                       // right lobe
  hctx.beginPath(); hctx.moveTo(8, 30); hctx.lineTo(56, 30); hctx.lineTo(32, 58); hctx.closePath(); hctx.fill();   // bottom tip
  const heartTex = new THREE.CanvasTexture(heartCanvas);
  const HEART_POOL = [];
  for (let i = 0; i < 6; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTex, transparent: true, opacity: 0, depthWrite: false }));
    sp.scale.setScalar(0.5);
    sp.visible = false;
    world.add(sp);
    HEART_POOL.push({ sp: sp, life: 0, maxLife: 1, startX: 0, startY: 0, startZ: 0 });
  }
  let heartCursor = 0;
  function spawnHeart(x, y, z) {
    const p = HEART_POOL[heartCursor]; heartCursor = (heartCursor + 1) % HEART_POOL.length;
    p.sp.visible = true;
    p.startX = x !== undefined ? x : chicken.position.x;   // floats up from the spot where she was petted
    p.startY = y !== undefined ? y : chicken.position.y + 1.15;   // just above the chicken's head
    p.startZ = z !== undefined ? z : chicken.position.z;
    p.maxLife = 1.6 + rand() * 0.5;
    p.life = p.maxLife;
    p.sp.material.opacity = 0.95;
  }
  function updateHearts(dt) {
    for (const p of HEART_POOL) {
      if (!p.sp.visible) continue;
      p.life -= dt;
      if (p.life <= 0) { p.sp.visible = false; continue; }
      const ph = 1 - p.life / p.maxLife;                       // 0 → 1 over its lifetime
      p.sp.position.set(p.startX + Math.sin(ph * 5) * 0.25, p.startY + ph * 2.3, p.startZ);
      p.sp.scale.setScalar(0.40 + ph * 0.50);                   // grows as it rises
      p.sp.material.opacity = (1 - ph) * 0.95;                  // fades out near the top
    }
  }

  // ---------------- flowers / grass tufts / bushes / rocks ----------------
  const flowerColors = [0xff7eb3, 0xfff4f0, 0xb48be8, 0xffb347, 0xff5d73];
  const stemMat = M(0x3e7a2c, { roughness: 1 });
  // every flower the flying creatures can hover over (world position + head height) — filled in makeFlower below
  const flowers = [];
  function makeFlower(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    world.add(g);
    // random tilt so the flowers do not all face the same way
    g.rotation.y = rand() * TAU;
    const h = 0.34 + rand() * 0.42;
    cyl(0.022, 0.032, h, 6, stemMat, g, 0, h / 2, 0);
    // little leaf on the lower half of the stem (reads as a plant, not an umbrella)
    const leaf = mesh(new THREE.SphereGeometry(0.075, 8, 6), M(0x4f9c38, { roughness: 1 }), g, 0.06, h * 0.30, 0);
    leaf.scale.set(1.7, 0.32, 0.65);
    const head = new THREE.Group();
    head.position.y = h + 0.02;
    g.add(head);
    const col = pick(flowerColors);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const p = mesh(new THREE.SphereGeometry(0.075, 8, 6), M(col, { roughness: .7 }), head, Math.cos(a) * 0.105, 0, Math.sin(a) * 0.105);
      p.scale.set(1.15, 0.42, 1.15);
    }
    // a clearly visible yellow centre so the flower reads as a flower from above
    sphere(0.065, 8, 6, M(0xffd23f, { roughness: .7 }), head, 0, 0.02, 0);
    flowers.push({ x: x, z: z, headY: h + 0.04 });   // remember it so the flying creatures can find their way here
    return g;
  }
  // scatter flowers but keep the path and buildings clear
  const blocked = [{ x: -4.8, z: -3.6, r: 2.9 }, { x: 3.1, z: -6.4, r: 1.9 }, { x: -1.9, z: 7.4, r: 1.6 }, { x: MAILBOX_X, z: MAILBOX_Z, r: 0.9 }];
  for (let i = 0; i < 46; i++) {
    const a = rand() * TAU, d = 3 + rand() * 12.5;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked.some(b => Math.hypot(x - b.x, z - b.z) < b.r + 0.4)) continue;
    makeFlower(x, z);
  }
  // grass tufts
  const tuftMat = M(0x5aa83e, { roughness: 1 });
  for (let i = 0; i < 60; i++) {
    const a = rand() * TAU, d = 2 + rand() * 13.6;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked.some(b => Math.hypot(x - b.x, z - b.z) < b.r + 0.3)) continue;
    const t = mesh(new THREE.ConeGeometry(0.10 + rand() * 0.08, 0.28 + rand() * 0.22, 5), tuftMat, world, x, 0.14, z);
    t.rotation.y = rand() * TAU;
  }
  // bushes near the rim
  const bushMatA = M(0x3f8f3a, { roughness: .95, flatShading: true });
  const bushMatB = M(0x55a844, { roughness: .95, flatShading: true });
  for (let i = 0; i < 14; i++) {
    const a = rand() * TAU, d = 12.5 + rand() * 2.6;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked.some(b => Math.hypot(x - b.x, z - b.z) < b.r + 0.6)) continue;
    const r = 0.45 + rand() * 0.5;
    const b = mesh(new THREE.IcosahedronGeometry(r, 1), pick([bushMatA, bushMatB]), world, x, r * 0.55, z);
    b.rotation.set(rand() * TAU, rand() * TAU, rand() * TAU);
    shadowed(b);
  }
  // little rocks — keep the walkway clear: any rock that lands on the stone path is moved aside
  const rockMat = M(0x9a958c, { roughness: 1, flatShading: true });
  for (let i = 0; i < 18; i++) {
    const a = rand() * TAU, d = 4 + rand() * 11.5;
    let x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked.some(b => Math.hypot(x - b.x, z - b.z) < b.r + 0.5)) continue;
    const r = 0.18 + rand() * 0.30;
    let minPathD = Infinity;
    for (let t = 0; t <= 1.0001; t += 0.05) { const p = pathPoint(t); const dP = Math.hypot(x - p.x, z - p.y); if (dP < minPathD) minPathD = dP; }
    if (minPathD < 1.15) { x = -9.5; z = 4.5; }   // somewhere clear of the path, house, tree, car and mailbox
    const rk = mesh(new THREE.DodecahedronGeometry(r, 0), rockMat, world, x, r * 0.45, z);
    rk.rotation.set(rand() * TAU, rand() * TAU, rand() * TAU);
    shadowed(rk);
  }

  // ---------------- the little girl (with a blond braid on top of her head) ----------------
  const skinMat = M(0xf2c9a0, { roughness: .8 });
  const hairMat = M(0xCAA54D, { roughness: .55 });   // 15% darker than the original golden blond
  const dressMat = M(0xff5d7e, { roughness: .75 });
  const shoeMat = M(0x3a3550, { roughness: .8 });
  const bowMat = M(0xe23b57, { roughness: .6 });

  const girl = new THREE.Group();
  world.add(girl);
  girl.scale.setScalar(0.9);                       // little smaller so she can wear a red cape
  girl.userData.label = 'You! A girl with a braid';

  // legs (pivot at the hip so they can swing while walking)
  function makeLeg(side) {
    const pivot = new THREE.Group();
    pivot.position.set(0.16 * side, 0.62, 0);
    girl.add(pivot);
    cyl(0.105, 0.095, 0.52, 10, skinMat, pivot, 0, -0.26, 0);
    // rounder toe — a squashed sphere instead of a plain box
    const shoe = sphere(0.11, 10, 8, shoeMat, pivot, 0, -0.55, 0.08);
    shoe.scale.set(1.05, 0.72, 1.65);
    return { pivot: pivot };
  }
  const legL = makeLeg(-1), legR = makeLeg(1);

  // dress (a little flared skirt over the hips) — pleated hem via a sin(8θ) radius modulation so it reads as fabric folds
  const dressGeo = new THREE.CylinderGeometry(0.30, 0.46, 0.62, 28, 1, false);
  {
    const pos = dressGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const ang = Math.atan2(z, x);
      const y = pos.getY(i);                       // -0.31 .. +0.31 (local cylinder coords)
      const k = (y + 0.31) / 0.62;                 // 0 at the hem → 1 at the top
      const pleat = Math.sin(ang * 8) * 0.045 * (1 - k);   // strongest at the hem, fading up
      const r = Math.hypot(x, z) + pleat;
      if (r > 0.001) { pos.setX(i, Math.cos(ang) * r); pos.setZ(i, Math.sin(ang) * r); }
    }
    dressGeo.computeVertexNormals();
  }
  const dress = mesh(dressGeo, dressMat, girl, 0, 0.86, 0);
  // white hem ring at the bottom of the skirt (hugs the pleated edge) + a slim white waistband where the bodice meets the skirt
  const hem = mesh(new THREE.TorusGeometry(0.455, 0.045, 8, 28), M(0xffffff, { roughness: .7 }), girl, 0, 0.56, 0);
  hem.rotation.x = Math.PI / 2;
  const waistband = mesh(new THREE.TorusGeometry(0.315, 0.035, 8, 20), M(0xffffff, { roughness: .7 }), girl, 0, 1.13, 0);
  waistband.rotation.x = Math.PI / 2;

  // arms (pivot at the shoulder so they can swing while walking)
  function makeArm(side) {
    const pivot = new THREE.Group();
    pivot.position.set(0.34 * side, 1.18, 0);
    girl.add(pivot);
    // puff sleeve — a little ball of dress fabric at the shoulder so the arm reads as dressed in it
    const puff = sphere(0.13, 10, 8, dressMat, pivot, 0, -0.02, 0);
    puff.scale.set(1.15, 0.85, 1.05);
    cyl(0.085, 0.075, 0.46, 10, skinMat, pivot, 0, -0.23, 0);
    sphere(0.095, 10, 8, skinMat, pivot, 0, -0.50, 0);
    return { pivot: pivot };
  }
  const armL = makeArm(-1), armR = makeArm(1);

  // small neck cylinder so the head sits on a real neck instead of floating
  const neck = mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 10), skinMat, girl, 0, 1.30, 0);

  // head group (so the face can be turned independently of the body)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.52, 0);
  girl.add(headGroup);

  const faceSphere = sphere(0.30, 20, 14, skinMat, headGroup, 0, 0, 0);   // face / skull — slightly wider than tall so it reads as a round little face
  faceSphere.scale.set(1.04, 0.97, 1.0);
  const hairCap = sphere(0.315, 18, 12, hairMat, headGroup, 0, 0.10, -0.045);
  hairCap.scale.set(1.06, 0.78, 1.02);                                     // blond cap of hair
  // side strands framing the face
  const strandL = sphere(0.13, 10, 8, hairMat, headGroup, -0.27, -0.06, -0.03);
  strandL.scale.set(0.55, 1.9, 0.75);
  const strandR = sphere(0.13, 10, 8, hairMat, headGroup, 0.27, -0.06, -0.03);
  strandR.scale.set(0.55, 1.9, 0.75);

  // THE BRAID — a little fountain of golden hair: several fine strands shoot up from the crown
  // and curl back down like a burst of curls. Scaled 10% bigger than before (was 1.68) so it reads clearly on screen.
  const BRAID_SCALE = 1.848;   // 1.68 * 1.1
  const braid = new THREE.Group();
  braid.position.set(0, 0.33, -0.02);
  headGroup.add(braid);

  const strandCount = 7;
  for (let i = 0; i < strandCount; i++) {
    const a = (i / strandCount) * TAU + rand() * 0.35;   // spread around the crown
    const reach = (0.035 + rand() * 0.030) * BRAID_SCALE;   // how far out each strand arcs
    const height = (0.13 + rand() * 0.06) * BRAID_SCALE;     // peak height of the curl above the crown
    const dx = Math.cos(a) * reach, dz = Math.sin(a) * reach;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.02, 0),
      new THREE.Vector3(dx * 0.35, height * 0.55, dz * 0.35),
      new THREE.Vector3(dx, height, dz),
      new THREE.Vector3(dx * 1.18, height * 0.72, dz * 1.18)   // tip curls back down
    ]);
    mesh(new THREE.TubeGeometry(curve, 22, (0.032 - i * 0.002) * BRAID_SCALE, 7, false), hairMat, braid, 0, 0, 0);
    // little tufts of loose strands at the tip so it reads as a burst of hair
    const tip = curve.getPoint(1);
    for (let j = 0; j < 3; j++) {
      const off = new THREE.Vector3(rand() - 0.5, rand() * 0.06, rand() - 0.5).multiplyScalar(0.07 * BRAID_SCALE);
      sphere((0.022 + rand() * 0.010) * BRAID_SCALE, 8, 6, hairMat, braid, tip.x + off.x, tip.y + off.y, tip.z + off.z);
    }
  }
  // little red band where the fountain meets the crown + a tiny bow (kept from before)
  const band = mesh(new THREE.CylinderGeometry(0.125, 0.135, 0.08, 12), bowMat, braid, 0, 0.02, 0);
  const bowL = sphere(0.085, 8, 6, bowMat, braid, -0.115, 0.05, 0.03);
  bowL.scale.set(1.5, 0.55, 0.7);
  const bowR = sphere(0.085, 8, 6, bowMat, braid, 0.115, 0.05, 0.03);
  bowR.scale.set(1.5, 0.55, 0.7);

  // face details (visible when you turn around) — dark blue eyes
  const eyeMat = M(0x1d3f73, { roughness: .4 });
  sphere(0.035, 8, 6, eyeMat, headGroup, -0.11, 0.02, 0.285);
  sphere(0.035, 8, 6, eyeMat, headGroup, 0.11, 0.02, 0.285);
  const nose = mesh(new THREE.ConeGeometry(0.045, 0.09, 8), M(0xe3a97e, { roughness: .7 }), headGroup, 0, -0.06, 0.30);
  nose.rotation.x = Math.PI / 2;
  // rosy cheeks
  const cheekMat = M(0xf49aa6, { roughness: .9 });
  sphere(0.075, 8, 6, cheekMat, headGroup, -0.20, -0.09, 0.235);
  sphere(0.075, 8, 6, cheekMat, headGroup, 0.20, -0.09, 0.235);

  // ----- red cape — drapes from the shoulders down her back (never over the head/hair) -----
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 1.24, -0.30);           // attached at the neck / shoulder line, behind her
  girl.add(capePivot);
  const capeGeo = new THREE.PlaneGeometry(0.66, 0.95, 6, 10);
  {
    const pos = capeGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);                       // -0.475 .. +0.475
      const k = (y + 0.475) / 0.95;                 // 0 at the hem → 1 at the shoulders
      pos.setX(i, pos.getX(i) * (1.18 - 0.38 * k)); // wider at the hem than at the neck
      pos.setZ(i, -(1 - k) * 0.20);                 // bottom edge flares backward so it reads as flowing
    }
    capeGeo.computeVertexNormals();
  }
  mesh(capeGeo, M(0xd21f3c, { roughness: .8, side: THREE.DoubleSide }), capePivot, 0, -0.475, -0.05);

  shadowed(girl);

  // ---------------- clouds drifting in the sky ----------------
  // bright white with a slight emissive so they stay luminous even when backlit by the sun — dark blue-grey at night
  const cloudMat = new THREE.MeshStandardMaterial({ color: NIGHT ? 0x39466b : 0xffffff, roughness: 1, flatShading: true, emissive: NIGHT ? 0x27324e : 0xdfe9f5, emissiveIntensity: NIGHT ? .3 : .45 });
  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const c = new THREE.Group();
    const n = 3 + Math.floor(rand() * 3);
    for (let j = 0; j < n; j++) {
      // flatter, wider lobes with a little top puff so the cloud reads as soft and billowy instead of bare low-poly blobs
      const r = 1.2 + rand() * 1.6;
      const b = mesh(new THREE.IcosahedronGeometry(r, 1), cloudMat, c, (j - n / 2) * 1.7 + rand(), rand() * 0.8, rand() * 1.4);
      b.scale.set(1.25, 0.5, 1.05);
      if (rand() < 0.75) {                       // a smaller top puff on most lobes — the classic cloud silhouette
        const pr = r * (0.45 + rand() * 0.25);
        const p = mesh(new THREE.IcosahedronGeometry(pr, 1), cloudMat, c, b.position.x + (rand() - 0.5) * 0.8, b.position.y + r * 0.42, b.position.z + (rand() - 0.5) * 0.6);
        p.scale.set(1.15, 0.62, 1.0);
      }
    }
    const a = rand() * TAU, d = 40 + rand() * 60;
    c.position.set(Math.cos(a) * d, 18 + rand() * 22, Math.sin(a) * d);
    scene.add(c);
    clouds.push({ g: c, speed: 0.35 + rand() * 0.5 });
  }

  // ---------------- floating pollen / firefly glow for atmosphere ----------------
  const pCount = 220;
  const pPos = new Float32Array(pCount * 3);
  const pSeed = [];
  for (let i = 0; i < pCount; i++) {
    const a = rand() * TAU, d = Math.sqrt(rand()) * 15;
    pPos[i * 3] = Math.cos(a) * d;
    pPos[i * 3 + 1] = rand() * 9 + 0.4;
    pPos[i * 3 + 2] = Math.sin(a) * d;
    pSeed.push(rand() * TAU);
  }
  // soft round sprites (radial-gradient canvas texture) instead of square points
  const sparkCanvas = document.createElement('canvas');
  sparkCanvas.width = sparkCanvas.height = 64;
  const sctx = sparkCanvas.getContext('2d');
  const grad = sctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (NIGHT) {
    grad.addColorStop(0, 'rgba(226,250,178,1)');
    grad.addColorStop(0.35, 'rgba(214,244,158,0.85)');
    grad.addColorStop(1, 'rgba(200,235,140,0)');
  } else {
    grad.addColorStop(0, 'rgba(255,246,201,1)');
    grad.addColorStop(0.35, 'rgba(255,240,180,0.85)');
    grad.addColorStop(1, 'rgba(255,235,160,0)');
  }
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 64, 64);
  const sparkTex = new THREE.CanvasTexture(sparkCanvas);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: NIGHT ? 0xd9f7a8 : 0xfff6c9, size: 0.16, map: sparkTex, transparent: true, opacity: .85, depthWrite: false, alphaTest: 0.02 }));   // fireflies at night
  scene.add(points);

  // ---------------- three flying creatures that hover between the flowers (bees by day, fireflies at night) ----------------
  const beeBodyMat = M(0xffd23f, { roughness: .6 });
  const beeStripeMat = M(0x2b2119, { roughness: .7 });
  const beeWingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  // wing geometry shared by all bees — a flat oval whose pivot sits at the inner edge so it can flap about that point
  const beeWingGeo = new THREE.CircleGeometry(0.13, 10);
  beeWingGeo.rotateX(-Math.PI / 2);                       // lie flat (normal up)
  beeWingGeo.translate(0.11, 0, 0);                        // pivot at the inner edge — tip extends +X
  const fireflyCoreMat = new THREE.MeshBasicMaterial({ color: 0xf4ffb8 });   // bright self-lit core — reads as glowing at night

  function makeFlyer() {
    const g = new THREE.Group();
    if (NIGHT) {
      sphere(0.085, 10, 8, fireflyCoreMat, g, 0, 0, 0);                       // tiny bright body — no wings or stripes
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color: 0xd9f7a8, transparent: true, opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.scale.setScalar(1.05);                                             // soft halo around the core — pulses in updateBees
      g.add(glow);
      return { group: g, glow: glow };
    }
    const body = mesh(new THREE.SphereGeometry(0.13, 12, 9), beeBodyMat, g, 0, 0, 0);
    body.scale.set(1, 0.85, 1.35);                       // little golden oval — long axis along Z (forward)
    for (const z of [-0.02, -0.11]) {
      mesh(new THREE.TorusGeometry(0.115, 0.026, 6, 14), beeStripeMat, g, 0, 0, z);   // dark stripes around the body
    }
    sphere(0.075, 10, 8, beeStripeMat, g, 0, 0.01, 0.17);                       // dark head at the front
    const stinger = mesh(new THREE.ConeGeometry(0.035, 0.09, 6), beeStripeMat, g, 0, -0.02, -0.21);
    stinger.rotation.x = -Math.PI / 2;                                           // point backwards
    const wingL = mesh(beeWingGeo, beeWingMat, g, 0, 0.12, 0.02);
    wingL.scale.x = -1;                                                          // extends toward -X (left side of the body)
    const wingR = mesh(beeWingGeo, beeWingMat, g, 0, 0.12, 0.02);               // extends +X (right side)
    return { group: g, wingL: wingL, wingR: wingR };
  }

  const bees = [];   // kept under this name so the rest of the file (raycast, sound proximity) stays unchanged
  for (let i = 0; i < 3; i++) {
    const built = makeFlyer();
    world.add(built.group);
    built.group.userData.label = NIGHT ? 'A firefly' : 'A bee pollinating the flowers';
    const a = (i / 3) * TAU + rand() * 0.8;
    bees.push({
      group: built.group, wingL: built.wingL, wingR: built.wingR, glow: built.glow,
      pos: new THREE.Vector3(Math.cos(a) * 6, 2.4 + i * 0.7, Math.sin(a) * 6),   // logical position (rendered with a bob on top)
      heading: rand() * TAU, phase: rand() * TAU, speed: 2.9 + rand() * 0.5,
      mode: 'fly', timer: 0, targetIdx: Math.floor(rand() * flowers.length)
    });
  }

  // ---------------- pollen burst pool / firefly flash pool (tiny soft dots that drift down onto a flower when it is visited) ----------------
  const POLLEN_POOL = [];
  for (let i = 0; i < 48; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color: NIGHT ? 0xd9f7a8 : 0xffe08a, transparent: true, opacity: 0, depthWrite: false }));
    sp.scale.setScalar(0.14);
    sp.visible = false;
    world.add(sp);
    POLLEN_POOL.push({ sp: sp, life: 0, maxLife: 1, vel: new THREE.Vector3() });
  }
  let pollenCursor = 0;
  function spawnPollenBurst(x, y, z) {
    for (let i = 0; i < 9; i++) {
      const p = POLLEN_POOL[pollenCursor]; pollenCursor = (pollenCursor + 1) % POLLEN_POOL.length;
      p.sp.visible = true;
      p.sp.position.set(x + (rand() - 0.5) * 0.3, y + rand() * 0.15, z + (rand() - 0.5) * 0.3);
      const a = rand() * TAU, r = 0.25 + rand() * 0.45;
      p.vel.set(Math.cos(a) * r, 0.35 + rand() * 0.4, Math.sin(a) * r);
      p.maxLife = 0.9 + rand() * 0.7;
      p.life = p.maxLife;
      p.sp.scale.setScalar(0.10 + rand() * 0.08);
      p.sp.material.opacity = 0.95;
    }
  }
  function updatePollen(dt) {
    for (const p of POLLEN_POOL) {
      if (!p.sp.visible) continue;
      p.life -= dt;
      if (p.life <= 0) { p.sp.visible = false; continue; }
      p.vel.y -= 1.5 * dt;                       // gentle gravity — the burst drifts down onto the flower
      p.sp.position.x += p.vel.x * dt;
      p.sp.position.y += p.vel.y * dt;
      p.sp.position.z += p.vel.z * dt;
      const k = p.life / p.maxLife;
      p.sp.material.opacity = 0.95 * k;
    }
  }

  function updateBees(dt, t) {
    for (const b of bees) {
      const f = flowers[b.targetIdx];
      if (!f) continue;                                       // no flowers left — hover and wait
      const headY = f.headY + 0.42;                            // hover point above the flower head
      if (b.mode === 'fly') {
        const dx = f.x - b.pos.x, dy = headY - b.pos.y, dz = f.z - b.pos.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.28) {                                       // arrived — settle in and visit the flower
          b.mode = 'pollinate';
          b.timer = 1.3 + rand() * 1.4;
          spawnPollenBurst(f.x, f.headY + 0.15, f.z);
        } else {
          const step = Math.min(d, b.speed * dt);
          b.pos.x += (dx / d) * step;
          b.pos.y += (dy / d) * step;
          b.pos.z += (dz / d) * step;
        }
        // face the flower we are heading to
        const desired = Math.atan2(f.x - b.pos.x, f.z - b.pos.z);
        b.heading = dampAngle(b.heading, desired, 6, dt);
      } else {                                               // 'pollinate' — hover in a little orbit around the flower head
        b.timer -= dt;
        const ang = t * 2.4 + b.phase;
        b.pos.x = damp(b.pos.x, f.x + Math.cos(ang) * 0.22, 6, dt);
        b.pos.z = damp(b.pos.z, f.z + Math.sin(ang) * 0.22, 6, dt);
        b.pos.y = damp(b.pos.y, headY + Math.sin(t * 5 + b.phase) * 0.10, 8, dt);
        const desired = Math.atan2(f.x - b.pos.x, f.z - b.pos.z);
        b.heading = dampAngle(b.heading, desired, 6, dt);
        if (b.timer <= 0) {                                   // done — pick a different flower and fly on
          let next = Math.floor(rand() * flowers.length);
          if (flowers.length > 1 && next === b.targetIdx) next = (next + 1) % flowers.length;
          b.targetIdx = next;
          b.mode = 'fly';
        }
      }
      // render with a gentle bob and lateral sway on top of the logical position
      const bobY = Math.sin(t * 6 + b.phase) * 0.07;
      const swayX = Math.cos(t * 2.3 + b.phase) * 0.10, swayZ = Math.sin(t * 1.9 + b.phase) * 0.10;
      b.group.position.set(b.pos.x + swayX, b.pos.y + bobY, b.pos.z + swayZ);
      b.group.rotation.y = b.heading;
      if (NIGHT) {
        // the glow pulses like a real firefly — bright flash then dim, with a slow breathing on top
        const blink = Math.pow(0.5 + 0.5 * Math.sin(t * 3.1 + b.phase), 2.2);
        const breath = 0.85 + 0.15 * Math.sin(t * 1.7 + b.phase * 2);
        b.glow.material.opacity = (0.30 + 0.70 * blink) * breath;
        b.glow.scale.setScalar(0.75 + 0.55 * blink * breath);
      } else {
        // wings flap fast — the left wing is mirrored (scale.x = -1) so its rotation sign flips too
        const flap = Math.sin(t * 42 + b.phase) * 0.55;
        b.wingR.rotation.z = 0.35 + flap;
        b.wingL.rotation.z = -(0.35 + flap);
      }
    }
  }

  // ---------------- house wall segments + collision helpers (shared by the girl and the chicken) ----------------
  // The house is axis-aligned at world position (HOUSE_X, HOUSE_Z). Its walls are modelled as line
  // segments so the girl can walk through the open doorway while every other wall still blocks her.
  const HOUSE_X = -4.8, HOUSE_Z = -3.6;                       // world position of the house centre
  const houseWalls = [
    { ax: HOUSE_X - 1.8, az: HOUSE_Z + 1.5, bx: HOUSE_X - DOOR_HOLE_W / 2, bz: HOUSE_Z + 1.5 },   // front-left of the doorway
    { ax: HOUSE_X + DOOR_HOLE_W / 2, az: HOUSE_Z + 1.5, bx: HOUSE_X + 1.8, bz: HOUSE_Z + 1.5 },     // front-right of the doorway
    { ax: HOUSE_X - 1.8, az: HOUSE_Z - 1.5, bx: HOUSE_X + 1.8, bz: HOUSE_Z - 1.5 },           // back wall (full width)
    { ax: HOUSE_X - 1.8, az: HOUSE_Z - 1.5, bx: HOUSE_X - 1.8, bz: HOUSE_Z + 1.5 },            // left wall
    { ax: HOUSE_X + 1.8, az: HOUSE_Z - 1.5, bx: HOUSE_X + 1.8, bz: HOUSE_Z + 1.5 }             // right wall
  ];
  // An invisible barrier across the doorway — blocks walking movement while the door is shut (an open one lets her through).
  const doorBarrier = { ax: HOUSE_X - DOOR_HOLE_W / 2, az: HOUSE_Z + 1.5, bx: HOUSE_X + DOOR_HOLE_W / 2, bz: HOUSE_Z + 1.5 };

  // Push a point out of a line segment (circle vs. segment) — returns the corrected [x, z] or null.
  function collideSegment(px, pz, seg, radius) {
    const dx = seg.bx - seg.ax, dz = seg.bz - seg.az;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-9) return null;
    let t = ((px - seg.ax) * dx + (pz - seg.az) * dz) / len2;
    t = clamp(t, 0, 1);
    const cx = seg.ax + dx * t, cz = seg.az + dz * t;
    let ox = px - cx, oz = pz - cz;
    const d = Math.hypot(ox, oz);
    if (d < radius && d > 1e-6) {
      const s = radius / d;                       // push out along the radial direction
      return [cx + ox * s, cz + oz * s];
    } else if (d <= 1e-6) {
      // exactly on the segment: push perpendicular to it instead
      const inv = 1 / Math.sqrt(len2);
      return [cx - dz * inv * radius, cz + dx * inv * radius];
    }
    return null;                                     // no collision — leave the point alone
  }

  // ----- car body footprint — a rotated rectangle matching the mesh (wheels reach ±0.97 in x, body reaches ±1.625 in z; front is local +z) -----
  const CAR_HALF_W = 1.15, CAR_HALF_L = 1.75;   // side clearance matches the old circle radius (no regression); ends extended past the body

  // Push a point out of the car's rotated-rectangle footprint — returns corrected [x, z] or null (no collision)
  function collideCarBox(px, pz, radius) {
    const dx = px - carState.x, dz = pz - carState.z;
    const cosH = Math.cos(carState.heading), sinH = Math.sin(carState.heading);
    let lx = dx * cosH - dz * sinH, lz = dx * sinH + dz * cosH;   // world → local (rotate by -heading)
    const halfW = CAR_HALF_W, halfL = CAR_HALF_L;
    const cx = clamp(lx, -halfW, halfW), cz = clamp(lz, -halfL, halfL);   // closest point on the footprint
    let ox = lx - cx, oz = lz - cz;                                        // offset from that point
    const d = Math.hypot(ox, oz);
    if (d < radius && d > 1e-6) {
      // outside but within `radius` of the footprint — push out to exactly `radius` distance
      const sc = radius / d;
      lx = cx + ox * sc; lz = cz + oz * sc;
    } else if (d <= 1e-6) {
      // inside the footprint or essentially on it — push out along the axis of least penetration
      const penX = halfW - Math.abs(lx), penZ = halfL - Math.abs(lz);
      if (penX < penZ) lx = Math.sign(lx || 1) * (halfW + radius);   // push out through the nearer side
      else lz = Math.sign(lz || 1) * (halfL + radius);                // …or the nearer end
    } else {
      return null;                                                    // already far enough — no collision
    }
    const wx = lx * cosH + lz * sinH, wz = -lx * sinH + lz * cosH;   // local → world (rotate by +heading)
    return [carState.x + wx, carState.z + wz];
  }

  // ---------------- collision circles (keep you on the island & out of things) ----------------
  const chickenCollider = { x: NIGHT ? NIGHT_CHICKEN_START.x : DAY_CHICKEN_START.x, z: NIGHT ? NIGHT_CHICKEN_START.z : DAY_CHICKEN_START.z, r: 0.55, followChicken: true };   // chicken — you can walk up to it but not through
  const roosterCollider = { x: -7.8, z: 2.6, r: 0.55, followRooster: true };        // rooster — same idea, you can walk up to it but not through
  const carCollider = { x: -1.9, z: 7.4, halfW: CAR_HALF_W, halfL: CAR_HALF_L, followCar: true };   // box footprint — synced from carState each frame
  const colliders = [
    { x: 3.1, z: -6.4, r: 1.30 },     // tree trunk
    { x: MAILBOX_X, z: MAILBOX_Z, r: 0.30 },   // mailbox post
    ...(NIGHT ? [] : [carCollider]),           // box footprint of the car — gone at night
    chickenCollider                       // the rooster is hidden at start — its collider is added only once it's revealed (see revealRooster)
  ];

  // ---------------- the chicken wanders around from time to time ----------------
  const chickenHome = new THREE.Vector3(NIGHT ? NIGHT_CHICKEN_START.x : DAY_CHICKEN_START.x, 0, NIGHT ? NIGHT_CHICKEN_START.z : DAY_CHICKEN_START.z);   // where it usually naps — south-west in open grass (day and night alike)
  let chickenState = 'idle';            // 'idle' (resting) or 'walk' (heading to a chosen spot)
  let chickenFollow = false;            // true while she is inside the house with an open door — the little chicken follows her in
  let chickenInHouseSince = null;       // timestamp when the chicken entered the house with an open door — if the door isn't closed within 5 s it leaves through the open doorway (never while she is inside)
  let chickenWalkElapsed = 0;           // time spent walking toward the current target — aborts a stuck walk (e.g. door shut mid-walk)
  let chickenTimer = 1.2 + rand() * 1.8;     // time until it decides to move again
  const chickenTarget = new THREE.Vector3(chickenHome.x, 0, chickenHome.z);
  let chickenWalkPhase = 0;                       // accumulated walk cycle used for the walking bob

  // Obstacles the animals must avoid: every wall segment of the house plus the tree trunk and car body.
  function animalObstacles() {
    // a shut door blocks the animals from entering/exiting through the doorway — an open one lets them pass
    return [...houseWalls, ...colliders.filter(c => !c.followChicken && !c.followOzzy && !c.followRooster), ...aliveFenceSegments(), ...(doorOpen ? [] : [doorBarrier])];
  }

  // A straight line from a to b is clear of the girl if no sampled point (excluding the very start) comes within ~4.5 m of her —
  // before being caught, the chicken must never walk toward/through her or it will oscillate back and forth.
  function pathClearOfGirl(a, b) {
    for (let i = 1; i <= 8; i++) {                       // skip t=0 — the start point is allowed to be close by
      const t = i / 8;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      if (Math.hypot(x - girlPos.x, z - girlPos.z) < 4.5) return false;
    }
    return true;
  }

  // A straight line from a to b is clear if no sampled point (excluding the very start, which may sit
  // inside an exclusion zone because the animals nap right next to things) hits an obstacle.
  function pathClear(a, b, obstacles) {
    for (let i = 1; i <= 8; i++) {                       // skip t=0 — the start point is allowed to be close by
      const t = i / 8;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      for (const o of obstacles) {
        if (o.ax !== undefined) {                       // wall segment — use the same circle-vs-segment test as the girl
          const hit = collideSegment(x, z, o, 0.30);
          if (hit) return false;
        } else if (o === carCollider) {               // box-shaped car body — blocked inside the expanded footprint
          if (collideCarBox(x, z, 0.30)) return false;
        } else {                                        // circular obstacle
          if (Math.hypot(x - o.x, z - o.z) < o.r + 0.30) return false;
        }
      }
    }
    return true;
  }

  // Push an animal (chicken, rooster or Ozzy) out of walls / fence segments / circular obstacles — same approach as the girl's collision response.
  // `others` is the list of pet colliders it must keep clear of (the other animals).
  function pushPetOut(petGroup, others) {
    const radius = 0.30;                       // body radius used for wall/fence tests (matches pathClear)
    let px = petGroup.position.x, pz = petGroup.position.z;
    for (const w of houseWalls) {
      const hit = collideSegment(px, pz, w, radius);
      if (hit) { px = hit[0]; pz = hit[1]; }
    }
    // a shut door blocks the animals from entering/exiting through the doorway — an open one lets them pass
    if (!doorOpen) {
      const hitDoor = collideSegment(px, pz, doorBarrier, radius);
      if (hitDoor) { px = hitDoor[0]; pz = hitDoor[1]; }
    }
    for (const s of aliveFenceSegments()) {
      const hit = collideSegment(px, pz, s, radius);
      if (hit) { px = hit[0]; pz = hit[1]; }
    }
    // circular obstacles — tree trunk and mailbox post (the car body is handled separately below)
    const circles = [{ x: 3.1, z: -6.4, r: 1.30 }, { x: MAILBOX_X, z: MAILBOX_Z, r: 0.30 }];
    for (const c of circles) {
      const dx = px - c.x, dz = pz - c.z;
      const d = Math.hypot(dx, dz);
      if (d < c.r + radius && d > 1e-6) {
        const s = (c.r + radius) / d;
        px = c.x + dx * s; pz = c.z + dz * s;
      }
    }
    // the car body — box footprint, same clearance as the circular obstacles (gone at night)
    if (!NIGHT) {
      const hitCar = collideCarBox(px, pz, radius);
      if (hitCar) { px = hitCar[0]; pz = hitCar[1]; }
    }
    // the other pets are obstacles too — keep them from overlapping each other
    for (const other of others) {
      const dx = px - other.x, dz = pz - other.z;
      const d = Math.hypot(dx, dz);
      if (d < other.r + radius && d > 1e-6) {
        const s = (other.r + radius) / d;
        px = other.x + dx * s; pz = other.z + dz * s;
      }
    }
    petGroup.position.x = px; petGroup.position.z = pz;
  }

  // Night level — is an animal backed against an alive fence segment while running away from her?
  // True when it sits within ~0.45 m of a segment and its away-from-her direction pushes into that segment.
  function backedAgainstFence(px, pz, dirX, dirZ) {
    for (const s of aliveFenceSegments()) {
      const dx = s.bx - s.ax, dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz; if (len2 < 1e-9) continue;
      let t = ((px - s.ax) * dx + (pz - s.az) * dz) / len2;
      t = clamp(t, 0, 1);
      const cx = s.ax + dx * t, cz = s.az + dz * t;
      const ox = px - cx, oz = pz - cz;                       // animal → closest point on the segment (pointing away from it is this vector)
      const d = Math.hypot(ox, oz);
      if (d > 0.45 || d < 1e-6) continue;
      // moving along `awayDir` pushes INTO the segment when it has a component toward that point — i.e. opposite to this vector
      if (dirX * ox + dirZ * oz < 0) return true;
    }
    return false;
  }

  // Night level — hop target for an animal backed against the fence: leap into/past the pen instead of sliding along it.
  function fenceHopTarget(px, pz, dirX, dirZ) {
    const inside = px > FENCE_MIN_X && px < FENCE_MAX_X && pz > FENCE_MIN_Z && pz < FENCE_MAX_Z;
    let toX, toZ;
    if (inside) {                       // already in the pen — leap over/past her into the interior (same idea as the rim hop)
      const dGirl = Math.hypot(girlPos.x - px, girlPos.z - pz) || 1;
      toX = girlPos.x + ((girlPos.x - px) / dGirl) * 1.9;   // past her on the far side from the animal — same idea as the rim hop
      toZ = girlPos.z + ((girlPos.z - pz) / dGirl) * 1.9;
    } else {                             // outside — leap into the pen, clamped to interior margins
      toX = px + dirX * 2.6;
      toZ = pz + dirZ * 2.6;
    }
    toX = clamp(toX, FENCE_MIN_X + 0.45, FENCE_MAX_X - 0.45);
    toZ = clamp(toZ, FENCE_MIN_Z + 0.45, FENCE_MAX_Z - 0.45);
    return { x: toX, z: toZ };
  }

  // night — timestamp until which the west-half wander bias is suspended (chase/flee + ~10 s after it ends) so she can force them near the fence pen
  let nightWanderSuspendedUntil = 0;

  function pickChickenTarget() {
    // shut door + chicken inside the house — nowhere sensible to go; stay put and wait it out
    if (!doorOpen && Math.abs(chicken.position.x - HOUSE_X) < 1.9 && Math.abs(chicken.position.z - HOUSE_Z) < 1.6) return null;
    // shut door + girl inside the house and the chicken near her (footprint + doorway/path side) — stay put instead of wandering away
    const girlInsideFootprint = Math.abs(girlPos.x - HOUSE_X) < 1.9 && Math.abs(girlPos.z - HOUSE_Z) < 1.6;
    if (!doorOpen && girlInsideFootprint && Math.abs(chicken.position.x - HOUSE_X) < 3.0 && Math.abs(chicken.position.z - HOUSE_Z) < 2.6) return null;
    for (let attempt = 0; attempt < 20; attempt++) {
      let tx, tz;
      if (NIGHT && nowSec < nightWanderSuspendedUntil) {
        // recently chased — no west-half bias; wander anywhere on the island so she can force them near the fence pen
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // same as day behavior
        tx = chickenHome.x + Math.cos(a) * r;
        tz = chickenHome.z + Math.sin(a) * r;
      } else if (NIGHT) {
        // night — wander on the west half of the planet (away from the fence pen on the east side)
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // around home as before
        tx = chickenHome.x + Math.cos(a) * r;
        tz = chickenHome.z + Math.sin(a) * r;
        if (tx >= -0.3) continue;                      // stay on the west half of the island — reject east-side picks and try again
      } else {
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // wander across the whole island (day behavior unchanged)
        tx = chickenHome.x + Math.cos(a) * r;
        tz = chickenHome.z + Math.sin(a) * r;
      }
      if (Math.hypot(tx, tz) > 14.2) continue;           // stay on the island
      const dGirl = Math.hypot(tx - girlPos.x, tz - girlPos.z);
      if (petCount < 3 && dGirl < 4.5) continue;         // before being caught — don't wander close to her (no oscillation while she stands still)
      const cand = new THREE.Vector3(tx, 0, tz);
      if (petCount < 3 && !pathClearOfGirl(chicken.position, cand)) continue;   // before being caught — don't walk a path that passes close to her either
      if (pathClear(chicken.position, cand, animalObstacles())) return cand;    // straight line must not clip obstacles
    }
    return null;                                       // nowhere sensible — stay put and try again later
  }

  // ------------------------ the rooster always runs from you — never stops and never lays eggs ------------------------
  const roosterHome = new THREE.Vector3(-7.8, 0, 2.6);   // where it usually naps in open grass on the west side of the island
  let roosterState = 'idle';            // 'idle' (resting) or 'walk' (heading to a chosen spot)
  let roosterTimer = 1.2 + rand() * 1.8;     // time until it decides to move again
  const roosterTarget = new THREE.Vector3(roosterHome.x, 0, roosterHome.z);
  let roosterWalkPhase = 0;                       // accumulated walk cycle used for the walking bob
  let roosterHop = null;                       // mid-hop arc state (null when not hopping) — same rim leap as the chicken
  let roosterWalkElapsed = 0;           // time spent walking toward the current target — aborts a stuck walk (e.g. door shut mid-walk)
  let roosterRevealed = false;                // both levels — true once she jumps under the tree with Ozzy on her head and the hidden rooster leaps out from behind it

  function revealRooster() {
    if (roosterRevealed) return;                   // already revealed — he's back in the world now, no need to pop him out again
    roosterRevealed = true;
    const dxh = girlPos.x - TREE_X, dzh = girlPos.z - TREE_Z;   // tree → girl direction — he leaps out from behind the trunk toward her and past her
    let dl = Math.hypot(dxh, dzh);
    if (dl < 0.01) { dxh = 1; dzh = 0; dl = 1; }                 // she's right on the trunk — pick any direction
    const dirX = dxh / dl, dirZ = dzh / dl;
    const startX = TREE_X - dirX * 1.1, startZ = TREE_Z - dirZ * 1.1;   // just behind the trunk (far side from her) — he was hiding there
    let toX = girlPos.x + dirX * 1.9, toZ = girlPos.z + dirZ * 1.9;     // land past her into view
    const rrT = Math.hypot(toX, toZ); if (rrT > 14.0) { const s = 14.0 / rrT; toX *= s; toZ *= s; }   // keep the landing spot on the island
    rooster.position.set(startX, 0, startZ);
    rooster.visible = true;                       // out from hiding — he's back in the world now
    colliders.push(roosterCollider);              // you can walk up to him again (he was never in it at night)
    roosterHop = { t: 0, dur: 0.55, fromX: startX, fromZ: startZ, toX: toX, toZ: toZ };   // the same rim-leap arc as his normal hops
    playSound('rooster', 1.0);                    // its sound plays only when it jumps — this is a jump too
  }

  function pickRoosterTarget() {
    // shut door + rooster inside the house — nowhere sensible to go; stay put and wait it out
    if (!doorOpen && Math.abs(rooster.position.x - HOUSE_X) < 1.9 && Math.abs(rooster.position.z - HOUSE_Z) < 1.6) return null;
    // shut door + girl inside the house and the rooster near her (footprint + doorway/path side) — stay put instead of wandering away
    const girlInsideFootprint = Math.abs(girlPos.x - HOUSE_X) < 1.9 && Math.abs(girlPos.z - HOUSE_Z) < 1.6;
    if (!doorOpen && girlInsideFootprint && Math.abs(rooster.position.x - HOUSE_X) < 3.0 && Math.abs(rooster.position.z - HOUSE_Z) < 2.6) return null;
    for (let attempt = 0; attempt < 20; attempt++) {
      let tx, tz;
      if (NIGHT && nowSec < nightWanderSuspendedUntil) {
        // recently chased — no west-half bias; wander anywhere on the island so she can force them near the fence pen
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // same as day behavior
        tx = roosterHome.x + Math.cos(a) * r;
        tz = roosterHome.z + Math.sin(a) * r;
      } else if (NIGHT) {
        // night — wander on the west half of the planet (away from the fence pen on the east side)
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // around home as before
        tx = roosterHome.x + Math.cos(a) * r;
        tz = roosterHome.z + Math.sin(a) * r;
        if (tx >= -0.3) continue;                      // stay on the west half of the island — reject east-side picks and try again
      } else {
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // wander across the whole island (day behavior unchanged)
        tx = roosterHome.x + Math.cos(a) * r;
        tz = roosterHome.z + Math.sin(a) * r;
      }
      if (Math.hypot(tx, tz) > 14.2) continue;           // stay on the island
      const dGirl = Math.hypot(tx - girlPos.x, tz - girlPos.z);
      if (dGirl < 4.5) continue;         // always — never wander close to her (no oscillation while she stands still)
      const cand = new THREE.Vector3(tx, 0, tz);
      if (!pathClearOfGirl(rooster.position, cand)) continue;   // never walk a path that passes close to her either
      if (pathClear(rooster.position, cand, animalObstacles())) return cand;    // straight line must not clip obstacles
    }
    return null;                                       // nowhere sensible — stay put and try again later
  }

  function updateRooster(dt, t) {
    let roosterFleeing = false;                       // declared here so the animation below can see it
    if (roosterHop) {
      // mid-hop — arc over/past the girl instead of clamping at the rim
      roosterFleeing = true;
      if (NIGHT) nightWanderSuspendedUntil = nowSec + 10;   // chase/flee — west-half wander stays suspended for ~10 s after it ends
      roosterHop.t += dt / roosterHop.dur;
      const k = Math.min(1, roosterHop.t);
      rooster.position.x = lerp(roosterHop.fromX, roosterHop.toX, k);
      rooster.position.z = lerp(roosterHop.fromZ, roosterHop.toZ, k);
      rooster.position.y = Math.sin(k * Math.PI) * 1.6;                       // little arc over the grass
      const dxh = roosterHop.toX - roosterHop.fromX, dzh = roosterHop.toZ - roosterHop.fromZ;
      if (Math.hypot(dxh, dzh) > 0.01) rooster.rotation.y = damp(rooster.rotation.y, Math.atan2(dxh, dzh), 10, dt);
      if (k >= 1) {                               // hop complete — the rooster never lays eggs, so nothing drops here
        roosterHop = null; rooster.position.y = 0;
      }
    } else {
      const fdx = rooster.position.x - girlPos.x, fdz = rooster.position.z - girlPos.z;
      const fd = Math.hypot(fdx, fdz);
      if (fd < 4.0 && fd > 1e-6) {                       // too close — run away faster than you can walk (no petCount gate — it never stops)
        roosterFleeing = true;
        if (NIGHT) nightWanderSuspendedUntil = nowSec + 10;   // chase/flee — west-half wander stays suspended for ~10 s after it ends
        const rrNow = Math.hypot(rooster.position.x, rooster.position.z);
        let doHop = false;
        if (rrNow > 13.2) {                              // backed against the rim — leap over/past the girl instead of clamping at the edge
          const dirX = -fdx / fd, dirZ = -fdz / fd;      // toward the girl (and past her into the island interior)
          let toX = girlPos.x + dirX * 1.9, toZ = girlPos.z + dirZ * 1.9;
          const rrT = Math.hypot(toX, toZ); if (rrT > 14.0) { const s = 14.0 / rrT; toX *= s; toZ *= s; }
          // don't hop into the fenced area while any segment is alive — fall back to normal flee movement instead (night level allows landing inside the empty fence)
          const inFence = aliveFenceSegments().length > 0 && toX > FENCE_MIN_X - 0.3 && toX < FENCE_MAX_X + 0.3 && toZ > FENCE_MIN_Z - 0.3 && toZ < FENCE_MAX_Z + 0.3;
          // don't hop into the house either — fall back to normal flee movement instead
          const inHouse = Math.abs(toX - HOUSE_X) < 2.15 && Math.abs(toZ - HOUSE_Z) < 1.85;
          if ((NIGHT || !inFence) && !inHouse) {
            roosterHop = { t: 0, dur: 0.55, fromX: rooster.position.x, fromZ: rooster.position.z, toX: toX, toZ: toZ };
            playSound('rooster', 1.0);   // the rooster leaps over you — its sound plays only on each jump
            doHop = true;
          }
        }
        if (!doHop && NIGHT && backedAgainstFence(rooster.position.x, rooster.position.z, fdx / fd, fdz / fd)) {   // night level — backed against a fence segment while running away → leap into/past the pen instead of sliding along it
          const hopTarget = fenceHopTarget(rooster.position.x, rooster.position.z, fdx / fd, fdz / fd);
          roosterHop = { t: 0, dur: 0.55, fromX: rooster.position.x, fromZ: rooster.position.z, toX: hopTarget.x, toZ: hopTarget.z };
          playSound('rooster', 1.0);   // the rooster leaps into/past the pen — its sound plays only on each jump
          doHop = true;
        }
        if (!doHop) {
          // normal flee movement — collision-aware so it slides around walls/fences instead of walking through them
          rooster.position.x += (fdx / fd) * 7.2 * dt;
          rooster.position.z += (fdz / fd) * 7.2 * dt;
          pushPetOut(rooster, [chickenCollider, ozzyCollider]);   // keep it out of walls / fences / the other pets — same as the chicken's flee movement
          const rr = Math.hypot(rooster.position.x, rooster.position.z);   // keep it on the island
          if (rr > 14.0) { const s = 14.0 / rr; rooster.position.x *= s; rooster.position.z *= s; }
          rooster.rotation.y = damp(rooster.rotation.y, Math.atan2(fdx, fdz), 8, dt);
        }
      }
    }

    if (!roosterFleeing && !roosterHop) {
      // ----- wander / rest — same calm behavior as the chicken when she is far away -----
      if (roosterState === 'idle' || roosterState === 'rest') {
        roosterTimer -= dt;
        if (roosterTimer <= 0) {
          const target = pickRoosterTarget();
          if (target) { roosterTarget.copy(target); roosterState = 'walk'; roosterWalkElapsed = 0; }
          else roosterTimer = 1 + rand() * 2;                       // nowhere sensible — wait and try again later
        }
      } else {                                               // 'walk' — head to the chosen spot
        const dx = roosterTarget.x - rooster.position.x, dz = roosterTarget.z - rooster.position.z;
        const d = Math.hypot(dx, dz);
        roosterWalkElapsed += dt;                                // abort if stuck for too long (e.g. door shut mid-walk)
        if (roosterWalkElapsed > 8) { roosterState = 'rest'; roosterTimer = 1 + rand() * 2; roosterWalkElapsed = 0; }
        else if (d < 0.12) {                                        // arrived — settle down and rest for a while
          roosterState = 'rest';
          roosterTimer = 1.5 + rand() * 2.5;
        } else {
          const moveStep = Math.min(d, 2.6 * dt);                     // slow wander speed — same as the little chicken
          rooster.position.x += (dx / d) * moveStep;
          rooster.position.z += (dz / d) * moveStep;
          pushPetOut(rooster, [chickenCollider, ozzyCollider]);   // keep it out of walls / fences / the other pets — same as the chicken's wander movement
          const rr = Math.hypot(rooster.position.x, rooster.position.z);   // keep it on the island
          if (rr > 14.0) { const s = 14.0 / rr; rooster.position.x *= s; rooster.position.z *= s; }
          rooster.rotation.y = damp(rooster.rotation.y, Math.atan2(dx, dz), 8, dt);
        }
      }
    }

    // ----- tail wag + bob while walking/fleeing (same look as the chicken's calm pose) -----
    const rAsleep = roosterState === 'rest' && !roosterFleeing;
    const rWalking = roosterState === 'walk' || roosterFleeing;
    if (rWalking) roosterWalkPhase += dt * 2.6;                       // accumulate a walk cycle so the bob stays in sync with movement
    roosterTailPivot.rotation.y = Math.sin(t * (rAsleep ? 1.2 : rWalking ? 4.5 : 2.6)) * (rAsleep ? 0.18 : 0.35);
    if (roosterHop) {
      // mid-hop — the arc owns rooster.position.y, don't fight it with the damp
      roosterTailPivot.rotation.z = damp(roosterTailPivot.rotation.z, 0, 6, dt);
    } else {
      const targetY = rAsleep ? -0.055 : rWalking ? Math.abs(Math.sin(roosterWalkPhase)) * 0.07 : 0;
      rooster.position.y = damp(rooster.position.y, targetY, 8, dt);
      roosterTailPivot.rotation.z = damp(roosterTailPivot.rotation.z, 0, 6, dt);
    }
    // keep the collision circle glued to him so you can still walk up to it
    roosterCollider.x = rooster.position.x;
    roosterCollider.z = rooster.position.z;
  }

  // ----- pet tracking + egg mechanic: until the chicken is petted 3 times it flees from you; every catch drops an egg -----
  let petCount = 0;                       // how many times the little chicken has been petted (3 → it moves normally again)
  const eggs = [];                        // { group } — the little eggs lying on the ground, or null once picked up / deposited
  let eggsInHand = 0;                     // how many eggs she is carrying (needed for the basket)
  let eggsInBasket = 0;                   // how many eggs are in the basket (5 → it lowers and opens the house door)
  let basketFull = false;                 // true once five eggs are in — the basket has lowered and the door is open
  let basketAnim = null;                  // { t, dur } while the basket slides down on its ropes
  let doorAnim = null;                    // { t, dur, from, to } while the wooden door swings open or shut
  let doorOpen = false;                   // true while the wooden door is open — she can walk through the doorway (and animals too)

  // Start a smooth swing of the wooden door toward its target state. Retargeting mid-swing is allowed, so rapid presses feel responsive.
  function startDoorSwing(open) {
    const target = open ? -2.05 : 0;                       // swings toward the path side / shut again
    if (doorOpen === open && !doorAnim) return;            // already in that state — nothing to do
    doorAnim = { t: 0, dur: 1.6, from: doorGroup.rotation.y, to: target };
    playSound('door', 0.85);
    doorOpen = open;                                       // the way through opens/closes as soon as the swing starts
  }

  function makeEggMesh() {
    const g = new THREE.Group();
    // little white oval — reads as an egg from above (double size so it is easier to spot)
    const e = sphere(0.17, 10, 8, M(0xfdf6e3, { roughness: .55 }), g, 0, 0.22, 0);
    e.scale.set(1, 1.35, 1);
    shadowed(g);
    return g;
  }

  function spawnEggNearChicken() {
    if (basketFull) return;               // no more eggs once the basket is full and the door is open
    const a = rand() * TAU, dist = 0.9 + rand() * 0.8;     // land 0.9–1.7 m from the chicken in a random direction
    let ex = chicken.position.x + Math.cos(a) * dist, ez = chicken.position.z + Math.sin(a) * dist;
    const rr = Math.hypot(ex, ez); if (rr > 14.2) { const s = 14.2 / rr; ex *= s; ez *= s; }   // keep the landing spot on the island
    const g = makeEggMesh();
    g.position.set(ex, 0, ez);
    world.add(g);
    eggs.push({ group: g });
  }

  // ----- hint letters: interacting with the mailbox drops three little letters nearby — each one is a tiny clue -----
  const HINT_LETTER_TEXTS = NIGHT ? ['Dad fixed the fence.', 'Find rooster.', 'Catch them poultry!'] : ['Free Ozzy.', 'Collect 5 eggs.', 'Eat some apples.'];   // night — the mail tells her Dad fixed the fence and to find/catch the poultry
  const hintLetters = [];                 // { group, text } — the letter lying on the ground, or null once picked up
  let hintLettersSpawned = false;         // true once the mailbox has dropped its three letters (only one set at a time)

  function makeHintLetterMesh(text) {
    const g = new THREE.Group();
    // little white card with dark wrapped text drawn on it (canvas texture) so it reads as a letter from above
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 192;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fffdf5';
    ctx.strokeStyle = '#2c3a4d';
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    const r = 22, x0 = 10, y0 = 10, w = 236, h = 172;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.arcTo(x0 + w, y0, x0 + w, y0 + h, r);
    ctx.arcTo(x0 + w, y0 + h, x0, y0 + h, r);
    ctx.arcTo(x0, y0 + h, x0, y0, r);
    ctx.arcTo(x0, y0, x0 + w, y0, r);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // wrapped dark text — word-wrapped onto as many lines as it needs
    ctx.fillStyle = '#2c3a4d';
    ctx.font = 'bold 30px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const words = text.split(' ');
    const lines = []; let line = '';
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > w - 44 && line) { lines.push(line); line = word; }
      else line = test;
    }
    if (line) lines.push(line);
    const lineH = 40;
    const centerY = y0 + h / 2;                       // vertical centre of the card
    const startY = centerY - ((lines.length - 1) * lineH) / 2;
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], x0 + w / 2, startY + i * lineH);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    const plane = mesh(new THREE.PlaneGeometry(0.62, 0.46), mat, g, 0, 0, 0);
    plane.rotation.x = -Math.PI / 2 + 0.28;   // lying mostly flat with a slight tilt toward the camera side
    return g;
  }

  function spawnHintLetters() {
    if (hintLettersSpawned) return;           // only one set of letters at a time — silently ignore repeat presses
    hintLettersSpawned = true;
    const spots = [];
    for (let i = 0; i < 3; i++) {             // three different places — spread around the mailbox, well apart from each other
      let placed = null;
      for (let attempt = 0; attempt < 12 && !placed; attempt++) {
        const a = rand() * TAU, dist = 1.2 + rand() * 1.2;   // land 1.2–2.4 m from the mailbox in a random direction
        let lx = MAILBOX_X + Math.cos(a) * dist, lz = MAILBOX_Z + Math.sin(a) * dist;
        const rr = Math.hypot(lx, lz); if (rr > 14.2) { const s = 14.2 / rr; lx *= s; lz *= s; }   // keep the landing spot on the island
        // keep the letters on the lawn — never inside the house footprint (with a little margin)
        if (Math.abs(lx - HOUSE_X) < 2.15 && Math.abs(lz - HOUSE_Z) < 1.85) continue;
        if (spots.some(p => Math.hypot(lx - p[0], lz - p[1]) < 1.5)) continue;   // keep the three letters well apart
        placed = [lx, lz];
      }
      if (!placed) {                          // fallback — drop it right next to the mailbox anyway, but still off the house
        for (let attempt = 0; attempt < 12 && !placed; attempt++) {
          const a = rand() * TAU;
          let lx = MAILBOX_X + Math.cos(a) * 1.2, lz = MAILBOX_Z + Math.sin(a) * 1.2;
          const rr = Math.hypot(lx, lz); if (rr > 14.2) { const s = 14.2 / rr; lx *= s; lz *= s; }
          if (Math.abs(lx - HOUSE_X) < 2.15 && Math.abs(lz - HOUSE_Z) < 1.85) continue;   // never inside the house footprint
          placed = [lx, lz];
        }
        if (!placed) {                        // last resort — drop it right next to the mailbox anyway
          const a = rand() * TAU;
          let lx = MAILBOX_X + Math.cos(a) * 1.2, lz = MAILBOX_Z + Math.sin(a) * 1.2;
          const rr = Math.hypot(lx, lz); if (rr > 14.2) { const s = 14.2 / rr; lx *= s; lz *= s; }
          placed = [lx, lz];
        }
      }
      spots.push(placed);
      const g = makeHintLetterMesh(HINT_LETTER_TEXTS[i]);
      g.position.set(placed[0], 0.12, placed[1]);
      world.add(g);
      hintLetters.push({ group: g, text: HINT_LETTER_TEXTS[i] });
    }
  }

  // ----- apple boost: each eaten apple gives +10s of moving speed (capped at 30s total) — a thin bar on top shows the remaining time -----
  let boostTime = 0;                       // seconds of boost left (max 30)

  // ----- fenced area on the east side of the island — locks a second grey and white cat (Ozzy); destroying any segment with the car frees him -----
  const FENCE_MIN_X = 4.6, FENCE_MAX_X = 9.4, FENCE_MIN_Z = -3.2, FENCE_MAX_Z = 1.6;   // east side of the island — away from the house and tree

  function makeFenceSegment(ax, az, bx, bz) {
    const g = new THREE.Group();
    const len = Math.hypot(bx - ax, bz - az);
    const ang = Math.atan2(bx - ax, bz - az);                       // rotation around Y so the segment runs along its length
    g.position.set(ax, 0, az);
    g.rotation.y = ang;
    world.add(g);
    const woodMat = M(0x8a6b4f, { roughness: .95 });
    // two horizontal rails running the length of the segment
    box(0.07, 0.09, len, woodMat, g, 0, 0.34, len / 2);
    box(0.07, 0.09, len, woodMat, g, 0, 0.62, len / 2);
    // vertical pickets every ~0.45 m along the segment
    const n = Math.max(2, Math.round(len / 0.45) + 1);
    for (let i = 0; i < n; i++) {
      const z = (i / (n - 1)) * len;
      box(0.10, 0.78, 0.06, woodMat, g, 0, 0.39, z);
    }
    shadowed(g);
    return { ax: ax, az: az, bx: bx, bz: bz, alive: true, group: g };
  }

  const fenceSegments = [
    makeFenceSegment(FENCE_MIN_X, FENCE_MIN_Z, FENCE_MAX_X, FENCE_MIN_Z),                       // north side (full width)
    makeFenceSegment(FENCE_MIN_X, FENCE_MAX_Z, FENCE_MAX_X, FENCE_MAX_Z),                       // south side (full width — no gap; only the car can destroy it)
    makeFenceSegment(FENCE_MIN_X, FENCE_MIN_Z, FENCE_MIN_X, FENCE_MAX_Z),                       // west side (full depth)
    makeFenceSegment(FENCE_MAX_X, FENCE_MIN_Z, FENCE_MAX_X, FENCE_MAX_Z)                        // east side (full depth)
  ];

  function aliveFenceSegments() { return fenceSegments.filter(s => s.alive); }

  // ----- small lamps at each corner of the fenced area — a little post just outside each corner; glow warm at night like the house light -----
  function makeFenceLamp(lx, lz, label = 'A lamp') {
    const g = new THREE.Group();
    g.position.set(lx, 0, lz);
    world.add(g);
    g.userData.label = label;
    const metalMat = M(0x3a4149, { roughness: .6, metalness: .35 });   // dark iron — same family as the mailbox post
    cyl(0.16, 0.20, 0.10, 12, metalMat, g, 0, 0.05, 0);                // little foot
    cyl(0.045, 0.055, 1.15, 10, metalMat, g, 0, 0.62, 0);               // post
    const glassMat = new THREE.MeshStandardMaterial({ color: NIGHT ? 0xffe6a8 : 0xd9d2c4, emissive: NIGHT ? 0xffc978 : 0x000000, emissiveIntensity: NIGHT ? 1.6 : 0, roughness: .35 });
    sphere(0.13, 12, 10, glassMat, g, 0, 1.28, 0);                       // glass globe — glows at night
    mesh(new THREE.ConeGeometry(0.20, 0.16, 12), metalMat, g, 0, 1.46, 0);   // little cap on top
    shadowed(g);
    if (NIGHT) {                                        // warm pool of light near the fence — same pattern as the house light
      const lampLight = new THREE.PointLight(0xffc978, 5, 6.5, 2);
      lampLight.position.set(0, 1.28, 0);               // local to the lamp group — hangs at the glass globe
      g.add(lampLight);
    }
    colliders.push({ x: lx, z: lz, r: 0.28 });          // static post — blocks her and the animals like the mailbox post (car pushes out of it too)
    return g;
  }
  const fenceLamps = [
    makeFenceLamp(FENCE_MIN_X - 0.42, FENCE_MIN_Z - 0.45),   // northwest corner — clear of the tree's blocked zone and the pen interior
    makeFenceLamp(FENCE_MAX_X + 0.42, FENCE_MIN_Z - 0.45),   // northeast corner
    makeFenceLamp(FENCE_MIN_X - 0.42, FENCE_MAX_Z + 0.45),   // southwest corner
    makeFenceLamp(FENCE_MAX_X + 0.42, FENCE_MAX_Z + 0.45)    // southeast corner
  ];
  // ----- a little walkway lamp at the south end of the walkway — ~2 m west of its front edge point (pathPoint(0) = (1.6, 12.8)) -----
  const walkwayLamp = makeFenceLamp(-0.4, 12.8, 'A lamp');

  // ----- Ozzy — a little grey and white cat locked inside the fenced area -----
  const ozzy = new THREE.Group();
  if (NIGHT) ozzy.position.set(NIGHT_OZZY_HOME.x, 0, NIGHT_OZZY_HOME.z);   // night level — Ozzy is in the house with the girl
  else ozzy.position.set(7.0, 0, -0.8);                       // east side of the island, just inside the fenced area
  world.add(ozzy);
  ozzy.userData.label = 'Ozzy the Cat';
  ozzy.scale.setScalar(0.55);

  const ozzyFurMat = M(0x9aa3ad, { roughness: .95 });     // grey fur
  const ozzyCreamMat = M(0xf2f4f6, { roughness: .95 });   // white chest / paws
  const ozzyHaunch = sphere(0.42, 14, 10, ozzyFurMat, ozzy, 0, 0.34, -0.05);
  ozzyHaunch.scale.set(1.15, 0.85, 1.25);
  const ozzyChest = sphere(0.33, 14, 10, ozzyCreamMat, ozzy, 0, 0.62, 0.12);
  ozzyChest.scale.set(0.95, 1.15, 0.85);
  const ozzyHead = sphere(0.34, 16, 12, ozzyFurMat, ozzy, 0, 1.02, 0.10);
  const ozzyEarGeo = new THREE.ConeGeometry(0.15, 0.30, 8);
  const ozzyEarL = mesh(ozzyEarGeo, ozzyFurMat, ozzy, -0.20, 1.32, 0.06);
  ozzyEarL.rotation.z = 0.35;
  const ozzyEarR = mesh(ozzyEarGeo, ozzyFurMat, ozzy, 0.20, 1.32, 0.06);
  ozzyEarR.rotation.z = -0.35;
  const ozzyEyeL = sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), ozzy, -0.13, 1.08, 0.40);
  ozzyEyeL.scale.set(0.8, 1.35, 0.8);                                 // cat-like vertical slits
  const ozzyEyeR = sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), ozzy, 0.13, 1.08, 0.40);
  ozzyEyeR.scale.set(0.8, 1.35, 0.8);
  // a few thin whiskers per side (same cream as the chest/paws)
  const whiskerMat = ozzyCreamMat;
  [[-1, -0.02], [-1, 0.06], [1, -0.02], [1, 0.06]].forEach(wk => {
    const w = mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.20, 4), whiskerMat, ozzy, wk[0] * 0.17, 0.985 + wk[1], 0.42);
    w.rotation.z = wk[0] * (Math.PI / 2 - 0.28);                       // fan out sideways from the muzzle
  });
  const ozzyNose = mesh(new THREE.ConeGeometry(0.05, 0.07, 8), M(0xe06a7a, { roughness: .6 }), ozzy, 0, 0.99, 0.43);
  ozzyNose.rotation.x = Math.PI / 2;
  sphere(0.11, 10, 8, ozzyCreamMat, ozzy, -0.16, 0.12, 0.30);
  sphere(0.11, 10, 8, ozzyCreamMat, ozzy, 0.16, 0.12, 0.30);
  const ozzyTailPivot = new THREE.Group();
  ozzyTailPivot.position.set(0, 0.28, -0.42);
  ozzy.add(ozzyTailPivot);
  const ozzyTailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.05, 0.10, -0.35),
    new THREE.Vector3(-0.12, 0.42, -0.55),
    new THREE.Vector3(-0.30, 0.72, -0.45)
  ]);
  mesh(new THREE.TubeGeometry(ozzyTailCurve, 20, 0.085, 8, false), ozzyFurMat, ozzyTailPivot, 0, 0, 0);
  // cream tip at the end of the tail (same white as the chest/paws)
  const tailTip = sphere(0.075, 10, 8, ozzyCreamMat, ozzyTailPivot, -0.30, 0.72, -0.45);
  shadowed(ozzy);

  const OZZY_HOME = new THREE.Vector3(NIGHT ? NIGHT_OZZY_HOME.x : 7.0, 0, NIGHT ? NIGHT_OZZY_HOME.z : -0.8);   // where he usually naps — inside the house at night (with the girl), inside the fenced area by day
  let ozzyState = 'idle';            // 'idle' (resting) or 'walk' (heading to a chosen spot)
  let ozzyTimer = 1.2 + rand() * 1.8;     // time until he decides to move again
  const ozzyTarget = new THREE.Vector3(OZZY_HOME.x, 0, OZZY_HOME.z);
  let ozzyWalkElapsed = 0;           // time spent walking toward the current target — aborts a stuck walk (e.g. door shut mid-walk)
  let ozzyWalkPhase = 0;                       // accumulated walk cycle used for the walking bob
  let ozzyFreed = false;                        // true once every fence segment is destroyed — he wanders freely now
  let ozzyOnHead = null;                       // { t, dur, fromX, fromZ, heartTimer } while he rides on her head (null otherwise)
  let ozzyFollow = false;                        // true while she is inside the house with an open door — Ozzy follows her in (only once he's free)

  const ozzyCollider = { x: OZZY_HOME.x, z: OZZY_HOME.z, r: 0.55, followOzzy: true };   // you can walk up to him but not through
  colliders.push(ozzyCollider);

  function ozzyObstacles() {
    // a shut door blocks Ozzy from entering/exiting through the doorway — an open one lets him pass
    return [...houseWalls, ...aliveFenceSegments(), ...(doorOpen ? [] : [doorBarrier])];
  }

  function ozzyPathClear(a, b) {
    for (let i = 1; i <= 8; i++) {                       // skip t=0 — the start point is allowed to be close by
      const t = i / 8;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      for (const o of ozzyObstacles()) {
        if (o.ax !== undefined) {                       // wall / fence segment — same circle-vs-segment test as the girl
          const hit = collideSegment(x, z, o, 0.30);
          if (hit) return false;
        } else {
          if (Math.hypot(x - o.x, z - o.z) < o.r + 0.30) return false;
        }
      }
    }
    return true;
  }

  function pickOzzyTarget() {
    // shut door + girl inside the house and Ozzy near her (footprint + doorway/path side) — stay put instead of wandering around
    const girlInsideFootprint = Math.abs(girlPos.x - HOUSE_X) < 1.9 && Math.abs(girlPos.z - HOUSE_Z) < 1.6;
    if (!doorOpen && girlInsideFootprint && Math.abs(ozzy.position.x - HOUSE_X) < 3.0 && Math.abs(ozzy.position.z - HOUSE_Z) < 2.6) return null;
    // inside the house — stay in the middle of the room instead of wandering around
    if (Math.abs(ozzy.position.x - HOUSE_X) < 1.9 && Math.abs(ozzy.position.z - HOUSE_Z) < 1.6) {
      const cand = new THREE.Vector3(HOUSE_X + (rand() - 0.5) * 0.8, 0, HOUSE_Z + (rand() - 0.5) * 0.8);
      if (ozzyPathClear(ozzy.position, cand)) return cand;   // straight line must not clip obstacles — inside the room it won't
      return new THREE.Vector3(HOUSE_X, 0, HOUSE_Z);    // fall back to the exact center
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      let tx, tz;
      if (ozzyFreed || NIGHT) {                           // free — wander the whole island like a normal cat (night level: he's out of the house and not locked in anything)
        const a = rand() * TAU, r = 1.2 + rand() * 11.5;
        tx = OZZY_HOME.x + Math.cos(a) * r; tz = OZZY_HOME.z + Math.sin(a) * r;
        if (Math.hypot(tx, tz) > 14.2) continue;           // stay on the island
      } else {                                             // locked — only pick spots inside the fenced area
        tx = FENCE_MIN_X + 0.35 + rand() * (FENCE_MAX_X - FENCE_MIN_X - 0.7);
        tz = FENCE_MIN_Z + 0.35 + rand() * (FENCE_MAX_Z - FENCE_MIN_Z - 0.7);
        // keep him out of the house footprint — reject targets inside it
        if (tx > HOUSE_X - 2.1 && tx < HOUSE_X + 2.1 && tz > HOUSE_Z - 1.8 && tz < HOUSE_Z + 1.8) continue;
      }
      const cand = new THREE.Vector3(tx, 0, tz);
      if (ozzyPathClear(ozzy.position, cand)) return cand;   // straight line must not clip obstacles
    }
    return null;                                       // nowhere sensible — stay put and try again later
  }

  function updateOzzy(dt, t) {
    if (ozzyOnHead) {
      // riding on her head — follow exactly with a little bob and bubble hearts randomly
      ozzyOnHead.t += dt;
      const k = Math.min(1, ozzyOnHead.t / 0.45);                       // hop-on arc duration
      if (k < 1) {
        ozzy.position.x = lerp(ozzyOnHead.fromX, girlPos.x, k);
        ozzy.position.z = lerp(ozzyOnHead.fromZ, girlPos.z, k);
        ozzy.position.y = lerp(ozzyOnHead.fromY || 0, 1.98, k) + Math.sin(k * Math.PI) * 0.9;   // little leap onto her head
      } else {
        ozzy.position.x = girlPos.x + Math.sin(t * 3.2) * 0.05;
        ozzy.position.z = girlPos.z + Math.cos(t * 2.7) * 0.05;
        ozzy.position.y = girlPos.y + 1.95 + Math.abs(Math.sin(t * 5)) * 0.06;
      }
      ozzy.rotation.y = girl.rotation.y;                       // faces the same way she does
      ozzyTailPivot.rotation.y = Math.sin(t * 4.5) * 0.35;     // happy tail wag while riding
      // hearts bubble up randomly while he rides on her head
      ozzyOnHead.heartTimer -= dt;
      if (ozzyOnHead.heartTimer <= 0) {
        spawnHeart(ozzy.position.x + (rand() - 0.5) * 0.7, girlPos.y + 2.15, ozzy.position.z + (rand() - 0.5) * 0.7);
        ozzyOnHead.heartTimer = 0.22 + rand() * 0.30;
      }
      if (ozzyOnHead.t >= ozzyOnHead.dur) {                       // time's up — hop back down near her and resume wandering
        const offX = girlPos.x + 1.2, offZ = girlPos.z + 0.8;
        const rr = Math.hypot(offX, offZ); let fx = offX, fz = offZ;
        if (rr > 14.0) { const s = 14.0 / rr; fx *= s; fz *= s; }
        ozzy.position.set(fx, 0, fz);
        ozzyOnHead = null;
        ozzyState = 'idle'; ozzyTimer = 1.2 + rand() * 1.8;
        ozzyCollider.r = 0.55;                       // back to normal — you can walk up to him again
      } else {
        ozzyCollider.x = ozzy.position.x; ozzyCollider.z = ozzy.position.z; ozzyCollider.r = 0;   // skip the girl collision while he rides on her head
      }
      return;                                       // skip the normal wander logic while he rides on her head
    }
    // ----- follow mode — when she is inside the house with an open door (and Ozzy is free) he follows her in -----
    if (ozzyFollow && !ozzyOnHead) {
      const dxF = girlPos.x - ozzy.position.x, dzF = girlPos.z - ozzy.position.z;
      const dF = Math.hypot(dxF, dzF);
      const girlInsideHouseNow = Math.abs(girlPos.x - HOUSE_X) < 1.9 && Math.abs(girlPos.z - HOUSE_Z) < 1.6;   // recompute inline — girlInsideHouse is defined in update(), not here
      if (dF < 0.55 || !girlInsideHouseNow || !doorOpen) {       // reached her / she left the house / door shut — stop following and settle down
        ozzyFollow = false;
        ozzyState = 'rest'; ozzyTimer = 1 + rand() * 2;
      } else {
        const stepF = Math.min(dF, 3.4 * dt);                     // a bit faster than the wander speed so it catches up to her
        ozzy.position.x += (dxF / dF) * stepF;
        ozzy.position.z += (dzF / dF) * stepF;
        pushPetOut(ozzy, [chickenCollider]);          // keep him out of walls / fences — same as the wander movement
        const rr = Math.hypot(ozzy.position.x, ozzy.position.z);
        if (rr > 14.0) { const s = 14.0 / rr; ozzy.position.x *= s; ozzy.position.z *= s; }
        ozzy.rotation.y = damp(ozzy.rotation.y, Math.atan2(dxF, dzF), 8, dt);
        ozzyWalkPhase += dt * 2.6;                       // keep the walk cycle in sync (same as wander)
        ozzyState = 'walk';
      }
    } else if (ozzyState === 'idle' || ozzyState === 'rest') {
      ozzyTimer -= dt;
      if (ozzyTimer <= 0) {
        const target = pickOzzyTarget();
        if (target) { ozzyTarget.copy(target); ozzyState = 'walk'; ozzyWalkElapsed = 0; }
        else ozzyTimer = 1 + rand() * 2;                       // nowhere sensible — wait and try again later
      }
    } else {                                               // 'walk' — head to the chosen spot
      const dx = ozzyTarget.x - ozzy.position.x, dz = ozzyTarget.z - ozzy.position.z;
      const d = Math.hypot(dx, dz);
      ozzyWalkElapsed += dt;                       // abort if stuck for too long (e.g. door shut mid-walk)
      if (ozzyWalkElapsed > 8) { ozzyState = 'rest'; ozzyTimer = 1 + rand() * 2; ozzyWalkElapsed = 0; }
      else if (d < 0.12) {                                        // arrived — settle down and rest for a while
        ozzyState = 'rest';
        ozzyTimer = 1.5 + rand() * 2.5;
        ozzyWalkElapsed = 0;
      } else {
        const moveStep = Math.min(d, 2.6 * dt);                     // slow wander speed — same as the little chicken
        ozzy.position.x += (dx / d) * moveStep;
        ozzy.position.z += (dz / d) * moveStep;
        pushPetOut(ozzy, [chickenCollider]);          // keep him out of walls / fences / obstacles — same as the little chicken
        const rr = Math.hypot(ozzy.position.x, ozzy.position.z);   // keep him on the island
        if (rr > 14.0) { const s = 14.0 / rr; ozzy.position.x *= s; ozzy.position.z *= s; }
        ozzy.rotation.y = damp(ozzy.rotation.y, Math.atan2(dx, dz), 8, dt);
        ozzyWalkPhase += dt * 2.6;                       // accumulate a walk cycle so the bob stays in sync with movement
      }
    }
    const walking = ozzyState === 'walk';
    const asleep = ozzyState === 'rest';
    ozzyTailPivot.rotation.y = Math.sin(t * (asleep ? 1.2 : walking ? 4.5 : 2.6)) * (asleep ? 0.18 : 0.35);
    const targetY = asleep ? -0.055 : walking ? Math.abs(Math.sin(ozzyWalkPhase)) * 0.07 : 0;
    ozzy.position.y = damp(ozzy.position.y, targetY, 8, dt);
    // keep the collision circle glued to him so you can still walk up to him
    ozzyCollider.x = ozzy.position.x;
    ozzyCollider.z = ozzy.position.z;
  }

  function destroyFenceSegment(seg) {
    if (!seg.alive) return;
    seg.alive = false;
    seg.group.visible = false;                       // the segment is gone — no more collision, no more mesh
    playSound('fence-break', 0.9);                   // splintering wood as the fence gives way
    playSound('fence-break', 0.9);                   // second layer — volume clamps at 1.0 so a single call can't get louder
    if (!ozzyFreed) {                       // one destroyed segment frees him — he wanders freely now
      ozzyFreed = true;
      playSound('win', 1.0);                          // the winning fanfare when Ozzy is free
      showMessage('Ozzy is free now!', 3600, true);   // double size + a few flashes so it really stands out
      // no transition here — the night→day fade happens later, once she and Ozzy are settled in the house with the door shut (see the main loop)
    }
  }

  // ---------------- input / camera state ----------------
  const keys = {};
  let camAngle = NIGHT ? Math.PI * 1.5 : Math.PI * 0.25;   // night — due west so she is seen through the left wall's big side window; day — south-east of her, looking north-west
  let camPitch = 0.36;                // elevation angle (radians) — lowered so more sky is visible in frame
  let camDist = 10.5;                 // distance from target — slightly pulled back to fit the tree crown + sky in view
  const TARGET_HEIGHT = 1.35;         // look at a point above the girl's feet
  const girlPos = new THREE.Vector3(NIGHT ? NIGHT_GIRL_START.x : 1.2, 0, NIGHT ? NIGHT_GIRL_START.z : 4.6);   // declared early so URL parameters can override it — night starts inside the house

  // ----- touch detection (pure expression — safe to evaluate here and reuse everywhere below) -----
  const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

  // ----- follow camera state — trails behind her motion like a drone (stability delay + manual-orbit stop/restart) -----
  let manualOrbit = false;               // true after a manual camera adjustment — autorotation stays stopped until she moves again
  const FOLLOW_SPEED = 0.8;             // radians per second — constant slow speed along the shortest path toward behind her facing direction, so it rotates continuously while she walks sideways/diagonally (exponential approach would spin wildly at ~4 rad/s)
  const LATERAL_OFFSET = 0;            // no sideways shift — she sits dead-centre in frame on every device
  let stableSince = -1;                 // game time when continuous steady (non-turning) movement began — used to delay the camera's reaction
  const MOVING_DELAY = 0.6;             // seconds of steady movement before the camera starts swinging around her
  const FOLLOW_DEADZONE = 0.15;         // radians — ignore tiny heading differences so the camera doesn't micro-jitter while she walks straight
  let stableInputAngle = null;           // screen-space direction of travel when steady movement began — used to detect turns robustly (camera rotation must not reset it)
  const ATTRACT_SPEED = 0.254;         // radians per second — doubled so the auto-rotation to the furthest point is twice as fast
  const ATTRACT_DELAY = 0.3;           // seconds of no input before the attract-mode auto-rotation starts
  const CENTER_RADIUS = 8 / 3;         // center circle — half the previous diameter → radius R/6 (R = 16)
  let stillSinceCenter = -1;           // game time when she started standing still inside the center circle — reset on any activity or movement
  let attractDir = 1;                  // current loop direction — flips each time the center-circle loop starts
  let wasLooping = false;              // whether the center-circle loop is running this frame (used to detect a fresh start)

  // ----- sounds (v0.48 + file:// fix) — real recorded sounds via Web Audio API when served over http(s)/localhost, with an HTMLAudioElement fallback for file:// pages where fetch() of local files is blocked; toggle with M key or the corner button -----
  const Sound = { muted: false, unlocked: false };   // audio can only start after a user gesture — see unlockAudio()
  let audioCtx = null;                        // created lazily on the first user gesture (browser autoplay policy) — http(s) path only
  const soundBuffers = {};                    // name -> decoded AudioBuffer, fetched + decoded once at unlock and reused forever
  const fallbackAudio = {};                   // name -> HTMLAudioElement for one-shots, used on file:// pages where fetch() of local files is blocked
  const fallbackLoops = {};                   // name -> looping HTMLAudioElement (bee/firefly hum + car engine) — separate elements so a one-shot rev can't be stuck in a loop
  const LOOP_SOUNDS = ['bee', 'firefly', 'car-engine'];   // persistent hums that need el.loop = true
  const SOUND_NAMES = ['apple-nom', 'bee', 'birds-ambient', 'car-engine', 'car-honk', 'cat', 'chicken', 'chicken-crazy',
    'crickets', 'door', 'fence-break', 'firefly', 'interact', 'jump', 'press', 'rooster', 'steps', 'win'];
  const IS_FILE = location.protocol === 'file:';   // file:// pages can't fetch local files → go straight to the <audio> fallback path
  function setupFallbackAudio(name) {          // HTMLAudioElement — loads local files fine even on file:// pages
    if (fallbackAudio[name]) return;
    try {
      const el = new Audio();
      el.preload = 'auto';
      el.src = 'sounds/' + name + '.mp3';
      fallbackAudio[name] = el;
    } catch (e) {}
  }
  function setupFallbackLoop(name) {           // looping HTMLAudioElement — separate element so a one-shot rev can't be stuck in a loop
    if (fallbackLoops[name]) return;
    try {
      const el = new Audio();
      el.preload = 'auto';
      el.loop = true;
      el.src = 'sounds/' + name + '.mp3';
      fallbackLoops[name] = el;
    } catch (e) {}
  }
  // ----- one-shot sounds — decoded buffer + BufferSource: no per-call seeks or decodes → gapless and instant -----
  function playSound(name, volume) {
    if (Sound.muted || !Sound.unlocked) return;   // silent until the first user gesture — browsers block audio before that
    const vol = clamp(volume === undefined ? 1 : volume, 0, 1);
    if (fallbackAudio[name] && !soundBuffers[name]) {                       // file:// fallback path — no fetch allowed there
      try {
        const el = fallbackAudio[name];
        el.currentTime = 0;
        el.volume = vol;
        const p = el.play();                       // older browsers return undefined — guard the promise form
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) { /* ignore */ }
      return;
    }
    if (!audioCtx) return;                     // no Web Audio — silently skip rather than stall mid-frame
    const buf = soundBuffers[name];
    if (!buf) return;                        // not decoded yet — skip silently rather than stall on a fetch/decode mid-frame
    try {
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const gain = audioCtx.createGain();
      gain.gain.value = vol;
      src.connect(gain).connect(audioCtx.destination);
      src.start();                           // one-shot — no seek, no decode → gapless and instant
    } catch (e) { /* ignore */ }
  }
  // ----- decode helper — modern browsers return a Promise from decodeAudioData, older Safari only supports the callback form -----
  function decodeBuffer(ctx, buf) {
    return new Promise((resolve, reject) => {
      try {
        const p = ctx.decodeAudioData(buf, resolve, reject);   // callback form — older Safari ignores the promise (returns undefined)
        if (p && typeof p.then === 'function') p.then(resolve, reject);   // promise form — modern browsers
      } catch (e) { reject(e); }
    });
  }
  function unlockAudio() {                     // called on the first user gesture — browsers block audio before that
    if (Sound.unlocked) return;
    Sound.unlocked = true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && !IS_FILE) audioCtx = new AC();   // file:// pages can't fetch local files — skip Web Audio entirely and use the <audio> fallback
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});   // must be called from the gesture handler — markActive is one ✓
    } catch (e) { audioCtx = null; }
    for (const n of SOUND_NAMES) {                      // fetch + decode every sound once, in the background — plays before a buffer is ready are skipped silently
      if (soundBuffers[n] || fallbackAudio[n]) continue;
      if (!audioCtx) {                        // no Web Audio available — straight to the <audio> path
        setupFallbackAudio(n);
        if (LOOP_SOUNDS.includes(n)) setupFallbackLoop(n);
        continue;
      }
      fetch('sounds/' + n + '.mp3')
        .then(r => { if (!r.ok) throw new Error('bad status ' + r.status); return r.arrayBuffer(); })
        .then(buf => decodeBuffer(audioCtx, buf))
        .then(decoded => { soundBuffers[n] = decoded; })
        .catch(() => {                       // fetch/decode failed (e.g. corrupt file) — fall back to <audio> so the game still makes noise
          setupFallbackAudio(n);
          if (LOOP_SOUNDS.includes(n)) setupFallbackLoop(n);
        });
    }
  }
  function setMuted(m) {
    Sound.muted = m;
    const btn = document.getElementById('btnMute');
    if (btn) btn.classList.toggle('muted', m);
  }
  function toggleMute() { setMuted(!Sound.muted); }
  // ----- looping sounds (bee/firefly hum + car engine) — persistent source with a gain node; volume is set directly each frame -----
  const loopNodes = {};                       // name -> { src, gain } while the loop is running
  function stopLoop(name) {
    const node = loopNodes[name];
    if (node) { try { node.src.stop(); } catch (e) {} delete loopNodes[name]; }
    const el = fallbackLoops[name];                       // file:// fallback — pause the <audio> element too
    if (el && !el.paused) { try { el.pause(); } catch (e) {} }
  }
  function setLoop(name, volume /* null to stop */) {
    const vol = volume === null ? null : clamp(volume, 0, 1);
    if (fallbackLoops[name] && !soundBuffers[name]) {     // file:// fallback path — looping HTMLAudioElement
      const el = fallbackLoops[name];
      if (vol === null || !Sound.unlocked || Sound.muted) { try { el.pause(); } catch (e) {} return; }
      if (Math.abs(el.volume - vol) > 0.02) el.volume = vol;   // same threshold as before — no need to touch the gain every frame
      if (el.paused) { const p = el.play(); if (p && typeof p.catch === 'function') p.catch(() => {}); }
      return;
    }
    const buf = soundBuffers[name];
    if (vol === null || !buf || !audioCtx) { stopLoop(name); return; }   // not decoded yet — skip silently rather than stall mid-frame
    let node = loopNodes[name];
    if (!node) {
      try {
        const src = audioCtx.createBufferSource();
        src.buffer = buf; src.loop = true;
        const gain = audioCtx.createGain();
        src.connect(gain).connect(audioCtx.destination);
        src.start();
        node = { src, gain }; loopNodes[name] = node;
      } catch (e) { return; }
    }
    if (Math.abs(node.gain.value - vol) > 0.02) node.gain.value = vol;   // same threshold as before — no need to touch the gain every frame
  }

  // humming — plays softly while any flying creature is near the girl, volume scales with distance
  function updateBeeSound() {
    if (!Sound.unlocked || Sound.muted) { stopLoop(NIGHT ? 'firefly' : 'bee'); return; }
    let dMin = Infinity;
    for (const b of bees) { const d = Math.hypot(b.pos.x - girlPos.x, b.pos.z - girlPos.z); if (d < dMin) dMin = d; }
    if (dMin < 2) {
      const vol = clamp(0.28 * (1 - dMin / 2), 0.04, 0.28);   // same proximity curve in both modes
      setLoop(NIGHT ? 'firefly' : 'bee', vol);
    } else {
      stopLoop(NIGHT ? 'firefly' : 'bee');
    }
  }

  // car engine hum — loops softly while she drives, pauses when stopped or out of the car
  function updateEngineSound() {
    if (!Sound.unlocked || Sound.muted) { stopLoop('car-engine'); return; }
    const driving = carMode && Math.abs(carState.speed) > 0.3;
    if (driving) {
      const vol = clamp(0.22 + Math.abs(carState.speed) * 0.02, 0.22, 0.32);   // low hum — slightly louder at speed
      setLoop('car-engine', vol);
    } else {
      stopLoop('car-engine');
    }
  }

  // ----- activity tracking for the attract-mode auto-rotation (starts after a few seconds of no input) -----
  let lastInputTime = 0;               // seconds since world start — updated on any interaction
  let nowSec = 0;                      // current clock time, refreshed every frame
  function markActive() { lastInputTime = nowSec; stillSinceCenter = -1; unlockAudio(); }

  // ----- HUD auto-hide: the help card fades away after a few steps of walking (press H to bring it back) -----
  let walkedDistance = 0;             // total metres walked since the last reset
  let hudHidden = true;                 // game starts without the help card — press H to bring it back
  const cardEl = document.querySelector('.card');
  // apple boost bar on top of the screen — shows remaining seconds out of 30 (hidden when empty)
  const boostBarEl = document.getElementById('boostBar');
  const boostFillEl = document.getElementById('boostFill');
  function hideHud() {
    if (hudHidden || !cardEl) return;
    hudHidden = true;
    cardEl.classList.add('hidden');
  }
  function toggleHud() {
    if (!cardEl) return;
    hudHidden = !hudHidden;
    cardEl.classList.toggle('hidden', hudHidden);
  }

  // ----- interaction state: riding in the car / inside the house (via an open door) -----
  let hasKey = false;                             // she found the little golden key inside the house (needed to hop into the car)
  let houseUnlocked = NIGHT;                       // night starts unlocked so she can enter the house (get the key) right away; by day it becomes true once five eggs are in the basket — the door is then openable/closable with Shift
  let carMode = false;                            // she is currently riding in the car
  const DOOR_X = HOUSE_X, DOOR_Z = HOUSE_Z + 1.5;      // world position of the doorway centre (front wall)

  // ----- car driving state (separate from the girl's position so she can ride inside it) -----
  const carState = { x: -1.9, z: 7.4, heading: Math.PI * 0.22, speed: 0 };   // matches the parked car
  let driving = false;                                // she is currently behind the wheel

  function hopIntoCar() {
    if (carMode || NIGHT) return;   // the car is gone at night — she can never board it
    carMode = true; driving = false;
    carState.speed = 0;                 // start from a standstill every time she hops in
    playSound('car-engine', 0.9);        // engine rev…
    playSound('car-honk', 0.7);           // …and a little honk as she settles in
  }
  function hopOutOfCar() {
    if (!carMode) return;
    carMode = false; driving = false;
    // put her back on the ground next to the car so she can walk away again
    const side = Math.cos(carState.heading) * 1.6, front = -Math.sin(carState.heading) * 1.6;
    girlPos.set(carState.x + side, 0, carState.z + front);
    playSound('car-engine', 0.55);       // soft rev as she steps out
  }

  // ----- interaction logic (Shift / interact button) — works in every state -----
  function tryInteract() {
    // first — a nearby golden key lying on the floor? grab it (needed to hop into the car; day level only)
    if (keyGroup && !hasKey) {
      const keyPos = new THREE.Vector3();
      keyGroup.getWorldPosition(keyPos);
      if (Math.hypot(girlPos.x - keyPos.x, girlPos.z - keyPos.z) < 1.15) {
        hasKey = true;
        house.remove(keyGroup);                             // the key is gone — she carries it now
        playSound('interact', 0.9);
        showMessage('You found the key.', 2600);
        return;
      }
    }
    // then — a nearby egg lying on the ground? pick it up and carry it to the basket
    let bestEgg = null, bestDEgg = Infinity;
    for (const e of eggs) {
      const dE = Math.hypot(girlPos.x - e.group.position.x, girlPos.z - e.group.position.z);
      if (dE < 1.5 && dE < bestDEgg) { bestEgg = e; bestDEgg = dE; }
    }
    if (bestEgg) {
      const idx = eggs.indexOf(bestEgg);
      if (idx >= 0) eggs.splice(idx, 1);
      world.remove(bestEgg.group);
      eggsInHand++;
      playSound('interact', 0.8);
      showMessage(`You picked up an egg! (${eggsInHand} in hand)`, 2200);
      return;
    }
    // (apples are eaten automatically when you walk over them — no interaction button needed)
    // then — carrying eggs and near the basket? put one in (five → it lowers and opens the door)
    const dBasket = Math.hypot(girlPos.x - BASKET_X, girlPos.z - BASKET_Z);
    if (eggsInHand > 0 && !basketFull && dBasket < 1.7) {
      eggsInHand--;
      eggsInBasket++;
      playSound('interact', 0.9);
      basketEggs[Math.min(eggsInBasket - 1, 4)].visible = true;   // one more egg appears inside the bowl
      updateLeveler();                        // gauge fills as eggs go in (0..5 → height)
      if (eggsInBasket >= 5) {
        basketFull = true;
        houseUnlocked = true;
        basketAnim = { t: 0, dur: 2.2 };                       // the basket slides down on its ropes…
      }
      return;
    }
    // then — a nearby letter lying on the ground? pick it up and read its clue as a hint
    let bestLetter = null, bestDLetter = Infinity;
    for (const l of hintLetters) {
      const dL = Math.hypot(girlPos.x - l.group.position.x, girlPos.z - l.group.position.z);
      if (dL < 1.5 && dL < bestDLetter) { bestLetter = l; bestDLetter = dL; }
    }
    if (bestLetter) {
      const idx = hintLetters.indexOf(bestLetter);
      if (idx >= 0) hintLetters.splice(idx, 1);
      world.remove(bestLetter.group);
      playSound('interact', 0.8);
      showMessage(bestLetter.text, 4800);   // doubled — the clue stays on screen twice as long
      return;
    }
    // then — a nearby mailbox that has not dropped its letters yet? drop three little clue-letters nearby
    const dMailbox = Math.hypot(girlPos.x - MAILBOX_X, girlPos.z - MAILBOX_Z);
    if (dMailbox < 1.7 && !hintLettersSpawned) { playSound('interact', 0.9); spawnHintLetters(); return; }
    const dDoor = Math.hypot(girlPos.x - DOOR_X, girlPos.z - DOOR_Z);
    const dCar = Math.hypot(girlPos.x - carState.x, girlPos.z - carState.z);
    if (dDoor < 2.4 && dDoor <= dCar + 0.5) {                                     // near the door → toggle it open/shut
      if (!houseUnlocked) { showMessage('Door is locked', 2400); return; }   // locked — tell her so
      startDoorSwing(!doorOpen); return;
    }
    if (dCar < 3.0 && !NIGHT) {                             // near the car → hop in and ride around (the car is gone at night)
      if (!hasKey) { showMessage('Find the key', 2400); return; }   // locked — point her at the house where it lies
      hopIntoCar(); return;
    }
    const dOzzy = Math.hypot(girlPos.x - ozzy.position.x, girlPos.z - ozzy.position.z);
    if (dOzzy < 2.6) {                                       // near Ozzy → pet him (only once the fence is destroyed and he is free)
      if (!ozzyFreed && !NIGHT) return;                        // locked in the fence — no hint, just nothing happens (night mode lets her pet him anyway so he can ride on her head)
      ozzyOnHead = { t: 0, dur: 5.0, fromX: ozzy.position.x, fromZ: ozzy.position.z, fromY: ozzy.position.y, heartTimer: 0.05 };   // he leaps onto her head and bubbles hearts
      playSound('cat', 0.9);                        // the little grey cat purrs/meows happily
      showMessage('Purr… Ozzy is happy!', 2600);
      return;
    }
    const dChicken = Math.hypot(girlPos.x - chicken.position.x, girlPos.z - chicken.position.z);
    if (dChicken < 2.6) {                                       // near the chicken → pet it (every catch drops an egg)
      petCount++;
      playSound('chicken-crazy', 1.0);    // every catch clucks crazier — the calm cluck comes from the occasional timer below
      showMessage(petCount === 3 ? 'Chirp… Chicken is happy!' : 'Chirp… Chicken is happy! 🐔', 2600);
      petTimer = 1.4; spawnHeart();
      spawnEggNearChicken();                     // every catch drops an egg (unless the basket is already full)
    } else if (!hintLettersSpawned) showMessage(NIGHT ? 'You got new mail' : "You've got mail", 2400);   // pressed Shift with nothing nearby — point her at the mailbox
  }

  // ----- single entry point for the Shift key / interact button (works in every state) -----
  function handleInteractKey() {
    markActive();
    playSound('press', 0.5);                       // soft click on every action-button press — plays in full now that the file is trimmed
    if (carMode) { hopOutOfCar(); return; }                  // in the car → get out next to it
    tryInteract();
  }

  // Optional URL parameters to share or preview specific views of the world:
  //   ?cam=<degrees>     camera orbit angle around the girl (0 = behind her, 90 = right side)
  //   ?pos=<x>,<z>       starting position on the island
  //   ?pitch=<radians>   camera elevation angle (0.12 .. 1.25)
  const params = new URLSearchParams(location.search);
  if (params.has('cam')) camAngle = parseFloat(params.get('cam')) * Math.PI / 180;
  if (params.has('pos')) { const p = params.get('pos').split(',').map(Number); girlPos.set(p[0] || 1.2, 0, p[1] !== undefined ? p[1] : 4.6); }
  if (params.has('pitch')) camPitch = clamp(parseFloat(params.get('pitch')), 0.12, 1.25);

  window.addEventListener('keydown', e => {
    keys[e.code] = true;
    markActive();                                       // any key press counts as activity (resets the auto-rotation timer)
    if (e.code === 'Space') { jump(); e.preventDefault(); }
    if (e.code === 'KeyR') resetView();
    if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat) handleInteractKey();   // Shift is the interact key — ignore auto-repeat so it does not spam messages
    if (e.code === 'KeyH') toggleHud();
    if (e.code === 'KeyM' && !e.repeat) toggleMute();   // M — mute/unmute all sounds
  });
  window.addEventListener('keyup', e => { keys[e.code] = false; });

  // pointer drag to orbit the third-person camera (single finger / mouse — no zooming)
  let dragging = false, lastX = 0, lastY = 0, moved = 0;
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  const activePointers = new Map();                       // pointerId -> {x, y} — tracks every finger on the screen
  let dragOwner = null;                                    // pointerId that owns the current orbit drag
  canvas.addEventListener('pointerdown', e => {
    markActive();
    if (e.pointerType === 'touch') hideHud(true);         // touching the phone screen dismisses the help card
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    if (dragOwner === null) {                              // first finger/mouse down → start the orbit drag
      dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY; dragOwner = e.pointerId;
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    markActive();
    if (!dragging || e.pointerId !== dragOwner) return;   // only the dragging pointer orbits the camera
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    camAngle -= dx * 0.0055;
    camPitch = clamp(camPitch + dy * 0.004, 0.12, 1.25);
    lastX = e.clientX; lastY = e.clientY;
  });
  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (e.pointerId === dragOwner) {
      dragging = false; dragOwner = null;
      if (moved >= 6) manualOrbit = true;   // a real adjustment — autorotation stays stopped until she moves again (a click to inspect an object must not freeze it)
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  // click (without drag) to inspect an object and see its name in the HUD
  const raycaster = new THREE.Raycaster();
  const pointerNDC = new THREE.Vector2();
  canvas.addEventListener('pointerup', e => {
    if (moved > 6) return;
    const rect = canvas.getBoundingClientRect();
    pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const inspectTargets = [house, tree, chicken, ozzy, girl, ...fenceLamps, walkwayLamp, ...bees.map(b => b.group)];
    if (!NIGHT) inspectTargets.push(car);                       // the car is gone at night — can't be inspected
    if (roosterRevealed) inspectTargets.push(rooster);          // hidden until revealed — same as night level
    const hits = raycaster.intersectObjects(inspectTargets, true);
    if (hits.length) {
      let o = hits[0].object;
      while (o && !o.userData.label) o = o.parent;
      if (o && o.userData.label) showMessage(o.userData.label, 2600);
    }
  });

  // ----- touch controls: virtual joystick + buttons — only shown on touchscreens -----
  if (isTouchDevice) document.body.classList.add('touch');

  const joyVec = { x: 0, y: 0 };               // normalized stick deflection in [-1, 1] (y positive down, screen coords)
  let joyActive = false;

  const joyBase = document.getElementById('joyBase');
  const joyKnob = document.getElementById('joyKnob');

  function setJoyFromEvent(e) {
    if (!joyBase || !joyKnob) return;
    const rect = joyBase.getBoundingClientRect();
    const knobSize = parseFloat(window.getComputedStyle(joyKnob).width) || 54;
    const maxR = Math.max(0, (rect.width - knobSize) / 2);   // keep the knob inside the base
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d < 0.001 || maxR <= 0) { joyVec.x = 0; joyVec.y = 0; joyKnob.style.transform = 'translate(0px, 0px)'; return; }
    const mag = Math.min(d / maxR, 1);           // full deflection even if the finger is beyond the knob edge
    joyVec.x = dx / d * mag;
    joyVec.y = dy / d * mag;
    joyKnob.style.transform = `translate(${joyVec.x * maxR}px, ${joyVec.y * maxR}px)`;
  }

  function resetJoy() {
    joyActive = false;
    joyVec.x = 0; joyVec.y = 0;
    if (joyKnob) joyKnob.style.transform = 'translate(0px, 0px)';
  }

  if (joyBase && joyKnob) {
    joyBase.addEventListener('pointerdown', e => {
      e.preventDefault();
      markActive();
      joyActive = true;
      joyBase.setPointerCapture && joyBase.setPointerCapture(e.pointerId);   // keep tracking the finger even if it slides off the base
      setJoyFromEvent(e);
    });
    joyBase.addEventListener('pointermove', e => { if (joyActive) setJoyFromEvent(e); });
    const endJoy = () => resetJoy();
    joyBase.addEventListener('pointerup', endJoy);
    joyBase.addEventListener('pointercancel', endJoy);
  }

  function bindTouchButton(id, handler) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', e => { e.preventDefault(); markActive(); handler(); });
  }

  bindTouchButton('btnJump', () => jump());
  bindTouchButton('btnInteract', () => handleInteractKey());
  bindTouchButton('btnHelp', () => toggleHud());

  // mute button in the upper-left corner — toggles all sounds (also M key)
  const btnMute = document.getElementById('btnMute');
  if (btnMute) btnMute.addEventListener('click', e => { e.preventDefault(); markActive(); toggleMute(); });

  // hidden day/night switch — clicking "Ozzy" in the help card reloads into the other mode (no visible affordance, no text change)
  const ozzySwitch = document.getElementById('ozzySwitch');
  if (ozzySwitch) ozzySwitch.addEventListener('click', e => {
    e.preventDefault();
    location.href = '?mode=' + (NIGHT ? 'day' : 'night');
  });

  // touching anywhere on the phone screen dismisses the help card (silently — no message spam)
  // …except when tapping the mute button, force-reload or the hidden Ozzy switch itself, which should not hide the HUD
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && !(e.target.closest && e.target.closest('#btnMute, #btnForceReload, #ozzySwitch'))) hideHud(true); }, true);

  // ---------------- apples dropped by the tree when you jump under it ----------------
  const TREE_X = 3.1, TREE_Z = -6.4;                       // matches the big tree's position (kept as literals like elsewhere in this file)
  const APPLE_MAX = 12;                                    // oldest apples are removed beyond this cap
  const apples = [];

  function makeAppleMesh() {
    const g = new THREE.Group();
    const body = sphere(0.17, 12, 10, M(0xe23b3b, { roughness: .45 }), g, 0, 0.16, 0);
    body.scale.set(1, 0.88, 1);                             // slightly flattened — reads as a little round fruit
    const stem = mesh(new THREE.CylinderGeometry(0.022, 0.032, 0.13, 6), M(0x5a3d2b, { roughness: 1 }), g, 0, 0.33, 0);
    stem.rotation.z = 0.25;                                 // a little lean so it does not look like a lollipop stick
    const leaf = mesh(new THREE.SphereGeometry(0.06, 8, 6), M(0x4f9c38, { roughness: .9 }), g, 0.09, 0.30, 0);
    leaf.scale.set(1.7, 0.35, 0.65);                        // little flat leaf beside the stem
    shadowed(g);
    return g;
  }

  function spawnApple() {
    if (apples.length >= APPLE_MAX) {                       // cap active apples — remove the oldest one first
      const old = apples.shift();
      world.remove(old.group);
    }
    const g = makeAppleMesh();
    const a = rand() * TAU, dist = 1.7 + rand() * 2.3;     // land 1.7–4.0 m from the trunk base in a random direction
    let toX = TREE_X + Math.cos(a) * dist, toZ = TREE_Z + Math.sin(a) * dist;
    const rr = Math.hypot(toX, toZ);                        // keep the landing spot on the island
    if (rr > 14.2) { const s = 14.2 / rr; toX *= s; toZ *= s; }
    g.position.set(TREE_X + (rand() - 0.5) * 0.6, 2.9, TREE_Z + (rand() - 0.5) * 0.6);   // falls from the crown height
    world.add(g);
    apples.push({ group: g, t: 0, dur: 0.85, fromX: g.position.x, fromY: g.position.y, fromZ: g.position.z, toX: toX, toZ: toZ });
  }

  function updateApples(dt) {
    for (const a of apples) {
      if (a.t >= 1) continue;                               // already landed — rest on the grass
      a.t = Math.min(1, a.t + dt / a.dur);
      const t01 = a.t;
      a.group.position.x = lerp(a.fromX, a.toX, t01);       // constant horizontal drift toward the landing spot
      a.group.position.z = lerp(a.fromZ, a.toZ, t01);
      a.group.position.y = a.fromY * (1 - t01 * t01);       // accelerating fall — starts slow and speeds up near the ground
      a.group.rotation.y += dt * 3;                         // gentle spin while it falls
      if (t01 >= 1) { a.group.position.set(a.toX, 0, a.toZ); }   // landed — rest on the grass
    }
  }

  function eatApple(apple) {
    const idx = apples.indexOf(apple);
    if (idx >= 0) apples.splice(idx, 1);
    world.remove(apple.group);
    queueNomBalloons();                                     // three "Yum" balloons pop up quickly
    boostTime = Math.min(30, boostTime + 10);                  // each apple gives 10s of moving speed (capped at 30s total)
  }

  // ---------------- "Yum" speech-bubble balloons (spawned when you eat an apple) ----------------
  const nomCanvas = document.createElement('canvas');
  nomCanvas.width = 128; nomCanvas.height = 96;
  {
    const ctx = nomCanvas.getContext('2d');
    // tail first — the bubble body is drawn over its base so only the tip shows below the edge
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#2c3a4d'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(50, 56); ctx.lineTo(78, 56); ctx.lineTo(62, 90); ctx.closePath(); ctx.fill(); ctx.stroke();
    // rounded bubble body
    const bx = 6, by = 6, bw = 116, bh = 58, r = 20;
    ctx.beginPath();
    ctx.moveTo(bx + r, by);
    ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
    ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
    ctx.arcTo(bx, by + bh, bx, by, r);
    ctx.arcTo(bx, by, bx + bw, by, r);
    ctx.closePath();
    ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
    // text
    ctx.fillStyle = '#2c3a4d';
    ctx.font = 'bold 32px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Yum', 64, 36);
  }
  const nomTex = new THREE.CanvasTexture(nomCanvas);
  const NOM_POOL = [];
  for (let i = 0; i < 12; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: nomTex, transparent: true, opacity: 0, depthWrite: false }));
    sp.scale.set(1.15, 0.86, 1);
    sp.visible = false;
    world.add(sp);
    NOM_POOL.push({ sp: sp, life: 0, maxLife: 1, startX: 0, startY: 0, startZ: 0 });
  }
  let nomCursor = 0;
  let nomQueue = 0;                       // Yum balloons still to spawn (3 per apple eaten)
  let nomTimer = 0;

  function queueNomBalloons() {
    nomQueue += 3;
    if (nomTimer <= 0) nomTimer = 0.01;   // first one pops up almost immediately — quick succession
  }
  function spawnNomBalloon() {
    playSound('apple-nom', 1.0);                        // one "yum" per balloon — three quick bites (slightly louder)
    const p = NOM_POOL[nomCursor]; nomCursor = (nomCursor + 1) % NOM_POOL.length;
    p.sp.visible = true;
    p.startX = girlPos.x + (rand() - 0.5) * 0.35;        // floats up from where she stands
    p.startY = girlPos.y + 2.05;                          // just above her head
    p.startZ = girlPos.z + (rand() - 0.5) * 0.35;
    p.maxLife = 1.15 + rand() * 0.25;
    p.life = p.maxLife;
    p.sp.material.opacity = 0.95;
  }
  function updateNomBalloons(dt) {
    if (nomQueue > 0) {                                     // spawn the next one every ~0.16 s — quick succession
      nomTimer -= dt;
      if (nomTimer <= 0) { spawnNomBalloon(); nomQueue--; nomTimer = 0.16; }
    }
    for (const p of NOM_POOL) {
      if (!p.sp.visible) continue;
      p.life -= dt;
      if (p.life <= 0) { p.sp.visible = false; continue; }
      const ph = 1 - p.life / p.maxLife;                       // 0 → 1 over its lifetime
      p.sp.position.set(p.startX + Math.sin(ph * 4) * 0.18, p.startY + ph * 1.05, p.startZ);
      const s = 0.8 + ph * 0.35;                               // grows slightly as it rises
      p.sp.scale.set(1.15 * s, 0.86 * s, 1);
      p.sp.material.opacity = (1 - ph) * 0.95;                  // fades out near the top
    }
  }

  // ---------------- movement / physics state ----------------
  let vy = 0, grounded = true, walkPhase = 0, movingAmount = 0;
  let lastStepSign = 1;                       // sign of sin(walkPhase) — used to fire one footstep per half cycle

  function jump() {
    if (grounded && !carMode) {
      playSound('jump', 0.8);
      vy = 7.2; grounded = false;
      // shaking the tree — it drops an apple in a random direction
      if (Math.hypot(girlPos.x - TREE_X, girlPos.z - TREE_Z) < 3.2) spawnApple();
      // night level — jump under the tree with Ozzy on her head and the hidden rooster leaps out from behind it
      if (ozzyOnHead && !roosterRevealed && Math.hypot(girlPos.x - TREE_X, girlPos.z - TREE_Z) < 3.2) revealRooster();   // both levels — jump under the tree with Ozzy on her head and the hidden rooster leaps out from behind it
    }
  }

  function resetView() {
    girlPos.set(NIGHT ? NIGHT_GIRL_START.x : 1.2, 0, NIGHT ? NIGHT_GIRL_START.z : 4.6);   // night starts inside the house again
    camAngle = NIGHT ? Math.PI * 1.5 : Math.PI * 0.25; camPitch = 0.36; camDist = 10.5; vy = 0; grounded = true;   // night — due west (see the girl through the left wall's side window)
    doorOpen = false; carMode = false; driving = false; doorAnim = null;
    hasKey = false;                                       // the golden key is back on the floor of the house again (day level only)
    if (keyGroup && !keyGroup.parent) house.add(keyGroup);
    // put the little red cabriolet back where it was parked by the path
    carState.x = -1.9; carState.z = 7.4; carState.heading = Math.PI * 0.22; carState.speed = 0;
    car.visible = !NIGHT;                       // night — the car stays gone
    houseUnlocked = NIGHT;                               // by day the basket is empty again — the house is locked once more (night stays unlocked)
    petCount = 0; eggsInHand = 0; boostTime = 0;      // back to square one — no apples eaten yet, chicken runs from you again
    for (const e of eggs) world.remove(e.group);   // the little eggs are gone too
    eggs.length = 0;
    eggsInBasket = 0; basketFull = false; basketAnim = null; doorAnim = null;
    for (const be of basketEggs) be.visible = false;                       // no eggs inside the bowl anymore
    basketGroup.position.y = BASKET_HANG_Y; updateRopes();              // back up on its ropes
    doorGroup.rotation.y = 0;                                            // the wooden door is shut again
    for (const l of hintLetters) world.remove(l.group);   // the clue-letters are gone too
    hintLetters.length = 0; hintLettersSpawned = false;
    updateLeveler();                        // gauge back to empty — no eggs in the basket yet
    mailbox.userData.label = 'A mailbox';
    for (const s of fenceSegments) { s.alive = true; s.group.visible = true; }   // the fence is back up — Ozzy locked in again
    ozzyFreed = false;                                      // he is not free yet
    ozzyOnHead = null; chickenHop = null; chicken.position.y = 0; petTimer = 0; houseStayTimer = 0; hasLeftHouse = false; nightWinPlayed = false;   // no ride on her head, no mid-hop arc and no half-finished house stay left over from the last run
    nightWanderSuspendedUntil = 0;                       // fresh start — west-half wander is back in effect
    chickenState = 'idle'; chickenTimer = 1.2 + rand() * 1.8;     // the chicken naps where it started again (south-west in open grass)
    chickenFollow = false;                               // no half-finished follow left over from the last run
    ozzyFollow = false;                              // same for Ozzy — he must not be mid-follow when the game resets
    chickenInHouseSince = null; chickenWalkElapsed = 0;      // no half-finished house stay or stuck walk left over from the last run
    chickenTarget.set(chickenHome.x, 0, chickenHome.z);
    chicken.position.set(chickenHome.x, 0, chickenHome.z);
    ozzyState = 'idle'; ozzyTimer = 1.2 + rand() * 1.8;     // he naps by the house again
    ozzyWalkElapsed = 0;                       // no half-finished stuck walk left over from the last run
    ozzyTarget.set(OZZY_HOME.x, 0, OZZY_HOME.z);
    ozzy.position.set(OZZY_HOME.x, 0, OZZY_HOME.z);
    ozzyCollider.x = OZZY_HOME.x; ozzyCollider.z = OZZY_HOME.z; ozzyCollider.r = 0.55;
    roosterHop = null; rooster.position.y = 0;                       // no mid-hop arc left over from the last run
    if (roosterRevealed) { const i = colliders.indexOf(roosterCollider); if (i >= 0) colliders.splice(i, 1); }   // he was revealed — back to hidden again
    roosterRevealed = false;                       // the level restarts with the rooster hidden
    rooster.visible = false;                   // both levels start with the rooster hidden
    roosterState = 'idle'; roosterTimer = 1.2 + rand() * 1.8;     // the rooster naps in open grass again
    roosterWalkElapsed = 0;                       // no half-finished stuck walk left over from the last run
    roosterTarget.set(roosterHome.x, 0, roosterHome.z);
    rooster.position.set(roosterHome.x, 0, roosterHome.z);
    roosterCollider.x = roosterHome.x; roosterCollider.z = roosterHome.z;
    joyActive = false; joyVec.x = 0; joyVec.y = 0;                       // clear any held stick deflection
    const joyKnobEl = document.getElementById('joyKnob'); if (joyKnobEl) joyKnobEl.style.transform = 'translate(0px, 0px)';
    walkedDistance = 0; hudHidden = true; if (cardEl) cardEl.classList.add('hidden');   // stays hidden like at the start — press H to bring it back
    // clear any fallen apples and pending Yum balloons — back to the beginning of the adventure
    for (const a of apples) world.remove(a.group);
    apples.length = 0;
    nomQueue = 0; nomTimer = 0;
    for (const p of NOM_POOL) { p.sp.visible = false; }
    showMessage('Starting a fresh adventure!', 2200);
  }

  // ---------------- HUD message helper ----------------
  const msgEl = document.getElementById('message');
  let msgTimer = null;
  function showMessage(text, ms, bigFlash) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.classList.add('show');
    if (bigFlash) msgEl.classList.add('big-flash'); else msgEl.classList.remove('big-flash');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msgEl.classList.remove('show'); msgEl.classList.remove('big-flash'); }, ms || 2200);
  }

  // ---------------- animation loop ----------------
  const clock = new THREE.Clock();
  let petTimer = 0;
  let chickenHop = null;                       // mid-hop arc state (null when not hopping) — the rim jump over/past the girl
  let houseStayTimer = 0;                  // continuous seconds spent inside the house with the door shut and Ozzy beside her — triggers the day→night / night→day transition
  let hasLeftHouse = false;                // true once she has actually left the house footprint — a settled stay only counts as "got back into the house with Ozzy" after playing (the night level starts inside, so this keeps the timer from counting before she plays)
  let nightWinPlayed = false;              // one-shot per run — both chicken and rooster inside the fenced area → win message + sound
  // ----- occasional ambient sounds — one ambient call every ~12–26 s (birds by day, crickets at night), a calm chicken cluck now and then, an Ozzy meow sometimes -----
  let birdsTimer = 6 + rand() * 8;            // first ambient call after a few seconds of gameplay
  let calmChickenTimer = 9 + rand() * 11;      // next calm chicken cluck in ~9–20 s
  let ozzyMeowTimer = 22 + rand() * 16;        // next Ozzy meow in ~22–38 s

  function update(dt, t) {
    nowSec = t;                                       // keep the activity clock fresh for event handlers

    // ----- apple boost countdown — each eaten apple adds 10s of moving speed (capped at 30s total) -----
    if (boostTime > 0) boostTime = Math.max(0, boostTime - dt);

    // ----- start following her in whenever she is inside the house with an open door — same footprint test as the transition below -----
    const girlInsideHouse = Math.abs(girlPos.x - HOUSE_X) < 1.9 && Math.abs(girlPos.z - HOUSE_Z) < 1.6;
    if (girlInsideHouse && doorOpen && !chickenHop) chickenFollow = true;
    if (girlInsideHouse && doorOpen && !ozzyOnHead && ozzyFreed) ozzyFollow = true;   // Ozzy follows her in too — but only once he's free (a locked Ozzy must not follow her into the house)

    // ----- night level — once the door is opened, Ozzy leaves the house and wanders around outside (he's no longer locked in it) -----
    if (NIGHT && doorOpen && !ozzyOnHead && Math.abs(ozzy.position.x - HOUSE_X) < 1.9 && Math.abs(ozzy.position.z - HOUSE_Z) < 1.6) {
      const outX = HOUSE_X + (rand() - 0.5) * 1.2;                       // just outside the doorway, on the path side
      const outZ = HOUSE_Z + 2.6 + rand() * 1.5;
      ozzyTarget.set(outX, 0, outZ);
      ozzyState = 'walk';
      ozzyWalkElapsed = 0;
    }

    // ----- auto-leave timer: once the chicken is inside the house with an open door, if the door isn't closed within 5 s it leaves through the open doorway — but never while she is inside the house; then it stays near her instead -----
    const chickenInsideFootprint = Math.abs(chicken.position.x - HOUSE_X) < 1.9 && Math.abs(chicken.position.z - HOUSE_Z) < 1.6;
    if (girlInsideHouse) {
      chickenInHouseSince = null;                                               // she is inside — never kick the chicken out from under her
    } else if (chickenInsideFootprint && doorOpen) {
      if (chickenInHouseSince === null) chickenInHouseSince = nowSec;
      else if (nowSec - chickenInHouseSince > 5) {
        // too long — the chicken leaves through the open doorway, straight out in front of it
        chickenFollow = false;
        const outX = HOUSE_X + (rand() - 0.5) * 1.2;                       // just outside the door, on the path side
        const outZ = HOUSE_Z + 2.6 + rand() * 1.5;
        chickenTarget.set(outX, 0, outZ);
        chickenState = 'walk';
        chickenWalkElapsed = 0;                                               // reset the stuck guard for the new target
        chickenInHouseSince = null;                                             // reset — it will re-enter the timer if it goes back in
      }
    } else {
      chickenInHouseSince = null;                                               // outside or door shut — no timer running
    }

    // ----- the chicken runs from you until it has been petted three times — apple boost is needed to catch it -----
    let chickenFleeing = false;                       // declared here so the animation section below can see it
    if (chickenHop) {
      // mid-hop — arc over/past the girl instead of clamping at the rim
      chickenFleeing = true;
      if (NIGHT) nightWanderSuspendedUntil = nowSec + 10;   // chase/flee — west-half wander stays suspended for ~10 s after it ends
      chickenHop.t += dt / chickenHop.dur;
      const k = Math.min(1, chickenHop.t);
      chicken.position.x = lerp(chickenHop.fromX, chickenHop.toX, k);
      chicken.position.z = lerp(chickenHop.fromZ, chickenHop.toZ, k);
      chicken.position.y = Math.sin(k * Math.PI) * 1.6;                       // little arc over the grass
      const dxh = chickenHop.toX - chickenHop.fromX, dzh = chickenHop.toZ - chickenHop.fromZ;
      if (Math.hypot(dxh, dzh) > 0.01) chicken.rotation.y = damp(chicken.rotation.y, Math.atan2(dxh, dzh), 10, dt);
      if (k >= 1) {                               // hop complete — while in apple boost the chicken drops an egg too (same auto-drop as catching)
        chickenHop = null; chicken.position.y = 0;
        if (boostTime > 0 && !basketFull) spawnEggNearChicken();
      }
    } else if (petCount < 3) {
      const fdx = chicken.position.x - girlPos.x, fdz = chicken.position.z - girlPos.z;
      const fd = Math.hypot(fdx, fdz);
      if (fd < 4.0 && fd > 1e-6) {                       // too close — run away faster than you can walk
        chickenFleeing = true;
        if (NIGHT) nightWanderSuspendedUntil = nowSec + 10;   // chase/flee — west-half wander stays suspended for ~10 s after it ends
        const rrNow = Math.hypot(chicken.position.x, chicken.position.z);
        let doHop = false;
        if (rrNow > 13.2) {                              // backed against the rim — leap over/past the girl instead of clamping at the edge
          const dirX = -fdx / fd, dirZ = -fdz / fd;      // toward the girl (and past her into the island interior)
          let toX = girlPos.x + dirX * 1.9, toZ = girlPos.z + dirZ * 1.9;
          const rrT = Math.hypot(toX, toZ); if (rrT > 14.0) { const s = 14.0 / rrT; toX *= s; toZ *= s; }
          // don't hop into the fenced area while any segment is alive — fall back to normal flee movement instead (night level allows landing inside the empty fence)
          const inFence = aliveFenceSegments().length > 0 && toX > FENCE_MIN_X - 0.3 && toX < FENCE_MAX_X + 0.3 && toZ > FENCE_MIN_Z - 0.3 && toZ < FENCE_MAX_Z + 0.3;
          // don't hop into the house either — fall back to normal flee movement instead
          const inHouse = Math.abs(toX - HOUSE_X) < 2.15 && Math.abs(toZ - HOUSE_Z) < 1.85;
          if ((NIGHT || !inFence) && !inHouse) {
            chickenHop = { t: 0, dur: 0.55, fromX: chicken.position.x, fromZ: chicken.position.z, toX: toX, toZ: toZ };
            playSound('chicken-crazy', 1.0);   // the chicken leaps over you — crazier clucks too
            doHop = true;
          }
        }
        if (!doHop && NIGHT && backedAgainstFence(chicken.position.x, chicken.position.z, fdx / fd, fdz / fd)) {   // night level — backed against a fence segment while running away → leap into/past the pen instead of sliding along it
          const hopTarget = fenceHopTarget(chicken.position.x, chicken.position.z, fdx / fd, fdz / fd);
          chickenHop = { t: 0, dur: 0.55, fromX: chicken.position.x, fromZ: chicken.position.z, toX: hopTarget.x, toZ: hopTarget.z };
          playSound('chicken-crazy', 1.0);   // the chicken leaps into/past the pen — crazier clucks too
          doHop = true;
        }
        if (!doHop) {
          // normal flee movement — collision-aware so it slides around walls/fences instead of walking through them
          chicken.position.x += (fdx / fd) * 7.2 * dt;
          chicken.position.z += (fdz / fd) * 7.2 * dt;
          pushPetOut(chicken, [ozzyCollider]);
          const rr = Math.hypot(chicken.position.x, chicken.position.z);   // keep it on the island
          if (rr > 14.0) { const s = 14.0 / rr; chicken.position.x *= s; chicken.position.z *= s; }
          chicken.rotation.y = damp(chicken.rotation.y, Math.atan2(fdx, fdz), 8, dt);
        }
      }
    }

    // ----- follow mode — when she is inside the house with an open door, the little chicken follows her in -----
    if (chickenFollow && !chickenFleeing && !chickenHop) {
      const dxF = girlPos.x - chicken.position.x, dzF = girlPos.z - chicken.position.z;
      const dF = Math.hypot(dxF, dzF);
      if (dF < 0.55 || !girlInsideHouse || !doorOpen) {       // reached her / she left the house / door shut — stop following and settle down
        chickenFollow = false;
        chickenState = 'rest'; chickenTimer = 1 + rand() * 2;
      } else {
        const stepF = Math.min(dF, 3.4 * dt);                 // a bit faster than the wander speed so it catches up to her
        chicken.position.x += (dxF / dF) * stepF;
        chicken.position.z += (dzF / dF) * stepF;
        pushPetOut(chicken, [ozzyCollider]);                          // keep it out of walls / fences — same as the flee movement
        const rr = Math.hypot(chicken.position.x, chicken.position.z);   // keep it on the island
        if (rr > 14.0) { const s = 14.0 / rr; chicken.position.x *= s; chicken.position.z *= s; }
        chicken.rotation.y = damp(chicken.rotation.y, Math.atan2(dxF, dzF), 8, dt);
      }
    } else if (!chickenFleeing && chickenState === 'idle') {
      chickenTimer -= dt;
      if (chickenTimer <= 0) {
        const target = pickChickenTarget();
        if (target) { chickenTarget.copy(target); chickenState = 'walk'; chickenWalkElapsed = 0; }
        else chickenTimer = 1 + rand() * 2;                       // nowhere sensible — wait and try again later
      }
    } else if (!chickenFleeing && chickenState === 'walk') {
      const dx = chickenTarget.x - chicken.position.x, dz = chickenTarget.z - chicken.position.z;
      const d = Math.hypot(dx, dz);
      chickenWalkElapsed += dt;                                // abort if stuck for too long (e.g. door shut mid-walk)
      if (chickenWalkElapsed > 8) { chickenState = 'rest'; chickenTimer = 1 + rand() * 2; chickenWalkElapsed = 0; }
      // before being caught — if she is close by (or the target leads her into range), abort and wait instead of walking toward/through her
      if (petCount < 3 && Math.hypot(chicken.position.x - girlPos.x, chicken.position.z - girlPos.z) < 4.5) {
        chickenState = 'idle';
        chickenTimer = 0.8 + rand() * 1.2;                       // wait a moment, then pick a fresh target away from her
      } else if (d < 0.12) {                                        // arrived — settle down and rest for a while
        chickenState = 'rest';
        chickenTimer = 1.5 + rand() * 2.5;
      } else {
        const moveStep = Math.min(d, 2.6 * dt);                     // slow wander speed
        chicken.position.x += (dx / d) * moveStep;
        chicken.position.z += (dz / d) * moveStep;
        pushPetOut(chicken, [ozzyCollider]);                   // keep it out of walls / fences / obstacles — same as the flee movement
        const rr = Math.hypot(chicken.position.x, chicken.position.z);   // keep it on the island
        if (rr > 14.0) { const s = 14.0 / rr; chicken.position.x *= s; chicken.position.z *= s; }
        chicken.rotation.y = damp(chicken.rotation.y, Math.atan2(dx, dz), 8, dt);
      }
    } else if (!chickenFleeing && chickenState === 'rest') {         // 'rest' — lie down and drift off to sleep
      chickenTimer -= dt;
      if (chickenTimer <= 0) {
        const target = pickChickenTarget();
        if (target) { chickenTarget.copy(target); chickenState = 'walk'; chickenWalkElapsed = 0; }
        else chickenTimer = 1 + rand() * 2;                       // nowhere sensible — wait and try again later
      }
    }
    // keep the collision circles glued to the moving chicken and car so you can still walk up to them
    chickenCollider.x = chicken.position.x;
    chickenCollider.z = chicken.position.z;
    carCollider.x = carState.x;
    carCollider.z = carState.z;

    // ----- movement input (relative to the camera so W always means "forward") — walking only -----
    const forward = new THREE.Vector3(-Math.sin(camAngle), 0, -Math.cos(camAngle));
    const right = new THREE.Vector3(-forward.z, 0, forward.x);
    let ix = 0, iz = 0;
    if (!carMode) {
      if (keys['KeyW'] || keys['ArrowUp']) { ix += forward.x; iz += forward.z; }
      if (keys['KeyS'] || keys['ArrowDown']) { ix -= forward.x; iz -= forward.z; }
      if (keys['KeyD'] || keys['ArrowRight']) { ix += right.x; iz += right.z; }
      if (keys['KeyA'] || keys['ArrowLeft']) { ix -= right.x; iz -= right.z; }
      // virtual joystick on touchscreens — screen-relative: up = camera forward, right = camera right
      if (joyActive) {
        const mag = Math.hypot(joyVec.x, joyVec.y);
        if (mag > 0.18) {                               // deadzone — ignore tiny deflections
          ix += forward.x * (-joyVec.y / mag) + right.x * (joyVec.x / mag);
          iz += forward.z * (-joyVec.y / mag) + right.z * (joyVec.x / mag);
        }
      }
    }
    const len = Math.hypot(ix, iz);
    let speed = 0;
    if (len > 0) {
      ix /= len; iz /= len;
      speed = boostTime > 0 ? 8.4 : 5.6;   // always runs — apples give a temporary burst of speed
      lastInputTime = t;
    }

    // ----- car driving: W/S forward & reverse, A/D (or stick left/right) to steer — she rides inside the cabriolet -----
    if (carMode) {
      let drive = 0, turn = 0;
      if (keys['KeyW'] || keys['ArrowUp']) drive += 1;
      if (keys['KeyS'] || keys['ArrowDown']) drive -= 1;
      if (keys['KeyA'] || keys['ArrowLeft']) turn += 1;         // A / stick-left = steer toward the car's own left
      if (keys['KeyD'] || keys['ArrowRight']) turn -= 1;
      if (joyActive && Math.hypot(joyVec.x, joyVec.y) > 0.18) { drive += -joyVec.y; turn += -joyVec.x; }
      drive = clamp(drive, -1, 1); turn = clamp(turn, -1, 1);
      const targetSpeed = (drive >= 0 ? drive * 6.2 : drive * 3.4);            // reverse is slower than forward — always full speed
      carState.speed = damp(carState.speed, targetSpeed, 3.5, dt);
      const turnFactor = clamp(Math.abs(carState.speed) / 3, 0.35, 1) * (carState.speed < -0.2 ? -1 : 1);   // steering flips in reverse
      carState.heading += turn * 1.9 * dt * turnFactor;
      carState.x += Math.sin(carState.heading) * carState.speed * dt;
      carState.z += Math.cos(carState.heading) * carState.speed * dt;
      // keep the car on the grass (slightly inside the rim so it never hangs over the edge)
      const rr = Math.hypot(carState.x, carState.z);
      if (rr > 13.4) { const s = 13.4 / rr; carState.x *= s; carState.z *= s; carState.speed *= 0.5; }
      // push the car out of the tree trunk and house walls (same segment test as the girl, bigger radius for its body)
      const carR = 1.15;
      for (const c of colliders) {
        if (c === chickenCollider || c === roosterCollider || c === carCollider || c === ozzyCollider) continue;   // don't push against the pets or itself
        const dx = carState.x - c.x, dz = carState.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d < c.r + carR && d > 1e-6) {
          const s = (c.r + carR) / d;
          carState.x = c.x + dx * s;
          carState.z = c.z + dz * s;
        }
      }
      for (const w of houseWalls) {
        const hit = collideSegment(carState.x, carState.z, w, carR);
        if (hit) { carState.x = hit[0]; carState.z = hit[1]; }
      }
      // drive through the fence — every segment hit is destroyed (Ozzy is free as soon as one of them goes)
      for (const s of aliveFenceSegments()) {
        const hit = collideSegment(carState.x, carState.z, s, carR + 0.15);
        if (hit) destroyFenceSegment(s);
      }
      // she rides in the middle of the cabriolet, facing where it points — no jumping while seated
      girlPos.set(carState.x, 0, carState.z);
      vy = 0; grounded = true;
    }

    // ----- integrate position with simple circle-collision response (slide around obstacles) — walking only -----
    const prevX = girlPos.x, prevZ = girlPos.z;
    let px = girlPos.x + ix * speed * dt;
    let pz = girlPos.z + iz * speed * dt;
    if (!carMode) {
      for (const c of colliders) {
        if (c === carCollider) {                       // box footprint — push out to exactly the boundary, no extra radius
          const hit = collideCarBox(px, pz, 0);
          if (hit) { px = hit[0]; pz = hit[1]; }
          continue;
        }
        const dx = px - c.x, dz = pz - c.z;
        const d = Math.hypot(dx, dz);
        if (d < c.r && d > 1e-6) {
          // push the girl out to exactly the circle boundary along the radial direction
          const s = c.r / d;
          px = c.x + dx * s;
          pz = c.z + dz * s;
        } else if (d <= 1e-6) {
          // exactly on the centre: push out along the movement direction instead
          const m = Math.hypot(ix, iz) || 1;
          px += (ix / m) * c.r;
          pz += (iz / m) * c.r;
        }
      }
      // house walls block her too — an open door lets her walk straight through the doorway; a shut one blocks
      for (const w of houseWalls) {
        const hit = collideSegment(px, pz, w, 0.42);
        if (hit) { px = hit[0]; pz = hit[1]; }
      }
      if (!doorOpen) {
        const hitDoor = collideSegment(px, pz, doorBarrier, 0.42);
        if (hitDoor) { px = hitDoor[0]; pz = hitDoor[1]; }
      }
      // fence segments block her too — but only while they are still standing (the car can destroy them)
      for (const s of aliveFenceSegments()) {
        const hit = collideSegment(px, pz, s, 0.42);
        if (hit) { px = hit[0]; pz = hit[1]; }
      }
    }
    girlPos.x = px;
    girlPos.z = pz;

    // ----- accumulate walked distance and hide the help card once you have moved a little -----
    if (len > 0 && !carMode) {
      const stepLen = Math.hypot(px - prevX, pz - prevZ);
      walkedDistance += stepLen;
      if (walkedDistance >= 5 && !hudHidden) hideHud();
    }

    // keep the little girl on the island
    const rr = Math.hypot(girlPos.x, girlPos.z);
    if (rr > 14.6) {
      const s = 14.6 / rr;
      girlPos.x *= s; girlPos.z *= s;
    }

    // ----- jumping / gravity -----
    if (!grounded) {
      vy -= 22 * dt;
      girlPos.y += vy * dt;
      if (girlPos.y <= 0) { girlPos.y = 0; vy = 0; grounded = true; }
    }

    // ----- walk cycle animation -----
    movingAmount = damp(movingAmount, len > 0 ? speed / 5.6 : 0, 10, dt);
    if (len > 0 && grounded && !carMode) walkPhase += dt * (speed * 2.4);
    // ----- footstep sounds — one per half cycle of the walk phase -----
    const stepSign = Math.sign(Math.sin(walkPhase));
    if (len > 0 && grounded && !carMode && stepSign !== lastStepSign) playSound('steps', 0.22);   // half as loud
    lastStepSign = stepSign;
    const swing = Math.sin(walkPhase) * 0.55 * movingAmount;
    legL.pivot.rotation.x = swing;
    legR.pivot.rotation.x = -swing;
    armL.pivot.rotation.x = -swing * 0.8;
    armR.pivot.rotation.x = swing * 0.8;
    // the red cape drifts gently behind her — more while she's moving, a soft constant backward tilt at rest
    capePivot.rotation.x = 0.10 + Math.sin(walkPhase * 2) * 0.07 * movingAmount;
    // gentle body bob while walking + a tiny lean into the direction of travel
    girl.position.set(girlPos.x, girlPos.y + Math.abs(Math.sin(walkPhase)) * 0.05 * movingAmount, girlPos.z);
    let targetYaw = girl.rotation.y;
    if (carMode) targetYaw = carState.heading;         // she faces where the cabriolet points
    else if (len > 0) targetYaw = Math.atan2(ix, iz);
    girl.rotation.y = dampAngle(girl.rotation.y, targetYaw, 12, dt);
    headGroup.rotation.x = -Math.sin(walkPhase * 0.5) * 0.03 * movingAmount;

    // ----- chicken tail wag + happy hop when petted + sleepy pose while resting -----
    const asleep = chickenState === 'rest' && !chickenFleeing;
    const walking = chickenState === 'walk' || chickenFleeing;
    if (walking) chickenWalkPhase += dt * 2.6;                       // accumulate a walk cycle so the bob stays in sync with movement
    tailPivot.rotation.y = Math.sin(t * (asleep ? 1.2 : walking ? 4.5 : 2.6)) * (asleep ? 0.18 : 0.35);
    if (chickenHop) {
      // mid-hop — the arc owns chicken.position.y, don't fight it with the damp or the pet hop
      tailPivot.rotation.z = damp(tailPivot.rotation.z, 0, 6, dt);
    } else if (petTimer > 0) {
      petTimer -= dt;
      const k = Math.max(0, petTimer / 1.4);
      chicken.position.y = Math.abs(Math.sin(t * 9)) * 0.22 * k;
      tailPivot.rotation.z = Math.sin(t * 12) * 0.5 * k;
    } else {
      // settle down into the grass while resting (a little lower and slightly tilted back),
      // or bob gently while walking so it reads as moving even when standing still-ish
      const targetY = asleep ? -0.055 : walking ? Math.abs(Math.sin(chickenWalkPhase)) * 0.07 : 0;
      chicken.position.y = damp(chicken.position.y, targetY, 8, dt);
      tailPivot.rotation.z = damp(tailPivot.rotation.z, 0, 6, dt);
    }
    // little "Zzz" letters drift up from the chicken while it is asleep
    for (let i = 0; i < zzzSprites.length; i++) {
      const sp = zzzSprites[i];
      if (asleep) {
        const ph = ((t * 0.35 + i / 3) % 1);
        sp.position.set(-0.15 + Math.sin(ph * 6 + t) * 0.12, 1.55 + ph * 0.9, -0.05);
        sp.material.opacity = (1 - ph) * 0.85;
      } else {
        sp.material.opacity = damp(sp.material.opacity, 0, 6, dt);
      }
    }

    // ----- stars slowly drift and twinkle (night only) -----
    if (starsGroup) {
      starsGroup.rotation.y += dt * 0.004;
      const twSmall = 0.75 + Math.sin(t * 1.7) * 0.18;
      const twBright = 0.95 + Math.sin(t * 2.3 + 1.5) * 0.12;
      starsSmall.material.opacity = twSmall;
      starsBright.material.opacity = twBright;
    }

    // ----- clouds drift slowly across the sky -----
    for (const c of clouds) {
      c.g.position.x += c.speed * dt;
      if (c.g.position.x > 110) c.g.position.x = -110;
    }

    // ----- smoke puffs rise from the chimney and fade out -----
    for (const p of smokePuffs) {
      const ph = (t * 0.22 + p.userData.phase) % 1;
      p.position.y = 4.35 + ph * 2.6;
      p.position.x = 0.95 + Math.sin(ph * 5 + t) * 0.25;
      const s = 0.7 + ph * 1.3;
      p.scale.setScalar(s);
      p.material.opacity = 0.55 * (1 - ph);
    }

    // ----- floating sparkles fall down and wrap around the island -----
    const arr = points.geometry.attributes.position.array;
    for (let i = 0; i < pCount; i++) {
      arr[i * 3 + 1] -= dt * 0.35;
      if (arr[i * 3 + 1] < 0.4) arr[i * 3 + 1] = 9.5;
    }
    points.geometry.attributes.position.needsUpdate = true;

    // ----- flying creatures hover between the flowers (+ their bursts) -----
    updateBees(dt, t);
    updateBeeSound();                       // soft sound while any flying creature is near the girl
    updateEngineSound();                  // low engine hum while driving
    // ----- occasional ambient sounds — one ambient call every ~12–26 s (birds by day, crickets at night), a calm chicken cluck now and then, an Ozzy meow sometimes -----
    if (!Sound.muted && Sound.unlocked) {
      birdsTimer -= dt;
      if (birdsTimer <= 0) { playSound(NIGHT ? 'crickets' : 'birds-ambient', 0.3); birdsTimer = 12 + rand() * 14; }   // one short ambient call — not a constant loop
      calmChickenTimer -= dt;
      if (calmChickenTimer <= 0) {
        if (!chickenFleeing && !chickenHop) playSound('chicken', 0.45);   // calm cluck — skipped while the chicken is running away or mid-hop
        calmChickenTimer = 9 + rand() * 11;                       // next one in ~9–20 s
      }
      ozzyMeowTimer -= dt;
      if (ozzyMeowTimer <= 0) {
        if (!ozzyOnHead) playSound('cat', 0.45);                   // not while he rides on her head
        ozzyMeowTimer = 22 + rand() * 16;                          // next one in ~22–38 s
      }
    }
    updatePollen(dt);
    updateHearts(dt);
    updateApples(dt);
    // ----- apples — walk over a landed one to eat it automatically (no interaction button needed) -----
    if (!carMode) {
      for (const a of [...apples]) {
        if (a.t < 1) continue;                       // still falling — only landed apples can be eaten
        const d = Math.hypot(girlPos.x - a.group.position.x, girlPos.z - a.group.position.z);
        if (d < 1.1) { eatApple(a); break; }         // one per frame — the rest stay for later
      }
    }
    updateNomBalloons(dt);

    // ----- basket lowers on its ropes once it is full, then the wooden door swings open -----
    if (basketAnim) {
      basketAnim.t += dt / basketAnim.dur;
      const k = Math.min(1, basketAnim.t);
      const eased = k * k * (3 - 2 * k);                       // smoothstep — gentle slide down
      basketGroup.position.y = BASKET_HANG_Y + (BASKET_LOW_Y - BASKET_HANG_Y) * eased;
      if (k >= 1) { basketAnim = null; startDoorSwing(true); }   // then the door swings open
    } else if (doorAnim) {
      doorAnim.t += dt / doorAnim.dur;
      const k = Math.min(1, doorAnim.t);
      doorGroup.rotation.y = lerp(doorAnim.from, doorAnim.to, easeOutCubic(k));   // swings toward the target state
      if (k >= 1) doorAnim = null;
    }
    updateRopes();                       // keep the ropes glued to the pole and the rim every frame

    // ----- Ozzy wanders inside the fenced area (or freely once he is free) -----
    updateOzzy(dt, t);

    // ----- the rooster always runs from you — never stops and never lays eggs (hidden at start in both levels) -----
    if (roosterRevealed) updateRooster(dt, t);   // only once the trick has revealed him

    // ----- little clue-letters lying on the ground bob and spin gently so they catch your eye -----
    for (const l of hintLetters) {
      l.group.position.y = 0.12 + Math.sin(t * 2.4) * 0.05;
      l.group.rotation.y = t * 1.6;
    }

    // ----- apple boost bar on top of the screen — shows remaining seconds out of 30 -----
    if (boostBarEl && boostFillEl) {
      boostFillEl.style.width = (clamp(boostTime / 30, 0, 1) * 100) + '%';
      boostBarEl.classList.toggle('show', boostTime > 0);
    }

    // keep the little red cabriolet mesh glued to its logical position (it moves when she drives it)
    car.position.set(carState.x, 0, carState.z);
    car.rotation.y = carState.heading;

    // ----- third-person camera follows her motion like a drone — swings around behind her direction of travel only after she's been moving steadily for a beat (delayed reaction to turns) -----
    const moved = !carMode && len > 0 ? Math.hypot(girlPos.x - prevX, girlPos.z - prevZ) > 0.001 : false;   // did she actually move this frame — holding the key at a wall/rim must not count as moving
    const moving = (!carMode && len > 0 && moved) || (carMode && Math.abs(carState.speed) > 0.4);   // walking input that actually displaced her, or the car rolling along
    if (moving) manualOrbit = false;                       // she started moving — autorotation restarts under its normal rules
    // The camera must never fight her movement: while she walks toward the camera it stays put — only straight/diagonal/sideways walking (or driving) may swing it around behind her facing direction.
    let skipFollow = false;
    if (!carMode && len > 0) {
      const toward = ix * Math.sin(camAngle) + iz * Math.cos(camAngle);       // dot with direction girl->camera (positive = walking toward the camera)
      if (toward > 0.3) skipFollow = true;                                       // walking straight at the camera — no follow, it would spin wildly
    }
    if (moving && !dragging && !manualOrbit && !skipFollow) {   // autorotation restarts as soon as she moves again — the flag was cleared above
      let inputAngle;                                                       // screen-space direction of travel — robust to camera rotation, so a legitimate swing never resets the timer mid-swing
      if (carMode) {
        inputAngle = carState.heading;                                       // driving: heading is the only "direction" we have — steering past ~20° counts as a turn
      } else {
        const inScreenX = ix * right.x + iz * right.z;                       // fraction along screen-right
        const inScreenZ = ix * forward.x + iz * forward.z;                   // fraction along screen-forward (positive = walking away)
        inputAngle = Math.atan2(inScreenX, inScreenZ);                       // 0 = straight ahead, ±π/2 = sideways, ±π = toward camera
      }
      if (stableInputAngle === null || Math.abs(((inputAngle - stableInputAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI) > 0.35) {   // she changed direction — reset so the camera reacts only after she settles into a new direction
        stableSince = -1; stableInputAngle = inputAngle;
      } else if (stableSince < 0) {                                          // steady movement began — start the delay timer
        stableSince = t;
      }
    } else {
      stableSince = -1; stableInputAngle = null;                             // not moving / manual orbit / toward-camera walking — no follow at all
    }
    if (stableSince >= 0 && t - stableSince > MOVING_DELAY) {                 // wait a beat before swinging around her — no instant reaction to every step
      const desiredCam = girl.rotation.y + Math.PI;                           // camera sits behind her facing direction (live target, not fixed)
      let diff = ((desiredCam - camAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;   // shortest signed angular difference
      if (Math.abs(diff) > FOLLOW_DEADZONE) {                                // dead-zone — ignore tiny differences so the camera doesn't micro-jitter while she walks straight
        camAngle += clamp(diff, -dt * FOLLOW_SPEED, dt * FOLLOW_SPEED);       // constant slow speed along the shortest path — keeps rotating continuously while she walks sideways/diagonally
      }
    }

    const orbitTarget = new THREE.Vector3(girlPos.x, TARGET_HEIGHT + girlPos.y * 0.4, girlPos.z);   // camera orbits around her exactly
    // slight sideways shift of the look-at point — she sits a little off-centre instead of dead-centre from directly behind
    const viewDx = girlPos.x - camera.position.x, viewDz = girlPos.z - camera.position.z;
    const viewLen = Math.hypot(viewDx, viewDz) || 1;
    const target = new THREE.Vector3(orbitTarget.x + (-viewDz / viewLen) * LATERAL_OFFSET, orbitTarget.y, orbitTarget.z + (viewDx / viewLen) * LATERAL_OFFSET);   // screen-right in world space (horizontal)

    const desired = new THREE.Vector3(
      orbitTarget.x + Math.sin(camAngle) * camDist * Math.cos(camPitch),
      orbitTarget.y + Math.sin(camPitch) * camDist,
      orbitTarget.z + Math.cos(camAngle) * camDist * Math.cos(camPitch)
    );
    camera.position.x = damp(camera.position.x, desired.x, 7, dt);
    camera.position.y = damp(camera.position.y, desired.y, 7, dt);
    camera.position.z = damp(camera.position.z, desired.z, 7, dt);
    camera.lookAt(target);

    // ----- attract mode — swings the camera so she sees the furthest point of the planet (not her back). Inside the center circle or inside the house it stops rotating, unless she stands still for 2 s — then it loops around her in a different direction each time it starts. It stays stopped after a manual camera adjustment until she moves again -----
    const dCenter = Math.hypot(girlPos.x, girlPos.z);                     // distance from planet centre (origin)
    const inHouse = Math.abs(girlPos.x - HOUSE_X) < 1.9 && Math.abs(girlPos.z - HOUSE_Z) < 1.6;   // inside the house footprint — treated like the center circle so auto-rotation loops around her instead of swinging outside through the walls
    const inCenter = dCenter < CENTER_RADIUS || inHouse;
    if (!inHouse) hasLeftHouse = true;     // she's been out — a settled stay now counts as "got back into the house with Ozzy"

    // ----- night level — both chicken and rooster inside the fenced area → win! -----
    if (NIGHT && !nightWinPlayed) {
      const cIn = chicken.position.x > FENCE_MIN_X && chicken.position.x < FENCE_MAX_X && chicken.position.z > FENCE_MIN_Z && chicken.position.z < FENCE_MAX_Z;
      const rIn = roosterRevealed && rooster.position.x > FENCE_MIN_X && rooster.position.x < FENCE_MAX_X && rooster.position.z > FENCE_MIN_Z && rooster.position.z < FENCE_MAX_Z;
      if (cIn && rIn) {
        nightWinPlayed = true;
        playSound('win', 1.0);                       // the winning fanfare — same sound as freeing Ozzy
        showMessage('Winner Winner, Chicken Dinner!', 3600, true);   // double size + flashes so it really stands out
      }
    }

    // ----- day → night / night → day transition — girl AND Ozzy inside the house with the door shut for a while continuously fades to black, then reloads as the other mode (Ozzy in both modes — never the chicken). Night level waits 15 s and only counts once she has actually left the house and come back settled -----
    const ozzyInsideHouse = Math.abs(ozzy.position.x - HOUSE_X) < 2.6 && Math.abs(ozzy.position.z - HOUSE_Z) < 2.3;   // footprint + doorway/path side — Ozzy counts as settled even in the doorway
    if (!transitionStarted && (ozzyFreed || NIGHT)) {
      if (inHouse && ozzyInsideHouse && !doorOpen && hasLeftHouse) houseStayTimer += dt; else houseStayTimer = 0;   // only counts while she is settled in the house with the door shut and Ozzy beside her — night level waits until she has actually left and come back
      if (houseStayTimer >= (NIGHT ? 15 : 10)) startTransition(NIGHT ? 'day' : 'night');   // night → day after 15 s settled, day → night after 10 s
    }
    if (inCenter && !moving && len === 0) {
      if (stillSinceCenter < 0) stillSinceCenter = t;                     // began standing still inside the center circle / house — start the timer
    } else {
      stillSinceCenter = -1;                                               // moving / outside the center circle / house — reset it
    }
    const looping = inCenter && stillSinceCenter >= 0 && (t - stillSinceCenter) > 2.0 && !dragging && !manualOrbit;
    if (looping) {
      if (!wasLooping) attractDir = -attractDir;                           // each time the loop starts it goes one way then the other — different direction every activation
      camAngle += attractDir * dt * ATTRACT_SPEED;                        // continuous slow orbit around her, in a loop
    } else if (!inCenter && t - lastInputTime > ATTRACT_DELAY && !dragging && !manualOrbit) {
      const farX = dCenter < 0.01 ? 16 : -girlPos.x * (16 / dCenter);       // furthest point on the island edge — opposite side of the planet from where she stands
      const farZ = dCenter < 0.01 ? 0 : -girlPos.z * (16 / dCenter);
      const dirX = farX - girlPos.x, dirZ = farZ - girlPos.z;               // direction from her to the furthest point
      const desiredCam = Math.atan2(-dirX, -dirZ);                          // camera sits opposite that view direction so it looks toward the far edge
      let diff = ((desiredCam - camAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;   // shortest signed angular difference
      if (Math.abs(diff) > 0.02) {                                        // stop once it's settled — no endless drifting
        camAngle += clamp(diff, -dt * ATTRACT_SPEED, dt * ATTRACT_SPEED);   // constant slow speed along the shortest path
      }
    }
    wasLooping = looping;
  }

  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);
    update(dt, clock.elapsedTime);
    renderer.render(scene, camera);
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // start the world
  girl.position.copy(girlPos);
  showMessage('GTA 6 killer game!', 4200);
  loop();
})();
