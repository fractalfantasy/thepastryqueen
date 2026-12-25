// Liquid metaball logo for The Pastry Queen opening.
//
// Technique (after the "Singularity" chapter of First Opus, which is built on Edan Kwan's
// "The Spirit"): particles are drawn as soft point sprites, ADDITIVELY, into a half-float buffer,
// a separable 9-tap gaussian blurs them into one continuous field, and a composite pass turns the
// field into a lit surface (normals from the field, broad speculars, fresnel rim). Here each
// sprite also carries its logo colour (rgb = colour * weight, a = weight), so the fused liquid
// keeps pink letters / teal hair / cream hat / red lips with soft blends at the joins. A second,
// wider blur gives the puffy "piped icing" profile and the soft drop shadow.
//
// The particles themselves are a damped spring system (one spring per particle to its place in
// the logo) pushed and dragged by the pointer, poured in on load and melted downward on scroll.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const VIEW_H = 2 * Math.tan((25 * Math.PI) / 180) * 6;      // same world units as intro() in epic.js

function assertSupport() {
  const c = document.createElement("canvas");
  const gl = c.getContext("webgl2");
  if (!gl) throw new Error("logoliquid: WebGL2 unavailable");
  const ok = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
  const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext();
  if (!ok) throw new Error("logoliquid: float render targets unavailable");
}

// cheap repeatable 1D value noise, for drip columns
function noise1(x) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const h = n => { const s = Math.sin(n * 127.1 + 31.7) * 43758.5453; return s - Math.floor(s); };
  return h(i) * (1 - u) + h(i + 1) * u;
}

// Every look / behaviour number. [default, min, max, step, folder]; lengths are in logo pixels
// (the logo image is 1055 px wide) unless noted, so they scale with the logo on any screen.
const PARAM_META = {
  countDesktop: [30000, 4000, 60000, 500, "Particles"], countMobile: [13000, 3000, 30000, 500, "Particles"],
  blobRadius: [2.9, 1.5, 9, 0.05, "Particles"], saturation: [2.1, 0.5, 3.5, 0.01, "Particles"], colourGain: [0.95, 0.6, 1.2, 0.005, "Particles"],
  fineBlur: [0.18, 0, 3, 0.01, "Surface"], wideBlur: [1.9, 0.4, 6, 0.01, "Surface"],
  threshold: [0.4, 0.1, 0.9, 0.005, "Surface"], edgeSoftness: [0.9, 0.2, 6, 0.01, "Surface"],
  puffiness: [5.2, 0, 16, 0.05, "Surface"], fineDetail: [0.1, 0, 0.6, 0.005, "Surface"], edgeTranslucency: [0.14, 0, 0.6, 0.005, "Surface"],
  highlightStrength: [1, 0, 3, 0.01, "Light"], highlightSize: [1, 0.25, 4, 0.01, "Light"], rimStrength: [0.55, 0, 1.5, 0.01, "Light"],
  bodyShading: [1, 0, 2, 0.01, "Light"], shineRipple: [0.045, 0, 0.2, 0.001, "Light"],
  shadowStrength: [0.3, 0, 0.8, 0.005, "Light"], shadowX: [4.5, -20, 20, 0.1, "Light"], shadowY: [8.5, -20, 20, 0.1, "Light"],
  stiffness: [110, 15, 400, 1, "Physics"], damping: [2.8, 1, 25, 0.1, "Physics"], swell: [0.03, 0, 0.12, 0.001, "Physics"],
  pointerRadius: [0.5, 0.1, 1.5, 0.01, "Pointer"], pointerForce: [30.3, 0, 40, 0.1, "Pointer"], pointerDrag: [0.85, 0, 1.5, 0.01, "Pointer"],
  undulationAmp: [4.6, 0, 14, 0.05, "Life"], undulationSpeed: [1, 0, 4, 0.01, "Life"], undulationScale: [76, 30, 700, 1, "Life"],
  sizeWobble: [0.48, 0, 0.7, 0.005, "Life"], idleWobble: [2.4, 0, 8, 0.05, "Life"], breathing: [0.0235, 0, 0.04, 0.0005, "Life"],
  pourDuration: [2.4, 0.5, 6, 0.05, "Timing"], meltSpeed: [1.3, 0.7, 2.5, 0.01, "Timing"],
  landscapeScale: [0.88, 0.3, 1, 0.005, "Layout"], landscapeMaxWidth: [8.2, 3, 12, 0.05, "Layout"], landscapeY: [0.04, -0.3, 0.3, 0.005, "Layout"],
  portraitScale: [0.8, 0.3, 1, 0.005, "Layout"], portraitGap: [26, -40, 200, 1, "Layout"], portraitLineGap: [26, -20, 120, 1, "Layout"], portraitY: [0.08, -0.3, 0.3, 0.005, "Layout"],
};
export const DEFAULT_PARAMS = Object.freeze(Object.fromEntries(Object.entries(PARAM_META).map(([k, m]) => [k, m[0]])));
const REBUILD_KEYS = new Set(["countDesktop", "countMobile", "landscapeScale", "landscapeMaxWidth", "landscapeY", "portraitScale", "portraitGap", "portraitLineGap", "portraitY"]);
const RECOLOUR_KEYS = new Set(["saturation", "colourGain"]);
const STORE_KEY = "pq-logoliquid";

// keep only known keys with finite numbers, clamped to their range
function cleanParams(obj) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  for (const k of Object.keys(PARAM_META)) {
    const v = typeof obj[k] === "string" ? parseFloat(obj[k]) : obj[k];
    if (typeof v === "number" && isFinite(v)) out[k] = clamp(v, PARAM_META[k][1], PARAM_META[k][2]);
  }
  return out;
}

// Tuning panel: sliders for every param, Copy / Paste JSON, Reset; persists to localStorage.
export async function attachGui(api) {
  const { default: GUI } = await import("https://cdn.jsdelivr.net/npm/lil-gui@0.19/+esm");
  const phone = innerWidth < 700;
  const gui = new GUI({ title: "Liquid logo", width: Math.min(300, innerWidth - 16) });
  Object.assign(gui.domElement.style, { zIndex: "2147483000", position: "fixed", top: "0", right: "8px", maxHeight: "100dvh", touchAction: "pan-y" });
  const state = api.getParams();
  try { const saved = cleanParams(JSON.parse(localStorage.getItem(STORE_KEY) || "null")); if (Object.keys(saved).length) { api.setParams(saved); Object.assign(state, api.getParams()); } } catch (e) { /* no storage */ }
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(api.getParams())); } catch (e) { /* no storage */ } };
  const refresh = () => { Object.assign(state, api.getParams()); gui.controllersRecursive().forEach(c => c.updateDisplay()); };
  const flash = (ctl, msg, base) => { ctl.name(msg); setTimeout(() => ctl.name(base), 1600); };
  const showBox = text => {                                          // fallback when the clipboard API is blocked
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:16px";
    const ta = document.createElement("textarea"); ta.value = text; ta.readOnly = true;
    ta.style.cssText = "width:min(520px,100%);height:min(70vh,520px);font:12px/1.4 monospace;padding:10px;border-radius:8px;border:0";
    wrap.appendChild(ta); wrap.addEventListener("click", e => { if (e.target === wrap) wrap.remove(); });
    document.body.appendChild(wrap); ta.focus(); ta.select();
  };
  const applyText = text => {
    let obj; try { obj = JSON.parse(text); } catch (e) { return false; }
    const ok = cleanParams(obj); if (!Object.keys(ok).length) return false;
    api.setParams(ok); refresh(); save(); return true;
  };
  const actions = {
    copy() {
      const text = JSON.stringify(api.getParams(), null, 2);
      const fail = () => { showBox(text); flash(copyCtl, "Select all + copy from the box", "Copy JSON"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => flash(copyCtl, "Copied ✓", "Copy JSON"), fail); else fail();
    },
    async paste() {
      let text = null;
      try { if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText(); } catch (e) { text = null; }
      if (text == null || !applyText(text)) { const typed = prompt("Paste the params JSON here:"); if (typed == null) return; if (!applyText(typed)) return flash(pasteCtl, "Not valid params JSON", "Paste JSON"); }
      flash(pasteCtl, "Applied ✓", "Paste JSON");
    },
    reset() { api.setParams(DEFAULT_PARAMS); refresh(); try { localStorage.removeItem(STORE_KEY); } catch (e) { /* no storage */ } flash(resetCtl, "Reset ✓", "Reset"); },
  };
  const copyCtl = gui.add(actions, "copy").name("Copy JSON"), pasteCtl = gui.add(actions, "paste").name("Paste JSON"), resetCtl = gui.add(actions, "reset").name("Reset");
  const folders = {};
  for (const [k, m] of Object.entries(PARAM_META)) {
    const f = folders[m[4]] || (folders[m[4]] = gui.addFolder(m[4]));
    f.add(state, k, m[1], m[2], m[3]).onChange(v => { api.setParams({ [k]: v }); save(); });
  }
  Object.entries(folders).forEach(([name, f]) => { if (phone || !["Life", "Surface", "Layout"].includes(name)) f.close(); });
  if (phone) gui.close();
  return gui;
}

const QUAD_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

export function mountLogoLiquid(canvas, logoImage, opts = {}) {
  assertSupport();
  const autoplay = opts.autoplay !== false;
  const P = Object.assign({}, DEFAULT_PARAMS, cleanParams(opts.params));
  if (opts.count) P.countDesktop = P.countMobile = opts.count;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = true;
  canvas.style.touchAction = "pan-y";

  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const rtOpts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false };
  const rtA = new THREE.WebGLRenderTarget(4, 4, rtOpts), rtT = new THREE.WebGLRenderTarget(4, 4, rtOpts);
  const rtB = new THREE.WebGLRenderTarget(4, 4, rtOpts), rtB1 = new THREE.WebGLRenderTarget(4, 4, rtOpts);

  /* ---- pass 1: particles, additive (colour * weight, weight) ---- */
  const pU = { uScale: { value: new THREE.Vector2(1, 1) }, uPx: { value: 4 }, uW: { value: 1 } };
  const pMat = new THREE.ShaderMaterial({
    uniforms: pU, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `
      uniform vec2 uScale; uniform float uPx; attribute vec3 aCol; varying vec3 vCol; varying float vK;
      void main(){
        vCol = aCol;
        gl_Position = vec4(position.xy * uScale, 0., 1.);
        float s = uPx * position.z;
        gl_PointSize = max(s, 2.);
        vK = (s * s) / (gl_PointSize * gl_PointSize) / position.z;           // keep total weight when clamped
      }`,
    fragmentShader: `
      precision highp float; uniform float uW; varying vec3 vCol; varying float vK;
      void main(){
        vec2 q = gl_PointCoord * 2. - 1.; float r2 = dot(q, q);
        if (r2 > 1.) discard;
        float w = (1. - r2); w = w * w * uW * vK;
        gl_FragColor = vec4(vCol * w, w);
      }`,
  });
  const pScene = new THREE.Scene();
  let points = null;

  /* ---- pass 2: separable gaussian (weights as in the Singularity blur) ---- */
  const bU = { tMap: { value: null }, uDir: { value: new THREE.Vector2() } };
  const bMat = new THREE.ShaderMaterial({
    uniforms: bU, depthTest: false, depthWrite: false, vertexShader: QUAD_VERT,
    fragmentShader: `
      precision highp float; uniform sampler2D tMap; uniform vec2 uDir; varying vec2 vUv;
      void main(){
        vec4 s = texture2D(tMap, vUv) * .1633;
        s += (texture2D(tMap, vUv + uDir) + texture2D(tMap, vUv - uDir)) * .1531;
        s += (texture2D(tMap, vUv + uDir*2.) + texture2D(tMap, vUv - uDir*2.)) * .12245;
        s += (texture2D(tMap, vUv + uDir*3.) + texture2D(tMap, vUv - uDir*3.)) * .0918;
        s += (texture2D(tMap, vUv + uDir*4.) + texture2D(tMap, vUv - uDir*4.)) * .051;
        gl_FragColor = s;
      }`,
  });

  /* ---- pass 3: composite, field -> glossy icing ---- */
  const cU = {
    tA: { value: rtA.texture }, tB: { value: rtB.texture }, uTex: { value: new THREE.Vector2() },
    uTime: { value: 0 }, uBump: { value: 1 }, uShadow: { value: new THREE.Vector2() }, uAspect: { value: 1 },
    uThr: { value: 0.4 }, uSoft: { value: 0.9 }, uFineH: { value: 0.1 }, uSpec: { value: 1 }, uSpecSize: { value: 1 }, uRim: { value: 0.55 },
    uShStr: { value: 0.3 }, uRip: { value: 0.03 }, uTrans: { value: 0.14 }, uBody: { value: 1 }, uWave: { value: new THREE.Vector3(6, 1, 0) },
  };
  const cMat = new THREE.ShaderMaterial({
    uniforms: cU, depthTest: false, depthWrite: false, transparent: false, blending: THREE.NoBlending, vertexShader: QUAD_VERT,
    fragmentShader: `
      precision highp float;
      uniform sampler2D tA, tB; uniform vec2 uTex, uShadow; uniform float uTime, uBump, uAspect, uThr, uSoft, uFineH, uSpec, uSpecSize, uRim, uShStr, uRip, uTrans, uBody; uniform vec3 uWave; varying vec2 vUv;
      float fine(vec2 uv){ return min(texture2D(tA, uv).a, 1.25); }
      float wide(vec2 uv){ return min(texture2D(tB, uv).a, 1.15); }
      float hgt(vec2 uv){ return fine(uv)*uFineH + wide(uv)*1.0; }
      void main(){
        vec4 A = texture2D(tA, vUv);
        float d = A.a, wd = wide(vUv);
        // soft shadow on the page, from the wide field offset away from the light
        float sh = smoothstep(.03, .75, wide(vUv + uShadow)) * uShStr;
        vec3 shCol = vec3(.52, .22, .36);
        float e = clamp(fwidth(d) * uSoft, .004, .3);
        float a = smoothstep(uThr - e, uThr + e, d);
        if (a + sh < .002) { gl_FragColor = vec4(0.); return; }
        vec3 col = A.rgb / max(d, 1e-4);

        // surface normal from the height field (slow ripple keeps the gloss alive)
        vec2 t = uTex * 1.5;
        float hx = hgt(vUv + vec2(t.x, 0.)) - hgt(vUv - vec2(t.x, 0.));
        float hy = hgt(vUv + vec2(0., t.y)) - hgt(vUv - vec2(0., t.y));
        vec2 rp = vec2(vUv.x * uAspect, vUv.y);
        // a slow swell travelling through the surface (same wave the particles ride) plus a finer ripple
        float ph = (rp.x*.86 + rp.y*.5)*uWave.x - uTime*uWave.y;
        vec2 rip = vec2(cos(rp.x*9. + uTime*1.3*uWave.y + rp.y*4.), cos(rp.y*11. - uTime*1.1*uWave.y + rp.x*3.)) * uRip
                 + vec2(.86, .5) * cos(ph) * uRip * 1.6;
        vec3 n = normalize(vec3(-hx*uBump + rip.x, -hy*uBump + rip.y, 1.));

        float sway = sin(uTime*.55)*.12;
        vec3 L = normalize(vec3(-.5 + sway, .62, .62)), V = vec3(0., 0., 1.);
        vec3 L2 = normalize(vec3(.7, .25, .55));
        float dif = dot(n, L)*.5 + .5;
        float thin = 1. - smoothstep(.25, .85, wd);                 // thin edges / strands
        vec3 deep = col*col*vec3(.92, .80, .88);                    // richer, darker body colour
        vec3 base = mix(col, mix(deep, col, smoothstep(.15, .95, dif)), min(uBody, 1.));
        base = mix(base, col*1.06 + .05, thin*.55);                 // light bleeding through thin gel
        base *= mix(1., mix(.80, 1.04, dif), uBody);
        // glossy: one broad soft key highlight, a tight glint, a softbox fill
        vec3 H1 = normalize(L + V), H2 = normalize(L2 + V);
        float nh = max(dot(n, H1), 0.);
        float spec = (pow(nh, 18./uSpecSize)*.42 + pow(nh, 90./uSpecSize)*.55 + pow(max(dot(n, H2), 0.), 40./uSpecSize)*.16) * uSpec;
        // fake studio environment in the fresnel rim: bright above, warm below
        float fr = pow(1. - n.z, 2.2);
        vec3 env = mix(vec3(.86, .62, .72), vec3(1.), smoothstep(-.25, .5, n.y));
        vec3 lit = base + spec*vec3(1., .98, .97) + env*fr*uRim;
        lit *= mix(.90, 1., smoothstep(uThr, uThr + .35, d));               // contact darkening at the very edge
        float al = a * mix(1. - uTrans, 1., smoothstep(uThr + .05, uThr + .55, d));       // slightly see-through thin edges
        float sa = sh * (1. - al);
        gl_FragColor = vec4(lit*al + shCol*sa, al + sa);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bMat);
  quad.frustumCulled = false;
  const qScene = new THREE.Scene(); qScene.add(quad);

  /* ---- particles ---- */
  let W = 0, H = 0, bufW = 4, bufH = 4, worldW = 1, N = 0, portrait = false;
  let pos, colA, rawC, hx, hy, px, py, vx, vy, rnd, dly, colC, rel, cb, baseW = 0, basePx = 0;
  let pointerR = 0.5, fineStep = 1, wideStep = 4, colH = 1, swellK = 4, sc = 1, sWorld = 0.01, yMid = 0, logoData = null;

  function recolour() {                                               // deepen the pastels so they read as icing on a near-white page
    const sat = P.saturation, gain = P.colourGain;
    for (let i = 0; i < N; i++) {
      const r = rawC[i * 3], gg = rawC[i * 3 + 1], bl = rawC[i * 3 + 2], lum = (r + gg + bl) / 3;
      colA[i * 3] = clamp((lum + (r - lum) * sat) * gain); colA[i * 3 + 1] = clamp((lum + (gg - lum) * sat) * gain); colA[i * 3 + 2] = clamp((lum + (bl - lum) * sat) * gain);
    }
    if (points) points.geometry.attributes.aCol.needsUpdate = true;
  }
  function applyParams() {                                            // everything that is only a uniform / scalar
    const pl = sc * bufH / VIEW_H;                                    // buffer px per logo px
    // sprite radius: wide enough to fuse, small enough to keep the face readable
    const rad = Math.max(2.3 * sWorld, P.blobRadius * sc);
    pU.uScale.value.set(2 / worldW, 2 / VIEW_H);
    basePx = 2 * rad * bufH / VIEW_H;
    baseW = 3 * (sWorld * sWorld * 0.866) / (Math.PI * rad * rad);    // so the settled field is ~1
    fineStep = P.fineBlur * pl; wideStep = P.wideBlur * pl;
    cU.uTex.value.set(1 / bufW, 1 / bufH);
    cU.uBump.value = P.puffiness * pl;
    cU.uShadow.value.set(-P.shadowX * pl / bufW, P.shadowY * pl / bufH);
    cU.uAspect.value = W / H;
    cU.uThr.value = P.threshold; cU.uSoft.value = P.edgeSoftness; cU.uFineH.value = P.fineDetail;
    cU.uSpec.value = P.highlightStrength; cU.uSpecSize.value = P.highlightSize; cU.uRim.value = P.rimStrength;
    cU.uShStr.value = P.shadowStrength; cU.uRip.value = P.shineRipple; cU.uTrans.value = P.edgeTranslucency; cU.uBody.value = P.bodyShading;
    // the travelling swell, in the composite's (aspect-corrected uv) space: uv.y 0..1 spans VIEW_H world units
    cU.uWave.value.set(VIEW_H / Math.max(1e-4, P.undulationScale * sc), 0.9 * P.undulationSpeed, 0);
    pointerR = Math.min(P.pointerRadius, worldW * 0.28 * P.pointerRadius);
    colH = 90 * sc; swellK = P.swell / sc;
  }

  function build() {
    const box = canvas.parentElement || canvas;
    W = Math.max(1, box.clientWidth || canvas.clientWidth); H = Math.max(1, box.clientHeight || canvas.clientHeight);
    const small = W < 700;
    renderer.setSize(Math.round(W * DPR), Math.round(H * DPR), false);
    const q = DPR >= 1.5 ? (small ? 0.6 : 0.5) : 1;
    bufW = Math.max(4, Math.round(W * DPR * q)); bufH = Math.max(4, Math.round(H * DPR * q));
    rtA.setSize(bufW, bufH); rtT.setSize(bufW, bufH);
    const bw = Math.max(4, Math.round(bufW / 3)), bh = Math.max(4, Math.round(bufH / 3));
    rtB.setSize(bw, bh); rtB1.setSize(bw, bh);
    worldW = VIEW_H * W / H;
    portrait = W / H < 0.95;

    // sample the logo: every non-white pixel is liquid, with its colour
    const iw = logoImage.naturalWidth || logoImage.width, ih = logoImage.naturalHeight || logoImage.height;
    const chunkOf = x => (x / iw < 0.435 ? 0 : x / iw < 0.6 ? 1 : 2);  // PASTRY | face | QUEEN
    if (!logoData) {
      const c = document.createElement("canvas"); c.width = iw; c.height = ih;
      const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(logoImage, 0, 0, iw, ih);
      const data = g.getImageData(0, 0, iw, ih).data;
      let area = 0; const bb = [0, 1, 2].map(() => ({ x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 }));
      for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
        const k = (y * iw + x) * 4; if (Math.min(data[k], data[k + 1], data[k + 2]) > 238) continue;
        area++; const b = bb[chunkOf(x)]; if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      }
      logoData = { data, area, bb };
    }
    const { data, area, bb } = logoData;
    const want = small ? P.countMobile : P.countDesktop;
    const stride = Math.max(0.6, Math.sqrt(area / want));           // logo px between particles (jittered grid = even density)
    // portrait: face, PASTRY, QUEEN stacked as one centred group; chunk tops (logo px, y up from the group centre)
    const hgtOf = b => b.y1 - b.y0, widOf = b => b.x1 - b.x0;
    const totalH = hgtOf(bb[1]) + P.portraitGap + hgtOf(bb[0]) + P.portraitLineGap + hgtOf(bb[2]);
    const tops = []; tops[1] = totalH / 2; tops[0] = tops[1] - hgtOf(bb[1]) - P.portraitGap; tops[2] = tops[0] - hgtOf(bb[0]) - P.portraitLineGap;
    let targetW;
    if (portrait) { sc = Math.min(worldW * P.portraitScale / Math.max(widOf(bb[0]), widOf(bb[2])), VIEW_H * 0.64 / totalH); targetW = Math.max(widOf(bb[0]), widOf(bb[2])) * sc; }
    else { targetW = Math.min(worldW * P.landscapeScale, P.landscapeMaxWidth); sc = targetW / iw; }
    const yOff = VIEW_H * (portrait ? P.portraitY : P.landscapeY);
    yMid = yOff;
    const tmp = [];
    let row = 0;
    for (let y = stride * 0.5; y < ih; y += stride * 0.866, row++) {
      for (let x = stride * (row & 1 ? 0.75 : 0.25); x < iw; x += stride) {
        const jx = x + (Math.random() - 0.5) * stride * 0.3, jy = y + (Math.random() - 0.5) * stride * 0.3;
        const xi = clamp(Math.round(jx), 0, iw - 1), yi = clamp(Math.round(jy), 0, ih - 1), k = (yi * iw + xi) * 4;
        const r = data[k], gg = data[k + 1], bl = data[k + 2];
        if (Math.min(r, gg, bl) > 238) continue;
        let X = jx - iw / 2, Y = ih / 2 - jy;
        if (portrait) { const ci = chunkOf(jx), b = bb[ci]; X = jx - (b.x0 + b.x1) / 2; Y = tops[ci] - (jy - b.y0); }
        tmp.push(X * sc, Y * sc + yOff, r / 255, gg / 255, bl / 255);
      }
    }
    N = tmp.length / 5;
    pos = new Float32Array(N * 3); colA = new Float32Array(N * 3); rawC = new Float32Array(N * 3);
    hx = new Float32Array(N); hy = new Float32Array(N); px = new Float32Array(N); py = new Float32Array(N);
    vx = new Float32Array(N); vy = new Float32Array(N); rnd = new Float32Array(N * 3);
    const cjs = new Int32Array(N); cb = new Float32Array(N); dly = new Float32Array(N); colC = new Float32Array(N); rel = new Float32Array(N);
    const top = VIEW_H * 0.5, colW = 38 * sc, colBot = new Map();
    for (let i = 0; i < N; i++) {
      const k = i * 5;
      hx[i] = tmp[k]; hy[i] = tmp[k + 1];
      rawC[i * 3] = tmp[k + 2]; rawC[i * 3 + 1] = tmp[k + 3]; rawC[i * 3 + 2] = tmp[k + 4];
      const r0 = Math.random(), r1 = Math.random(), r2 = Math.random();
      rnd[i * 3] = r0; rnd[i * 3 + 1] = r1; rnd[i * 3 + 2] = r2;
      // drips: neighbouring columns let go together
      const cj = Math.round(hx[i] / colW);
      colC[i] = (cj + (noise1(cj * 7.31) - 0.5) * 0.4) * colW;
      cjs[i] = cj; if (!colBot.has(cj) || hy[i] < colBot.get(cj)) colBot.set(cj, hy[i]);
      dly[i] = noise1(cj * 3.17) * 0.6 + noise1(hx[i] / (colW * 3) + 40) * 0.05;
      // pour: a stream from top centre, the middle of the logo first
      rel[i] = 0.05 + Math.abs(hx[i]) / (targetW * 0.5) * 0.95 + r2 * 0.16 + (top - hy[i]) / VIEW_H * 0.25;
      px[i] = hx[i] * 0.06 + (r1 - 0.5) * 0.12; py[i] = top + 0.3 + r0 * 0.25;
      vx[i] = 0; vy[i] = -6;
      pos[i * 3] = px[i]; pos[i * 3 + 1] = py[i]; pos[i * 3 + 2] = 1;
    }
    for (let i = 0; i < N; i++) cb[i] = colBot.get(cjs[i]);
    baseW = 0; const geo = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3); pa.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", pa);
    geo.setAttribute("aCol", new THREE.BufferAttribute(colA, 3));
    if (points) { pScene.remove(points); points.geometry.dispose(); }
    points = new THREE.Points(geo, pMat); points.frustumCulled = false; pScene.add(points);

    sWorld = stride * sc;
    recolour(); applyParams();
  }
  function settle() { for (let i = 0; i < N; i++) { px[i] = hx[i]; py[i] = hy[i]; vx[i] = vy[i] = 0; } simT = Math.max(simT, 3 * P.pourDuration); }

  /* ---- pointer ---- */
  const ptr = { x: 0, y: 0, lx: 0, ly: 0, vx: 0, vy: 0, act: 0, has: false, fresh: false };
  function setPointerNorm(nx, ny) {                                   // 0..1 across the canvas, y down
    ptr.x = (nx - 0.5) * worldW; ptr.y = (0.5 - ny) * VIEW_H;
    if (!ptr.has) { ptr.lx = ptr.x; ptr.ly = ptr.y; ptr.has = true; }
    ptr.fresh = true;
  }
  const onMove = e => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = (e.clientX - r.left) / r.width, ny = (e.clientY - r.top) / r.height;
    if (nx < -0.1 || nx > 1.1 || ny < -0.1 || ny > 1.1) { ptr.has = false; return; }
    setPointerNorm(nx, ny);
  };
  const onLeave = () => { ptr.has = false; };
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onMove, { passive: true });
  const onUp = e => { if (e.pointerType !== "mouse") onLeave(); };
  window.addEventListener("pointerup", onUp, { passive: true });
  window.addEventListener("pointercancel", onLeave, { passive: true });
  document.addEventListener("pointerleave", onLeave);

  /* ---- simulation ---- */
  let simT = 0, scrollP = 0, melt = 0;
  function step(dt) {
    simT += dt;
    melt += (smooth(0.04, 0.92, scrollP) - melt) * Math.min(1, dt * 9);
    // pointer velocity (world units / s), smoothed; influence fades when it rests
    if (ptr.has) {
      const ivx = (ptr.x - ptr.lx) / dt, ivy = (ptr.y - ptr.ly) / dt;
      ptr.vx += (ivx - ptr.vx) * 0.45; ptr.vy += (ivy - ptr.vy) * 0.45;
      ptr.lx = ptr.x; ptr.ly = ptr.y;
      ptr.act += ((ptr.fresh ? 1 : 0.35) - ptr.act) * 0.2;
    } else { ptr.vx *= 0.8; ptr.vy *= 0.8; ptr.act *= 0.85; }
    ptr.fresh = false;
    const sp = Math.min(Math.hypot(ptr.vx, ptr.vy), 14), act = ptr.act;
    const pvx = sp > 0 ? ptr.vx * Math.min(1, 14 / Math.max(sp, 1e-5)) : 0, pvy = sp > 0 ? ptr.vy * Math.min(1, 14 / Math.max(sp, 1e-5)) : 0;
    const R = pointerR * (1 + sp * 0.03), R2 = R * R, useP = act > 0.01;
    const mx = ptr.x, my = ptr.y, t = simT, K = VIEW_H * 2.3, m = melt;
    const breathe = 1 + Math.sin(t * 0.8) * P.breathing;
    const dragRate = Math.min(1, 16 * dt), yC = yMid;
    // idle life: a slow swell travelling diagonally through the shapes, a second cross swell, blobs fattening
    // and thinning as it passes, and a tiny per-particle drift
    const uA = P.undulationAmp * sc, uK = 1 / Math.max(1e-4, P.undulationScale * sc), uW = 0.9 * P.undulationSpeed * t;
    const wob = P.idleWobble * sc, sizeW = P.sizeWobble, pd = P.pourDuration / 2.4;
    const stiff = P.stiffness, dampP = P.damping, pForce = P.pointerForce, pDrag = P.pointerDrag, mSpeed = P.meltSpeed;
    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const rl = rel[i] * pd;
      if (t < rl) { pos[i3] = px[i]; pos[i3 + 1] = py[i]; continue; }
      const r0 = rnd[i3], r1 = rnd[i3 + 1];
      // where this bit of liquid wants to be: its place in the logo, riding the swell
      const ph = (hx[i] * 0.86 + hy[i] * 0.5) * uK - uW, ph2 = (hx[i] * -0.42 + hy[i] * 0.91) * uK * 1.7 + uW * 0.63;
      const w1 = Math.sin(ph), w2 = Math.sin(ph2);
      const ph3 = (hx[i] * 1.3 - hy[i] * 0.9) * uK * 2.9;            // small local wobble, still coherent so the surface stays smooth
      let tx = hx[i] * breathe + (w1 * 0.5 + w2 * 0.45) * uA + Math.sin(t * 0.7 + ph3) * wob;
      let ty = (hy[i] - yC) * breathe + yC + (w1 * 0.86 - w2 * 0.2) * uA + Math.cos(t * 0.83 + ph3 * 1.3) * wob;
      let k = stiff * (0.5 + r0 * r0), damp = dampP * (0.75 + r1 * 0.45), swell = (Math.cos(ph) * 0.65 + w2 * 0.35) * sizeW;
      if (t < rl + 1.0) { k = 42; damp = 7.5; }                       // the pour travels as one coherent stream
      if (m > 0.001) {                                               // scroll: melt, gather into drips, run off the bottom
        const gI = m * mSpeed - dly[i];
        if (gI > 0) {
          const D = gI * gI * K, r4 = r0 * r0 * r0 * r0;
          const gather = smooth(0, 0.7, D);                          // the letter slumps into a rounded drip...
          const hrel = Math.min(1, (hy[i] - cb[i]) / colH);
          tx += (colC[i] - tx) * gather * 0.62 + Math.sin(D * 1.3 + colC[i] * 9) * 0.05 * Math.min(D, 1);
          ty += (cb[i] - ty) * gather * 0.25;
          ty -= D * (1 - 0.5 * hrel * Math.sqrt(hrel) - 0.3 * r4);   // ...its foot leads, the rest strings out behind
          swell += gather * 0.9;
        }
        ty -= m * 0.06;                                              // sag before it lets go
      }
      let ax = (tx - px[i]) * k - vx[i] * damp, ay = (ty - py[i]) * k - vy[i] * damp;
      let vxi = vx[i] + ax * dt, vyi = vy[i] + ay * dt;
      if (useP) {
        const dx = px[i] - mx, dy = py[i] - my, d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          let f = 1 - d2 / R2; f *= f * act;
          const inv = 1 / Math.sqrt(d2 + 1e-4);
          const push = f * pForce * (1 + sp * 0.245) * dt;           // part around the pointer
          vxi += dx * inv * push; vyi += dy * inv * push;
          const dr = f * dragRate * (0.6 + r0 * 0.4);              // and get dragged along with it
          vxi += (pvx * pDrag - vxi) * dr; vyi += (pvy * pDrag - vyi) * dr;
        }
      }
      vx[i] = vxi; vy[i] = vyi;
      px[i] += vxi * dt; py[i] += vyi * dt;
      pos[i3] = px[i]; pos[i3 + 1] = py[i];
      // liquid that is out of place or moving fast spreads into fatter, softer blobs so it stays fused
      const ex = tx - px[i], ey = ty - py[i];
      const z = Math.max(0.5, 1 + Math.min(1.25, swell + Math.sqrt(ex * ex + ey * ey) * swellK + Math.sqrt(vxi * vxi + vyi * vyi) * 0.07));
      pos[i3 + 2] += (z - pos[i3 + 2]) * 0.35;
    }
    if (points) points.geometry.attributes.position.needsUpdate = true;
  }
  function advance(seconds) {
    let left = Math.max(0, seconds);
    while (left > 1e-6) { const dt = Math.min(1 / 60, left); step(dt); left -= dt; }
  }

  /* ---- render ---- */
  function blur(src, dst, dx, dy) {
    quad.material = bMat; bU.tMap.value = src.texture; bU.uDir.value.set(dx, dy);
    renderer.setRenderTarget(dst); renderer.render(qScene, cam);
  }
  function render() {
    pU.uPx.value = basePx; pU.uW.value = baseW * (1 + 0.3 * melt);
    renderer.setRenderTarget(rtA); renderer.clear(); renderer.render(pScene, cam);
    blur(rtA, rtT, fineStep / bufW, 0); blur(rtT, rtA, 0, fineStep / bufH);
    blur(rtA, rtB1, wideStep / bufW, 0); blur(rtB1, rtB, 0, wideStep / bufH);
    cU.uTime.value = simT;
    quad.material = cMat;
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(qScene, cam);
  }

  /* ---- loop ---- */
  let raf = 0, last = 0, visible = true, disposed = false;
  function frame(now) {
    raf = visible && !disposed ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    if (autoplay) { const n = dt > 0.024 ? 2 : 1; for (let i = 0; i < n; i++) step(dt / n); }
    render();
  }
  function start() { if (!raf && !disposed) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  const io = new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) start(); }, { rootMargin: "80px" });
  io.observe(canvas);

  build();
  start();

  let rt = 0;
  function resize() {
    clearTimeout(rt);
    rt = setTimeout(() => {
      const box = canvas.parentElement || canvas;
      // ignore the small height changes of mobile browser chrome
      if (box.clientWidth !== W || Math.abs(box.clientHeight - H) > 120) { const poured = simT > P.pourDuration; build(); if (poured) settle(); }
    }, 180);
  }

  return {
    setScroll(p) { scrollP = clamp(+p || 0); },
    resize,
    dispose() {
      disposed = true; cancelAnimationFrame(raf); clearTimeout(rt); io.disconnect();
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerdown", onMove);
      window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onLeave); document.removeEventListener("pointerleave", onLeave);
      [rtA, rtT, rtB, rtB1].forEach(r => r.dispose());
      if (points) points.geometry.dispose();
      pMat.dispose(); bMat.dispose(); cMat.dispose(); quad.geometry.dispose(); renderer.dispose();
    },
    // tuning: `params` is live (read it; write through setParams so dependent state is refreshed)
    params: P,
    getParams() { return Object.assign({}, P); },
    setParams(obj) {
      const next = cleanParams(obj); let rebuild = false, recol = false;
      for (const k of Object.keys(next)) {
        if (P[k] === next[k]) continue;
        P[k] = next[k];
        if (REBUILD_KEYS.has(k)) rebuild = true; else if (RECOLOUR_KEYS.has(k)) recol = true;
      }
      if (rebuild) { const poured = simT > P.pourDuration; build(); if (poured) settle(); }
      else { if (recol) recolour(); applyParams(); }
      return this;
    },
    // extras for the lab page: drive simulated time and a simulated pointer
    advance, render,
    pointer(nx, ny) { if (nx == null) ptr.has = false; else setPointerNorm(nx, ny); },
  };
}
