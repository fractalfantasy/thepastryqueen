// liquid.js — reusable "drip liquid" engine (dulce de leche, icing ...).
//
// A port of Lucas Bebber's RainEffect (codrops/RainEffect, as used on the Fractal Fantasy
// "First Opus" countdown page): a CPU drop simulation (drops that hang, creep, suddenly run,
// leave trails, merge and shrink, plus a persistent canvas of tiny droplets that running drops
// wipe) is stamped every frame into a 2D "water map" with normal + thickness sprites
// (R = y normal, G = x normal, B = thickness, A = soft blob). A fragment shader thresholds the
// alpha (2D metaballs), and refracts the image behind through the normals.
// On top of that sim, here: a thick sheet of liquid comes down from the top. Its leading edge is
// a line the rain falls on (drops gather there, merge, and let go when they are heavy enough);
// behind its trailing edge the wet glass breaks up into drops and droplets that keep running.
// Nothing about the drips is scripted: sizes, timing and paths come from the simulation.
//
//   const liq = createDripLiquid(canvas, { tint: DULCE_DE_LECHE, a: "img/a.jpg", b: "img/b.jpg" });
//   liq.resize(cssWidth, cssHeight);
//   liq.setProgress(p);            // 0 = no liquid ... 1 = sheet and its trailing edge have left
//   liq.render(timeSeconds);       // call from your own rAF loop; it keeps moving while p is held
//   liq.dispose();
//
// Background A is seen below/ahead of the liquid, B above/behind its trailing edge.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

// Every look / behaviour number of the engine: [default, min, max, step, folder].
// The defaults are the raw values of the First Opus countdown page ("storm" weather, the one it
// runs) with a clear-water look. Colours are "#rrggbb" strings; booleans are checkboxes.
export const PARAM_META = {
  // RainEffect simulation, original option names (the old "drizzle*" names are the later "droplets*")
  minR: [20, 2, 80, 0.5, "Rain sim"], maxR: [45, 5, 140, 0.5, "Rain sim"], maxDrops: [800, 50, 2000, 10, "Rain sim"],
  rainChance: [0.55, 0, 1, 0.01, "Rain sim"], rainLimit: [6, 0, 20, 0.1, "Rain sim"],
  dropletsRate: [80, 0, 200, 1, "Rain sim"], dropletsSizeMin: [2, 0.5, 12, 0.1, "Rain sim"], dropletsSizeMax: [6, 1, 20, 0.1, "Rain sim"],
  dropletsCleaningRadiusMultiplier: [0.45, 0, 1.5, 0.01, "Rain sim"],
  trailRate: [1, 0, 8, 0.05, "Rain sim"], trailScaleMin: [0.15, 0.02, 1, 0.01, "Rain sim"], trailScaleMax: [0.3, 0.05, 1, 0.01, "Rain sim"],
  collisionRadius: [0.65, 0.1, 1.5, 0.01, "Rain sim"], collisionRadiusIncrease: [0.01, 0, 0.05, 0.001, "Rain sim"],
  dropFallMultiplier: [1, 0, 3, 0.01, "Rain sim"], collisionBoostMultiplier: [0.05, 0, 0.5, 0.005, "Rain sim"], collisionBoost: [1, 0, 10, 0.05, "Rain sim"],
  globalTimeScale: [1, 0.05, 2, 0.01, "Rain sim"], autoShrink: [true, 0, 0, 0, "Rain sim"], raining: [true, 0, 0, 0, "Rain sim"],
  // RainRenderer / water.frag, original option names
  brightness: [1.04, 0.5, 1.6, 0.01, "Renderer"], alphaMultiply: [10, 1, 40, 0.1, "Renderer"], alphaSubtract: [3, 0, 20, 0.1, "Renderer"],
  minRefraction: [128, 0, 512, 1, "Renderer"], maxRefraction: [512, 0, 1024, 1, "Renderer"], chroma: [0, 0, 0.4, 0.005, "Renderer"],
  // how the sheet feeds the sim (not in the original, which rains over the whole screen)
  dropScale: [1, 0.3, 3, 0.01, "Emitters"], dropThickness: [0, 0, 1, 0.01, "Emitters"], frontRain: [1, 0, 3, 0.01, "Emitters"], trailingRain: [0.6, 0, 3, 0.01, "Emitters"],
  spatter: [0.3, 0, 2, 0.01, "Emitters"], dryRate: [0, 0, 0.2, 0.001, "Emitters"], dropletsFade: [0.002, 0, 0.05, 0.0005, "Emitters"],
  // tint by thickness, layered on the water.frag look
  thin: ["#ffffff", 0, 0, 0, "Colour"], deep: ["#ffffff", 0, 0, 0, "Colour"],
  opacityThin: [0, 0, 1, 0.01, "Colour"], opacityDeep: [0, 0, 1, 0.01, "Colour"], meniscus: [1, 0, 1, 0.01, "Colour"],
  highlight: [0, 0, 2, 0.01, "Light"], highlightSize: [1, 0.2, 3, 0.01, "Light"], streakLength: [1, 0.2, 3, 0.01, "Light"], glint: [1, 0, 4, 0.01, "Light"],
  shadow: [0, 0, 1, 0.01, "Light"], glow: [0, 0, 1, 0.01, "Light"], rim: [0, 0, 1, 0.01, "Light"], shading: [0, 0, 1, 0.01, "Light"],
  sheetThickness: [0.6, 0.1, 1, 0.01, "Sheet"], sheetLength: [0.85, 0.2, 2, 0.01, "Sheet"], flow: [0.06, 0, 3, 0.01, "Sheet"], flowScale: [1, 0.2, 4, 0.01, "Sheet"],
  bubbles: [0, 0, 3, 0.01, "Sheet"], lip: [1, 0.3, 3, 0.01, "Sheet"], edgeWave: [1, 0, 3, 0.01, "Sheet"],
  pointerRadius: [1, 0.2, 4, 0.01, "Pointer"], pointerForce: [1, 0, 4, 0.01, "Pointer"],
  frontSpeed: [1, 0.2, 3, 0.01, "Motion"], frontEase: [0, 0, 1, 0.01, "Motion"], timeScale: [1, 0, 4, 0.01, "Motion"],
};
export const DEFAULT_PARAMS = Object.freeze(Object.fromEntries(Object.entries(PARAM_META).map(([k, m]) => [k, m[0]])));

// Presets. Each one is a full look: it is applied on top of DEFAULT_PARAMS (the countdown values).
// Viscosity is only a time scale and fall multiplier on the same simulation.
export const FIRST_OPUS_COUNTDOWN = {};   // the raw countdown values: clear water
export const DULCE_DE_LECHE = {
  thin: [0.95, 0.70, 0.32], deep: [0.56, 0.27, 0.06], opacityThin: 0.24, opacityDeep: 0.90, meniscus: 0.5,
  brightness: 1.08, alphaMultiply: 14, alphaSubtract: 4.5, minRefraction: 26, maxRefraction: 84, chroma: 0.04,
  highlight: 0.95, rim: 0.40, shadow: 0.38, glow: 0.28, shading: 1, flow: 1.0, bubbles: 1,
  globalTimeScale: 0.5, dropFallMultiplier: 0.9, minR: 24, maxR: 62, rainChance: 0.3, rainLimit: 3,
  trailRate: 1.6, trailScaleMin: 0.4, trailScaleMax: 0.7, dropThickness: 0.5, frontRain: 1.4, dropletsRate: 40, dropletsSizeMin: 3, dropletsSizeMax: 9,
  collisionRadiusIncrease: 0.004, dryRate: 0.004, trailingRain: 1.3, spatter: 0.25,
};
export const PINK_ICING = {
  ...DULCE_DE_LECHE,
  thin: [0.975, 0.78, 0.87], deep: [0.85, 0.39, 0.58], opacityThin: 0.20, opacityDeep: 0.90, meniscus: 0.45,
  highlight: 0.78, rim: 0.30, shadow: 0.30, glow: 0.16, chroma: 0.05, flow: 0.5, bubbles: 0,
  globalTimeScale: 0.42, dropletsRate: 22, spatter: 0.15,
};
const PRESETS = { "First Opus countdown": FIRST_OPUS_COUNTDOWN, DULCE_DE_LECHE, PINK_ICING };

const toHex = (c) => "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
// a preset ({thin:[r,g,b], opacityThin, ...}) as params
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
    else if (typeof m[0] === "boolean") { if (typeof v === "boolean") o[k] = v; }
    else if (typeof v === "number" && isFinite(v)) o[k] = Math.min(m[2], Math.max(m[1], v));
  }
  return o;
}

const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const VIS = Math.SQRT1_2;   // visible radius of a sprite as a fraction of its half size (alpha = 0.5)
const LEVELS = 12;

// thickness written by drops skips the band around 0.6, which marks the flat sheet for the shader
const dropLevel = (d) => (d < 0.5 ? d * 0.96 : 0.72 + (d - 0.5) * 0.56);
function bakeSprites() {
  // stand-in for drop-color.png / drop-alpha.png until they load: the same soft peaked blob
  // (alpha) and lens normals, one sprite per thickness level. Normals point outwards here.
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
      const m = Math.pow(Math.min(1, r / 0.8), 1.15) / Math.max(r, 1e-4);
      d[o] = 127.5 + 127.5 * clamp(ny * m, -1, 1);      // R: y normal (down)
      d[o + 1] = 127.5 + 127.5 * clamp(nx * m, -1, 1);  // G: x normal
      d[o + 2] = B;
      d[o + 3] = 255 * Math.exp(-5.95 * r * r) * clamp((1 - r) * 6, 0, 1);
    }
    g.putImageData(im, 0, 0);
    out.push(c);
  }
  return out;
}
// The original construction (Raindrops.renderDropsGfx): drop-color.png, a blue overlay for
// depth, masked by drop-alpha.png. The PNG stores normals pointing inwards; they are flipped
// here so that every sprite of this engine uses the same convention.
function bakeOriginalSprites(color, alpha) {
  const Z = 64, out = [];
  const buf = document.createElement("canvas"); buf.width = buf.height = Z;
  const b = buf.getContext("2d", { willReadFrequently: true });
  b.drawImage(color, 0, 0, Z, Z);
  const src = b.getImageData(0, 0, Z, Z);
  for (let i = 0; i < src.data.length; i += 4) { src.data[i] = 255 - src.data[i]; src.data[i + 1] = 255 - src.data[i + 1]; src.data[i + 3] = 255; }
  for (let l = 0; l < LEVELS; l++) {
    const B = Math.round((255 * l) / (LEVELS - 1));
    for (let i = 0; i < src.data.length; i += 4) src.data[i + 2] = B;   // screen of blue 0 with (0,0,B)
    b.putImageData(src, 0, 0);
    const c = document.createElement("canvas"); c.width = c.height = Z;
    const g = c.getContext("2d");
    g.drawImage(alpha, 0, 0, Z, Z);
    g.globalCompositeOperation = "source-in";
    g.drawImage(buf, 0, 0, Z, Z);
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
uniform float uOpThin, uOpDeep, uHi, uRim, uShadow, uChroma, uGlow, uFlow, uBubbles;
uniform float uAM, uAS, uMen, uHiSize, uHiLen, uGlint, uSheet, uFlowScale, uMinRefr, uRefrDelta, uBright, uShade;
uniform vec2 uRes;

vec3 scene(vec2 uv, float m){
  vec3 a = texture2D(uA, (uv - 0.5)*uCoverA + 0.5 + uPar*0.004).rgb;
  vec3 b = texture2D(uB, (uv - 0.5)*uCoverB + 0.5 + uPar*0.004).rgb;
  return mix(a, b, m);
}
float cov(float a){ return clamp(a*uAM - uAS, 0.0, 1.0); }   // water.frag: alphaMultiply / alphaSubtract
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
    float thr = uAS/uAM;
    float inn = clamp((w.a - thr)/max(fwidth(w.a)*4.5, 0.012), 0.0, 1.0);   // thin meniscus at every edge
    d = clamp(d*mix(uMen, 1.0, inn), 0.0, 1.0);
    float mL = 1.0 - smoothstep(uTrail + 0.04, uEdge - 0.04, yd);
    // water.frag: pixel()*refraction*(minRefraction + d*refractionDelta), in screen pixels
    vec2 off = vec2(n.x + nf.x*0.5, -(n.y + nf.y*0.5)) * (uMinRefr + w.b*uRefrDelta) / uRes;
    n += nf;
    vec2 ruv = vUv - off + uPar*0.012;                       // a lens: the image inside is flipped
    vec3 rc;
    rc.r = scene(ruv, mL).r;
    rc.g = scene(ruv + off*uChroma, mL).g;
    rc.b = scene(ruv + off*uChroma*2.0, mL).b;
    vec3 tint = mix(uThin, uDeep, smoothstep(0.05, 0.95, d));
    float op = mix(uOpThin, uOpDeep, smoothstep(0.0, 1.0, d));
    vec3 liq = mix(rc * mix(vec3(1.0), tint, 0.55) * uBright, tint, op);

    vec3 N = normalize(vec3(n*2.0, 1.0));
    vec3 L = normalize(vec3(-0.52 + uPar.x*0.25, -0.62 - uPar.y*0.2, 0.60));
    vec3 Hv = normalize(L + vec3(0.0, 0.0, 1.0));
    float nh = max(dot(N, Hv), 0.0);
    liq *= mix(1.0, 0.84 + 0.22*clamp(dot(N, L)*0.5 + 0.5, 0.0, 1.0), uShade);                 // body shading
    liq += tint * uGlow * pow(clamp(dot(N.xy, -L.xy), 0.0, 1.0), 1.6);      // light gathered on the far side
    // a tall softbox up and to the left: a long streak down each drip, a small pane on each bead
    vec2 sn = n*1.55 + uPar*vec2(0.06, 0.05);   // the original drop sprite has shallow normals
    float box = (1.0 - 0.9*sheet) * smoothstep(0.25*uHiSize, 0.07*uHiSize, abs(sn.x + 0.40)) * smoothstep(0.47*uHiLen, 0.30*uHiLen, abs(sn.y + 0.30));
    float strip = smoothstep(0.50, 0.22, abs(sn.x + 0.10)) * smoothstep(0.17, 0.02, abs(sn.y + 0.27)) * (1.0 - body);   // on the rolled lip
    float hi = 0.80*box*(0.75 + 0.25*smoothstep(-0.7, 0.1, sn.y)) + 0.22*strip + 0.40*uGlint*pow(nh, 140.0) + 0.10*pow(nh, 22.0) + 0.16*sheet*pow(nh, 34.0);
    liq = mix(liq, vec3(1.0), clamp(uHi*hi, 0.0, 1.0));
    float inner = clamp((w.a - thr)/0.20, 0.0, 1.0);
    liq *= 1.0 - uRim*(1.0 - inner)*(0.6 + 0.4*clamp(dot(N.xy, -L.xy) + 0.3, 0.0, 1.0));  // fine dark edge
    liq *= 1.0 - 0.30*ring*bub;
    col = mix(bg, liq, a);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export function createDripLiquid(canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
  const cam = new THREE.Camera(), scene = new THREE.Scene();
  let sprites = bakeSprites();
  const lips = bakeLip();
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
    uOpThin: { value: 0 }, uOpDeep: { value: 0 }, uHi: { value: 0 }, uRim: { value: 0 },
    uShadow: { value: 0 }, uChroma: { value: 0 }, uGlow: { value: 0 },
    uAM: { value: 10 }, uAS: { value: 3 }, uMinRefr: { value: 128 }, uRefrDelta: { value: 384 }, uBright: { value: 1 }, uShade: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uMen: { value: 0.45 }, uHiSize: { value: 1 }, uHiLen: { value: 1 }, uGlint: { value: 1 }, uSheet: { value: 0.6 }, uFlowScale: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, toneMapped: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);

  let cssW = 1, cssH = 1, W = 2, H = 2, u = 1, sc = 1, progress = 0, lastT = null, dead = false;
  const seed = opts.seed != null ? opts.seed : 7;
  const calm = opts.calmCentre ? 1 : 0;            // fewer, smaller drops in the middle (room for a headline)
  const bgs = [null, null], owned = [null, null];
  const ptr = { x: 0.5, y: 0.5, on: false, lx: 0.5, ly: 0.5, acc: 0 };

  // the original drop sprites, if they can be loaded next to this module
  {
    const load = (name) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = new URL("./img/" + name, import.meta.url).href; });
    var ready = Promise.all([load("drop-color.png"), load("drop-alpha.png")]).then(([c, a]) => { if (!dead) sprites = bakeOriginalSprites(c, a); }).catch(() => { /* keep the stand-ins */ });
  }

  // live parameters: the countdown defaults, then the preset, then opts.params
  const P = Object.assign({}, DEFAULT_PARAMS, tintParams(opts.tint || PINK_ICING),
    opts.sheetLength != null ? { sheetLength: opts.sheetLength } : null, cleanParams(opts.params));
  const P0 = Object.assign({}, P);
  function applyParams() {
    const U = uniforms;
    U.uThin.value.fromArray(fromHex(P.thin)); U.uDeep.value.fromArray(fromHex(P.deep));
    U.uOpThin.value = P.opacityThin; U.uOpDeep.value = P.opacityDeep;
    U.uHi.value = P.highlight; U.uRim.value = P.rim;
    U.uShadow.value = P.shadow; U.uChroma.value = P.chroma; U.uGlow.value = P.glow;
    U.uFlow.value = P.flow; U.uBubbles.value = P.bubbles;
    U.uAM.value = P.alphaMultiply; U.uAS.value = P.alphaSubtract; U.uMen.value = P.meniscus;
    U.uMinRefr.value = P.minRefraction; U.uRefrDelta.value = P.maxRefraction - P.minRefraction;
    U.uBright.value = P.brightness; U.uShade.value = P.shading;
    U.uHiSize.value = P.highlightSize; U.uHiLen.value = P.streakLength; U.uGlint.value = P.glint;
    U.uSheet.value = P.sheetThickness; U.uFlowScale.value = P.flowScale;
  }
  function setParams(obj) {
    const ok = cleanParams(obj);
    const rescale = ok.dropScale != null && ok.dropScale !== P.dropScale;
    Object.assign(P, ok);
    applyParams();
    if (rescale) rescaleSim();   // the only thing that has to be rebuilt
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

  /* ───────── the RainEffect simulation (Raindrops), in "sim pixels": canvas pixels / sc ───────── */
  const rnd = (a, b, f) => { const n = Math.random(); return a + (b - a) * (f ? f(n) : n); };
  const chance = (c) => Math.random() <= c;
  let drops = [];
  const dc = document.createElement("canvas");          // the persistent droplets canvas
  const dctx = dc.getContext("2d");
  let dropletsCounter = 0, lastE = null, lastTr = null, simT = 0;
  const eraser = document.createElement("canvas"); eraser.width = eraser.height = 128;
  { const g = eraser.getContext("2d"); g.fillStyle = "#000"; g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill(); }

  function rescaleSim() {
    const old = sc;
    sc = (W / cssW) * P.dropScale * (cssW < 700 ? 0.72 : 1);
    if (old !== sc) for (const d of drops) { d.x *= old / sc; d.y *= old / sc; }
  }
  // Raindrops.drawDrop: thickness from the radius, 1.5x tall, widened by the spread
  const drawDrop = (c, x, y, r, spreadX, spreadY) => {
    let d = clamp(((r - P.minR) / Math.max(1e-3, P.maxR - P.minR)) * 0.9, 0, 1);
    d *= 1 / ((spreadX + spreadY) * 0.5 + 1);
    d = Math.min(1, d + P.dropThickness);   // viscous liquids: even small drops are thick
    const w = r * (spreadX + 1) * sc, h = r * 1.5 * (spreadY + 1) * sc;
    if (w < 0.7) return;
    c.drawImage(sprites[clamp(Math.round(dropLevel(d) * (LEVELS - 1)), 0, LEVELS - 1)], x * sc - w, y * sc - h, w * 2, h * 2);
  };
  const clearDroplets = (x, y, r) => {
    dctx.globalCompositeOperation = "destination-out";
    dctx.drawImage(eraser, (x - r) * sc, (y - r) * sc, r * 2 * sc, r * 2 * sc * 1.5);
    dctx.globalCompositeOperation = "source-over";
  };
  const newDrop = (o) => Object.assign({ x: 0, y: 0, r: 0, spreadX: 0, spreadY: 0, momentum: 0, momentumX: 0, lastSpawn: 0, nextSpawn: 0, parent: null, isNew: true, killed: false, shrink: 0 }, o);

  // the two wavy lines of the sheet, in canvas pixels (t = seconds)
  let lineT = 0, lineE = 0, lineTr = 0;
  const eAt = (x) => lineE + u * P.edgeWave * (17 * Math.sin(x / (205 * u) + lineT * 0.21 + 1.3) + 9 * Math.sin(x / (93 * u) - lineT * 0.17 + seed)
    + 4.2 * Math.sin(x / (29 * u) + lineT * 0.11 + seed * 3) + 2.4 * Math.sin(x / (11.5 * u) - lineT * 0.07 + seed * 5));
  const tAt = (x) => lineTr + u * P.edgeWave * (22 * Math.sin(x / (170 * u) - lineT * 0.13 + 4.1) + 12 * Math.sin(x / (71 * u) + lineT * 0.19 + seed * 2)
    + 4 * Math.sin(x / (23 * u) + seed * 7));
  const lipR = (x) => (12 + 3.5 * Math.sin(x / (120 * u) + seed) + 2.2 * Math.sin(x / (37 * u) + seed * 4)) * u * P.lip;
  function setLines(t, pIn) {
    let p = clamp(pIn * P.frontSpeed, 0, 1);
    p += (p * p * (3 - 2 * p) - p) * P.frontEase;
    lineT = t;
    lineE = H * (-0.07 + p * (1.07 + P.sheetLength + 0.32));
    lineTr = lineE - P.sheetLength * H;
    uniforms.uEdge.value = lineE / H; uniforms.uTrail.value = lineTr / H;
  }

  // one simulation step. ts = frames at 60 fps (already times globalTimeScale), as in the original.
  function step(ts) {
    const sw = W / sc, sh = H / sc, minR = P.minR, maxR = Math.max(P.maxR, minR + 1), deltaR = maxR - minR;
    const areaMul = Math.sqrt((sw * sh) / (1024 * 768));
    const cap = P.maxDrops * areaMul;
    const live = lineE > -60 * u && lineTr < H + 60 * u;
    const front = (x) => eAt(x * sc) / sc, trail = (x) => tAt(x * sc) / sc;
    const E = lineE / sc, Tr = lineTr / sc;
    const dE = lastE == null ? 0 : E - lastE, dTr = lastTr == null ? 0 : Tr - lastTr;
    lastE = E; lastTr = Tr;
    const fresh = [];

    /* droplets (updateDroplets): tiny static drops accumulate on the wet glass behind the
       trailing edge, and a little spatter ahead of the front; the sheet itself wipes them */
    if (P.dropletsFade > 0) {
      dctx.globalCompositeOperation = "destination-out";
      dctx.fillStyle = "rgba(0,0,0," + Math.min(1, P.dropletsFade * ts) + ")";
      dctx.fillRect(0, 0, W, H);
      dctx.globalCompositeOperation = "source-over";
    }
    if (live && lineE > lineTr) dctx.clearRect(0, lineTr - 30 * u, W, lineE - lineTr + 26 * u);
    if (P.raining) {
      const above = clamp(Tr / sh, 0, 1), ahead = live && E < sh ? clamp((sh - E) / sh, 0, 0.3) * P.spatter : 0;
      dropletsCounter += P.dropletsRate * ts * areaMul * (above + ahead);
      let n = Math.min(400, Math.floor(dropletsCounter));
      dropletsCounter -= Math.floor(dropletsCounter);
      while (n-- > 0) {
        const x = Math.random() * sw;
        let y;
        if (Math.random() * (above + ahead) < above) y = Math.random() * (trail(x) - 6);
        else { y = front(x) + 8 + Math.pow(Math.random(), 1.6) * sh * 0.3; if (calm && Math.random() > 0.3 + 0.7 * Math.abs(x / sw - 0.5) * 2) continue; }
        drawDrop(dctx, x, y, rnd(P.dropletsSizeMin, Math.max(P.dropletsSizeMin, P.dropletsSizeMax), (v) => v * v), 0, 0);
      }
    }

    /* rain (updateRain), but it lands on the two edges of the sheet instead of the whole screen:
       on the leading edge drops gather, merge and let go; the trailing edge leaves drops behind */
    if (P.raining && live) {
      const emit = (share, line, offs, sideBias) => {
        const limit = P.rainLimit * ts * areaMul * share;
        let count = 0;
        while (chance(P.rainChance * ts * areaMul * share) && count < limit) {
          count++;
          if (drops.length + fresh.length >= cap) break;
          const x = Math.random() * sw;
          const k = sideBias ? 0.12 + 0.88 * Math.pow(Math.abs(x / sw - 0.5) * 2, 1.3) : 1;
          if (sideBias && Math.random() > 0.25 + 0.75 * k) continue;
          const r = rnd(minR, minR + deltaR * (0.35 + 0.65 * k), (v) => v * v * v);
          const y = line(x) + offs * r;
          if (y < -maxR * 2 || y > sh + maxR) continue;
          fresh.push(newDrop({ x, y, r, momentum: 0, spreadX: 0.6, spreadY: 0.2 }));
        }
      };
      if (lineE > -20 * u && lineE < H + 20 * u) emit(P.frontRain, front, -0.15, calm);
      // the trailing edge sheds in proportion to how far it has moved, plus a slow drain when held
      if (lineTr > -20 * u && lineTr < H + 20 * u) emit(P.trailingRain * clamp(0.45 + Math.max(0, dTr) / (ts || 1) * 0.6, 0, 2.5), trail, -0.75, false);
    }

    drops.sort((a, b) => (a.y * sw + a.x) - (b.y * sw + b.x));
    for (let i = 0; i < drops.length; i++) {
      const drop = drops[i];
      if (drop.killed) continue;
      // gravity: the chance of a drop creeping down (bigger drops let go sooner)
      if (chance((drop.r - minR * P.dropFallMultiplier) * (0.1 / deltaR) * ts)) drop.momentum += rnd(0, (drop.r / maxR) * 4);
      // clean small drops
      if (P.autoShrink && drop.r <= minR && chance(0.05 * ts)) drop.shrink += 0.01;
      drop.r -= (drop.shrink + P.dryRate) * ts;
      // calm centre (hero headline): drops that run into the middle of the screen thin out fast
      if (calm && drop.y > lineE / sc + 0.1 * sh) drop.r -= 0.5 * Math.max(0, 0.7 - Math.abs(drop.x / sw - 0.5) * 2) * ts;
      if (drop.r <= 0) { drop.killed = true; continue; }
      // trails
      if (P.raining) {
        drop.lastSpawn += drop.momentum * ts * P.trailRate;
        if (drop.lastSpawn > drop.nextSpawn && drops.length + fresh.length < cap) {
          fresh.push(newDrop({
            x: drop.x + rnd(-drop.r, drop.r) * 0.1, y: drop.y - drop.r * 0.01,
            r: drop.r * rnd(P.trailScaleMin, Math.max(P.trailScaleMin, P.trailScaleMax)), spreadY: drop.momentum * 0.1, parent: drop,
          }));
          drop.r *= Math.pow(0.97, ts);
          drop.lastSpawn = 0;
          drop.nextSpawn = rnd(minR, maxR) - drop.momentum * 2 * P.trailRate + (maxR - drop.r);
        }
      }
      // normalize spread
      drop.spreadX *= Math.pow(0.4, ts);
      drop.spreadY *= Math.pow(0.7, ts);
      // position
      const moved = drop.momentum > 0;
      if (moved) {
        drop.y += drop.momentum * ts;
        drop.x += drop.momentumX * ts;
        if (drop.y > sh + drop.r) { drop.killed = true; continue; }
      }
      // the sheet swallows whatever it runs over, or whatever slides into it from above
      if (live) {
        const f = front(drop.x), tr = trail(drop.x);
        if (drop.y < f - drop.r * 0.9 - 4 && drop.y > tr + drop.r * 0.3) { drop.killed = true; continue; }
      }
      // collision: the bigger drop eats the smaller one, keeps 80% of its area and gets a push
      if (moved || drop.isNew) {
        const end = Math.min(drops.length, i + 70);
        for (let j = i + 1; j < end; j++) {
          const d2 = drops[j];
          if (drop === d2 || !(drop.r > d2.r) || drop.parent === d2 || d2.parent === drop || d2.killed) continue;
          const dx = d2.x - drop.x, dy = d2.y - drop.y, dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < (drop.r + d2.r) * (P.collisionRadius + drop.momentum * P.collisionRadiusIncrease * ts)) {
            const targetR = Math.min(maxR, Math.sqrt(drop.r * drop.r + d2.r * d2.r * 0.8));
            drop.r = targetR;
            drop.momentumX += dx * 0.1;
            drop.spreadX = 0; drop.spreadY = 0;
            d2.killed = true;
            drop.momentum = Math.max(d2.momentum, Math.min(40, drop.momentum + targetR * P.collisionBoostMultiplier + P.collisionBoost));
          }
        }
      }
      drop.isNew = false;
      // slow down
      drop.momentum -= Math.max(1, minR * 0.5 - drop.momentum) * 0.1 * ts;
      if (drop.momentum < 0) drop.momentum = 0;
      drop.momentumX *= Math.pow(0.7, ts);
      if (!drop.killed) {
        fresh.push(drop);
        if (moved && P.dropletsRate > 0) clearDroplets(drop.x, drop.y, drop.r * P.dropletsCleaningRadiusMultiplier);
      }
    }
    drops = fresh;
    if (dE < -0.5 || dTr < -0.5) { /* scrolling back: the sheet re-covers the glass; nothing else to undo */ }
  }

  function resize(w, h) {
    cssW = Math.max(1, w); cssH = Math.max(1, h);
    const dpr = Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio || 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    const maxW = opts.maxWidth || (cssW < 700 ? 640 : 1152);
    const k = Math.min(1, maxW / (cssW * dpr), 1400 / (cssH * dpr)) * dpr;
    const oW = W, oH = H;
    W = Math.max(2, Math.round(cssW * k)); H = Math.max(2, Math.round(cssH * k));
    wc.width = W; wc.height = H;
    dc.width = W; dc.height = H;   // droplets start again
    for (const d of drops) { d.x *= W / oW; d.y *= H / oH; }
    water.dispose();   // size changed: let three allocate fresh storage
    uniforms.uAspect.value = cssW / cssH;
    uniforms.uRes.value.set(cssW, cssH);
    u = Math.max(Math.sqrt((W * H) / (1280 * 800)), W / 620);
    const old = sc;
    rescaleSim();
    if (old === sc) { /* same scale */ }
    lastE = lastTr = null;
    cover(0); cover(1);
  }

  const lvl = (v) => clamp(Math.round(v * (LEVELS - 1)), 0, LEVELS - 1);

  function draw(dt) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(dc, 0, 0);
    const live = lineE > -80 * u && lineTr < H + 80 * u;
    if (live) {
      // the sheet body: flat here, its streaks and ripples are added in the shader
      const st = 6 * u;
      ctx.fillStyle = "rgb(128,128,153)";
      ctx.beginPath();
      let x = -st * 4;
      ctx.moveTo(x, tAt(x) + 9 * u);
      for (; x <= W + st * 4; x += st) ctx.lineTo(x, tAt(x) + 9 * u);
      for (x = W + st * 4; x >= -st * 4; x -= st) ctx.lineTo(x, eAt(x) - lipR(x));
      ctx.closePath(); ctx.fill();
      // rolled lips along both edges
      const ls = 3 * u, lipImg = lips[lvl(0.84)], trImg = lips[lvl(0.74)];
      for (x = -30 * u; x <= W + 30 * u; x += ls) {
        const r = lipR(x), y = eAt(x) - r, w = r / VIS;
        if (y > -2 * w && y < H + 2 * w) ctx.drawImage(lipImg, x - w, y - w, w * 2, w * 2);
        const r2 = (8.5 + 2.5 * Math.sin(x / (60 * u) + seed * 6)) * u, y2 = tAt(x) + r2, w2 = r2 / VIS;
        if (y2 > -2 * w2 && y2 < H + 2 * w2) { ctx.save(); ctx.translate(x, y2); ctx.scale(1, -1); ctx.drawImage(trImg, -w2, -w2, w2 * 2, w2 * 2); ctx.restore(); }
      }
    }
    // the drops, in the order the original draws them (sorted by row)
    for (const d of drops) drawDrop(ctx, d.x, d.y, d.r, d.spreadX, d.spreadY);

    // the pointer drags drops out of thin air: they are ordinary sim drops from then on
    if (ptr.on && P.pointerForce > 0) {
      ptr.acc += Math.hypot((ptr.x - ptr.lx) * W, (ptr.y - ptr.ly) * H);
      const need = (30 * u) / P.pointerForce;
      let n = 0;
      while (ptr.acc > need && n++ < 6) {
        ptr.acc -= need;
        const pr = P.pointerRadius;
        drops.push(newDrop({
          x: (ptr.x * W + (Math.random() - 0.5) * 16 * u * pr) / sc, y: (ptr.y * H + (Math.random() - 0.5) * 16 * u * pr) / sc,
          r: rnd(P.minR * 0.5, P.minR + (P.maxR - P.minR) * 0.5, (v) => v * v) * pr,
          momentum: 1 + Math.random() * 2, momentumX: ((ptr.x - ptr.lx) * W * 0.15) / sc, spreadX: 1.5, spreadY: 1.5,
        }));
      }
      if (ptr.acc > need) ptr.acc = 0;
    }
    ptr.lx = ptr.x; ptr.ly = ptr.y;
    water.needsUpdate = true;
  }

  applyParams();
  setBackgrounds(opts.a || null, opts.b === undefined ? opts.a || null : opts.b);
  resize(canvas.clientWidth || canvas.width || 300, canvas.clientHeight || canvas.height || 150);

  return {
    // tuning: `params` is live (read it; write through setParams so dependent state is rebuilt)
    ready,                                   // resolves when the original drop sprites are in (or failed)
    params: P, defaults: P0, setParams, getParams() { return Object.assign({}, P); },
    debugProgress: null,                     // a number here overrides setProgress (GUI "progress hold")
    setProgress(p) { progress = clamp(+p || 0, 0, 1); },
    // run the simulation ahead without drawing (e.g. so a page does not open on dry glass)
    simulate(seconds, p) {
      const n = Math.min(3600, Math.round(seconds * 60));
      for (let i = 0; i < n; i++) { simT += 1 / 60; setLines(simT * P.timeScale, p != null ? p : (typeof this.debugProgress === "number" ? this.debugProgress : progress)); step(P.globalTimeScale); }
    },
    clearDrops() { drops = []; dctx.clearRect(0, 0, W, H); },
    setBackgrounds, setTint, resize,
    // optional: pointer in 0..1 from the top-left corner of the canvas
    setPointer(x, y, on = true) { ptr.x = x; ptr.y = y; if (on && !ptr.on) { ptr.lx = x; ptr.ly = y; } ptr.on = !!on; },
    setParallax(x, y) { uniforms.uPar.value.set(x, y); },
    refreshBackgrounds() { bgs.forEach((t, i) => { if (t) { t.dispose(); t.needsUpdate = true; cover(i); } }); },
    render(timeSeconds) {
      if (dead) return;
      const tr = +timeSeconds || 0;
      const dtr = lastT == null ? 0 : clamp(tr - lastT, 0, 0.1);
      lastT = tr;
      simT += dtr;
      const t = simT * P.timeScale;
      uniforms.uTime.value = t;
      const dp = this.debugProgress;
      setLines(t, typeof dp === "number" && isFinite(dp) ? clamp(dp, 0, 1) : progress);
      // Raindrops.update: timeScale = dt / (1/60 s), clamped to 1.1, times globalTimeScale
      if (dtr > 0) step(Math.min(1.1, dtr * 60) * P.globalTimeScale);
      draw(dtr);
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
  try { const raw = JSON.parse(localStorage.getItem(storageKey) || "null"); const saved = raw && raw._v === 2 ? cleanParams(raw) : {}; if (Object.keys(saved).length) { liq.setParams(saved); Object.assign(state, liq.getParams()); } } catch (e) { /* no storage */ }
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify({ _v: 2, ...liq.getParams() })); } catch (e) { /* no storage */ } };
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
  gui.add(actions, "preset", ["", ...Object.keys(PRESETS)]).name("Preset").onChange((k) => { if (PRESETS[k]) { liq.setParams({ ...DEFAULT_PARAMS, ...tintParams(PRESETS[k]) }); refresh(); save(); } });
  const folders = {};
  for (const [k, m] of Object.entries(PARAM_META)) {
    const f = folders[m[4]] || (folders[m[4]] = gui.addFolder(m[4]));
    const c = typeof m[0] === "string" ? f.addColor(state, k) : typeof m[0] === "boolean" ? f.add(state, k) : f.add(state, k, m[1], m[2], m[3]);
    c.onChange((v) => { liq.setParams({ [k]: v }); save(); });
  }
  Object.entries(folders).forEach(([name, f]) => { if (phone || !["Rain sim"].includes(name)) f.close(); });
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
