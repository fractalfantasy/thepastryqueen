// heroes.js — three alternative full-screen Three.js hero scenes for The Pastry Queen.
//   import { HEROES } from "./heroes.js";
//   const h = HEROES[0].mount(container);   // -> { setScroll(p), dispose() }
// mount(container, opts?):
//   opts.t     seconds to pre-advance the animation clock (used by lab-heroes.html)
//   opts.seed  fixes the random drip layout of the "Icing" scene
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
import { createDripLiquid, PINK_ICING } from "./liquid.js";

/* ───────────────────────────── shared helpers ───────────────────────────── */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mod = (a, n) => ((a % n) + n) % n;
const smooth = (a, b, v) => { const x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const easeInOut = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const asset = (p) => new URL(p, import.meta.url).href;

// Powder pink with her packaging's fine grid and dots at the intersections.
const BG_CSS = [
  "radial-gradient(circle, rgba(255,255,255,.95) 1.7px, rgba(255,255,255,0) 2.4px) -32px -32px / 64px 64px",
  "linear-gradient(rgba(255,255,255,.5) 1px, rgba(255,255,255,0) 1px) 0 0 / 64px 64px",
  "linear-gradient(90deg, rgba(255,255,255,.5) 1px, rgba(255,255,255,0) 1px) 0 0 / 64px 64px",
  "radial-gradient(120% 95% at 50% 36%, #fdf1f7 0%, #f9e3ee 38%, #F4D5E4 72%)",
].join(", ");

// Creates renderer + canvas, pointer tracking, resize, visibility pause and the frame loop.
function createStage(container, opts = {}, cfg = {}) {
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  // cfg.plain: just a canvas (the scene brings its own renderer)
  const renderer = cfg.plain ? null : new THREE.WebGLRenderer({
    antialias: cfg.antialias !== false,
    alpha: true,
    powerPreference: "high-performance",
  });
  if (renderer) renderer.setClearColor(0x000000, 0);
  const canvas = renderer ? renderer.domElement : document.createElement("canvas");
  Object.assign(canvas.style, {
    position: "absolute", inset: "0", width: "100%", height: "100%",
    display: "block", touchAction: "pan-y", background: cfg.background || BG_CSS,
  });
  container.appendChild(canvas);

  const S = {
    renderer, canvas, w: 1, h: 1, aspect: 1, narrow: false,
    pointer: { x: 0, y: 0, sx: 0, sy: 0, on: 0, amt: 0 }, // x,y in -1..1 (y up); s* smoothed
    scroll: 0, ss: 0, t: opts.t || 0,
    onResize: null, frame: null, disposers: [],
  };

  function measure() {
    S.w = Math.max(1, container.clientWidth);
    S.h = Math.max(1, container.clientHeight);
    S.aspect = S.w / S.h;
  }
  measure();
  S.narrow = S.w < 700;
  const maxDpr = S.narrow ? (cfg.maxDprNarrow || 2) : (cfg.maxDpr || 2);
  function resize() {
    measure();
    if (renderer) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
      renderer.setSize(S.w, S.h, false);
    }
    if (S.onResize) S.onResize();
  }

  const setPtr = (cx, cy) => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    S.pointer.x = clamp(((cx - r.left) / r.width) * 2 - 1, -1.2, 1.2);
    S.pointer.y = clamp(-(((cy - r.top) / r.height) * 2 - 1), -1.2, 1.2);
    S.pointer.on = 1;
  };
  const onMove = (e) => setPtr(e.clientX, e.clientY);
  const onTouch = (e) => { const t = e.touches[0]; if (t) setPtr(t.clientX, t.clientY); };
  const onOff = (e) => { if (!e || e.pointerType !== "mouse") S.pointer.on = 0; };
  const onLeave = () => { S.pointer.on = 0; };
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onMove, { passive: true });
  window.addEventListener("touchmove", onTouch, { passive: true });
  window.addEventListener("pointerup", onOff, { passive: true });
  window.addEventListener("pointercancel", onOff, { passive: true });
  window.addEventListener("touchend", onLeave, { passive: true });
  document.documentElement.addEventListener("mouseleave", onLeave);

  const ro = new ResizeObserver(resize);
  ro.observe(container);
  let visible = true;
  const io = new IntersectionObserver((es) => { visible = es[es.length - 1].isIntersecting; }, { threshold: 0 });
  io.observe(container);

  let raf = 0, last = performance.now(), first = true, dead = false;
  function tick(now) {
    if (dead) return;
    raf = requestAnimationFrame(tick);
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    if (!visible || document.hidden || !S.frame) return;
    S.t += dt;
    const P = S.pointer;
    if (first) { S.ss = S.scroll; P.sx = P.x; P.sy = P.y; first = false; }
    const k = 1 - Math.exp(-dt * 5);
    P.sx += (P.x - P.sx) * k; P.sy += (P.y - P.sy) * k;
    P.amt += (P.on - P.amt) * (1 - Math.exp(-dt * 3));
    S.ss += (S.scroll - S.ss) * (1 - Math.exp(-dt * 9));
    S.frame(S.t, dt);
  }
  S.start = () => { resize(); raf = requestAnimationFrame(tick); };
  S.handle = {
    setScroll(p) { S.scroll = clamp(+p || 0, 0, 1); },
    dispose() {
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("pointerup", onOff);
      window.removeEventListener("pointercancel", onOff);
      window.removeEventListener("touchend", onLeave);
      document.documentElement.removeEventListener("mouseleave", onLeave);
      S.disposers.forEach((d) => { try { d(); } catch (e) { /* ignore */ } });
      if (renderer) renderer.dispose();
      canvas.remove();
    },
  };
  return S;
}

function softStudioEnv(renderer) {
  // Tiny procedural studio: pastel dome plus a few soft boxes, prefiltered for glossy reflections.
  const env = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(20, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: `varying vec3 vP; void main(){ float y = normalize(vP).y;
        vec3 c = mix(vec3(0.95,0.62,0.78), vec3(1.0,0.90,0.95), smoothstep(-0.6,0.25,y));
        c = mix(c, vec3(1.25), smoothstep(0.2,0.95,y));
        gl_FragColor = vec4(c,1.); }`,
    })
  );
  env.add(dome);
  const box = (x, y, z, w, h, v, col = 0xffffff) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
    m.material.color.multiplyScalar(v);
    m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
  };
  box(-9, 9, 7, 9, 9, 7);
  box(10, 3, 6, 5, 9, 3);
  box(4, -8, -8, 8, 5, 2.2, 0x9fd6d6);
  box(0, 14, -4, 12, 6, 4);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.03);
  pm.dispose();
  env.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return rt;
}

function shapeTexture(draw, w = 128, h = 128, blur = 14) {
  // Draws a soft white shape using the shadow trick (works in Safari, no ctx.filter).
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  if (blur > 0) { g.shadowColor = "#fff"; g.shadowBlur = blur; g.shadowOffsetX = w * 2; g.translate(-w * 2, 0); }
  g.fillStyle = "#fff";
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const starPath = (g, w, h) => {
  // four-point sparkle star
  const cx = w / 2, cy = h / 2, R = w * 0.46, r = w * 0.085;
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4, rr = i % 2 ? r : R;
    g[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath(); g.fill();
};

/* ───────────────────────────── 1. Sprinkle swirl ───────────────────────────── */
// Two thick glossy ribbons of pink and white glaze pour in a slow whirlpool out of the
// depth, studded with sprinkles; loose sprinkles tumble around them and part at the pointer.

function mountSprinkles(container, opts = {}) {
  const S = createStage(container, opts);
  const { renderer } = S;
  const scene = new THREE.Scene();
  const FOG = new THREE.Color(0xf9e2ed);
  scene.fog = new THREE.Fog(FOG, 15, 50);
  const camera = new THREE.PerspectiveCamera(50, S.aspect, 0.1, 140);
  const CAMZ = 8;
  camera.position.set(0, 0, CAMZ);

  const envRT = softStudioEnv(renderer);
  scene.environment = envRT.texture;
  scene.add(new THREE.HemisphereLight(0xffffff, 0xf08cbc, 0.75));
  const key = new THREE.DirectionalLight(0xffffff, 1.5);
  key.position.set(-5, 8, 7);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfeeee, 0.6);
  rim.position.set(6, -3, -5);
  scene.add(rim);

  const PALETTE = [
    [0xf27db8, 26], [0xf9b7d6, 16], [0xffffff, 22], [0x8fc4c2, 16], [0x6aa6a6, 9], [0xcdeaea, 6], [0xd6262f, 5],
  ];
  const R = rng(20261224);
  const pickFrom = (pal) => {
    const tot = pal.reduce((s, p) => s + p[1], 0);
    let v = R() * tot;
    for (const p of pal) { v -= p[1]; if (v <= 0) return p[0]; }
    return 0xffffff;
  };
  const pick = () => pickFrom(PALETTE);

  const ZFAR = -44, ZNEAR = 12, RANGE = ZNEAR - ZFAR;
  const RMIN = 1.7, RMAX = 10.5;
  const capGeo = new THREE.CapsuleGeometry(0.058, 0.25, 3, 9);
  const ballGeo = new THREE.SphereGeometry(0.075, 12, 9);
  S.disposers.push(() => { capGeo.dispose(); ballGeo.dispose(); });

  /* glaze ribbons */
  const swirl = new THREE.Group();
  scene.add(swirl);
  const TWIST = 0.30, RZ0 = -42, RZ1 = 9.5;
  function makeRibbon(theta0, color, sprPal, thick) {
    const pts = [];
    for (let i = 0; i <= 150; i++) {
      const u = i / 150, z = RZ0 + (RZ1 - RZ0) * u;
      const rad = 1.25 + Math.pow(u, 1.15) * 4.6 + Math.sin(u * 23 + theta0) * 0.14;
      const th = theta0 + z * TWIST;
      pts.push(new THREE.Vector3(Math.cos(th) * rad, Math.sin(th) * rad, z));
    }
    const path = new THREE.CatmullRomCurve3(pts);
    const TS = S.narrow ? 240 : 420, RS = S.narrow ? 12 : 18;
    const geo = new THREE.TubeGeometry(path, TS, thick, RS, false);
    const prof = (u) => (0.72 + 0.2 * Math.sin(u * 37 + theta0 * 2) + 0.1 * Math.sin(u * 91 + 1.3)) * smooth(0, 0.05, u) * (0.75 + 0.5 * u);
    const pos = geo.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i <= TS; i++) {
      path.getPointAt(i / TS, c);
      const f = prof(i / TS);
      for (let j = 0; j <= RS; j++) {
        const k = i * (RS + 1) + j;
        v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(f).add(c);
        pos.setXYZ(k, v.x, v.y, v.z);
      }
    }
    const mat = new THREE.MeshPhysicalMaterial({
      color, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.6,
      sheen: 0.4, sheenColor: new THREE.Color(0xffd3e6),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    swirl.add(mesh);

    // sprinkles stuck in the wet glaze
    const n = S.narrow ? 170 : 380;
    const sm = new THREE.MeshStandardMaterial({ roughness: 0.3, envMapIntensity: 0.5 });
    const inst = new THREE.InstancedMesh(capGeo, sm, n);
    inst.frustumCulled = false;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), SC = new THREE.Vector3();
    const dir = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const u = 0.06 + R() * 0.93;
      const fi = Math.min(TS, Math.round(u * TS));
      path.getPointAt(fi / TS, c);
      const a = R() * 6.283, b = R() * 6.283;
      const N = geo.normals[fi], B = geo.binormals[fi], T = geo.tangents[fi];
      dir.set(0, 0, 0).addScaledVector(N, Math.cos(a)).addScaledVector(B, Math.sin(a)); // outward
      side.set(0, 0, 0).addScaledVector(N, -Math.sin(a)).addScaledVector(B, Math.cos(a));
      P.copy(c).addScaledVector(dir, thick * prof(fi / TS) * 0.97);
      side.multiplyScalar(Math.sin(b)).addScaledVector(T, Math.cos(b)).normalize();
      Q.setFromUnitVectors(up, side);
      const s = 0.9 + R() * 0.9;
      SC.set(s, s, s);
      M.compose(P, Q, SC);
      inst.setMatrixAt(i, M);
      col.setHex(pickFrom(sprPal));
      inst.setColorAt(i, col);
    }
    swirl.add(inst);
    S.disposers.push(() => { geo.dispose(); mat.dispose(); sm.dispose(); inst.dispose(); });
  }
  makeRibbon(0.4, 0xf0569f, [[0xffffff, 40], [0x8fc4c2, 25], [0xcdeaea, 12], [0xffe9a6, 10], [0xd6262f, 8]], 0.62);
  makeRibbon(0.4 + Math.PI, 0xffe3ef, [[0xf27db8, 40], [0x8fc4c2, 25], [0xf9b7d6, 15], [0xffe9a6, 8], [0xd6262f, 8]], 0.5);

  /* loose sprinkles */
  function makeSystem(geo, count, sizeLo, sizeHi, rough) {
    const mat = new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0.0, envMapIntensity: 0.5 });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const d = new Float32Array(count * 14);
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const o = i * 14;
      const z0 = R() * RANGE;
      const rr = RMIN + Math.pow(R(), 0.8) * (RMAX - RMIN);
      // most ride the same spiral as the ribbons, plus scattered strays
      let th;
      if (R() < 0.7) {
        const arm = Math.floor(R() * 2);
        th = 0.4 + arm * Math.PI + (ZFAR + z0) * TWIST + (R() + R() + R() - 1.5) * 0.9;
      } else th = R() * Math.PI * 2;
      d[o] = rr; d[o + 1] = th; d[o + 2] = z0;
      d[o + 3] = (0.5 + R() * 0.8) * (0.13 / (0.6 + rr * 0.22));
      const ax = new THREE.Vector3(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1).normalize();
      d[o + 4] = ax.x; d[o + 5] = ax.y; d[o + 6] = ax.z;
      d[o + 7] = R() * 6.283; d[o + 8] = (R() < 0.5 ? -1 : 1) * (0.25 + R() * 0.9);
      d[o + 9] = sizeLo + Math.pow(R(), 1.6) * (sizeHi - sizeLo);
      d[o + 10] = R() * 1.3;
      d[o + 11] = 0; d[o + 12] = 0;
      d[o + 13] = R();
      col.setHex(pick());
      mesh.setColorAt(i, col);
    }
    mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
    S.disposers.push(() => { mat.dispose(); mesh.dispose(); });
    return { mesh, d, count };
  }
  const systems = [
    makeSystem(capGeo, S.narrow ? 650 : 1500, 0.75, 1.9, 0.3),
    makeSystem(ballGeo, S.narrow ? 240 : 520, 0.6, 1.7, 0.22),
  ];

  /* out-of-focus foreground sprinkles and sparkle stars */
  const softCap = shapeTexture((g, w, h) => {
    g.beginPath();
    const r = h * 0.13, x0 = w * 0.24, x1 = w * 0.76, y = h / 2;
    g.moveTo(x0, y - r); g.lineTo(x1, y - r); g.arc(x1, y, r, -Math.PI / 2, Math.PI / 2);
    g.lineTo(x0, y + r); g.arc(x0, y, r, Math.PI / 2, -Math.PI / 2); g.fill();
  }, 128, 128, 13);
  const softDot = shapeTexture((g, w, h) => { g.beginPath(); g.arc(w / 2, h / 2, w * 0.2, 0, 7); g.fill(); }, 128, 128, 14);
  const starTex = shapeTexture(starPath, 128, 128, 0);
  S.disposers.push(() => { softCap.dispose(); softDot.dispose(); starTex.dispose(); envRT.dispose(); });
  const blurs = [];
  const nBlur = S.narrow ? 9 : 18;
  for (let i = 0; i < nBlur; i++) {
    const m = new THREE.SpriteMaterial({
      map: R() < 0.7 ? softCap : softDot, color: pick(), transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    const s = new THREE.Sprite(m);
    const sc = 1.3 + R() * 1.6;
    s.scale.set(sc, sc, 1);
    s.userData = { r: 2.6 + R() * 4.2, th: R() * 6.283, z0: R() * 7.5, w: 0.05 + R() * 0.07, rot: R() * 6.283, rs: (R() - 0.5) * 0.5, a: 0.45 + R() * 0.3 };
    s.renderOrder = 5;
    scene.add(s); blurs.push(s);
    S.disposers.push(() => m.dispose());
  }
  const stars = [];
  const nStar = S.narrow ? 9 : 16;
  for (let i = 0; i < nStar; i++) {
    const m = new THREE.SpriteMaterial({
      map: starTex, color: i % 3 ? 0xffe9a0 : 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    const s = new THREE.Sprite(m);
    s.userData = { r: 2.2 + R() * 5.5, th: R() * 6.283, z: -16 + R() * 18, sz: 0.35 + R() * 0.55, ph: R() * 6.283, sp: 0.8 + R() * 1.4 };
    scene.add(s); stars.push(s);
    S.disposers.push(() => m.dispose());
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), SC = new THREE.Vector3(), AX = new THREE.Vector3();
  const ray = new THREE.Vector3();
  let xs = 1;
  S.onResize = () => {
    camera.aspect = S.aspect; camera.updateProjectionMatrix();
    xs = clamp(S.aspect * 0.78, 0.42, 1.25); // squeeze the whirlpool sideways on tall screens
  };

  S.frame = (t, dt) => {
    const sc = easeInOut(S.ss);
    const ptr = S.pointer;
    camera.position.set(ptr.sx * 0.9, ptr.sy * 0.55, CAMZ);
    camera.lookAt(ptr.sx * -0.6, ptr.sy * -0.4, -14);
    camera.updateMatrixWorld();

    const travel = t * 0.55 + sc * 20;
    const spread = 1 + sc * 2.6;
    const spin = sc * 1.4;

    // ribbons: rotating the helix reads as glaze flowing toward the viewer
    const ri = easeOut(t / 3.2);
    const rs = (0.25 + 0.75 * ri) * (1 + sc * 1.7);
    swirl.rotation.z = -t * 0.16 - (1 - ri) * 3.2 - spin * 1.3;
    swirl.scale.set(rs * xs, rs, 1);
    swirl.position.z = -(1 - ri) * 40 + sc * 16;

    ray.set(ptr.x, ptr.y, 0.5).unproject(camera).sub(camera.position).normalize();
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const push = ptr.amt;
    const kf = 1 - Math.exp(-dt * 7);
    const PR = 2.6;
    for (const sys of systems) {
      const d = sys.d, arr = sys.mesh.instanceMatrix.array;
      for (let i = 0; i < sys.count; i++) {
        const o = i * 14;
        const e = easeOut((t - d[o + 10]) / 2.8);
        const z = ZFAR + mod(d[o + 2] + travel, RANGE) - (1 - e) * 55;
        const th = d[o + 1] - t * d[o + 3] - (1 - e) * 4.2 - spin * (0.4 + d[o + 13]);
        const r = d[o] * spread * (0.12 + 0.88 * e);
        let x = Math.cos(th) * r * xs, y = Math.sin(th) * r;
        let tx = 0, ty = 0;
        if (push > 0.01 && z < cz - 0.5) {
          const s = (z - cz) / ray.z;
          const dx = x - (cx + ray.x * s), dy = y - (cy + ray.y * s);
          const dd = Math.sqrt(dx * dx + dy * dy) + 1e-4;
          if (dd < PR) { const f = 1 - dd / PR; const a = (f * f * 2.3 * push) / dd; tx = dx * a; ty = dy * a; }
        }
        d[o + 11] += (tx - d[o + 11]) * kf; d[o + 12] += (ty - d[o + 12]) * kf;
        P.set(x + d[o + 11], y + d[o + 12], z);
        AX.set(d[o + 4], d[o + 5], d[o + 6]);
        Q.setFromAxisAngle(AX, d[o + 7] + t * d[o + 8] * (1 + sc * 2) + (1 - e) * 6);
        const s2 = d[o + 9] * (0.35 + 0.65 * e);
        SC.set(s2, s2, s2);
        M.compose(P, Q, SC);
        M.toArray(arr, i * 16);
      }
      sys.mesh.instanceMatrix.needsUpdate = true;
    }

    const introB = easeOut((t - 0.8) / 2.5);
    for (const s of blurs) {
      const u = s.userData;
      const zr = mod(u.z0 + travel * 0.6, 7.5);
      const th = u.th - t * u.w - spin;
      const r = u.r * spread;
      s.position.set(Math.cos(th) * r * xs, Math.sin(th) * r, 0.2 + zr);
      s.material.rotation = u.rot + t * u.rs;
      s.material.opacity = u.a * introB * smooth(0, 1.2, zr) * (1 - smooth(5.6, 7.3, zr));
    }
    for (const s of stars) {
      const u = s.userData;
      const th = u.th - t * 0.05 - spin;
      const tw = Math.pow(0.5 + 0.5 * Math.sin(t * u.sp + u.ph), 3);
      s.position.set(Math.cos(th) * u.r * spread * xs, Math.sin(th) * u.r * spread, u.z + sc * 10);
      const k = u.sz * (0.35 + 0.65 * tw);
      s.scale.set(k, k, 1);
      s.material.rotation = Math.sin(t * 0.4 + u.ph) * 0.3;
      s.material.opacity = introB * (0.25 + 0.75 * tw);
    }
    renderer.render(scene, camera);
  };
  S.start();
  return S.handle;
}

/* ───────────────────────────── 2. Icing ───────────────────────────── */
// A thick sheet of pink glaze comes down from the top edge and hangs in heavy drips that bead,
// let go and leave droplets. Built on liquid.js (drop sprites, thresholded like metaballs, real
// refraction of what is behind): here her pink grid paper and logo, or a photo via opts.background.

function drawPaper(cv, w, h, narrow, logo) {
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d");
  const k = w / (narrow ? 390 : 1280);
  const gr = g.createRadialGradient(w / 2, h * 0.38, 0, w / 2, h * 0.38, Math.hypot(w, h) * 0.62);
  gr.addColorStop(0, "#fdf1f7"); gr.addColorStop(0.45, "#f9e3ee"); gr.addColorStop(1, "#F4D5E4");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  // her packaging grid: fine lines, dots at the intersections
  const cell = (narrow ? 44 : 64) * k;
  const ox = ((w / 2) % cell) - cell, oy = -cell * 0.35;
  g.strokeStyle = "rgba(255,255,255,.62)"; g.lineWidth = Math.max(1, 1.2 * k);
  g.beginPath();
  for (let x = ox; x < w + cell; x += cell) { g.moveTo(x, 0); g.lineTo(x, h); }
  for (let y = oy; y < h + cell; y += cell) { g.moveTo(0, y); g.lineTo(w, y); }
  g.stroke();
  g.fillStyle = "#fff";
  for (let x = ox; x < w + cell; x += cell) for (let y = oy; y < h + cell; y += cell) { g.beginPath(); g.arc(x, y, 2.6 * k, 0, 7); g.fill(); }
  // butter-yellow sparkle stars
  const R = rng(5150);
  for (let i = 0; i < (narrow ? 7 : 12); i++) {
    const x = R() * w, y = (0.3 + R() * 0.68) * h, s = (9 + R() * 15) * k;
    if (Math.abs(x / w - 0.5) < 0.3 && y / h > 0.5) continue;
    g.save(); g.translate(x - 64 * s / 128, y - 64 * s / 128); g.scale(s / 64, s / 64);
    g.fillStyle = i % 3 ? "#FFE9A6" : "#ffffff";
    starPath(g, 128, 128);
    g.restore();
  }
  if (logo) {
    const lw = Math.min(w * (narrow ? 0.62 : 0.44), 700 * k), lh = (lw * logo.height) / logo.width;
    g.globalCompositeOperation = "multiply";   // the logo file has a white background
    g.drawImage(logo, (w - lw) / 2, h * (narrow ? 0.40 : 0.39) - lh / 2, lw, lh);
    g.globalCompositeOperation = "source-over";
  }
}

function mountIcing(container, opts = {}) {
  const S = createStage(container, opts, { plain: true, background: "#F4D5E4" });
  const paper = document.createElement("canvas");
  const usePhoto = typeof opts.background === "string";
  const liq = createDripLiquid(S.canvas, {
    tint: PINK_ICING, calmCentre: true, seed: opts.seed != null ? opts.seed : 11,
    a: usePhoto ? opts.background : paper,
  });
  let logo = null;
  const repaint = () => {
    if (usePhoto) return;
    const k = Math.min(window.devicePixelRatio || 1, 2, 1800 / S.w);
    drawPaper(paper, Math.round(S.w * k), Math.round(S.h * k), S.w < 700, logo);
    liq.refreshBackgrounds();
  };
  if (!usePhoto && opts.logo !== false) {
    const im = new Image();
    im.onload = () => { logo = im; if (alive) repaint(); };
    im.src = asset("./img/logo.png");
  }
  let alive = true;
  S.disposers.push(() => { alive = false; liq.dispose(); });
  S.onResize = () => { liq.resize(S.w, S.h); repaint(); };

  const HOLD = 0.135;   // resting progress: the sheet covers the top of the hero, drips hang below
  S.frame = (t) => {
    const ptr = S.pointer;
    const intro = easeOut(t / 3.4);
    liq.setProgress(HOLD * intro + S.ss * 0.62);            // scrolling floods the glaze down the page
    liq.setPointer(ptr.x * 0.5 + 0.5, 0.5 - ptr.y * 0.5, ptr.on > 0);
    liq.setParallax(ptr.sx, ptr.sy);
    liq.render(t);
  };
  S.start();
  if (opts.t) liq.ready.then(() => { if (alive) liq.simulate(Math.min(opts.t, 30), HOLD); });   // lab: start with the drops already running
  S.handle.liquid = liq;   // for tuning: liquid.js attachGui(handle.liquid)
  return S.handle;
}

/* ───────────────────────────── 3. Pastry orbit ───────────────────────────── */
// Her product photos as rounded cards (plus her round sticker seal) floating in a deep
// ring around the view axis, with focus falloff, soft shadows, bokeh and sparkle stars.

const PHOTOS = ["hs-ddl", "hs-pandebono", "hs-waffles", "hs-lemon", "hs-muffins", "hs-cookies", "hs-keto", "hs-madeleines", "hs-tiramisu", "hs-truffles", "hs-xmas", "hs-ginger"];

const CARD_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main(){
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const CARD_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
uniform sampler2D map;
uniform vec2 uSize;
uniform float uBlur, uOpacity, uHaze, uShadow, uRound;

float rbox(vec2 q, vec2 b, float r){ vec2 d = abs(q) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }

vec3 photo(vec2 uv){
  float bias = uBlur * 5.2;
  float o = uBlur * 0.022;
  vec3 ph = texture2D(map, uv, bias).rgb * 0.36;
  ph += texture2D(map, uv + vec2( o,  o*0.6), bias).rgb * 0.16;
  ph += texture2D(map, uv + vec2(-o,  o*0.6), bias).rgb * 0.16;
  ph += texture2D(map, uv + vec2( o*0.6, -o), bias).rgb * 0.16;
  ph += texture2D(map, uv + vec2(-o*0.6, -o), bias).rgb * 0.16;
  return ph;
}

void main(){
  vec2 q = (vUv - 0.5) * uSize;
  if (uShadow > 0.5){
    // soft drop shadow: the quad is 1.6x the card
    vec2 b = uSize*0.5/1.6;
    float d = rbox(q, b, uRound > 0.5 ? b.x : 0.2);
    float a = smoothstep(0.42 + uBlur*0.3, -0.25, d);
    gl_FragColor = vec4(0.74, 0.42, 0.58, a*a*0.42*uOpacity);
    return;
  }
  float rad = 0.17, border = 0.075;
  float d, pm; vec3 col;
  float aa;
  if (uRound > 0.5){
    d = length(q) - uSize.x*0.5;
    aa = fwidth(d)*0.9 + uBlur*0.13;
    col = photo(vUv);
  } else {
    d = rbox(q, uSize*0.5, rad);
    aa = fwidth(d)*0.9 + uBlur*0.13;
    float din = rbox(q, uSize*0.5 - border, rad - border*0.55);
    pm = 1.0 - smoothstep(-aa, aa, din);
    vec3 ph = photo(q / (uSize - 2.0*border) + 0.5);
    ph = mix(ph, ph*ph*(3.0 - 2.0*ph), 0.25) * 1.04;            // a touch of contrast
    ph *= 1.0 - 0.22*smoothstep(-0.10, 0.0, din)*(1.0 - uBlur);   // inner edge shade
    col = mix(vec3(1.0, 0.985, 0.99), ph, pm);
  }
  float alpha = 1.0 - smoothstep(-aa, aa*0.6, d);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(vec3(-0.35, 0.75, 0.55));
  float sp = pow(max(dot(N, normalize(L + normalize(vV))), 0.0), 26.0);
  col += sp * 0.42;
  col *= 0.93 + 0.09*clamp(dot(N, L), 0.0, 1.0) + 0.05*vUv.y;
  col = mix(col, vec3(0.976, 0.886, 0.930), uHaze);
  gl_FragColor = vec4(col, alpha * uOpacity);
}`;

function drawSeal(face, withText) {
  // Her round white sticker: PASTRY arched over the chef-girl face, QUEEN under it, pink ring.
  const Z = 512, c = document.createElement("canvas");
  c.width = c.height = Z;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, Z, Z);
  g.strokeStyle = "#F5A3CF"; g.lineWidth = 12;
  g.beginPath(); g.arc(Z / 2, Z / 2, Z / 2 - 16, 0, 7); g.stroke();
  g.strokeStyle = "#98BABA"; g.lineWidth = 3; g.setLineDash([3, 11]); g.lineCap = "round";
  g.beginPath(); g.arc(Z / 2, Z / 2, Z / 2 - 34, 0, 7); g.stroke();
  const fh = withText ? Z * 0.50 : Z * 0.66, fw = (fh * face.width) / face.height;
  g.drawImage(face, Z / 2 - fw / 2, Z / 2 - fh / 2 - (withText ? Z * 0.015 : 0), fw, fh);
  if (withText) {
    g.font = "64px Chewy"; g.textAlign = "center"; g.textBaseline = "middle";
    const arc = (txt, top) => {
      const r = Z * 0.345, step = top ? 0.27 : 0.29;
      [...txt].forEach((ch, i) => {
        const off = (i - (txt.length - 1) / 2) * step;
        const a = top ? -Math.PI / 2 + off : Math.PI / 2 - off;
        g.save();
        g.translate(Z / 2 + Math.cos(a) * r, Z / 2 + Math.sin(a) * r);
        g.rotate(top ? a + Math.PI / 2 : a - Math.PI / 2);
        g.fillStyle = "#F38CC0"; g.fillText(ch, 3, 3);
        g.fillStyle = "#F7C9DF"; g.fillText(ch, 0, 0);
        g.restore();
      });
    };
    // keep the letters clear of the face: left and right arcs
    arc("PASTRY", true); arc("QUEEN", false);
  }
  return c;
}

function mountOrbit(container, opts = {}) {
  const S = createStage(container, opts);
  const { renderer } = S;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, S.aspect, 0.1, 120);
  const CAMZ = 6, ZFAR = -36, ZNEAR = 8, RANGE = ZNEAR - ZFAR, FOCUS = 11.5;
  const R = rng(9931);
  const planeGeo = new THREE.PlaneGeometry(1, 1);
  S.disposers.push(() => planeGeo.dispose());

  const nCards = S.narrow ? 15 : 26;
  const maxTex = S.narrow ? 384 : 640;
  const SEAL = -1;
  const cards = [];
  let rx = 4, ry = 2.4, cyc = 0.55;

  // slot layout around the view axis; the bottom sector is left open for the headline
  const slots = [];
  const order = PHOTOS.map((_, i) => i).sort(() => R() - 0.5);
  let pi = 0;
  for (let i = 0; i < nCards; i++) {
    const ang = ((-52 + mod(i * 137.508 + 20, 284)) * Math.PI) / 180;
    const seal = i === 4 || i === 17;
    slots.push({
      img: seal ? SEAL : order[pi++ % PHOTOS.length], ang,
      rho: 0.86 + R() * 0.42,
      z0: mod((i / nCards) * RANGE + (R() - 0.5) * 1.6 + 2.0, RANGE),
      hgt: seal ? (S.narrow ? 1.5 : 1.9) : (S.narrow ? 1.75 : 2.35) + R() * 0.75,
      tilt: (R() - 0.5) * 0.3, ph: R() * 6.28, ph2: R() * 6.28,
    });
  }

  function makeCard(slot, tex, ar, round) {
    const g = new THREE.Group();
    const w = slot.hgt * Math.sqrt(ar), h = slot.hgt / Math.sqrt(ar);
    const mk = (shadow) => new THREE.ShaderMaterial({
      uniforms: {
        map: { value: tex }, uSize: { value: new THREE.Vector2(w * (shadow ? 1.6 : 1), h * (shadow ? 1.6 : 1)) },
        uBlur: { value: 0 }, uOpacity: { value: 0 }, uHaze: { value: 0 }, uShadow: { value: shadow ? 1 : 0 }, uRound: { value: round ? 1 : 0 },
      },
      vertexShader: CARD_VERT, fragmentShader: CARD_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const face = new THREE.Mesh(planeGeo, mk(false));
    face.scale.set(w, h, 1);
    const sh = new THREE.Mesh(planeGeo, mk(true));
    sh.scale.set(w * 1.6, h * 1.6, 1);
    sh.position.set(0.16, -0.34, -0.55);
    g.add(sh, face);
    scene.add(g);
    S.disposers.push(() => { face.material.dispose(); sh.material.dispose(); });
    cards.push({ g, face, sh, slot, born: S.t });
  }
  function canvasTex(cv) {
    const tex = new THREE.CanvasTexture(cv);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    S.disposers.push(() => tex.dispose());
    return tex;
  }

  let alive = true;
  S.disposers.push(() => { alive = false; });
  PHOTOS.forEach((name, idx) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (!alive) return;
      const ar = clamp(img.width / img.height, 0.76, 1.42);
      let sw = img.width, sh = img.height;
      if (sw / sh > ar) sw = sh * ar; else sh = sw / ar;
      const k = Math.min(1, maxTex / Math.max(sw, sh));
      const cv = document.createElement("canvas");
      cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
      cv.getContext("2d").drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
      const tex = canvasTex(cv);
      slots.forEach((s) => { if (s.img === idx) makeCard(s, tex, ar, false); });
    };
    img.src = asset(`./img/${name}.jpg`);
  });
  const faceImg = new Image();
  faceImg.onload = async () => {
    let withText = false;
    try {
      if (document.fonts && document.fonts.load) {
        await Promise.race([document.fonts.load("64px Chewy"), new Promise((r) => setTimeout(r, 1500))]);
        withText = document.fonts.check("64px Chewy") && [...document.fonts].some((f) => /chewy/i.test(f.family) && f.status === "loaded");
      }
    } catch (e) { /* no text */ }
    if (!alive) return;
    const tex = canvasTex(drawSeal(faceImg, withText));
    slots.forEach((s) => { if (s.img === SEAL) makeCard(s, tex, 1, true); });
  };
  faceImg.src = asset("./img/face.png");

  // pastel bokeh and four-point sparkle stars drifting through the ring
  const nB = S.narrow ? 80 : 170;
  const bp = new Float32Array(nB * 3), bc = new Float32Array(nB * 3), bs = new Float32Array(nB * 3);
  const BC = [[1, 1, 1], [1, 1, 1], [0.60, 0.80, 0.80], [0.96, 0.56, 0.78], [1, 0.86, 0.93]];
  for (let i = 0; i < nB; i++) {
    const a = R() * 6.283, r = 0.8 + R() * 6.5;
    const star = i % 4 === 0;
    bp[i * 3] = Math.cos(a) * r; bp[i * 3 + 1] = Math.sin(a) * r * 0.75 + 0.5; bp[i * 3 + 2] = R() * RANGE;
    bc.set(star ? (i % 8 ? [1, 0.92, 0.62] : [1, 1, 1]) : BC[Math.floor(R() * BC.length)], i * 3);
    bs[i * 3] = star ? 0.22 + R() * 0.3 : 0.10 + Math.pow(R(), 2.2) * 0.55;
    bs[i * 3 + 1] = R() * 6.28; bs[i * 3 + 2] = star ? 1 : 0;
  }
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute("position", new THREE.BufferAttribute(bp, 3));
  bGeo.setAttribute("aCol", new THREE.BufferAttribute(bc, 3));
  bGeo.setAttribute("aSz", new THREE.BufferAttribute(bs, 3));
  const bMat = new THREE.ShaderMaterial({
    uniforms: { uTravel: { value: 0 }, uTime: { value: 0 }, uScale: { value: 500 }, uXs: { value: 1 }, uAmt: { value: 0 } },
    transparent: true, depthWrite: false, depthTest: false,
    vertexShader: /* glsl */ `
      attribute vec3 aCol; attribute vec3 aSz;
      uniform float uTravel, uTime, uScale, uXs;
      varying vec3 vC; varying float vA; varying float vStar;
      void main(){
        vec3 p = position;
        p.x *= uXs;
        p.z = ${ZFAR.toFixed(1)} + mod(position.z + uTravel, ${RANGE.toFixed(1)});
        p.y += sin(uTime*0.4 + aSz.y)*0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = -mv.z;
        float defocus = clamp(abs(dist - 11.5)/11.0, 0.0, 1.0);
        float tw = 0.5 + 0.5*sin(uTime*(1.0 + aSz.z) + aSz.y*3.0);
        float size = aSz.z > 0.5 ? aSz.x*(0.4 + 0.6*tw*tw) : aSz.x*(1.0 + defocus*1.6);
        gl_PointSize = clamp(size * uScale / max(dist, 0.5), 1.0, 220.0);
        float fade = smoothstep(0.6, 3.0, dist) * (1.0 - smoothstep(20.0, 40.0, dist));
        vA = aSz.z > 0.5 ? fade*(0.45 + 0.55*tw) : fade*(0.55 - 0.3*defocus)*(0.7 + 0.3*tw);
        vC = aCol; vStar = aSz.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float; varying vec3 vC; varying float vA; varying float vStar; uniform float uAmt;
      void main(){
        vec2 q = gl_PointCoord - 0.5;
        float a;
        if (vStar > 0.5){ vec2 s = abs(q)*2.0; a = smoothstep(1.0, 0.86, pow(s.x, 0.6) + pow(s.y, 0.6)); }
        else { float r = length(q); a = smoothstep(0.5, 0.40, r) * (0.6 + 0.4*smoothstep(0.26, 0.46, r)); }
        gl_FragColor = vec4(vC, a * vA * uAmt);
      }`,
  });
  const bokeh = new THREE.Points(bGeo, bMat);
  bokeh.frustumCulled = false;
  bokeh.renderOrder = -5;
  scene.add(bokeh);
  S.disposers.push(() => { bGeo.dispose(); bMat.dispose(); });

  S.onResize = () => {
    camera.aspect = S.aspect; camera.updateProjectionMatrix();
    rx = clamp(2.75 * S.aspect, 1.25, 5.0);
    ry = S.aspect < 0.8 ? 2.9 : 2.25;
    cyc = S.aspect < 0.8 ? 0.9 : 0.55;
    bMat.uniforms.uScale.value = (S.h * renderer.getPixelRatio() * 0.5) / Math.tan((camera.fov * Math.PI) / 360);
    bMat.uniforms.uXs.value = clamp(S.aspect * 0.8, 0.45, 1.2);
  };

  S.frame = (t) => {
    const sc = easeInOut(S.ss);
    const ptr = S.pointer;
    const intro = easeOut(t / 3.0);
    const travel = t * 0.5 + sc * 26 - (1 - intro) * 16;
    camera.position.set(ptr.sx * 1.1, -0.15 + ptr.sy * 0.6, CAMZ);
    camera.lookAt(ptr.sx * 2.6, 0.85 + ptr.sy * 1.5, -16);
    camera.rotation.z += -ptr.sx * 0.03 + sc * 0.12;

    for (const c of cards) {
      const s = c.slot;
      const z = ZFAR + mod(s.z0 + travel, RANGE);
      const dist = CAMZ - z;
      // nearer cards sit a little further out so they frame the view instead of blocking it
      const out = 1 + smooth(9, 2, dist) * 0.25;
      const x = Math.cos(s.ang) * rx * s.rho * out;
      const y = cyc + Math.sin(s.ang) * ry * s.rho * out + Math.sin(t * 0.45 + s.ph) * 0.13;
      c.g.position.set(x, y, z);
      c.g.rotation.set(
        y * 0.035 + Math.sin(t * 0.37 + s.ph2) * 0.09,
        -x * 0.085 + Math.sin(t * 0.29 + s.ph) * 0.16 + ptr.sx * 0.12,
        s.tilt + Math.sin(t * 0.23 + s.ph2) * 0.035
      );
      const blur = Math.pow(clamp(Math.abs(dist - FOCUS) / (dist < FOCUS ? 9 : 14), 0, 1), 1.15);
      const born = opts.t ? 1 : smooth(0, 0.9, t - c.born);
      const op = smooth(0.9, 3.6, dist) * (1 - smooth(24, 40, dist)) * born * (0.25 + 0.75 * intro);
      const haze = smooth(13, 38, dist) * 0.6;
      const fu = c.face.material.uniforms, su = c.sh.material.uniforms;
      fu.uBlur.value = blur; fu.uOpacity.value = op; fu.uHaze.value = haze;
      su.uBlur.value = blur; su.uOpacity.value = op * (1 - haze);
      c.g.visible = op > 0.003;
    }
    bMat.uniforms.uTravel.value = travel * 0.8;
    bMat.uniforms.uTime.value = t;
    bMat.uniforms.uAmt.value = intro;
    renderer.render(scene, camera);
  };
  S.start();
  return S.handle;
}

/* ───────────────────────────── export ───────────────────────────── */

export const HEROES = [
  { id: "sprinkles", name: "Sprinkle swirl", mount: mountSprinkles },
  { id: "icing", name: "Icing", mount: mountIcing },
  { id: "orbit", name: "Pastry orbit", mount: mountOrbit },
];
