/* ============================================================
   LITTLE PLANET — a tiny storybook world you can walk around in
   as a little girl with blond hair and a braid on top of her head.

   Controls (desktop):
     W A S D / arrow keys ........ walk
     Shift .................... run
     Space .................. jump
     Mouse drag ......... look around (third-person camera)
     Wheel .............. zoom in / out
     E .................. pet the cat when you are close by
     R .................. reset position & camera angle
   ============================================================ */
(function () {
  'use strict';

  // ---------------- math helpers ----------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
  // shortest-path angle damping so a bee can turn around without spinning the long way round
  function dampAngle(a, b, lambda, dt) {
    let d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI;
    return a + d * (1 - Math.exp(-lambda * dt));
  }
  const TAU = Math.PI * 2;

  // deterministic pseudo-random so the world looks the same every load
  let seed = 1234567;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const pick = arr => arr[Math.floor(rand() * arr.length)];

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
  renderer.toneMappingExposure = 1.08;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd6e9f5, 55, 170);

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 500);

  // ---------------- sky dome (gradient) + sun ----------------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x3f7fd6) },
      midColor: { value: new THREE.Color(0xa8d9f2) },
      bottomColor: { value: new THREE.Color(0xffe9c4) }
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

  // ---------------- lights ----------------
  const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x6f8a4d, 0.85);
  scene.add(hemi);

  const sunlight = new THREE.DirectionalLight(0xfff2cf, 1.9);
  sunlight.position.copy(sunDir).multiplyScalar(70);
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
  house.userData.label = 'A little red-roofed house';

  const wallMat = M(0xf5e3b8, { roughness: .92 });
  const frameMat = M(0xffffff, { roughness: .8 });
  // transparent glass so you can see the little girl inside through the windows
  const glassMatHouse = new THREE.MeshStandardMaterial({ color: 0xbfe3f2, transparent: true, opacity: 0.30, roughness: .12, metalness: 0 });

  // ---- walls built from segments around REAL openings (so you can walk in and see inside) ----
  const WALL_H = 2.7, T = 0.18;                       // wall height / thickness
  const WIN_BOTTOM = 0.55, WIN_TOP = 2.15;            // sill & header heights on side + back walls
  const DOOR_W = 1.15, DOOR_H = 2.05;                 // front doorway size

  // FRONT wall (z = +1.5): just a centered door opening — no windows here
  box(1.225, WALL_H, T, wallMat, house, -1.1875, WALL_H / 2, 1.5);   // left of the doorway
  box(1.225, WALL_H, T, wallMat, house, 1.1875, WALL_H / 2, 1.5);    // right of the doorway
  box(DOOR_W, WALL_H - DOOR_H, T, wallMat, house, 0, (DOOR_H + WALL_H) / 2, 1.5);   // header above the door

  // BACK wall (z = -1.5): one big window opening spanning most of its width
  box(0.50, WALL_H, T, wallMat, house, -1.55, WALL_H / 2, -1.5);     // left strip beside the window
  box(0.50, WALL_H, T, wallMat, house, 1.55, WALL_H / 2, -1.5);      // right strip beside the window
  box(2.60, WIN_BOTTOM, T, wallMat, house, 0, WIN_BOTTOM / 2, -1.5);   // sill below the window
  box(2.60, WALL_H - WIN_TOP, T, wallMat, house, 0, (WIN_TOP + WALL_H) / 2, -1.5);   // header above it

  // LEFT & RIGHT walls (x = ±1.8): each with a big window opening in the middle of its length
  for (const side of [-1, 1]) {
    const x = side * 1.8;
    box(T, WALL_H, 0.45, wallMat, house, x, WALL_H / 2, 1.275);     // front strip beside the window
    box(T, WALL_H, 0.45, wallMat, house, x, WALL_H / 2, -1.275);    // back strip beside the window
    box(T, WIN_BOTTOM, 2.10, wallMat, house, x, WIN_BOTTOM / 2, 0);   // sill below the window
    box(T, WALL_H - WIN_TOP, 2.10, wallMat, house, x, (WIN_TOP + WALL_H) / 2, 0);   // header above it
  }

  // ---- white frames around each opening + a transparent pane so the interior is visible ----
  function frameAround(cx, cy, cz, w, h, axis) {
    const t = 0.10;                                       // bar thickness
    if (axis === 'z') {                                   // opening in a wall facing +/- z
      box(w + 2 * t, t, T + 0.06, frameMat, house, cx, cy - h / 2 - t / 2, cz);   // bottom bar
      box(w + 2 * t, t, T + 0.06, frameMat, house, cx, cy + h / 2 + t / 2, cz);   // top bar
      box(t, h, T + 0.06, frameMat, house, cx - w / 2 - t / 2, cy, cz);            // left bar
      box(t, h, T + 0.06, frameMat, house, cx + w / 2 + t / 2, cy, cz);            // right bar
      box(w * 0.05, h, T + 0.08, frameMat, house, cx, cy, cz);                       // center mullion
    } else {                                              // opening in a wall facing +/- x
      box(t, t, w + 2 * t, frameMat, house, cx, cy - h / 2 - t / 2, cz);   // bottom bar
      box(t, t, w + 2 * t, frameMat, house, cx, cy + h / 2 + t / 2, cz);   // top bar
      box(T + 0.06, h, t, frameMat, house, cx, cy, cz - w / 2 - t / 2);            // left bar
      box(T + 0.06, h, t, frameMat, house, cx, cy, cz + w / 2 + t / 2);            // right bar
      box(T + 0.08, h, w * 0.05, frameMat, house, cx, cy, cz);                       // center mullion
    }
  }
  function glassPane(cx, cy, cz, w, h, axis) {
    if (axis === 'z') return box(w, h, T + 0.02, glassMatHouse, house, cx, cy, cz);
    return box(T + 0.02, h, w, glassMatHouse, house, cx, cy, cz);
  }

  // front doorway frame (no panel — you can walk straight through it)
  frameAround(0, DOOR_H / 2, 1.5, DOOR_W, DOOR_H, 'z');
  glassPane(0, DOOR_H / 2, 1.5, DOOR_W, DOOR_H, 'z');            // open doorway with a clear pane

  // back wall window (big)
  frameAround(0, (WIN_BOTTOM + WIN_TOP) / 2, -1.5, 2.60, WIN_TOP - WIN_BOTTOM, 'z');
  glassPane(0, (WIN_BOTTOM + WIN_TOP) / 2, -1.5, 2.60, WIN_TOP - WIN_BOTTOM, 'z');

  // left & right wall windows (big)
  for (const side of [-1, 1]) {
    const x = side * 1.8;
    frameAround(x, (WIN_BOTTOM + WIN_TOP) / 2, 0, 2.10, WIN_TOP - WIN_BOTTOM, 'x');
    glassPane(x, (WIN_BOTTOM + WIN_TOP) / 2, 0, 2.10, WIN_TOP - WIN_BOTTOM, 'x');
  }

  // interior floor so the little girl has something to stand on inside
  const floorMat = M(0xd9b98a, { roughness: .95 });
  box(3.40, 0.06, 2.80, floorMat, house, 0, -0.02, 0);           // top sits flush with the ground outside

  // a little round rug in the middle of the room for visual interest
  const rug = mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.03, 24), M(0xe8a1b4, { roughness: .9 }), house, 0, 0.02, -0.2);
  shadowed(rug);

  // ----- the little golden key lying on the floor inside the house (needed to hop into the car) -----
  const keyGroup = new THREE.Group();
  keyGroup.position.set(1.15, 0.05, -0.95);                       // far corner of the room — off the rug so she has to walk over to it
  house.add(keyGroup);
  keyGroup.rotation.y = 0.5;
  keyGroup.userData.label = 'A little golden key — press E nearby to pick it up!';
  const keyMat = M(0xffd23f, { roughness: .35, metalness: .65 });
  const keyRing = mesh(new THREE.TorusGeometry(0.09, 0.028, 8, 18), keyMat, keyGroup, -0.20, 0, 0);
  keyRing.rotation.x = Math.PI / 2;                                // lie flat on the floor
  const keyShaft = mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.30, 8), keyMat, keyGroup, 0.07, 0, 0);
  keyShaft.rotation.z = Math.PI / 2;                               // lie flat along X — starts at the ring's edge and runs to the tip
  box(0.05, 0.03, 0.09, keyMat, keyGroup, 0.16, 0, 0.045);          // teeth near the tip
  box(0.05, 0.03, 0.06, keyMat, keyGroup, 0.10, 0, -0.04);
  shadowed(keyGroup);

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
  const smokePuffs = [];
  for (let i = 0; i < 7; i++) {
    const p = sphere(0.22 + rand() * 0.12, 10, 8, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55 }), house, 0.95, 4.3, -0.7);
    p.userData.phase = i / 7;
    smokePuffs.push(p);
  }
  shadowed(house);

  // ---------------- big tree ----------------
  const tree = new THREE.Group();
  tree.position.set(3.1, 0, -6.4);
  world.add(tree);
  // scale the whole crown down a little so it fits inside the default camera frame instead of being cut off at the top edge
  tree.scale.setScalar(0.80);
  tree.userData.label = 'A big leafy tree';

  const trunkMat = M(0x7a5238, { roughness: 1 });
  // slimmer tapered trunk with a slight lean so it feels organic rather than a straight pole
  const trunk = mesh(new THREE.CylinderGeometry(0.24, 0.40, 3.4, 10), trunkMat, tree, 0, 1.7, 0);
  trunk.rotation.z = -0.06;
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
  shadowed(tree);

  // ---------------- little car parked by the path ----------------
  const car = new THREE.Group();
  car.position.set(-1.9, 0, 7.4);
  car.rotation.y = Math.PI * 0.22; // nose pointing toward the camera / south-east
  world.add(car);
  car.userData.label = 'A little red car';

  const bodyMat = M(0xd94f3d, { roughness: .45, metalness: .15 });
  box(1.75, 0.55, 3.25, bodyMat, car, 0, 0.62, 0);           // lower body
  // tinted windshield so you can see the little girl inside when she hops in
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xa8cfe4, transparent: true, opacity: 0.5, roughness: .12, metalness: 0 });
  // cabriolet: no roof — just a raked windshield and two visible seat backs
  const windshield = box(1.45, 0.62, 0.06, glassMat, car, 0, 1.28, 0.42);
  windshield.rotation.x = -0.38;                                // raked back toward the driver
  const seatBackMat = M(0x8a5a3b, { roughness: .9 });
  box(0.62, 0.55, 0.16, seatBackMat, car, -0.42, 1.02, -0.28);   // driver seat back
  box(0.62, 0.55, 0.16, seatBackMat, car, 0.42, 1.02, -0.28);    // passenger seat back
  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.30, 16);
  const rubber = M(0x2b2b31, { roughness: .95 });
  const hubMat = M(0xd8d3c4, { metalness: .55, roughness: .35 });
  [[-0.82, 1.05], [0.82, 1.05], [-0.82, -1.05], [0.82, -1.05]].forEach(p => {
    const w = mesh(wheelGeo, rubber, car, p[0], 0.42, p[1]);
    w.rotation.z = Math.PI / 2;
    const hub = mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.32, 12), hubMat, car, p[0] * 1.02, 0.42, p[1]);
    hub.rotation.z = Math.PI / 2;
  });
  // headlights + tail lights
  const lightMat = M(0xfff3c4, { emissive: 0xffe08a, emissiveIntensity: .9 });
  sphere(0.13, 10, 8, lightMat, car, -0.55, 0.72, 1.63);
  sphere(0.13, 10, 8, lightMat, car, 0.55, 0.72, 1.63);
  const tailMat = M(0xff3b30, { emissive: 0xd21f14, emissiveIntensity: .7 });
  sphere(0.11, 10, 8, tailMat, car, -0.55, 0.72, -1.63);
  sphere(0.11, 10, 8, tailMat, car, 0.55, 0.72, -1.63);
  shadowed(car);

  // ---------------- the cat (usually naps by the doorstep, but wanders around sometimes) ----------------
  const cat = new THREE.Group();
  cat.position.set(-3.35, 0, -1.15);
  world.add(cat);
  cat.userData.label = 'A little orange cat — press E to pet it!';
  // scale the whole animal down so it reads as a small pet next to the house door
  cat.scale.setScalar(0.55);

  const furMat = M(0xe8964a, { roughness: .95 });
  const creamMat = M(0xf7e3c2, { roughness: .95 });
  // haunches + chest (sitting pose)
  const haunch = sphere(0.42, 14, 10, furMat, cat, 0, 0.34, -0.05);
  haunch.scale.set(1.15, 0.85, 1.25);
  const chest = sphere(0.33, 14, 10, creamMat, cat, 0, 0.62, 0.12);
  chest.scale.set(0.95, 1.15, 0.85);
  // head + ears
  const head = sphere(0.34, 16, 12, furMat, cat, 0, 1.02, 0.10);
  const earGeo = new THREE.ConeGeometry(0.15, 0.30, 8);
  const earL = mesh(earGeo, furMat, cat, -0.20, 1.32, 0.06);
  earL.rotation.z = 0.35;
  const earR = mesh(earGeo, furMat, cat, 0.20, 1.32, 0.06);
  earR.rotation.z = -0.35;
  // eyes / nose / mouth hints
  sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), cat, -0.13, 1.08, 0.40);
  sphere(0.045, 8, 6, M(0x2b2119, { roughness: .4 }), cat, 0.13, 1.08, 0.40);
  const catNose = mesh(new THREE.ConeGeometry(0.05, 0.07, 8), M(0xe06a7a, { roughness: .6 }), cat, 0, 0.99, 0.43);
  catNose.rotation.x = Math.PI / 2;
  // front paws resting on the ground
  sphere(0.11, 10, 8, creamMat, cat, -0.16, 0.12, 0.30);
  sphere(0.11, 10, 8, creamMat, cat, 0.16, 0.12, 0.30);
  // curled tail on a pivot so it can wag
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.28, -0.42);
  cat.add(tailPivot);
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.05, 0.10, -0.35),
    new THREE.Vector3(-0.12, 0.42, -0.55),
    new THREE.Vector3(-0.30, 0.72, -0.45)
  ]);
  const tail = mesh(new THREE.TubeGeometry(tailCurve, 20, 0.085, 8, false), furMat, tailPivot, 0, 0, 0);
  shadowed(cat);

  // little floating "Zzz" letters that drift up while the cat is resting (sleepy pose)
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
    cat.add(sp);
    zzzSprites.push(sp);
  }

  // ----- little heart balloon that floats up when you pet the cat -----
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
  function spawnHeart() {
    const p = HEART_POOL[heartCursor]; heartCursor = (heartCursor + 1) % HEART_POOL.length;
    p.sp.visible = true;
    p.startX = cat.position.x;                       // floats up from the spot where she was petted
    p.startY = cat.position.y + 1.15;                // just above the cat's head
    p.startZ = cat.position.z;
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
  // every flower the bees can visit (world position + head height) — filled in makeFlower below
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
    flowers.push({ x: x, z: z, headY: h + 0.04 });   // remember it so the bees can find their way here
    return g;
  }
  // scatter flowers but keep the path and buildings clear
  const blocked = [{ x: -4.8, z: -3.6, r: 2.9 }, { x: 3.1, z: -6.4, r: 1.9 }, { x: -1.9, z: 7.4, r: 1.6 }];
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
  // little rocks
  const rockMat = M(0x9a958c, { roughness: 1, flatShading: true });
  for (let i = 0; i < 18; i++) {
    const a = rand() * TAU, d = 4 + rand() * 11.5;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked.some(b => Math.hypot(x - b.x, z - b.z) < b.r + 0.5)) continue;
    const r = 0.18 + rand() * 0.30;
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
  girl.userData.label = 'You! A little girl with a blond braid';

  // legs (pivot at the hip so they can swing while walking)
  function makeLeg(side) {
    const pivot = new THREE.Group();
    pivot.position.set(0.16 * side, 0.62, 0);
    girl.add(pivot);
    cyl(0.105, 0.095, 0.52, 10, skinMat, pivot, 0, -0.26, 0);
    const shoe = box(0.20, 0.16, 0.34, shoeMat, pivot, 0, -0.55, 0.06);
    return { pivot: pivot };
  }
  const legL = makeLeg(-1), legR = makeLeg(1);

  // dress (a little flared skirt over the hips)
  const dress = mesh(new THREE.CylinderGeometry(0.30, 0.46, 0.62, 14), dressMat, girl, 0, 0.86, 0);
  // white hem ring at the bottom of the skirt
  const hem = mesh(new THREE.TorusGeometry(0.455, 0.045, 8, 20), M(0xffffff, { roughness: .7 }), girl, 0, 0.56, 0);
  hem.rotation.x = Math.PI / 2;

  // arms (pivot at the shoulder so they can swing while walking)
  function makeArm(side) {
    const pivot = new THREE.Group();
    pivot.position.set(0.34 * side, 1.18, 0);
    girl.add(pivot);
    cyl(0.085, 0.075, 0.46, 10, skinMat, pivot, 0, -0.23, 0);
    sphere(0.095, 10, 8, skinMat, pivot, 0, -0.50, 0);
    return { pivot: pivot };
  }
  const armL = makeArm(-1), armR = makeArm(1);

  // head group (so the face can be turned independently of the body)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.52, 0);
  girl.add(headGroup);

  sphere(0.30, 20, 14, skinMat, headGroup, 0, 0, 0);                       // face / skull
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

  shadowed(girl);

  // ---------------- clouds drifting in the sky ----------------
  // bright white with a slight emissive so they stay luminous even when backlit by the sun
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, emissive: 0xdfe9f5, emissiveIntensity: .45 });
  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const c = new THREE.Group();
    const n = 3 + Math.floor(rand() * 3);
    for (let j = 0; j < n; j++) {
      const r = 1.2 + rand() * 1.6;
      const b = mesh(new THREE.IcosahedronGeometry(r, 1), cloudMat, c, (j - n / 2) * 1.7 + rand(), rand() * 0.8, rand() * 1.4);
      b.scale.y = 0.55;
    }
    const a = rand() * TAU, d = 40 + rand() * 60;
    c.position.set(Math.cos(a) * d, 18 + rand() * 22, Math.sin(a) * d);
    scene.add(c);
    clouds.push({ g: c, speed: 0.35 + rand() * 0.5 });
  }

  // ---------------- floating pollen / sparkles for atmosphere ----------------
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
  grad.addColorStop(0, 'rgba(255,246,201,1)');
  grad.addColorStop(0.35, 'rgba(255,240,180,0.85)');
  grad.addColorStop(1, 'rgba(255,235,160,0)');
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 64, 64);
  const sparkTex = new THREE.CanvasTexture(sparkCanvas);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xfff6c9, size: 0.16, map: sparkTex, transparent: true, opacity: .85, depthWrite: false, alphaTest: 0.02 }));
  scene.add(points);

  // ---------------- three bees that fly between the flowers and pollinate them ----------------
  const beeBodyMat = M(0xffd23f, { roughness: .6 });
  const beeStripeMat = M(0x2b2119, { roughness: .7 });
  const beeWingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  // wing geometry shared by all bees — a flat oval whose pivot sits at the inner edge so it can flap about that point
  const beeWingGeo = new THREE.CircleGeometry(0.13, 10);
  beeWingGeo.rotateX(-Math.PI / 2);                       // lie flat (normal up)
  beeWingGeo.translate(0.11, 0, 0);                        // pivot at the inner edge — tip extends +X

  function makeBee() {
    const g = new THREE.Group();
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

  const bees = [];
  for (let i = 0; i < 3; i++) {
    const built = makeBee();
    world.add(built.group);
    built.group.userData.label = 'A little bee — busy pollinating the flowers!';
    const a = (i / 3) * TAU + rand() * 0.8;
    bees.push({
      group: built.group, wingL: built.wingL, wingR: built.wingR,
      pos: new THREE.Vector3(Math.cos(a) * 6, 2.4 + i * 0.7, Math.sin(a) * 6),   // logical position (rendered with a bob on top)
      heading: rand() * TAU, phase: rand() * TAU, speed: 2.9 + rand() * 0.5,
      mode: 'fly', timer: 0, targetIdx: Math.floor(rand() * flowers.length)
    });
  }

  // ---------------- pollen burst pool (tiny soft dots that drift down onto a flower when it is visited) ----------------
  const POLLEN_POOL = [];
  for (let i = 0; i < 48; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color: 0xffe08a, transparent: true, opacity: 0, depthWrite: false }));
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
      p.vel.y -= 1.5 * dt;                       // gentle gravity — the pollen drifts down onto the flower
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
        if (d < 0.28) {                                       // arrived — settle in and pollinate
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
      // wings flap fast — the left wing is mirrored (scale.x = -1) so its rotation sign flips too
      const flap = Math.sin(t * 42 + b.phase) * 0.55;
      b.wingR.rotation.z = 0.35 + flap;
      b.wingL.rotation.z = -(0.35 + flap);
    }
  }

  // ---------------- house wall segments + collision helpers (shared by the girl and the cat) ----------------
  // The house is axis-aligned at world position (HOUSE_X, HOUSE_Z). Its walls are modelled as line
  // segments so the girl can walk through the open doorway while every other wall still blocks her.
  const HOUSE_X = -4.8, HOUSE_Z = -3.6;                       // world position of the house centre
  const houseWalls = [
    { ax: HOUSE_X - 1.8, az: HOUSE_Z + 1.5, bx: HOUSE_X - DOOR_W / 2, bz: HOUSE_Z + 1.5 },   // front-left of the doorway
    { ax: HOUSE_X + DOOR_W / 2, az: HOUSE_Z + 1.5, bx: HOUSE_X + 1.8, bz: HOUSE_Z + 1.5 },     // front-right of the doorway
    { ax: HOUSE_X - 1.8, az: HOUSE_Z - 1.5, bx: HOUSE_X + 1.8, bz: HOUSE_Z - 1.5 },           // back wall (full width)
    { ax: HOUSE_X - 1.8, az: HOUSE_Z - 1.5, bx: HOUSE_X - 1.8, bz: HOUSE_Z + 1.5 },            // left wall
    { ax: HOUSE_X + 1.8, az: HOUSE_Z - 1.5, bx: HOUSE_X + 1.8, bz: HOUSE_Z + 1.5 }             // right wall
  ];
  // An invisible barrier across the doorway — only blocks while she is inside the house.
  const doorBarrier = { ax: HOUSE_X - DOOR_W / 2, az: HOUSE_Z + 1.5, bx: HOUSE_X + DOOR_W / 2, bz: HOUSE_Z + 1.5 };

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

  // ---------------- collision circles (keep you on the island & out of things) ----------------
  const catCollider = { x: -3.35, z: -1.15, r: 0.55, followCat: true };   // cat — you can walk up to it but not through
  const carCollider = { x: -1.9, z: 7.4, r: 1.15, followCar: true };        // car body (approx) — synced from carState each frame
  const colliders = [
    { x: 3.1, z: -6.4, r: 1.30 },     // tree trunk
    carCollider,                       // car body (approx)
    catCollider
  ];

  // ---------------- the cat wanders around from time to time ----------------
  const catHome = new THREE.Vector3(-3.35, 0, -1.15);   // where it usually naps by the doorstep
  let catState = 'idle';            // 'idle' (resting) or 'walk' (heading to a chosen spot)
  let catTimer = 1.2 + rand() * 1.8;     // time until it decides to move again
  const catTarget = new THREE.Vector3(catHome.x, 0, catHome.z);
  let catWalkPhase = 0;                       // accumulated walk cycle used for the walking bob

  // Obstacles the cat must avoid: every wall segment of the house plus the tree trunk and car body.
  function catObstacles() {
    return [...houseWalls, ...colliders.filter(c => !c.followCat)];
  }

  // A straight line from a to b is clear if no sampled point (excluding the very start, which may sit
  // inside an exclusion zone because the cat naps right next to the house doorstep) hits an obstacle.
  function pathClear(a, b) {
    for (let i = 1; i <= 8; i++) {                       // skip t=0 — the start point is allowed to be close by
      const t = i / 8;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      for (const o of catObstacles()) {
        if (o.ax !== undefined) {                       // wall segment — use the same circle-vs-segment test as the girl
          const hit = collideSegment(x, z, o, 0.30);
          if (hit) return false;
        } else {                                        // circular obstacle
          if (Math.hypot(x - o.x, z - o.z) < o.r + 0.30) return false;
        }
      }
    }
    return true;
  }

  function pickCatTarget() {
    for (let attempt = 0; attempt < 20; attempt++) {
      const a = rand() * TAU, r = 1.2 + rand() * 11.5;   // wander across the whole island
      const tx = catHome.x + Math.cos(a) * r;
      const tz = catHome.z + Math.sin(a) * r;
      if (Math.hypot(tx, tz) > 14.2) continue;           // stay on the island
      const cand = new THREE.Vector3(tx, 0, tz);
      if (pathClear(cat.position, cand)) return cand;    // straight line must not clip obstacles
    }
    return null;                                       // nowhere sensible — stay put and try again later
  }

  // ---------------- input / camera state ----------------
  const keys = {};
  let camAngle = Math.PI * 0.25;      // camera sits south-east of the girl, looking north-west
  let camPitch = 0.36;                // elevation angle (radians) — lowered so more sky is visible in frame
  let camDist = 10.5;                 // distance from target — slightly pulled back to fit the tree crown + sun in view
  const TARGET_HEIGHT = 1.35;         // look at a point above the girl's feet
  const girlPos = new THREE.Vector3(1.2, 0, 4.6);   // declared early so URL parameters can override it

  // ----- activity tracking for the attract-mode auto-rotation (starts after 15s of no input) -----
  let lastInputTime = 0;               // seconds since world start — updated on any interaction
  let nowSec = 0;                      // current clock time, refreshed every frame
  function markActive() { lastInputTime = nowSec; }

  // ----- HUD auto-hide: the help card fades away after a few steps of walking (press H to bring it back) -----
  let walkedDistance = 0;             // total metres walked since the last reset
  let hudHidden = true;                 // game starts without the help card — press H to bring it back
  const cardEl = document.querySelector('.card');
  function hideHud(silent) {
    if (hudHidden || !cardEl) return;
    hudHidden = true;
    cardEl.classList.add('hidden');
    if (!silent) showMessage('Help hidden — press H to bring it back!', 3200);
  }
  function toggleHud() {
    if (!cardEl) return;
    hudHidden = !hudHidden;
    cardEl.classList.toggle('hidden', hudHidden);
  }

  // ----- interaction state: walking / inside the house / riding in the car -----
  let insideHouse = false;                       // she is currently inside the little house
  let hasKey = false;                             // she found the little golden key inside the house (needed to hop into the car)
  let carMode = false;                            // she is currently riding in the car
  let enterAnim = null;                           // walking into the house (null when not animating)
  let exitAnim = null;                            // walking out of the house again
  const DOOR_X = HOUSE_X, DOOR_Z = HOUSE_Z + 1.5;      // world position of the doorway centre (front wall)
  const INTERIOR_TARGET = new THREE.Vector3(HOUSE_X, 0, HOUSE_Z - 0.2);   // where she stands inside
  const OUTSIDE_POS = new THREE.Vector3(HOUSE_X, 0, HOUSE_Z + 2.1);        // just outside the doorway on the path side

  // ----- polyline sampler for the enter/exit walk (waypoints are world positions) -----
  function samplePolyline(waypoints, t) {
    const total = waypoints.length - 1;
    let seg = Math.min(Math.floor(t * total), total - 1);
    const localT = clamp(t * total - seg, 0, 1);
    const a = waypoints[seg], b = waypoints[seg + 1];
    return [lerp(a.x, b.x, localT), lerp(a.z, b.z, localT)];
  }

  function startEnterAnimation() {
    enterAnim = { t: 0, dur: 1.6, fromX: girlPos.x, fromZ: girlPos.z };
  }
  function startExitAnimation() {
    exitAnim = { t: 0, dur: 1.6 };
  }

  // ----- car driving state (separate from the girl's position so she can ride inside it) -----
  const carState = { x: -1.9, z: 7.4, heading: Math.PI * 0.22, speed: 0 };   // matches the parked car
  let driving = false;                                // she is currently behind the wheel

  function hopIntoCar() {
    if (carMode) return;
    carMode = true; driving = false;
    carState.speed = 0;                 // start from a standstill every time she hops in
    showMessage('Hopping into the little red cabriolet! Use WASD / joystick to drive — press E again to get out.', 3600);
  }
  function hopOutOfCar() {
    if (!carMode) return;
    carMode = false; driving = false;
    // put her back on the ground next to the car so she can walk away again
    const side = Math.cos(carState.heading) * 1.6, front = -Math.sin(carState.heading) * 1.6;
    girlPos.set(carState.x + side, 0, carState.z + front);
    showMessage('Back on foot! Press E near the door to go inside or press E again to hop back in.', 3600);
  }

  // ----- house interaction: enter / exit through the open doorway -----
  function tryInteract() {
    if (insideHouse || carMode) return;                       // handled by their own handlers below
    // first — a nearby apple? eat it and show the "Nom" balloons
    let bestApple = null, bestD = Infinity;
    for (const a of apples) {
      const d = Math.hypot(girlPos.x - a.group.position.x, girlPos.z - a.group.position.z);
      if (d < 1.5 && d < bestD) { bestApple = a; bestD = d; }
    }
    if (bestApple) { eatApple(bestApple); return; }
    const dDoor = Math.hypot(girlPos.x - DOOR_X, girlPos.z - DOOR_Z);
    const dCar = Math.hypot(girlPos.x - carState.x, girlPos.z - carState.z);
    if (dDoor < 2.4 && dDoor <= dCar + 0.5) { startEnterAnimation(); return; }   // near the door → go inside
    if (dCar < 3.0) {                                        // near the car → hop in and ride around
      if (!hasKey) { showMessage('You need a key!', 2600); return; }
      hopIntoCar(); return;
    }
    const dCat = Math.hypot(girlPos.x - cat.position.x, girlPos.z - cat.position.z);
    if (dCat < 2.6) { showMessage('Purr… the little cat is very happy! 🐱', 2600); petTimer = 1.4; spawnHeart(); }   // a heart balloon floats up from the cat
    else showMessage('Walk closer to the cat first — it likes to roam around the little planet!', 2400);
  }

  // ----- single entry point for the E key / Interact button (works in every state) -----
  function handleInteractKey() {
    markActive();
    if (enterAnim || exitAnim) return;                       // mid-walk to/from the house — ignore
    if (insideHouse) {                                       // inside → grab the key first if it is still lying on the floor
      if (!hasKey) {
        const keyPos = new THREE.Vector3();
        keyGroup.getWorldPosition(keyPos);
        if (Math.hypot(girlPos.x - keyPos.x, girlPos.z - keyPos.z) < 1.15) {
          hasKey = true;
          house.remove(keyGroup);                             // the key is gone — she carries it now
          showMessage('You found the little golden key! Now you can hop into the car.', 3200);
          return;
        }
      }
      startExitAnimation(); return;                           // otherwise → walk back outside through the doorway
    }
    if (carMode) { hopOutOfCar(); return; }                  // in the car → get out next to it
    tryInteract();
  }

  // Optional URL parameters to share or preview specific views of the world:
  //   ?cam=<degrees>     camera orbit angle around the girl (0 = behind her, 90 = right side)
  //   ?pos=<x>,<z>       starting position on the island
  //   ?dist=<number>     camera distance from the girl
  //   ?pitch=<radians>   camera elevation angle (0.12 .. 1.25)
  const params = new URLSearchParams(location.search);
  if (params.has('cam')) camAngle = parseFloat(params.get('cam')) * Math.PI / 180;
  if (params.has('pos')) { const p = params.get('pos').split(',').map(Number); girlPos.set(p[0] || 1.2, 0, p[1] !== undefined ? p[1] : 4.6); }
  if (params.has('dist')) camDist = clamp(parseFloat(params.get('dist')), 4.5, 17);
  if (params.has('pitch')) camPitch = clamp(parseFloat(params.get('pitch')), 0.12, 1.25);

  window.addEventListener('keydown', e => {
    keys[e.code] = true;
    markActive();                                       // any key press counts as activity (resets the auto-rotation timer)
    if (e.code === 'Space') { jump(); e.preventDefault(); }
    if (e.code === 'KeyR') resetView();
    if (e.code === 'KeyE') handleInteractKey();
    if (e.code === 'KeyH') toggleHud();
  });
  window.addEventListener('keyup', e => { keys[e.code] = false; });

  // pointer drag to orbit the third-person camera (+ two-finger pinch zoom on touchscreens)
  let dragging = false, lastX = 0, lastY = 0, moved = 0;
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  const activePointers = new Map();                       // pointerId -> {x, y} — tracks every finger on the screen
  let lastPinchDist = null;
  canvas.addEventListener('pointerdown', e => {
    markActive();
    if (e.pointerType === 'touch') hideHud(true);         // touching the phone screen dismisses the help card
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    if (activePointers.size === 1) {
      dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY;
    } else {                                               // second finger down → switch to pinch mode
      dragging = false;
      const pts = [...activePointers.values()];
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    markActive();
    if (activePointers.size === 2) {                       // two fingers → pinch to zoom
      const pts = [...activePointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist != null && d > 0) {
        camDist = clamp(camDist + (lastPinchDist - d) * 0.03, 4.5, 17);   // fingers spread → zoom in
      }
      lastPinchDist = d;
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    camAngle -= dx * 0.0055;
    camPitch = clamp(camPitch + dy * 0.004, 0.12, 1.25);
    lastX = e.clientX; lastY = e.clientY;
  });
  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = null;
    if (activePointers.size === 0) { dragging = false; }
    else if (activePointers.size === 1) {                   // one finger lifted — resume orbit with the remaining one
      const p = [...activePointers.values()][0];
      dragging = true; moved = 999; lastX = p.x; lastY = p.y;   // large `moved` so a tap-inspect does not fire after the pinch
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', e => { markActive(); camDist = clamp(camDist + e.deltaY * 0.012, 4.5, 17); e.preventDefault(); }, { passive: false });

  // click (without drag) to inspect an object and see its name in the HUD
  const raycaster = new THREE.Raycaster();
  const pointerNDC = new THREE.Vector2();
  canvas.addEventListener('pointerup', e => {
    if (moved > 6) return;
    const rect = canvas.getBoundingClientRect();
    pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const hits = raycaster.intersectObjects([house, tree, car, cat, girl, ...bees.map(b => b.group)], true);
    if (hits.length) {
      let o = hits[0].object;
      while (o && !o.userData.label) o = o.parent;
      if (o && o.userData.label) showMessage(o.userData.label, 2600);
    }
  });

  // ----- touch controls: virtual joystick + buttons — only shown on touchscreens -----
  const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  if (isTouchDevice) document.body.classList.add('touch');

  let runToggle = false;                       // Run toggle button state — also drives the walk speed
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
  bindTouchButton('btnRun', () => {
    runToggle = !runToggle;
    const el = document.getElementById('btnRun'); if (el) el.classList.toggle('on', runToggle);
  });
  bindTouchButton('btnHelp', () => toggleHud());

  // touching anywhere on the phone screen dismisses the help card (silently — no message spam)
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') hideHud(true); }, true);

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
    queueNomBalloons();                                     // three "Nom" balloons pop up quickly
    showMessage('You eat the apple — yum!', 1800);
  }

  // ---------------- "Nom" speech-bubble balloons (spawned when you eat an apple) ----------------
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
    ctx.fillText('Nom', 64, 36);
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
  let nomQueue = 0;                       // Nom balloons still to spawn (3 per apple eaten)
  let nomTimer = 0;

  function queueNomBalloons() {
    nomQueue += 3;
    if (nomTimer <= 0) nomTimer = 0.01;   // first one pops up almost immediately — quick succession
  }
  function spawnNomBalloon() {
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

  function jump() {
    if (grounded && !carMode) {
      vy = 7.2; grounded = false;
      // shaking the tree — it drops an apple in a random direction
      if (Math.hypot(girlPos.x - TREE_X, girlPos.z - TREE_Z) < 3.2) spawnApple();
    }
  }

  function resetView() {
    girlPos.set(1.2, 0, 4.6);
    camAngle = Math.PI * 0.25; camPitch = 0.36; camDist = 10.5; vy = 0; grounded = true;
    insideHouse = false; carMode = false; driving = false; enterAnim = null; exitAnim = null;
    hasKey = false;                                       // the golden key is back on the floor of the house again
    if (!keyGroup.parent) house.add(keyGroup);
    // put the little red cabriolet back where it was parked by the path
    carState.x = -1.9; carState.z = 7.4; carState.heading = Math.PI * 0.22; carState.speed = 0;
    runToggle = false;
    const btnRunEl = document.getElementById('btnRun'); if (btnRunEl) btnRunEl.classList.remove('on');
    joyActive = false; joyVec.x = 0; joyVec.y = 0;                       // clear any held stick deflection
    const joyKnobEl = document.getElementById('joyKnob'); if (joyKnobEl) joyKnobEl.style.transform = 'translate(0px, 0px)';
    walkedDistance = 0; hudHidden = true; if (cardEl) cardEl.classList.add('hidden');   // stays hidden like at the start — press H to bring it back
    // clear any fallen apples and pending Nom balloons — back to the beginning of the adventure
    for (const a of apples) world.remove(a.group);
    apples.length = 0;
    nomQueue = 0; nomTimer = 0;
    for (const p of NOM_POOL) { p.sp.visible = false; }
    showMessage('Back to the beginning of your little adventure!', 2200);
  }

  // ---------------- HUD message helper ----------------
  const msgEl = document.getElementById('message');
  let msgTimer = null;
  function showMessage(text, ms) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.classList.add('show');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => msgEl.classList.remove('show'), ms || 2200);
  }

  // ---------------- animation loop ----------------
  const clock = new THREE.Clock();
  let petTimer = 0;
  let edgeWarned = false;

  function update(dt, t) {
    nowSec = t;                                       // keep the activity clock fresh for event handlers

    // ----- cat wanders around from time to time (before collision checks use its position) -----
    if (catState === 'idle') {
      catTimer -= dt;
      if (catTimer <= 0) {
        const target = pickCatTarget();
        if (target) { catTarget.copy(target); catState = 'walk'; }
        else catTimer = 1 + rand() * 2;                       // nowhere sensible — wait and try again later
      }
    } else if (catState === 'walk') {
      const dx = catTarget.x - cat.position.x, dz = catTarget.z - cat.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.12) {                                        // arrived — settle down and rest for a while
        catState = 'rest';
        catTimer = 1.5 + rand() * 2.5;
      } else {
        const moveStep = Math.min(d, 2.6 * dt);                     // slow wander speed
        cat.position.x += (dx / d) * moveStep;
        cat.position.z += (dz / d) * moveStep;
        cat.rotation.y = damp(cat.rotation.y, Math.atan2(dx, dz), 8, dt);
      }
    } else {                                               // 'rest' — lie down and drift off to sleep
      catTimer -= dt;
      if (catTimer <= 0) {
        const target = pickCatTarget();
        if (target) { catTarget.copy(target); catState = 'walk'; }
        else catTimer = 1 + rand() * 2;                       // nowhere sensible — wait and try again later
      }
    }
    // keep the collision circles glued to the moving cat and car so you can still walk up to them
    catCollider.x = cat.position.x;
    catCollider.z = cat.position.z;
    carCollider.x = carState.x;
    carCollider.z = carState.z;

    // ----- enter / exit walk animation (polyline sampler over waypoints) -----
    let animating = false;
    if (enterAnim || exitAnim) {
      const anim = enterAnim || exitAnim;
      anim.t += dt / anim.dur;
      const t01 = Math.min(anim.t, 1);
      let waypoints;
      if (enterAnim) {
        // from her current spot → just outside the doorway → inside the room
        waypoints = [new THREE.Vector3(anim.fromX, 0, anim.fromZ), OUTSIDE_POS, INTERIOR_TARGET];
      } else {
        // from where she stands inside → just outside the doorway → a little further out on the path side
        waypoints = [new THREE.Vector3(girlPos.x, 0, girlPos.z), OUTSIDE_POS, new THREE.Vector3(HOUSE_X, 0, HOUSE_Z + 3.2)];
      }
      const [wx, wz] = samplePolyline(waypoints, t01);
      girlPos.x = wx; girlPos.z = wz;
      animating = true;
      if (t01 >= 1) {
        if (enterAnim) { insideHouse = true; enterAnim = null; showMessage('You are now inside the little house! Press E to go back outside.', 3200); }
        else { insideHouse = false; exitAnim = null; showMessage('Back outside! Press E near the door to go in again or press E near the car to hop in.', 3600); }
      }
    }

    // ----- movement input (relative to the camera so W always means "forward") — walking only -----
    const forward = new THREE.Vector3(-Math.sin(camAngle), 0, -Math.cos(camAngle));
    const right = new THREE.Vector3(-forward.z, 0, forward.x);
    let ix = 0, iz = 0;
    if (!animating && !carMode) {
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
      speed = (keys['ShiftLeft'] || keys['ShiftRight'] || runToggle) ? 5.6 : 3.2;
      lastInputTime = t;
    }

    // ----- car driving: W/S forward & reverse, A/D (or stick left/right) to steer — she rides inside the cabriolet -----
    if (carMode && !animating) {
      let drive = 0, turn = 0;
      if (keys['KeyW'] || keys['ArrowUp']) drive += 1;
      if (keys['KeyS'] || keys['ArrowDown']) drive -= 1;
      if (keys['KeyA'] || keys['ArrowLeft']) turn += 1;         // A / stick-left = steer toward the car's own left
      if (keys['KeyD'] || keys['ArrowRight']) turn -= 1;
      if (joyActive && Math.hypot(joyVec.x, joyVec.y) > 0.18) { drive += -joyVec.y; turn += -joyVec.x; }
      drive = clamp(drive, -1, 1); turn = clamp(turn, -1, 1);
      const boost = (keys['ShiftLeft'] || keys['ShiftRight'] || runToggle) ? 1.35 : 1;   // Shift / Run toggle — drive faster
      const targetSpeed = (drive >= 0 ? drive * 6.2 : drive * 3.4) * boost;   // reverse is slower than forward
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
        if (c === catCollider || c === carCollider) continue;   // don't push against the moving cat or itself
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
      // she rides in the middle of the cabriolet, facing where it points — no jumping while seated
      girlPos.set(carState.x, 0, carState.z);
      vy = 0; grounded = true;
    }

    // ----- integrate position with simple circle-collision response (slide around obstacles) — walking only -----
    const prevX = girlPos.x, prevZ = girlPos.z;
    let px = girlPos.x + ix * speed * dt;
    let pz = girlPos.z + iz * speed * dt;
    if (!carMode && !animating) {
      for (const c of colliders) {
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
      // house walls block her too — and the open doorway stays blocked for walking movement in every state,
      // so you can only enter or leave via E (the walk animation walks straight through it)
      for (const w of houseWalls) {
        const hit = collideSegment(px, pz, w, 0.42);
        if (hit) { px = hit[0]; pz = hit[1]; }
      }
      const hitDoor = collideSegment(px, pz, doorBarrier, 0.42);
      if (hitDoor) { px = hitDoor[0]; pz = hitDoor[1]; }
    }
    girlPos.x = px;
    girlPos.z = pz;

    // ----- accumulate walked distance and hide the help card once you have moved a little -----
    if (len > 0 && !insideHouse && !carMode && !enterAnim && !exitAnim) {
      const stepLen = Math.hypot(px - prevX, pz - prevZ);
      walkedDistance += stepLen;
      if (walkedDistance >= 5 && !hudHidden) hideHud();
    }

    // keep the little girl on the island
    const rr = Math.hypot(girlPos.x, girlPos.z);
    if (rr > 14.6) {
      const s = 14.6 / rr;
      girlPos.x *= s; girlPos.z *= s;
      if (!edgeWarned) { showMessage('The little planet ends here — turn around and explore the rest!', 2600); edgeWarned = true; }
    } else if (rr < 13.5) edgeWarned = false;

    // ----- jumping / gravity -----
    if (!grounded) {
      vy -= 22 * dt;
      girlPos.y += vy * dt;
      if (girlPos.y <= 0) { girlPos.y = 0; vy = 0; grounded = true; }
    }

    // ----- walk cycle animation -----
    movingAmount = damp(movingAmount, len > 0 ? speed / 5.6 : 0, 10, dt);
    if (len > 0 && grounded && !carMode) walkPhase += dt * (speed * 2.4);
    const swing = Math.sin(walkPhase) * 0.55 * movingAmount;
    legL.pivot.rotation.x = swing;
    legR.pivot.rotation.x = -swing;
    armL.pivot.rotation.x = -swing * 0.8;
    armR.pivot.rotation.x = swing * 0.8;
    // gentle body bob while walking + a tiny lean into the direction of travel
    girl.position.set(girlPos.x, girlPos.y + Math.abs(Math.sin(walkPhase)) * 0.05 * movingAmount, girlPos.z);
    let targetYaw = girl.rotation.y;
    if (carMode && !animating) targetYaw = carState.heading;         // she faces where the cabriolet points
    else if (len > 0) targetYaw = Math.atan2(ix, iz);
    girl.rotation.y = dampAngle(girl.rotation.y, targetYaw, 12, dt);
    headGroup.rotation.x = -Math.sin(walkPhase * 0.5) * 0.03 * movingAmount;

    // ----- cat tail wag + happy hop when petted + sleepy pose while resting -----
    const asleep = catState === 'rest';
    const walking = catState === 'walk';
    if (walking) catWalkPhase += dt * 2.6;                       // accumulate a walk cycle so the bob stays in sync with movement
    tailPivot.rotation.y = Math.sin(t * (asleep ? 1.2 : walking ? 4.5 : 2.6)) * (asleep ? 0.18 : 0.35);
    if (petTimer > 0) {
      petTimer -= dt;
      const k = Math.max(0, petTimer / 1.4);
      cat.position.y = Math.abs(Math.sin(t * 9)) * 0.22 * k;
      tailPivot.rotation.z = Math.sin(t * 12) * 0.5 * k;
    } else {
      // settle down into the grass while resting (a little lower and slightly tilted back),
      // or bob gently while walking so it reads as moving even when standing still-ish
      const targetY = asleep ? -0.055 : walking ? Math.abs(Math.sin(catWalkPhase)) * 0.07 : 0;
      cat.position.y = damp(cat.position.y, targetY, 8, dt);
      tailPivot.rotation.z = damp(tailPivot.rotation.z, 0, 6, dt);
    }
    // little "Zzz" letters drift up from the cat while it is asleep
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

    // ----- bees fly between the flowers and pollinate them (+ their pollen bursts) -----
    updateBees(dt, t);
    updatePollen(dt);
    updateHearts(dt);
    updateApples(dt);
    updateNomBalloons(dt);

    // keep the little red cabriolet mesh glued to its logical position (it moves when she drives it)
    car.position.set(carState.x, 0, carState.z);
    car.rotation.y = carState.heading;

    // ----- third-person camera follows with damping -----
    const target = new THREE.Vector3(girlPos.x, TARGET_HEIGHT + girlPos.y * 0.4, girlPos.z);
    const desired = new THREE.Vector3(
      target.x + Math.sin(camAngle) * camDist * Math.cos(camPitch),
      target.y + Math.sin(camPitch) * camDist,
      target.z + Math.cos(camAngle) * camDist * Math.cos(camPitch)
    );
    camera.position.x = damp(camera.position.x, desired.x, 7, dt);
    camera.position.y = damp(camera.position.y, desired.y, 7, dt);
    camera.position.z = damp(camera.position.z, desired.z, 7, dt);
    camera.lookAt(target);

    // ----- gentle attract-mode drift after 15s of no input (nice for touch devices) -----
    if (t - lastInputTime > 15 && !dragging) camAngle += dt * 0.045;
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
  showMessage(isTouchDevice ? 'Welcome to Little Planet! Use the joystick to walk and drag one finger to look around.' : 'Welcome to Little Planet! Use WASD to walk and drag the mouse to look around.', 4200);
  loop();
})();
