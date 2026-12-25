// WebGL layer for The Pastry Queen: flour-particle opening + caramel photo transitions.
// If this module fails to load or WebGL is missing, the page keeps its plain fallback.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const hasGL = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (e) { return false; } })();
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// progress of a tall section scrolled past a sticky child: 0 at start, 1 at end
function scrollProgress(el) {
  const r = el.getBoundingClientRect();
  const total = r.height - window.innerHeight;
  return total > 0 ? clamp(-r.top / total) : 0;
}
function whenVisible(el, cb) {
  new IntersectionObserver(es => cb(es[0].isIntersecting), { rootMargin: "100px" }).observe(el);
}

/* ------------------------------------------------------------------ intro */
function intro(logo) {
  const section = document.querySelector("#intro");
  const pin = section.querySelector(".pin");
  const canvas = section.querySelector("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(DPR);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
  camera.position.z = 6;
  const viewH = 2 * Math.tan((25 * Math.PI) / 180) * 6;

  const uniforms = {
    uTime: { value: 0 }, uForm: { value: 0 }, uFall: { value: 0 },
    uPix: { value: 1 }, uSize: { value: 0.04 }, uFocus: { value: 6 }, uMouse: { value: new THREE.Vector3(0, 0, 0) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.NormalBlending,
    vertexShader: `
      uniform float uTime, uForm, uFall, uPix, uSize, uFocus; uniform vec3 uMouse;
      attribute vec3 aStart; attribute vec4 aRand; attribute vec3 aCol; attribute vec3 aDust;
      varying float vA; varying vec3 vCol; varying float vBlur;
      mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
      void main(){
        float t = uTime;
        float amb = 0.;
        // a slow 3D vortex of flour turning around the vertical axis
        vec3 drift = aStart;
        float rad = length(drift.xz);
        drift.xz = rot(t*(.10 + .55/(1. + rad)) + aRand.y*.6) * drift.xz;
        drift.y += sin(t*.35 + aRand.z*6.283)*.35 + sin(t*.9 + aRand.x*20.)*.06;
        float d = clamp(uForm*1.8 - aRand.w*.8, 0., 1.); d = d*d*(3.-2.*d); d *= 1.-amb;
        // letters have real depth and breathe like a sheet of dust
        vec3 tgt = position;
        tgt.z += sin(tgt.x*1.4 + t*.8)*.05 + cos(tgt.y*2.1 + t*.6)*.03;
        tgt.xy += vec2(sin(t*1.3 + aRand.y*40.), cos(t*1.1 + aRand.z*40.))*.008;
        vec3 p = mix(drift, tgt, d);
        float sw = (1.-d)*d*2.6;                       // spiral in while gathering
        p.xz = rot(sw) * p.xz; p.y += sin(d*3.14159)*(aRand.z - .5)*1.2;
        vec2 dm = p.xy - uMouse.xy; float dist = length(dm);
        float f = smoothstep(1.2, 0., dist) * uMouse.z * d;
        p.xy += normalize(dm + 1e-4)*f*.45 + vec2(-dm.y, dm.x)*f*.9;
        p.z += f*(aRand.w - .3)*1.6;
        // scroll: the logo bursts toward the camera and falls away
        float fl = uFall*(.5 + aRand.w);
        p.z += fl*(2.5 + aRand.z*6.)*(1.-amb*.7);
        p.xy *= 1. + fl*aRand.y*1.4*(1.-amb);
        p.y -= fl*fl*4.;
        vec4 mv = modelViewMatrix*vec4(p, 1.);
        gl_Position = projectionMatrix*mv;
        float depth = -mv.z;
        float coc = max(0., abs(depth - uFocus)/uFocus - .12);          // circle of confusion: out-of-focus dust gets big and soft
        float size = uSize*(.45 + aRand.z)*mix(1., 2.4, amb)*(1. + coc*coc*9.)*uPix/max(depth, .25);
        float maxS = uPix*.11;
        gl_PointSize = min(size, maxS);
        float fade = 1./(1. + coc*coc*14.);
        float lit = mix(.55, 1., smoothstep(-.3, .3, position.z));   // front of the letters catches the light
        vA = mix(.55, .95, d)*mix(.3, 1., fade)*(1. - uFall*.7)*mix(1., .7, amb)*smoothstep(.2, .9, depth);
        vBlur = clamp(coc*2.2, 0., 1.);
        vCol = mix(aDust, aCol*mix(.86, 1., lit), d);
      }`,
    fragmentShader: `
      precision mediump float; varying float vA; varying vec3 vCol; varying float vBlur;
      void main(){
        vec2 q = gl_PointCoord - .5; float r = length(q);
        float a = mix(smoothstep(.5, .32, r), smoothstep(.5, .36, r)*.5, vBlur)*vA;
        // a soft highlight and shaded underside make each grain read as a tiny sphere
        float shade = 1. + (.22 - smoothstep(-.1, .5, q.y + q.x*.4)*.34)*(1.-vBlur);
        vec3 c = vCol*shade + smoothstep(.2, 0., length(q + vec2(.12, .14)))*.28*(1.-vBlur);
        gl_FragColor = vec4(c, a);
      }`,
  });
  let points = null, W = 1, H = 1, worldW = 1;

  function sampleTargets(n) {
    // sample the logo image: every non-white pixel becomes a possible resting place, with its colour
    const portrait = W / H < 0.95, iw = logo.width, ih = logo.height;
    const c = document.createElement("canvas"); c.width = iw; c.height = ih;
    const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(logo, 0, 0);
    const data = g.getImageData(0, 0, iw, ih).data, pts = [];
    for (let y = 0; y < ih; y += 2) for (let x = 0; x < iw; x += 2) {
      const i = (y * iw + x) * 4, r = data[i], gg = data[i + 1], bl = data[i + 2];
      if (Math.min(r, gg, bl) > 238) continue;
      let px = x - iw / 2, py = ih / 2 - y;
      if (portrait) {                        // stack: face on top, PASTRY, then QUEEN
        const fx = x / iw;
        if (fx < 0.435) { px = x - iw * 0.222; py += -95; }
        else if (fx < 0.6) { px = x - iw * 0.517; py += 150; }
        else { px = x - iw * 0.797; py += -200; }
      }
      pts.push(px, py, r / 255, gg / 255, bl / 255);
    }
    const span = portrait ? iw * 0.46 : iw;
    const targetW = Math.min(worldW * 0.88, portrait ? 3.5 : 8.2), sc = targetW / span, count = pts.length / 5;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const dust = [[0.96, 0.64, 0.81], [0.6, 0.73, 0.73], [0.83, 0.84, 0.79], [0.98, 0.78, 0.88], [0.84, 0.15, 0.18]];
    for (let i = 0; i < n; i++) {
      const k = ((Math.random() * count) | 0) * 5;
      pos[i * 3] = (pts[k] + (Math.random() - 0.5) * 2) * sc;
      pos[i * 3 + 1] = (pts[k + 1] + (Math.random() - 0.5) * 2) * sc + viewH * (portrait ? 0.17 : 0.1);
      pos[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
      // deepen the pastel a little so it reads on a white background
      let r = pts[k + 2], gg = pts[k + 3], bl = pts[k + 4];
      const lum = (r + gg + bl) / 3, sat = 1.9;
      r = Math.min(1, Math.max(0, (lum + (r - lum) * sat) * 0.93)); gg = Math.min(1, Math.max(0, (lum + (gg - lum) * sat) * 0.93)); bl = Math.min(1, Math.max(0, (lum + (bl - lum) * sat) * 0.93));
      col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = bl;
    }
    return { pos, col, dust };
  }
  function build() {
    W = pin.clientWidth; H = pin.clientHeight;
    renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    worldW = viewH * camera.aspect;
    uniforms.uPix.value = H * DPR;
    const n = W < 700 ? 30000 : 80000;
    const geo = new THREE.BufferGeometry();
    const start = new Float32Array(n * 3), rand = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2, rr = 0.6 + Math.pow(Math.random(), 0.7) * Math.max(worldW * 0.75, 4.2);
      start[i * 3] = Math.cos(ang) * rr;
      start[i * 3 + 1] = (Math.random() - 0.5) * viewH * 1.5;
      start[i * 3 + 2] = Math.sin(ang) * rr * 0.9;
      rand[i * 4] = Math.random(); rand[i * 4 + 1] = Math.random(); rand[i * 4 + 2] = Math.random(); rand[i * 4 + 3] = Math.random();
    }
    const tg = sampleTargets(n), dcol = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const d = tg.dust[(Math.random() * (Math.random() < 0.06 ? 5 : 4)) | 0]; dcol[i * 3] = d[0]; dcol[i * 3 + 1] = d[1]; dcol[i * 3 + 2] = d[2]; }
    geo.setAttribute("position", new THREE.BufferAttribute(tg.pos, 3));
    geo.setAttribute("aCol", new THREE.BufferAttribute(tg.col, 3));
    geo.setAttribute("aDust", new THREE.BufferAttribute(dcol, 3));
    geo.setAttribute("aStart", new THREE.BufferAttribute(start, 3));
    geo.setAttribute("aRand", new THREE.BufferAttribute(rand, 4));
    if (points) { scene.remove(points); points.geometry.dispose(); }
    points = new THREE.Points(geo, material); points.frustumCulled = false;
    scene.add(points);
  }
  build();
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (pin.clientWidth !== W || Math.abs(pin.clientHeight - H) > 120) build(); }, 200); });

  const mouse = { x: 0, y: 0, s: 0, ts: 0, nx: 0, ny: 0, rx: 0, ry: 0 };
  pin.addEventListener("pointermove", e => {
    const r = pin.getBoundingClientRect();
    mouse.x = ((e.clientX - r.left) / r.width - 0.5) * worldW;
    mouse.y = -((e.clientY - r.top) / r.height - 0.5) * viewH;
    mouse.nx = (e.clientX - r.left) / r.width - 0.5; mouse.ny = (e.clientY - r.top) / r.height - 0.5;
    mouse.ts = 1;
  });
  pin.addEventListener("pointerleave", () => (mouse.ts = 0));

  const copy = section.querySelector(".introcopy"), cue = section.querySelector(".cue");
  let visible = true, t0 = performance.now(), raf = 0;
  function frame(now) {
    raf = visible ? requestAnimationFrame(frame) : 0;
    const t = (now - t0) / 1000;
    const p = scrollProgress(section);
    uniforms.uTime.value = t;
    uniforms.uForm.value = smooth(0.5, 3.4, t);
    uniforms.uFall.value = smooth(0.08, 0.95, p);
    mouse.s += (mouse.ts - mouse.s) * 0.08; mouse.ts *= 0.97;
    uniforms.uMouse.value.set(mouse.x, mouse.y, mouse.s);
    // camera: dolly in while the logo forms, sway for parallax, fly forward on scroll
    const fall = uniforms.uFall.value, e = 1 - Math.pow(1 - smooth(0, 4.2, t), 2);
    camera.position.z = 9.5 - 3.5 * e - fall * 2.2;
    camera.position.y = (1 - e) * 1.1;
    camera.lookAt(0, viewH * 0.06 * e, 0);
    uniforms.uFocus.value = camera.position.z;
    mouse.rx += (mouse.nx - mouse.rx) * 0.05; mouse.ry += (mouse.ny - mouse.ry) * 0.05;
    points.rotation.y = Math.sin(t * 0.28) * 0.13 * e + (1 - e) * 0.9 + mouse.rx * 0.45;
    points.rotation.x = Math.sin(t * 0.21) * 0.05 + mouse.ry * 0.22;
    copy.style.opacity = String(smooth(2.6, 3.8, t) * (1 - smooth(0.05, 0.45, p)));
    copy.style.transform = `translateY(${-p * 40}px)`;
    cue.style.opacity = String(smooth(3.6, 4.6, t) * (1 - smooth(0.0, 0.12, p)));
    pin.style.setProperty("--dim", String(1 - smooth(0.55, 1, p) * 0.6));
    renderer.render(scene, camera);
  }
  whenVisible(section, v => { visible = v; if (v && !raf) raf = requestAnimationFrame(frame); });
  raf = requestAnimationFrame(frame);
}

/* --------------------------------------------------------------- showcase */
// captions and dots shared by both showcase renderers
function showcaseCaptions(section, items) {
  const PQ = window.PQ, cap = section.querySelector(".cap"), dots = section.querySelector(".dots");
  dots.innerHTML = items.map(() => "<i></i>").join("");
  let shown = -1;
  function caption(i) {
    const p = items[i], t = PQ.t;
    cap.classList.remove("in");
    setTimeout(() => {
      cap.innerHTML = `<div class="eyebrow">${String(i + 1).padStart(2, "0")} / ${String(items.length).padStart(2, "0")}</div>
        <h2>${p.name}</h2><p>${PQ.desc(p)}</p>
        <div class="capbuy"><span>${p.price == null ? t("By request") : "$" + p.price.toFixed(2)} <small>${PQ.unit(p)}</small></span>
        ${p.price == null ? `<a class="btn pink" href="#shop">${t("Ask")}</a>` : `<button class="btn pink" data-add="${p.id}">${t("Add")}</button>`}</div>`;
      cap.classList.add("in");
    }, shown < 0 ? 0 : 180);
    [...dots.children].forEach((d, k) => d.classList.toggle("on", k === i));
    shown = i;
  }
  addEventListener("pq-lang", () => { const i = shown; shown = -1; caption(i < 0 ? 0 : i); });
  return { caption, get shown() { return shown; } };
}

// dulce de leche drip transition between product photos, drawn by the shared liquid engine
function showcaseLiquid(L, section, pin, canvas, items) {
  section.classList.add("liq");
  const url = i => "img/" + (items[i].big || items[i].img);
  let cur = 0, liq = null;
  const loader = new THREE.TextureLoader();
  const tex = items.map((_, i) => loader.load(url(i), () => { if (liq && (i === cur || i === cur + 1)) liq.setBackgrounds(tex[cur], tex[cur + 1]); }));
  liq = L.createDripLiquid(canvas, { tint: L.DULCE_DE_LECHE, a: tex[0], b: tex[1] });
  // press T to open / hide the liquid tuning panel (also opens with ?gui)
  let panel = null, opening = false;
  const openPanel = async () => {
    if (panel) { panel.toggle ? panel.toggle() : 0; return; }
    if (opening || !L.attachGui) return; opening = true;
    try { panel = (await L.attachGui(liq, { title: "Dulce de leche", storageKey: "pq-liquid-caramel", side: "left" })) || {}; }
    catch (e) { console.error("liquid panel failed:", e); }
    opening = false;
  };
  addEventListener("keydown", e => {
    if (e.key.toLowerCase() !== "t" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    openPanel();
  });
  if (new URLSearchParams(location.search).has("gui")) openPanel();
  const caps = showcaseCaptions(section, items);
  const size = () => liq.resize(pin.clientWidth, pin.clientHeight);
  size(); addEventListener("resize", size);
  pin.addEventListener("pointermove", e => { const r = pin.getBoundingClientRect(); liq.setPointer((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, true); }, { passive: true });
  pin.addEventListener("pointerleave", () => liq.setPointer(0, 0, false), { passive: true });
  let visible = false, raf = 0; const t0 = performance.now();
  function frame(now) {
    raf = visible ? requestAnimationFrame(frame) : 0;
    const s = scrollProgress(section) * (items.length - 1);
    const i = Math.min(items.length - 2, Math.floor(s)), f = s - i;
    if (i !== cur) { cur = i; liq.setBackgrounds(tex[i], tex[i + 1]); }
    const near = Math.round(s);
    if (near !== caps.shown) caps.caption(near);
    liq.setProgress(smooth(0.1, 0.9, f));
    liq.render((now - t0) / 1000);
  }
  whenVisible(section, v => { visible = v; if (v && !raf) raf = requestAnimationFrame(frame); });
}

function showcase(L) {
  const section = document.querySelector("#showcase");
  const pin = section.querySelector(".pin");
  const canvas = section.querySelector("canvas");
  const PQ = window.PQ;
  const ids = ["ddl", "pandebono", "waffles", "lemon", "tiramisu", "madeleines"];
  const items = ids.map(id => PQ.PRODUCTS.find(p => p.id === id)).filter(p => p && p.img);
  section.style.height = items.length * 100 + "vh";

  if (L) return showcaseLiquid(L, section, pin, canvas, items);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(DPR, 1.5));
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const loader = new THREE.TextureLoader();
  const tex = items.map(p => { const t = loader.load("img/" + (p.big || p.img), tx => { tx.userData.aspect = tx.image.width / tx.image.height; dirty = true; }); t.userData.aspect = 1; return t; });
  const uniforms = { uA: { value: tex[0] }, uB: { value: tex[1] }, uP: { value: 0 }, uAspect: { value: 1 }, uRa: { value: 1 }, uRb: { value: 1 }, uTime: { value: 0 } };
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      precision highp float; varying vec2 vUv;
      uniform sampler2D uA, uB; uniform float uP, uAspect, uRa, uRb, uTime;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1.,0.)), f.x), mix(hash(i+vec2(0.,1.)), hash(i+vec2(1.,1.)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0., a = .5; for(int i=0;i<4;i++){ v += a*noise(p); p *= 2.03; a *= .5; } return v; }
      vec2 cover(vec2 uv, float img){ float r = uAspect/img; vec2 s = r > 1. ? vec2(1., 1./r) : vec2(r, 1.); return (uv-.5)*s + .5; }
      const float PI = 3.14159265;
      float rnd(float i, float k){ return fract(sin(i*127.1 + k*311.7)*43758.5453); }
      float env(){ return sin(PI*clamp(uP, 0., 1.)); }
      // leading edge of the caramel sheet (y grows downward) and how tall the sheet is
      float baseAt(float x){ return uP*1.95 - .4 + (noise(vec2(x*2.3, uTime*.16)) - .5)*.07 + (fbm(vec2(x*3., 2.)) - .5)*.3*env() + pow(noise(vec2(x*9., 5.)), 2.)*.1*env(); }
      float widthAt(float x){ return (.44 + .2*noise(vec2(x*3.1, 9.)))*env() + 1e-3; }
      // thickness of caramel at p: the sheet, drips hanging off its edge, drops that let go, and splashes at the bottom
      float thick(vec2 p){
        float E = env(), xs = p.x*uAspect, cw = .12;
        float y0 = baseAt(p.x), wd = widthAt(p.x);
        float rip = (noise(vec2(p.x*5., p.y*3. - uTime*.3)) - .5)*.22 + (noise(vec2(p.x*13., p.y*6. - uTime*.55)) - .5)*.06;
        float h = smoothstep(0., .05, y0 - p.y)*smoothstep(0., wd*.6, p.y - (y0 - wd))*(.8 + rip);
        float live = smoothstep(.02, .2, E);
        for (int k = -1; k <= 1; k++) {
          float ci = floor(xs/cw) + float(k);
          float r1 = rnd(ci, 1.), r2 = rnd(ci, 2.), r3 = rnd(ci, 3.);
          float cx = (ci + .5 + (r1 - .5)*.6)*cw, w0 = cw*(.14 + .3*r2*r2);
          float ph = fract(uTime*(.16 + .22*r3) + r1*7.);
          float yc = baseAt(cx/uAspect);
          float Lmax = (.03 + .42*r2*r3)*E;
          float L = Lmax*(.3 + .7*smoothstep(0., .7, ph))*(1. - .5*smoothstep(.7, .8, ph));   // swell, then snap back
          float along = clamp((p.y - yc)/max(L, 1e-3), 0., 1.);
          float w = w0*(1.25 - .55*sin(PI*along) + .3*along*along);   // wide at the root, thin neck, heavy tip
          float dx = (xs - cx)/w;
          if (abs(dx) < 1.) {                                    // hanging drip with a round, heavy tip
            float prof = sqrt(1. - dx*dx);
            float tip = yc + L - w0*(1. - prof);
            float colm = smoothstep(0., .02, tip - p.y)*step(yc - .06, p.y);
            float bulb = exp(-pow((p.y - (yc + L - w0))/(w0*1.1), 2.))*.45;
            h = max(h, colm*prof*(.85 + bulb)*live);
          }
          if (ph > .7) {
            float t = (ph - .7)/.17, tipY = yc + Lmax;
            if (t < 1.) {                                        // the drop that let go, stretching as it falls
              float yD = mix(tipY, 1.03, t*t);
              vec2 q = vec2(xs - cx, (p.y - yD)*(.8 - .25*t));
              float d = 1. - length(q)/(w0*.8);
              if (d > 0.) h = max(h, sqrt(d)*live);
            } else if (tipY < .98) {                             // it lands: a little crown and four beads thrown up
              float u = (ph - .87)/.13;
              vec2 q = vec2((xs - cx)/(w0*(1. + 3.*u)), (p.y - 1.)/(.03*(1. - u) + 1e-3));
              float d = 1. - length(q);
              if (d > 0.) h = max(h, sqrt(d)*.8*live);
              for (int j = 0; j < 4; j++) {
                float fj = float(j), rj = rnd(ci, 5. + fj);
                vec2 c = vec2(cx + (fj - 1.5)*.045*(.6 + rj)*u*2., 1. - (.1 + .12*rj)*4.*u*(1. - u));
                float dd = 1. - length(vec2(xs, p.y) - c)/(w0*.34*(1. - u*.7));
                if (dd > 0.) h = max(h, sqrt(dd)*.8*live);
              }
            }
          }
        }
        return h;
      }
      void main(){
        vec2 p = vec2(vUv.x, 1. - vUv.y);                        // y = 0 at the top
        float y0 = baseAt(p.x), wd = widthAt(p.x);
        float hC = thick(p);
        float inside = smoothstep(.03, .09, hC);
        vec2 e = vec2(.005/uAspect, .005);
        vec3 n = normalize(vec3(thick(p - vec2(e.x, 0.)) - thick(p + vec2(e.x, 0.)), thick(p - vec2(0., e.y)) - thick(p + vec2(0., e.y)), .2));
        float k = clamp((y0 - p.y)/wd, 0., 1.);                  // 0 at the lip, 1 at the tail
        vec2 refr = n.xy*.04*inside;
        vec3 a = texture2D(uA, cover(vUv + vec2(refr.x, -refr.y), uRa)).rgb;
        vec3 b = texture2D(uB, cover(vUv + vec2(refr.x, -refr.y), uRb)).rgb;
        vec3 under = mix(a, b, smoothstep(.3, .7, k));
        vec3 thin = vec3(.98, .66, .22), deep = vec3(.52, .25, .06);
        vec3 body = mix(thin, deep, smoothstep(.2, 1.15, hC));
        vec3 car = mix(under*vec3(1., .72, .36), body, .45 + .45*clamp(hC, 0., 1.));
        vec3 L = normalize(vec3(-.35, -.55, .75)), Hh = normalize(L + vec3(0., 0., 1.));
        car *= .68 + .44*max(dot(n, L), 0.);
        car += pow(max(dot(n, Hh), 0.), 80.)*.9*vec3(1., .95, .82);         // tight wet highlight
        car += pow(max(dot(n, Hh), 0.), 10.)*.14*vec3(1., .8, .5);          // soft sheen
        car += pow(1. - max(n.z, 0.), 3.)*.22*vec3(1., .7, .3);             // glow at steep edges
        float shadow = smoothstep(.05, .6, thick(p + vec2(.006, -.022)))*.4;  // shadow cast onto the photo below
        vec3 col = (p.y < y0 - wd ? b : a)*(1. - shadow*(1. - inside));
        col = mix(col, car, inside);
        col *= mix(.5, 1., smoothstep(0., .6, vUv.y));           // darken the bottom for the caption
        gl_FragColor = vec4(col, 1.);
      }`,
  })));

  const cap = section.querySelector(".cap"), dots = section.querySelector(".dots");
  dots.innerHTML = items.map(() => "<i></i>").join("");
  let shown = -1, dirty = true, W = 0, H = 0, lastP = -1;
  function caption(i) {
    const p = items[i], t = PQ.t;
    cap.classList.remove("in");
    setTimeout(() => {
      cap.innerHTML = `<div class="eyebrow">${String(i + 1).padStart(2, "0")} / ${String(items.length).padStart(2, "0")}</div>
        <h2>${p.name}</h2><p>${PQ.desc(p)}</p>
        <div class="capbuy"><span>${p.price == null ? t("By request") : "$" + p.price.toFixed(2)} <small>${PQ.unit(p)}</small></span>
        ${p.price == null ? `<a class="btn pink" href="#shop">${t("Ask")}</a>` : `<button class="btn pink" data-add="${p.id}">${t("Add")}</button>`}</div>`;
      cap.classList.add("in");
    }, shown < 0 ? 0 : 180);
    [...dots.children].forEach((d, k) => d.classList.toggle("on", k === i));
    shown = i;
  }
  addEventListener("pq-lang", () => { const i = shown; shown = -1; caption(i < 0 ? 0 : i); });
  function size() {
    W = pin.clientWidth; H = pin.clientHeight;
    renderer.setSize(W, H, false); uniforms.uAspect.value = W / H; dirty = true;
  }
  size(); addEventListener("resize", size);

  let visible = false, raf = 0, t0 = performance.now();
  function frame(now) {
    raf = visible ? requestAnimationFrame(frame) : 0;
    const s = scrollProgress(section) * (items.length - 1);
    const i = Math.min(items.length - 2, Math.floor(s)), f = s - i;
    const p = smooth(0.18, 0.82, f);
    const near = Math.round(s);
    if (near !== shown) caption(near);
    if (!dirty && Math.abs(s - lastP) < 1e-4 && (p <= 0 || p >= 1)) return;
    lastP = s; dirty = false;
    uniforms.uA.value = tex[i]; uniforms.uB.value = tex[i + 1];
    uniforms.uRa.value = tex[i].userData.aspect; uniforms.uRb.value = tex[i + 1].userData.aspect;
    uniforms.uP.value = p; uniforms.uTime.value = (now - t0) / 1000;
    renderer.render(scene, camera);
  }
  whenVisible(section, v => { visible = v; dirty = true; if (v && !raf) raf = requestAnimationFrame(frame); });
}

// ?debug prints why any WebGL piece fell back (for checking phones)
const WHY = [];
const why = (k, e) => { WHY.push(k + ": " + (e && e.message || e)); console.error(k, e);
  if (!new URLSearchParams(location.search).has("debug")) return;
  let d = document.getElementById("glwhy");
  if (!d) { d = document.createElement("pre"); d.id = "glwhy"; d.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;margin:0;padding:8px;background:#000c;color:#fff;font:11px/1.3 monospace;white-space:pre-wrap;max-height:40vh;overflow:auto"; document.body.appendChild(d); }
  d.textContent = WHY.join("\n"); };
if (reduce) why("off", "reduced motion is on"); else if (!hasGL) why("off", "no WebGL");
if (!reduce && hasGL) {
  const logo = await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = "img/logo.png"; });
  if (logo) {
    document.documentElement.classList.add("gl");
    try {
      // liquid metaball logo when the module is present and works, else the particle logo
      let liquid = false;
      try {
        const m = await import("./logoliquid.js?v=2");
        const sec = document.querySelector("#intro"), cv = sec.querySelector("canvas");
        const api = m.mountLogoLiquid(cv, logo);
        const copy = sec.querySelector(".introcopy"), cue = sec.querySelector(".cue");
        copy.style.transition = cue.style.transition = "opacity .6s";
        let ready = false; setTimeout(() => { ready = true; onS(); }, 1800);
        if (new URLSearchParams(location.search).has("gui") && m.attachGui) m.attachGui(api);
        const onS = () => { const p = scrollProgress(sec); api.setScroll(p); const o = ready ? Math.max(0, 1 - p * 4) : 0; copy.style.opacity = o; cue.style.opacity = o; };
        addEventListener("scroll", onS, { passive: true }); addEventListener("resize", () => api.resize()); onS();
        liquid = true;
      } catch (e) { why("liquid logo", e); }
      if (!liquid) intro(logo);
    }
    catch (e) { why("intro", e); document.documentElement.classList.remove("gl"); }
    // photo transitions fail on their own without taking the opening down
    try {
      let L = null;
      try { L = await import("./liquid.js?v=4"); } catch (e) { why("liquid engine", e); }
      try { showcase(L); } catch (e) { if (!L) throw e; why("liquid showcase", e); showcase(null); }
    } catch (e) { why("showcase", e); document.documentElement.classList.add("noshow"); }
    // 3D bakes in the story: each breaks open as you scroll past, or on tap
    const mount3d = (id, file, fn) => {
      const host = document.getElementById(id);
      if (!host) return;
      import(file).then(m => {
        host.classList.add("live");
        const obj = m[fn](host, { clickToOpen: true });
        let touched = false;
        host.addEventListener("pointerdown", () => { touched = true; }, { passive: true });
        const onScroll = () => {
          if (touched) return;
          const r = host.getBoundingClientRect(), vh = innerHeight;
          obj.setOpen(Math.min(1, Math.max(0, (vh * 0.78 - (r.top + r.height / 2)) / (vh * 0.5))));
        };
        addEventListener("scroll", onScroll, { passive: true }); onScroll();
      }).catch(e => { host.classList.remove("live"); why(id, e); });   // module missing or failed: the photo stays
    };
    mount3d("pdb", "./pandebono3d.js", "mountPanDeBono");
    mount3d("ddl3d", "./brownie3d.js", "mountBrownie");
  }
}
