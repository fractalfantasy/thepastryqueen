// liquid.js — reusable "drip liquid" engine (icing, dulce de leche ...).
//
// Technique after Lucas Bebber's RainEffect: every frame a set of drops is stamped into a 2D
// canvas with pre-baked sprites (R = y normal, G = x normal, B = thickness, A = soft blob).
// A fragment shader thresholds the accumulated alpha, so neighbouring drops fuse like metaballs
// with crisp edges, and refracts the real image behind through the drop normals. Here the drops
// are arranged as a thick sheet that comes down from the top with heavy drips hanging off it.
//
//   const liq = createDripLiquid(canvas, { tint: DULCE_DE_LECHE, a: "img/a.jpg", b: "img/b.jpg" });
//   liq.resize(cssWidth, cssHeight);
//   liq.setProgress(p);            // 0 = no liquid ... 1 = sheet and its trailing edge have left
//   liq.render(timeSeconds);       // call from your own rAF loop; it keeps moving while p is held
//   liq.dispose();
//
// Background A is seen below/ahead of the liquid, B above/behind its trailing edge.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

export const PINK_ICING = {
  thin: [0.975, 0.78, 0.87], deep: [0.85, 0.39, 0.58],
  opacityThin: 0.20, opacityDeep: 0.90,   // how much of the tint covers the refracted image
  refraction: 0.085,                      // max refraction offset, in screen heights
  highlight: 0.78, rim: 0.30, shadow: 0.30, chroma: 0.05, glow: 0.16,
  flow: 0.5, bubbles: 0,                  // fine flow lines in the surface, trapped bubbles
};
export const DULCE_DE_LECHE = {
  thin: [0.95, 0.70, 0.32], deep: [0.56, 0.27, 0.06],
  opacityThin: 0.24, opacityDeep: 0.90,
  refraction: 0.085,
  highlight: 0.95, rim: 0.40, shadow: 0.38, chroma: 0.04, glow: 0.28,
  flow: 1.0, bubbles: 1,
};

// Every look / behaviour number of the engine. [default, min, max, step, folder, needsLayout]
// Colours are "#rrggbb" strings. A tint preset (above) overrides the matching defaults.
export const PARAM_META = {
  thin: ["#f9c7de", 0, 0, 0, "Colour"], deep: ["#d96394", 0, 0, 0, "Colour"],
  opacityThin: [0.2, 0, 1, 0.01, "Colour"], opacityDeep: [0.9, 0, 1, 0.01, "Colour"],
  refraction: [0.085, 0, 0.3, 0.001, "Optics"], chroma: [0.05, 0, 0.4, 0.005, "Optics"],
  threshold: [0.5, 0.2, 0.8, 0.005, "Optics"], edgeSoftness: [1, 0.2, 8, 0.05, "Optics"], meniscus: [0.45, 0, 1, 0.01, "Optics"],
  highlight: [0.8, 0, 2, 0.01, "Light"], highlightSize: [1, 0.2, 3, 0.01, "Light"], streakLength: [1, 0.2, 3, 0.01, "Light"], glint: [1, 0, 4, 0.01, "Light"],
  shadow: [0.3, 0, 1, 0.01, "Light"], glow: [0.2, 0, 1, 0.01, "Light"], rim: [0.3, 0, 1, 0.01, "Light"],
  sheetThickness: [0.6, 0.1, 1, 0.01, "Sheet"], sheetLength: [0.85, 0.2, 2, 0.01, "Sheet"], flow: [0.8, 0, 3, 0.01, "Sheet"], flowScale: [1, 0.2, 4, 0.01, "Sheet"],
  bubbles: [0, 0, 3, 0.01, "Sheet"], lip: [1, 0.3, 3, 0.01, "Sheet"], edgeWave: [1, 0, 3, 0.01, "Sheet"],
  dripCount: [1, 0.2, 3, 0.01, "Drips", 1], dripWidthMin: [5.5, 1, 30, 0.1, "Drips", 1], dripWidthMax: [25.5, 2, 60, 0.1, "Drips", 1],
  dripLength: [1, 0, 3, 0.01, "Drips", 1], dripSpeed: [1, 0, 4, 0.01, "Drips"], release: [1, 0, 1, 0.01, "Drips"], dropSize: [1, 0.2, 3, 0.01, "Drips"],
  streamCount: [1, 0, 3, 0.01, "Streams", 1], streamWidth: [1, 0.3, 4, 0.01, "Streams", 1], streamLength: [1, 0, 3, 0.01, "Streams", 1], streamWander: [1, 0, 4, 0.01, "Streams"],
  beadDensity: [1, 0, 3, 0.01, "Beads", 1], beadSize: [1, 0.3, 3, 0.01, "Beads", 1], microDensity: [1, 0, 3, 0.01, "Beads", 1],
  trailLength: [1, 0, 3, 0.01, "Trails"], trailDry: [3.6, 0.5, 12, 0.1, "Trails"],
  pointerRadius: [1, 0.2, 4, 0.01, "Pointer"], pointerForce: [1, 0, 4, 0.01, "Pointer"],
  frontSpeed: [1, 0.2, 3, 0.01, "Motion"], frontEase: [0, 0, 1, 0.01, "Motion"], timeScale: [1, 0, 4, 0.01, "Motion"],
};
export const DEFAULT_PARAMS = Object.freeze(Object.fromEntries(Object.entries(PARAM_META).map(([k, m]) => [k, m[0]])));
const toHex = (c) => "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
// a tint preset ({thin:[r,g,b], opacityThin, ...}) as params
export function tintParams(t = {}) {
  const o = {};
  for (const k of Object.keys(t)) {
    if (!(k in PARAM_META)) continue;
    o[k] = Array.isArray(t[k]) ? toHex(t[k]) : t[k];
  }
  return o;
}
function cleanParams(obj) {
  const o = {};
  if (!obj || typeof obj !== "object") return o;
  for (const [k, m] of Object.entries(PARAM_META)) {
    const v = obj[k];
    if (typeof m[0] === "string") { if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) o[k] = v.toLowerCase(); else if (Array.isArray(v) && v.length === 3) o[k] = toHex(v); }
    else if (typeof v === "number" && isFinite(v)) o[k] = Math.min(m[2], Math.max(m[1], v));
  }
  return o;
}

const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const VIS = Math.SQRT1_2;   // visible radius of a sprite as a fraction of its half size (alpha = 0.5)
const LEVELS = 12;

function bakeSprites() {
  // lens normal + thickness sprites, one per thickness level
  const Z = 64, out = [];
  for (let l = 0; l < LEVELS; l++) {
    const c = document.createElement("canvas");
    c.width = c.height = Z;
    const g = c.getContext("2d");
    const im = g.createImageData(Z, Z), d = im.data;
    const B = Math.round((255 * l) / (LEVELS - 1));
    for (let y = 0; y < Z; y++) for (let x = 0; x < Z; x++) {
      const nx = ((x + 0.5) / Z) * 2 - 1, ny = ((y + 0.5) / Z) * 2 - 1;
      const r = Math.hypot(nx, ny), o = (y * Z + x) * 4;
      const m = Math.pow(Math.min(1, r / VIS), 1.7) / Math.max(r, 1e-4);
      d[o] = 127.5 + 127.5 * clamp(ny * m, -1, 1);      // R: y normal (down)
      d[o + 1] = 127.5 + 127.5 * clamp(nx * m, -1, 1);  // G: x normal
      d[o + 2] = B;
      d[o + 3] = 255 * clamp(1 - r * r, 0, 1);
    }
    g.putImageData(im, 0, 0);
    out.push(c);
  }
  return out;
}
function bakeBars(horizontal) {
  // round stamps whose normal only leans sideways: strung along a path they make a smooth
  // rivulet (a cylinder) with no ridges along its length. horizontal = the same turned 90
  // degrees, for the rolled lip along the edge of the sheet.
  const Z = 64, out = [];
  for (let l = 0; l < LEVELS; l++) {
    const c = document.createElement("canvas");
    c.width = c.height = Z;
    const g = c.getContext("2d");
    const im = g.createImageData(Z, Z), d = im.data;
    const B = Math.round((255 * l) / (LEVELS - 1));
    for (let y = 0; y < Z; y++) for (let x = 0; x < Z; x++) {
      const nx = ((x + 0.5) / Z) * 2 - 1, ny = ((y + 0.5) / Z) * 2 - 1, o = (y * Z + x) * 4;
      const across = horizontal ? ny : nx, along = horizontal ? nx : ny;
      const half = VIS;   // constant: the normal must not change along the path, or highlights scallop
      const v = 127.5 + 127.5 * Math.sign(across) * Math.pow(Math.min(1, Math.abs(across) / half), 1.7);
      d[o] = horizontal ? v : 127.5;
      d[o + 1] = horizontal ? 127.5 : v;
      d[o + 2] = B;
      d[o + 3] = 255 * clamp(1 - nx * nx - ny * ny, 0, 1);
    }
    g.putImageData(im, 0, 0);
    out.push(c);
  }
  return out;
}

function bakeLip() {
  // the rolled lip of the sheet: the lower half is a rounded edge facing down, the upper half
  // only a long soft ramp of extra thickness, so it melts into the sheet above it
  const Z = 64, out = [];
  for (let l = 0; l < LEVELS; l++) {
    const c = document.createElement("canvas");
    c.width = c.height = Z;
    const g = c.getContext("2d");
    const im = g.createImageData(Z, Z), d = im.data;
    const B = Math.round((255 * l) / (LEVELS - 1));
    for (let y = 0; y < Z; y++) for (let x = 0; x < Z; x++) {
      const nx = ((x + 0.5) / Z) * 2 - 1, ny = ((y + 0.5) / Z) * 2 - 1, o = (y * Z + x) * 4;
      const half = Math.sqrt(Math.max(VIS * VIS - nx * nx, 0.02));
      const k = Math.pow(Math.min(1, Math.abs(ny) / half), 1.7);
      d[o] = 127.5 + 127.5 * (ny > 0 ? k : -0.2 * Math.sin(Math.min(1, -ny) * Math.PI));
      d[o + 1] = 127.5;
      d[o + 2] = B;
      d[o + 3] = 255 * (ny > 0 ? clamp(1 - nx * nx - ny * ny, 0, 1) : clamp(1 - nx * nx, 0, 1) * Math.pow(1 + ny, 1.6));
    }
    g.putImageData(im, 0, 0);
    out.push(c);
  }
  return out;
}

const VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uWater, uA, uB;
uniform vec2 uCoverA, uCoverB, uPar;
uniform float uAspect, uEdge, uTrail, uTime;
uniform vec3 uThin, uDeep;
uniform float uOpThin, uOpDeep, uRefr, uHi, uRim, uShadow, uChroma, uGlow, uFlow, uBubbles;
uniform float uThr, uSoft, uMen, uHiSize, uHiLen, uGlint, uSheet, uFlowScale;

vec3 scene(vec2 uv, float m){
  vec3 a = texture2D(uA, (uv - 0.5)*uCoverA + 0.5 + uPar*0.004).rgb;
  vec3 b = texture2D(uB, (uv - 0.5)*uCoverB + 0.5 + uPar*0.004).rgb;
  return mix(a, b, m);
}
float cov(float a){ float fw = max(fwidth(a)*0.8*uSoft, 0.003); return smoothstep(uThr - fw, uThr + fw, a); }
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.0 - 15.0) + 10.0);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
// surface relief of the sheet: streaks stretched along the flow, sliding down, plus slow ripples
float flowH(vec2 q){
  q.x += 0.013*sin(q.y*7.0 + q.x*3.0) + 0.006*sin(q.y*17.0 + q.x*5.0 + 1.7);   // the streaks meander
  return vn(vec2(q.x*30.0, q.y*2.4 - uTime*0.035))*0.50
       + vn(vec2(q.x*78.0 + 7.3, q.y*5.5 - uTime*0.060))*0.16
       + vn(vec2(q.x*5.5 - 2.1, q.y*3.4 - uTime*0.022))*0.80;
}

void main(){
  vec4 w = texture2D(uWater, vUv);
  float yd = 1.0 - vUv.y;                                   // 0 top .. 1 bottom
  float mid = 0.5*(uEdge + uTrail);
  float mBare = 1.0 - smoothstep(mid - 0.01, mid + 0.01, yd);
  vec3 bg = scene(vUv, mBare);

  // soft offset shadow of the liquid on what is behind it, and a tight contact shadow at its edge
  float sa = texture2D(uWater, vUv + vec2(-0.0045/uAspect, 0.0085)).a;
  bg *= mix(vec3(1.0), vec3(0.62, 0.50, 0.55), uShadow*1.5*smoothstep(0.26, 0.60, sa));
  float sc = texture2D(uWater, vUv + vec2(-0.0012/uAspect, 0.0026)).a;
  bg *= mix(vec3(1.0), vec3(0.58, 0.44, 0.48), uShadow*0.75*smoothstep(0.30, 0.62, sc));

  float a = cov(w.a);
  vec3 col = bg;
  if (a > 0.0){
    vec2 n = (w.gr - 0.5)*2.0;                               // x from G, y (down) from R
    float d = w.b;
    // the flat sheet (thickness 0.6) carries the flow relief in full, drips and lip only a little
    float body = max(1.0 - smoothstep(0.03, 0.10, abs(d - 0.6)), 0.20*smoothstep(0.3, 0.55, d));
    float sheet = 1.0 - smoothstep(0.03, 0.10, abs(w.b - 0.6));
    vec2 q = vec2(vUv.x*uAspect, yd - uEdge)*uFlowScale;
    float ring = 0.0, bub = 0.0; vec2 nf = vec2(0.0);
    if (body > 0.0){
      float e = 0.0035;
      float h0 = flowH(q), hx = flowH(q + vec2(e, 0.0)), hy = flowH(q + vec2(0.0, e));
      nf = vec2(hx - h0, hy - h0)/e * 0.011 * uFlow * body;
      d += (h0 - 0.72) * 0.36 * uFlow * body + (uSheet - 0.6)*sheet;
      if (uBubbles > 0.0 && d > 0.36){
        vec2 g = vec2(q.x, q.y - uTime*0.0035)/0.042;
        vec2 id = floor(g), f = fract(g);
        if (h21(id + 3.7) < 0.30*uBubbles){
          vec2 c = 0.25 + 0.5*vec2(h21(id + 1.3), h21(id + 9.1));
          float r = 0.05 + 0.13*h21(id + 5.5);
          vec2 dv = (f - c)/r; float dd = length(dv);
          if (dd < 1.0){ bub = 1.0; ring = smoothstep(0.55, 1.0, dd); n = dv*dd*0.9; nf = vec2(0.0); d *= 0.6; }
        }
      }
    }
    float inn = clamp((w.a - uThr)/max(fwidth(w.a)*4.5, 0.012), 0.0, 1.0);   // thin meniscus at every edge
    d = clamp(d*mix(uMen, 1.0, inn), 0.0, 1.0);
    float mL = 1.0 - smoothstep(uTrail + 0.04, uEdge - 0.04, yd);
    vec2 off = vec2((n.x + nf.x*0.5)/uAspect, -(n.y + nf.y*0.5)) * uRefr * (0.45 + 0.55*d);
    n += nf;
    vec2 ruv = vUv - off + uPar*0.012;                       // a lens: the image inside is flipped
    vec3 rc;
    rc.r = scene(ruv, mL).r;
    rc.g = scene(ruv + off*uChroma, mL).g;
    rc.b = scene(ruv + off*uChroma*2.0, mL).b;
    vec3 tint = mix(uThin, uDeep, smoothstep(0.05, 0.95, d));
    float op = mix(uOpThin, uOpDeep, smoothstep(0.0, 1.0, d));
    vec3 liq = mix(rc * mix(vec3(1.0), tint, 0.55) * 1.08, tint, op);

    vec3 N = normalize(vec3(n*1.25, 1.0));
    vec3 L = normalize(vec3(-0.52 + uPar.x*0.25, -0.62 - uPar.y*0.2, 0.60));
    vec3 Hv = normalize(L + vec3(0.0, 0.0, 1.0));
    float nh = max(dot(N, Hv), 0.0);
    liq *= 0.84 + 0.22*clamp(dot(N, L)*0.5 + 0.5, 0.0, 1.0);                 // body shading
    liq += tint * uGlow * pow(clamp(dot(N.xy, -L.xy), 0.0, 1.0), 1.6);      // light gathered on the far side
    // a tall softbox up and to the left: a long streak down each drip, a small pane on each bead
    vec2 sn = n + uPar*vec2(0.06, 0.05);
    float box = (1.0 - 0.9*sheet) * smoothstep(0.25*uHiSize, 0.07*uHiSize, abs(sn.x + 0.40)) * smoothstep(0.47*uHiLen, 0.30*uHiLen, abs(sn.y + 0.30));
    float strip = smoothstep(0.50, 0.22, abs(sn.x + 0.10)) * smoothstep(0.17, 0.02, abs(sn.y + 0.27)) * (1.0 - body);   // on the rolled lip
    float hi = 0.80*box*(0.75 + 0.25*smoothstep(-0.7, 0.1, sn.y)) + 0.22*strip + 0.40*uGlint*pow(nh, 140.0) + 0.10*pow(nh, 22.0) + 0.16*sheet*pow(nh, 34.0);
    liq = mix(liq, vec3(1.0), clamp(uHi*hi, 0.0, 1.0));
    float inner = clamp((w.a - uThr)/0.20, 0.0, 1.0);
    liq *= 1.0 - uRim*(1.0 - inner)*(0.6 + 0.4*clamp(dot(N.xy, -L.xy) + 0.3, 0.0, 1.0));  // fine dark edge
    liq *= 1.0 - 0.30*ring*bub;
    col = mix(bg, liq, a);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export function createDripLiquid(canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
  const cam = new THREE.Camera(), scene = new THREE.Scene();
  const sprites = bakeSprites(), bars = bakeBars(false), lips = bakeLip();
  const wc = document.createElement("canvas");
  const ctx = wc.getContext("2d");
  const water = new THREE.CanvasTexture(wc);
  water.generateMipmaps = false;
  water.minFilter = water.magFilter = THREE.LinearFilter;
  water.premultiplyAlpha = false;

  const blank = (rgb) => {
    const t = new THREE.DataTexture(new Uint8Array([rgb[0], rgb[1], rgb[2], 255]), 1, 1);
    t.needsUpdate = true; return t;
  };
  const fallback = blank(opts.fallbackColor || [244, 213, 228]);
  const uniforms = {
    uWater: { value: water }, uA: { value: fallback }, uB: { value: fallback },
    uCoverA: { value: new THREE.Vector2(1, 1) }, uCoverB: { value: new THREE.Vector2(1, 1) }, uPar: { value: new THREE.Vector2() },
    uAspect: { value: 1 }, uEdge: { value: 0 }, uTrail: { value: -1 }, uTime: { value: 0 }, uFlow: { value: 0 }, uBubbles: { value: 0 },
    uThin: { value: new THREE.Vector3() }, uDeep: { value: new THREE.Vector3() },
    uOpThin: { value: 0 }, uOpDeep: { value: 0 }, uRefr: { value: 0 }, uHi: { value: 0 }, uRim: { value: 0 },
    uShadow: { value: 0 }, uChroma: { value: 0 }, uGlow: { value: 0 },
    uThr: { value: 0.5 }, uSoft: { value: 1 }, uMen: { value: 0.45 }, uHiSize: { value: 1 }, uHiLen: { value: 1 }, uGlint: { value: 1 }, uSheet: { value: 0.6 }, uFlowScale: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, toneMapped: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);

  let cssW = 1, cssH = 1, W = 2, H = 2, u = 1, progress = 0, lastT = null, dead = false;
  const seed = opts.seed != null ? opts.seed : 7;
  const calm = opts.calmCentre ? 1 : 0;            // shorter drips in the middle (room for a headline)
  const bgs = [null, null], owned = [null, null];
  let drips = [], streams = [], beads = [], micro = [];
  const pdrops = [];
  const ptr = { x: 0.5, y: 0.5, on: false, lx: 0.5, ly: 0.5, acc: 0 };

  // live parameters: engine defaults, then the tint preset, then opts.params
  const P = Object.assign({}, DEFAULT_PARAMS, tintParams({ ...PINK_ICING, ...(opts.tint || {}) }),
    opts.sheetLength != null ? { sheetLength: opts.sheetLength } : null, cleanParams(opts.params));
  const P0 = Object.assign({}, P);
  let ready = false;
  function applyParams() {
    const U = uniforms;
    U.uThin.value.fromArray(fromHex(P.thin)); U.uDeep.value.fromArray(fromHex(P.deep));
    U.uOpThin.value = P.opacityThin; U.uOpDeep.value = P.opacityDeep;
    U.uRefr.value = P.refraction; U.uHi.value = P.highlight; U.uRim.value = P.rim;
    U.uShadow.value = P.shadow; U.uChroma.value = P.chroma; U.uGlow.value = P.glow;
    U.uFlow.value = P.flow; U.uBubbles.value = P.bubbles;
    U.uThr.value = P.threshold; U.uSoft.value = P.edgeSoftness; U.uMen.value = P.meniscus;
    U.uHiSize.value = P.highlightSize; U.uHiLen.value = P.streakLength; U.uGlint.value = P.glint;
    U.uSheet.value = P.sheetThickness; U.uFlowScale.value = P.flowScale;
  }
  function setParams(obj) {
    const ok = cleanParams(obj);
    let relayout = false;
    for (const k of Object.keys(ok)) { if (P[k] !== ok[k] && PARAM_META[k][5]) relayout = true; P[k] = ok[k]; }
    applyParams();
    if (relayout && ready) layout();   // only the drip / stream / bead layout needs rebuilding
  }
  function setTint(t = {}) { setParams(tintParams(t)); }

  function cover(i) {
    const t = bgs[i], img = t && t.image;
    const tw = img && (img.videoWidth || img.naturalWidth || img.width), th = img && (img.videoHeight || img.naturalHeight || img.height);
    const v = uniforms[i ? "uCoverB" : "uCoverA"].value;
    if (!tw || !th || tw < 2) { v.set(1, 1); return; }
    const ca = cssW / cssH, ta = tw / th;
    if (ca > ta) v.set(1, ta / ca); else v.set(ca / ta, 1);
  }
  function setBg(i, src) {
    if (owned[i]) { owned[i].dispose(); owned[i] = null; }
    let t = null;
    if (typeof src === "string") {
      t = new THREE.TextureLoader().load(src, () => { if (!dead) cover(i); });
      owned[i] = t;
    } else if (src && src.isTexture) t = src;
    else if (src) { t = new THREE.CanvasTexture(src); owned[i] = t; }   // canvas / image / video element
    if (t) {
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
      t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    }
    bgs[i] = t;
    uniforms[i ? "uB" : "uA"].value = t || fallback;
    cover(i);
  }
  function setBackgrounds(a, b) { setBg(0, a); setBg(1, b === undefined ? a : b); }

  function layout() {
    // everything below is a pure function of (seed, size), so a given p and t always look the same
    u = Math.max(Math.sqrt((W * H) / (1280 * 800)), W / 620);
    const narrow = cssW < 700;
    const K = clamp(Math.round((W / (82 * u)) * P.dripCount), 1, 44);
    drips = [];
    for (let k = 0; k < K; k++) {
      const h1 = hash(seed + k * 3.1), h2 = hash(seed + k * 7.7 + 1), h3 = hash(seed + k * 12.3 + 2), h4 = hash(seed + k * 5.9 + 3);
      const fx = (k + 0.5 + (h1 - 0.5) * 0.8) / K;
      const side = Math.abs(fx - 0.5) * 2;
      const sideK = calm ? 0.10 + 0.90 * Math.pow(side, 1.3) : 0.55 + 0.45 * h4;
      const fat = h2 * h2 * (calm ? 0.35 + 0.65 * side : 1);                                   // many thin quick ones, a few fat slow ones
      drips.push({
        x: fx * W, r: (P.dripWidthMin + fat * Math.max(0, P.dripWidthMax - P.dripWidthMin)) * u * (narrow ? 1.45 : 1), len: (0.13 + h3 * 0.42) * sideK * H * (0.7 + 0.3 * fat) * P.dripLength,
        period: 4.5 + fat * 8 + h4 * 3, ph: hash(seed + k * 9.4 + 4), wob: (hash(seed + k * 2.2 + 5) - 0.5) * 2, k,
      });
    }
    // thin streams and teats between the drips
    streams = [];
    const nS = Math.round(clamp(Math.round(W / (27 * u)), 8, narrow ? 12 : 46) * P.streamCount);
    for (let i = 0; i < nS; i++) {
      const h1 = hash(seed + i * 2.9 + 20), h2 = hash(seed + i * 6.1 + 21), h3 = hash(seed + i * 9.7 + 22);
      const x = ((i + 0.5 + (h1 - 0.5) * 0.9) / nS) * W;
      const side = Math.abs(x / W - 0.5) * 2;
      const sideK = calm ? 0.3 + 0.7 * Math.pow(side, 1.3) : 1;
      let tx = 0, cap = 1e9;
      for (const d of drips) {                               // some lean over and feed the drip next door
        const dx = d.x - x;
        if (Math.abs(dx) < 46 * u && Math.abs(dx) > d.r * 0.6 && h3 < 0.6) { tx = dx; cap = d.len * 0.45; }
      }
      streams.push({
        x, r: (1.5 + h2 * h2 * 3.0) * u * P.streamWidth, len: Math.min(cap, ((0.02 + h3 * h3 * h3 * (narrow ? 0.2 : 0.34)) * H * sideK + 8 * u) * P.streamLength),
        period: 5 + hash(seed + i * 4.4 + 23) * 9, ph: hash(seed + i * 7.3 + 24), a: hash(seed + i * 1.7 + 25), b: hash(seed + i * 8.9 + 26), tx, i,
      });
    }
    beads = [];
    const nB = Math.round(clamp(Math.round((W * H) / (66 * 66 * u * u)), 50, narrow ? 260 : 460) * P.beadDensity);
    for (let i = 0; i < nB; i++) {
      const hr = hash(seed + i * 1.37 + 80);
      beads.push({ x: hash(seed + i * 2.71 + 81) * W, y: hash(seed + i * 5.13 + 82) * H, r: (2.0 + hr * hr * 6.5) * u * P.beadSize, h: hash(seed + i * 3.3 + 83), reach: 0.46 });
    }
    micro = [];
    const nM = Math.round(clamp(Math.round((W * H) / (26 * 26 * u * u)), 200, narrow ? 520 : 1500) * P.microDensity);
    for (let i = 0; i < nM; i++) {
      const hr = hash(seed + i * 1.91 + 90);
      micro.push({ x: hash(seed + i * 3.17 + 91) * W, y: hash(seed + i * 4.41 + 92) * H, r: (0.75 + hr * hr * hr * 2.6) * u * P.beadSize, h: hash(seed + i * 2.3 + 93), reach: 0.10 + 0.22 * hash(seed + i * 6.7 + 94) });
    }
  }

  function resize(w, h) {
    cssW = Math.max(1, w); cssH = Math.max(1, h);
    const dpr = Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio || 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    const maxW = opts.maxWidth || (cssW < 700 ? 640 : 1152);
    const k = Math.min(1, maxW / (cssW * dpr), 1400 / (cssH * dpr)) * dpr;
    W = Math.max(2, Math.round(cssW * k)); H = Math.max(2, Math.round(cssH * k));
    wc.width = W; wc.height = H;
    water.dispose();   // size changed: let three allocate fresh storage
    uniforms.uAspect.value = cssW / cssH;
    cover(0); cover(1);
    layout();
  }

  const drop = (x, y, rx, ry, level) => {
    if (rx < 0.6) return;
    const sx = rx / VIS, sy = ry / VIS;
    ctx.drawImage(sprites[clamp(Math.round(level * (LEVELS - 1)), 0, LEVELS - 1)], x - sx, y - sy, sx * 2, sy * 2);
  };

  const lvl = (v) => clamp(Math.round(v * (LEVELS - 1)), 0, LEVELS - 1);
  // a rivulet from ya to yb: rf(f) = visible half width, xf(f) = centre line (f = 0..1 along it)
  const rivulet = (ya, yb, xf, rf, level) => {
    const img = bars[lvl(level)], L = Math.abs(yb - ya);
    if (L < 1) return;
    let f = 0, guard = 0;
    while (f <= 1 && guard++ < 600) {
      const r = rf(f), w = r / VIS;
      if (w > 0.8) ctx.drawImage(img, xf(f) - w, ya + (yb - ya) * f - w, w * 2, w * 2);
      f += Math.max(1.1 * u, r * 0.2) / L;
    }
  };
  const wander = (s, a, b) => u * P.streamWander * (5.5 * Math.sin(s / (41 * u) + a * 6.283) + 2.6 * Math.sin(s / (16 * u) + b * 6.283) + 1.1 * Math.sin(s / (6.5 * u) + a * 29));
  // a thin thread: wanders sideways, and from f0 on it has broken up into a chain of beads
  const stream = (x0, y0, dir, len, r, a, b, f0, tx, level, shrink) => {
    if (len < 2.5 * u || r < 0.5) return;
    const bar = bars[lvl(level)], dot = sprites[lvl(level * 0.8)];
    const w0 = wander(0, a, b), lam = Math.max(8 * u, r * 8.5);
    let s = 0, guard = 0;
    while (s <= len && guard++ < 240) {
      const f = s / len;
      const bk = smooth(f0, f0 + 0.22, f);
      const bph = (s / lam) * 6.283 + a * 40 + 1.9 * Math.sin(s / (lam * 2.7) + b * 9);   // uneven spacing
      const bead = Math.max(0, 1.6 * Math.sin(bph) - 0.5);
      const bi = Math.floor(bph / 6.283);
      const rr = r * (1.3 - 0.5 * f) * (1 - bk + bk * bead * shrink * (0.55 + 0.9 * hash(bi * 3.7 + a * 91)));
      const w = rr / VIS;
      if (w > 0.85) {
        const x = x0 + (wander(s, a, b) - w0) * Math.min(1, s / (18 * u)) + tx * smooth(0.05, 0.85, f) + bk * (hash(bi * 5.3 + b * 77) - 0.5) * r * 3.2;
        if (bk > 0.5) ctx.drawImage(dot, x - w, y0 + dir * s - w * 1.25, w * 2, w * 2.5);
        else ctx.drawImage(bar, x - w, y0 + dir * s - w, w * 2, w * 2);
      }
      s += Math.max(1.3 * u, r * 0.5);
    }
  };

  function draw(t, dt, pIn) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    let p = clamp(pIn * P.frontSpeed, 0, 1);
    p += (p * p * (3 - 2 * p) - p) * P.frontEase;
    const sheetLen = P.sheetLength;
    // base lines (px, y down): E = lower edge of the sheet, T = its trailing (upper) edge
    const E = H * (-0.07 + p * (1.07 + sheetLen + 0.32));
    const T = E - sheetLen * H;
    uniforms.uEdge.value = E / H; uniforms.uTrail.value = T / H;
    const emerge = smooth(-0.07 * H, 0.16 * H, E);
    const eAt = (x) => E + u * P.edgeWave * (17 * Math.sin(x / (205 * u) + t * 0.21 + 1.3) + 9 * Math.sin(x / (93 * u) - t * 0.17 + seed)
      + 4.2 * Math.sin(x / (29 * u) + t * 0.11 + seed * 3) + 2.4 * Math.sin(x / (11.5 * u) - t * 0.07 + seed * 5));
    const tAt = (x) => T + u * P.edgeWave * (22 * Math.sin(x / (170 * u) - t * 0.13 + 4.1) + 12 * Math.sin(x / (71 * u) + t * 0.19 + seed * 2)
      + 4 * Math.sin(x / (23 * u) + seed * 7));
    // the rolled lip is fatter where a heavy drip hangs from it
    const lipR = (x) => {
      let r = (12 + 3.5 * Math.sin(x / (120 * u) + seed) + 2.2 * Math.sin(x / (37 * u) + seed * 4)) * u;
      for (const d of drips) { const q = (x - d.x) / (1.7 * d.r); if (q > -2.6 && q < 2.6) r += 0.42 * d.r * Math.exp(-q * q) * d.live; }
      return r * P.lip;
    };
    const GROW = 0.60, PINCH = 0.70;
    const live = E > -80 * u && T < H + 80 * u;

    // where every drip is right now (the beads need to know what has wiped them)
    for (const d of drips) {
      const root = eAt(d.x);
      d.live = live && root > -0.7 * H && root < H + 40 * u ? 1 : 0;
      const cyc = (t * P.dripSpeed) / d.period + d.ph, c = cyc - Math.floor(cyc), n0 = Math.floor(cyc);
      const lenMax = d.len * emerge * (0.82 + 0.36 * hash(seed + d.k * 3.3 + n0 * 1.7));
      let lf, swell = 0, neck = 1;
      if (c < GROW) { const g = c / GROW; lf = 0.42 + 0.58 * (g + 0.045 * Math.sin(g * Math.PI * 7)); swell = 0.25 * g; }
      else if (c < PINCH) { const g = (c - GROW) / (PINCH - GROW); lf = 1 + 0.05 * g; swell = 0.25 + 0.3 * g; neck = 1 - 0.5 * g; }
      else { const g = (c - PINCH) / (1 - PINCH); lf = Math.max(0.34, 0.42 + 0.38 * Math.exp(-g * 6) * Math.cos(g * 8)); swell = 0.1 * (1 - g); }
      d.c = c; d.n0 = n0; d.lenMax = lenMax; d.cur = lenMax * lf; d.swell = swell; d.neck = neck;
      d.y0 = root + 0.15 * d.r; d.tipY = d.y0 + d.cur;
      d.wipe = d.tipY + d.r * 1.4; d.regrow = smooth(0, 0.4, c);
      d.falling = c >= PINCH && lenMax > 30 * u && hash(seed + d.k * 0.7 + n0 * 2.3) < P.release;
      if (d.falling) {
        d.tau = ((c - PINCH) * d.period) / Math.max(P.dripSpeed, 0.05);
        d.top = d.y0 + lenMax * 1.05;
        d.fy = d.top + H * (0.05 * d.tau + 0.085 * d.tau * d.tau) + 18 * u * Math.sin(d.tau * 3.1) * Math.exp(-d.tau);
        d.wipe = Math.max(d.wipe, d.fy);
        d.regrow = 1;
      }
    }

    // residue: beads and micro droplets on the glass ahead of the front, beside the drips and
    // behind the trailing edge. A drip wipes its own column; the beads grow back afterwards.
    const residue = (list, lv) => {
      for (const b of list) {
        const e = eAt(b.x), tr = tAt(b.x);
        let k = 0;
        if (b.y > e + 4 * u) {
          k = 1 - smooth(0.03 * H, b.reach * H, b.y - e);
          let wiped = 1;
          for (const d of drips) {
            if (!d.live) continue;
            const dx = Math.abs(b.x - d.x);
            if (dx > d.r * 1.5 + 60 * u) continue;
            if (b.y < d.tipY + 26 * u) k = Math.max(k, 0.9 * (1 - smooth(d.r * 1.3, d.r * 1.3 + 52 * u, dx)));   // spatter beside a drip
            if (dx < d.r * 1.25 + b.r) wiped = Math.min(wiped, b.y < d.wipe ? 0 : d.regrow);
          }
          k *= wiped * emerge * (calm ? 0.35 + 0.65 * Math.abs(b.x / W - 0.5) * 2 : 1);
        } else if (b.y < tr - 4 * u) k = 1 - smooth(0.06 * H, (b.reach + 0.3) * H, tr - b.y);
        if (k > 0.3) drop(b.x, b.y, b.r * k, b.r * k * 1.22, lv + 0.2 * b.h);
      }
    };
    residue(beads, 0.14);
    residue(micro, 0.10);

    if (live) {
      // the sheet body: flat here, its streaks and ripples are added in the shader
      const step = 6 * u;
      ctx.fillStyle = "rgb(128,128,153)";
      ctx.beginPath();
      let x = -step * 4;
      ctx.moveTo(x, tAt(x) + 9 * u);
      for (; x <= W + step * 4; x += step) ctx.lineTo(x, tAt(x) + 9 * u);
      for (x = W + step * 4; x >= -step * 4; x -= step) ctx.lineTo(x, eAt(x) - lipR(x));
      ctx.closePath(); ctx.fill();
      // rolled lips along both edges
      const ls = 3 * u, lipImg = lips[lvl(0.84)], trImg = lips[lvl(0.66)];
      for (x = -30 * u; x <= W + 30 * u; x += ls) {
        const r = lipR(x), y = eAt(x) - r, w = r / VIS;
        if (y > -2 * w && y < H + 2 * w) ctx.drawImage(lipImg, x - w, y - w, w * 2, w * 2);
        const r2 = (8.5 + 2.5 * Math.sin(x / (60 * u) + seed * 6)) * u, y2 = tAt(x) + r2, w2 = r2 / VIS;
        if (y2 > -2 * w2 && y2 < H + 2 * w2) { ctx.save(); ctx.translate(x, y2); ctx.scale(1, -1); ctx.drawImage(trImg, -w2, -w2, w2 * 2, w2 * 2); ctx.restore(); }
      }
      // what the trailing edge leaves behind: thin wet tracks that have broken up into beads
      const tk = smooth(-0.1 * H, 0.3 * H, T);
      if (tk > 0.02) for (const s of streams) {
        const xx = s.x + (s.b - 0.5) * 30 * u;
        const len = (30 + 300 * s.a * s.a) * u * tk * P.trailLength;
        const yb = tAt(xx) + 5 * u;
        if (yb < -10) continue;
        stream(xx, yb, -1, len, s.r * 0.62, s.b, s.a, 0.10 + 0.10 * Math.sin(t * 0.17 + s.ph * 20), 0, 0.32, 1.25);
      }
      // thin streams and teats hanging off the front between the drips
      for (const s of streams) {
        const root = eAt(s.x);
        if (root < -0.5 * H || root > H + 20 * u) continue;
        const cyc = (t * P.dripSpeed) / s.period + s.ph, c = cyc - Math.floor(cyc), n0 = Math.floor(cyc);
        const len = s.len * emerge * (0.7 + 0.5 * hash(seed + s.i * 2.3 + n0 * 3.1));
        let lf = 1, f0 = 1.3, shrink = 1;
        if (c < 0.5) { const g = c / 0.5; lf = 0.12 + 0.88 * clamp(g + 0.07 * Math.sin(g * Math.PI * 5), 0, 1); }
        else if (c < 0.8) { const g = (c - 0.5) / 0.3; f0 = 1.3 - 1.15 * g; }
        else { const g = (c - 0.8) / 0.2; f0 = 0.15 - 0.4 * g; shrink = 1 - g; }
        const cur = len * lf;
        stream(s.x, root - 2 * u, 1, cur + 2 * u, s.r, s.a, s.b, f0, s.tx * lf, 0.42, shrink);
        if (c < 0.55 && !s.tx) {
          const tx = s.x + (wander(cur, s.a, s.b) - wander(0, s.a, s.b)) * Math.min(1, cur / (18 * u));
          drop(tx, root + cur, s.r * 1.5, s.r * 2.0, 0.5);
        }
      }
      // drips hanging off the front: grow in stop-start creeps, bead at the tip, let go, recoil
      for (const d of drips) {
        if (!d.live) continue;
        const r = d.r, y0 = d.y0, len = d.cur, neck = d.neck;
        const wobX = (f) => d.x + d.wob * u * (8 * Math.sin(f * 2.6 + d.ph * 11) * f + 3.5 * Math.sin(f * 7 + d.ph * 5) * f);
        rivulet(y0, y0 + len, wobX, (f) => r * (0.62 + 0.52 * Math.pow(1 - f, 3) + 0.14 * f * f) * (1 - (1 - neck) * smooth(0.45, 0.92, f)), 0.73);
        const tipR = r * (1.08 + d.swell);
        const tipX = wobX(1), tipY = y0 + len;
        drop(tipX, tipY, tipR, tipR * 1.34, 0.95);
        // the drop that let go, its satellites, and the wet track it leaves, which beads up and dries
        if (d.falling) {
          const tau = d.tau, top = d.top;
          const fall = (s) => H * (0.05 * s + 0.085 * s * s) + 18 * u * Math.sin(s * 3.1) * Math.exp(-s);
          const fr = r * (0.72 + 0.16 * hash(seed + d.k + d.n0)) * Math.max(0.55, 1 - tau * 0.045) * P.dropSize;
          const fy = d.fy;
          const fxAt = (s) => tipX + Math.sin(s * 1.3 + d.ph * 7) * 5 * u;
          if (fy < H + fr * 3) drop(fxAt(tau), fy, fr, fr * 1.38, 0.9);
          for (let j = 1; j <= 2; j++) {
            const ts = tau - 0.16 * j - 0.1 * hash(seed + d.k * 1.9 + j);
            if (ts <= 0 || r < 9 * u) continue;
            const sy = top + fall(ts) * (1 - 0.12 * j), sr = r * (0.26 - 0.07 * j);
            if (sy < H + 20) drop(fxAt(ts) + (j - 1.5) * r * 0.3, sy, sr, sr * 1.3, 0.6);
          }
          const tr = clamp(r * 0.17, 1.3 * u, 3.2 * u), stp = Math.max(1.4 * u, tr * 0.55), lam = Math.max(8 * u, tr * 8);
          for (let yj = top, g = 0; yj < fy - fr && yj < H + 10 && yj < top + H * P.trailLength && g < 420; yj += stp, g++) {
            // time the drop passed this point (invert the fall)
            const dy = (yj - top) / H, sPass = (-0.05 + Math.sqrt(0.0025 + 0.34 * Math.max(dy, 0))) / 0.17;
            const age = tau - sPass;
            const bk = smooth(0.12, 1.1, age);
            const bead = Math.max(0, 1.6 * Math.sin(((yj - top) / lam) * 6.283 + d.ph * 30) - 0.5);
            const rr = tr * (1 - bk + bk * bead) * (1 - smooth(0.25 * P.trailDry, P.trailDry, age));
            const w = rr / VIS;
            if (w < 0.85) continue;
            const x = fxAt(sPass) + u * 1.6 * Math.sin(yj / (9 * u) + d.ph * 13);
            if (bk > 0.5) ctx.drawImage(sprites[lvl(0.3)], x - w, yj - w * 1.25, w * 2, w * 2.5);
            else ctx.drawImage(bars[lvl(0.35)], x - w, yj - w, w * 2, w * 2);
          }
        }
      }
    }

    // drops the pointer drags out: they slide, stall, creep and shrink
    if (ptr.on) {
      const mv = Math.hypot((ptr.x - ptr.lx) * W, (ptr.y - ptr.ly) * H);
      ptr.acc += mv;
      const need = (26 * u) / Math.max(P.pointerForce, 0.01);
      while (P.pointerForce > 0 && ptr.acc > need && pdrops.length < 110) {
        ptr.acc -= need;
        const big = Math.random() < 0.3;
        const pr = P.pointerRadius;
        pdrops.push({ x: ptr.x * W + (Math.random() - 0.5) * 14 * u * pr, y: ptr.y * H + (Math.random() - 0.5) * 14 * u * pr,
          r: (big ? 13 + Math.random() * 9 : 5 + Math.random() * 6) * u * pr, m: 0, vx: (ptr.x - ptr.lx) * W * 0.15, age: 0 });
      }
    }
    ptr.lx = ptr.x; ptr.ly = ptr.y;
    const ts = clamp(dt * 60, 0, 2);
    for (let i = pdrops.length - 1; i >= 0; i--) {
      const d = pdrops[i];
      d.age += dt;
      if (Math.random() < (d.r / (22 * u)) * 0.06 * ts) d.m += Math.random() * (d.r / (22 * u)) * 5 * u;   // creep kicks
      d.m = Math.max(0, d.m - Math.max(0.05, 0.6 * u - d.m * 0.08) * 0.1 * ts);                               // friction
      d.y += d.m * ts; d.x += d.vx * ts; d.vx *= Math.pow(0.8, ts);
      d.r *= Math.pow(0.9985, ts) * (d.m > 0.2 ? Math.pow(0.997, ts) : 1);
      if (d.age > 9) d.r *= Math.pow(0.96, ts);
      if (d.r < 1.2 * u || d.y > H + d.r * 2) { pdrops.splice(i, 1); continue; }
      drop(d.x, d.y, d.r, d.r * (1.3 + Math.min(0.5, d.m * 0.05 / u)), 0.35 + 0.4 * Math.min(1, d.r / (20 * u)));
    }
    water.needsUpdate = true;
  }

  applyParams();
  setBackgrounds(opts.a || null, opts.b === undefined ? opts.a || null : opts.b);
  resize(canvas.clientWidth || canvas.width || 300, canvas.clientHeight || canvas.height || 150);
  ready = true;

  return {
    // tuning: `params` is live (read it; write through setParams so dependent state is rebuilt)
    params: P, defaults: P0, setParams, getParams() { return Object.assign({}, P); },
    debugProgress: null,                     // a number here overrides setProgress (GUI "progress hold")
    setProgress(p) { progress = clamp(+p || 0, 0, 1); },
    setBackgrounds, setTint, resize,
    // optional: pointer in 0..1 from the top-left corner of the canvas
    setPointer(x, y, on = true) { ptr.x = x; ptr.y = y; if (on && !ptr.on) { ptr.lx = x; ptr.ly = y; } ptr.on = !!on; },
    setParallax(x, y) { uniforms.uPar.value.set(x, y); },
    refreshBackgrounds() { bgs.forEach((t, i) => { if (t) { t.dispose(); t.needsUpdate = true; cover(i); } }); },
    render(timeSeconds) {
      if (dead) return;
      const t = (+timeSeconds || 0) * P.timeScale;
      const dt = lastT == null ? 0 : clamp(t - lastT, 0, 0.1);
      lastT = t;
      uniforms.uTime.value = t;
      const dp = this.debugProgress;
      draw(t, dt, typeof dp === "number" && isFinite(dp) ? clamp(dp, 0, 1) : progress);
      renderer.render(scene, cam);
    },
    dispose() {
      dead = true;
      owned.forEach((t) => t && t.dispose());
      water.dispose(); fallback.dispose(); mat.dispose(); quad.geometry.dispose(); renderer.dispose();
    },
  };
}

// A lil-gui panel for one liquid instance: every param in folders, Copy / Paste JSON, Reset,
// a preset dropdown and a progress hold. Values persist in localStorage while it is attached.
// Returns { gui, show(), hide(), toggle(), destroy() }; calling it again for the same instance
// returns the same panel. It listens to no keys itself.
export async function attachGui(liq, { title = "Liquid", storageKey = "pq-liquid", side = "left" } = {}) {
  if (liq.__panel) return liq.__panel;
  if (liq.__panelLoading) return liq.__panelLoading;
  let done;
  liq.__panelLoading = new Promise((r) => { done = r; });
  const { default: GUI } = await import("https://cdn.jsdelivr.net/npm/lil-gui@0.19/+esm");
  const phone = innerWidth < 700;
  const gui = new GUI({ title, width: Math.min(300, innerWidth - 16) });
  Object.assign(gui.domElement.style, { zIndex: "2147483000", position: "fixed", top: "0", maxHeight: "100dvh", overflowY: "auto", touchAction: "pan-y" },
    side === "left" ? { left: "8px", right: "auto" } : { right: "8px", left: "auto" });
  const state = liq.getParams();
  try { const saved = cleanParams(JSON.parse(localStorage.getItem(storageKey) || "null")); if (Object.keys(saved).length) { liq.setParams(saved); Object.assign(state, liq.getParams()); } } catch (e) { /* no storage */ }
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(liq.getParams())); } catch (e) { /* no storage */ } };
  const refresh = () => { Object.assign(state, liq.getParams()); gui.controllersRecursive().forEach((c) => c.updateDisplay()); };
  const flash = (ctl, msg, base) => { ctl.name(msg); setTimeout(() => ctl.name(base), 1600); };
  const showBox = (text) => {                                         // fallback when the clipboard API is blocked
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:16px";
    const ta = document.createElement("textarea"); ta.value = text; ta.readOnly = true;
    ta.style.cssText = "width:min(520px,100%);height:min(70vh,520px);font:12px/1.4 monospace;padding:10px;border-radius:8px;border:0";
    wrap.appendChild(ta); wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
    document.body.appendChild(wrap); ta.focus(); ta.select();
  };
  const applyText = (text) => {
    let obj; try { obj = JSON.parse(text); } catch (e) { return false; }
    const ok = cleanParams(obj); if (!Object.keys(ok).length) return false;
    liq.setParams(ok); refresh(); save(); return true;
  };
  const PRESETS = { PINK_ICING, DULCE_DE_LECHE };
  const actions = {
    preset: "",
    hold: 0.5, override: false,
    copy() {
      const text = JSON.stringify(liq.getParams(), null, 2);
      const fail = () => { showBox(text); flash(copyCtl, "Select all + copy from the box", "Copy JSON"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => flash(copyCtl, "Copied ✓", "Copy JSON"), fail); else fail();
    },
    async paste() {
      let text = null;
      try { if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText(); } catch (e) { text = null; }
      if (text == null || !applyText(text)) { const typed = prompt("Paste the params JSON here:"); if (typed == null) return; if (!applyText(typed)) return flash(pasteCtl, "Not valid params JSON", "Paste JSON"); }
      flash(pasteCtl, "Applied ✓", "Paste JSON");
    },
    reset() { liq.setParams(liq.defaults); refresh(); try { localStorage.removeItem(storageKey); } catch (e) { /* no storage */ } flash(resetCtl, "Reset ✓", "Reset"); },
  };
  const hold = () => { liq.debugProgress = actions.override ? actions.hold : null; };
  gui.add(actions, "override").name("Override scroll").onChange(hold);
  gui.add(actions, "hold", 0, 1, 0.001).name("Progress hold").onChange(hold);
  const copyCtl = gui.add(actions, "copy").name("Copy JSON"), pasteCtl = gui.add(actions, "paste").name("Paste JSON"), resetCtl = gui.add(actions, "reset").name("Reset");
  gui.add(actions, "preset", ["", ...Object.keys(PRESETS)]).name("Preset").onChange((k) => { if (PRESETS[k]) { liq.setParams(tintParams(PRESETS[k])); refresh(); save(); } });
  const folders = {};
  for (const [k, m] of Object.entries(PARAM_META)) {
    const f = folders[m[4]] || (folders[m[4]] = gui.addFolder(m[4]));
    const c = typeof m[0] === "string" ? f.addColor(state, k) : f.add(state, k, m[1], m[2], m[3]);
    c.onChange((v) => { liq.setParams({ [k]: v }); save(); });
  }
  Object.entries(folders).forEach(([name, f]) => { if (phone || !["Colour", "Drips"].includes(name)) f.close(); });
  if (phone) gui.close();
  const el = gui.domElement;
  let shown = true;
  const panel = {
    gui,
    get visible() { return shown; },
    show() { shown = true; el.style.display = ""; },
    hide() { shown = false; el.style.display = "none"; },
    toggle() { if (shown) panel.hide(); else panel.show(); return shown; },
    destroy() { liq.debugProgress = null; liq.__panel = liq.__panelLoading = null; gui.destroy(); },
  };
  liq.__panel = panel;
  done(panel);
  return panel;
}
