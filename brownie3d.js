// brownie3d.js — procedural 3D dulce de leche brownie that breaks open and oozes caramel.
// Usage: import { mountBrownie } from "./brownie3d.js";
//        const b = mountBrownie(el, { clickToOpen: true }); b.setOpen(0.6);
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

/* ------------------------------------------------------------------ noise (JS, for geometry) */
function hash3(x, y, z) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx), l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx), fy),
    l(l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx), l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx), fy),
    fz
  );
}
function fbm(x, y, z, oct = 4) {
  let a = 0.5, s = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x, y, z); x = x * 2.03 + 17.1; y = y * 2.03 + 3.3; z = z * 2.03 + 9.7; a *= 0.5; }
  return s;
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;

/* ------------------------------------------------------------------ brownie shape */
const AX = 0.95, BY = 0.42, CZ = 0.92, NP = 9; // half extents + squareness
const HB = 0.07;                                // half thickness of the dulce de leche layer
// direction (unit) -> surface point of the whole brownie (rounded slab, flat bottom, wobbly top)
function shape(dx, dy, dz, out) {
  const r0 = Math.pow(Math.pow(Math.abs(dx / AX), NP) + Math.pow(Math.abs(dy / BY), NP) + Math.pow(Math.abs(dz / CZ), NP), -1 / NP);
  let x = dx * r0, y = dy * r0, z = dz * r0;
  const n1 = fbm(x * 1.2 + 4.1, y * 1.2 + 1.7, z * 1.2 + 8.3, 3) - 0.47;
  const n2 = vnoise(x * 3.3 + 11, y * 3.3 + 5, z * 3.3 + 2) - 0.5;
  const n3 = vnoise(x * 8 + 3, y * 8 + 7, z * 8 + 13) - 0.5;
  const taper = 1 - 0.035 * (y / BY);
  const k = (1 + 0.1 * n1 + 0.035 * n2 + 0.012 * n3) * taper;
  const up = sstep(0.0, 0.3, y);
  y += up * (0.07 * (vnoise(x * 1.5 + 3, 5.5, z * 1.5 + 1) - 0.5) + 0.03 * (vnoise(x * 4.3, 2.2, z * 4.3 + 6) - 0.5)
    + 0.03 * Math.pow(Math.max(Math.abs(x / AX), Math.abs(z / CZ)), 3)); // edges baked a touch higher
  out[0] = x * k; out[1] = y; out[2] = z * k;
  return out;
}
// the tear: x as a function of (y,z); both halves share it so they mate when closed
function tearX(y, z) {
  return 0.24 * (fbm(y * 1.6 + 3, z * 1.6 + 8, 1.5, 3) - 0.47) + 0.09 * (vnoise(y * 5 + 1, z * 5 + 4, 2.2) - 0.5) + 0.035 * (vnoise(y * 13 + 6, z * 13 + 2, 5.1) - 0.5)
    + 0.07 * Math.sin(z * 2.1 + 0.7) + 0.12 * y * Math.sin(z * 1.4 + 2.0);
}
// height of the caramel layer (same formula lives in GLSL)
function layerY(x, z) {
  return 0.012 + 0.034 * Math.sin(x * 2.3 + 0.5) * Math.cos(z * 1.9 + 1.0) + 0.018 * Math.sin(z * 4.1 + x * 3.3);
}
const dirOf = (theta, phi, out) => {
  const st = Math.sin(theta);
  out[0] = Math.cos(theta); out[1] = st * Math.cos(phi); out[2] = st * Math.sin(phi);
  return out;
};

const SEG_PHI = 128, SEG_TH = 56, SEG_S = 34;

// seam polar angle per azimuth: where the shell crosses the tear surface
const SEAM = (() => {
  const a = new Float32Array(SEG_PHI), d = [0, 0, 0], p = [0, 0, 0];
  for (let i = 0; i < SEG_PHI; i++) {
    const phi = i / SEG_PHI * Math.PI * 2;
    let lo = Math.PI / 2 - 0.7, hi = Math.PI / 2 + 0.7;
    for (let k = 0; k < 24; k++) {
      const m = (lo + hi) / 2; dirOf(m, phi, d); shape(d[0], d[1], d[2], p);
      if (p[0] - tearX(p[1], p[2]) > 0) lo = m; else hi = m;
    }
    a[i] = (lo + hi) / 2;
  }
  return a;
})();

function fixWinding(geo, wantSign) {
  const idx = geo.index.array, pos = geo.attributes.position.array;
  let score = 0;
  for (let i = 0; i < idx.length; i += 3 * 37) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    score += wantSign(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx, pos[a], pos[a + 1], pos[a + 2]);
  }
  if (score < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
}
function gridIndex(nu, nv) {
  const idx = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return idx;
}

function buildCrust(sgn) {
  const pos = [], nor = [];
  const d = [0, 0, 0], p = [0, 0, 0], pa = [0, 0, 0], pb = [0, 0, 0], q = [0, 0, 0];
  const e = 0.004;
  for (let j = 0; j <= SEG_TH; j++) {
    const u = j / SEG_TH;
    for (let i = 0; i <= SEG_PHI; i++) {
      const phi = (i % SEG_PHI) / SEG_PHI * Math.PI * 2;
      const ts = SEAM[i % SEG_PHI];
      const th = sgn > 0 ? u * ts : ts + u * (Math.PI - ts);
      dirOf(th, phi, d);
      shape(d[0], d[1], d[2], p);
      pos.push(p[0], p[1], p[2]);
      let tx = -d[1], ty = d[0], tz = 0;
      if (Math.abs(d[2]) > 0.9) { tx = 0; ty = -d[2]; tz = d[1]; }
      let l = Math.hypot(tx, ty, tz); tx /= l; ty /= l; tz /= l;
      const bx = d[1] * tz - d[2] * ty, by = d[2] * tx - d[0] * tz, bz = d[0] * ty - d[1] * tx;
      q[0] = d[0] + e * tx; q[1] = d[1] + e * ty; q[2] = d[2] + e * tz; l = Math.hypot(q[0], q[1], q[2]);
      shape(q[0] / l, q[1] / l, q[2] / l, pa);
      q[0] = d[0] + e * bx; q[1] = d[1] + e * by; q[2] = d[2] + e * bz; l = Math.hypot(q[0], q[1], q[2]);
      shape(q[0] / l, q[1] / l, q[2] / l, pb);
      const ax = pa[0] - p[0], ay = pa[1] - p[1], az = pa[2] - p[2];
      const cx = pb[0] - p[0], cy = pb[1] - p[1], cz = pb[2] - p[2];
      let nx = ay * cz - az * cy, ny = az * cx - ax * cz, nz = ax * cy - ay * cx;
      l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (nx * d[0] / AX + ny * d[1] / BY + nz * d[2] / CZ < 0) { nx = -nx; ny = -ny; nz = -nz; }
      nor.push(nx, ny, nz);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aS", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
  g.setIndex(gridIndex(SEG_PHI, SEG_TH));
  fixWinding(g, (nx, ny, nz, px, py, pz) => nx * px + ny * py * 4 + nz * pz);
  return g;
}

function rimPoints() {
  const pts = [], d = [0, 0, 0];
  for (let i = 0; i < SEG_PHI; i++) {
    const phi = i / SEG_PHI * Math.PI * 2;
    dirOf(SEAM[i], phi, d);
    pts.push(shape(d[0], d[1], d[2], [0, 0, 0]));
  }
  return pts;
}

// torn face: fan from the centre to the rim, on the shared tear surface, receding lumpily into its own half
function buildFace(sgn, rim) {
  const pos = [], aS = [];
  for (let j = 0; j <= SEG_S; j++) {
    const s = Math.pow(j / SEG_S, 0.8);
    for (let i = 0; i <= SEG_PHI; i++) {
      const R = rim[i % SEG_PHI];
      const y = R[1] * s, z = R[2] * s;
      const lip = sstep(1.0, 0.9, s);
      const lump = fbm(y * 6 + sgn * 9, z * 6 + 2, 4.4 + sgn, 3);
      const big = vnoise(y * 2.6 + sgn * 3, z * 2.6, 6.1);
      const chunk = vnoise(y * 11 + 2, z * 11 + sgn * 5, 1.7);
      const near = 0.25 + 0.75 * sstep(0.04, 0.2, Math.abs(y - layerY(0, z))); // crumb comes up to meet the caramel layer
      const x = tearX(y, z) + sgn * lip * near * (0.02 + 0.17 * Math.max(0, lump - 0.3) + 0.06 * big + 0.04 * chunk);
      pos.push(x, y, z); aS.push(s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aS", new THREE.Float32BufferAttribute(aS, 1));
  g.setIndex(gridIndex(SEG_PHI, SEG_S));
  fixWinding(g, (nx) => -sgn * nx);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let j = 0; j <= SEG_S; j++) {
    const a = j * (SEG_PHI + 1), b = a + SEG_PHI;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

// point on the outer side of the shell at azimuth a (around Y) and height y
function shellSide(a, y, out) {
  const ca = Math.cos(a), sa = Math.sin(a);
  const t = Math.max(1e-4, 1 - Math.pow(Math.abs(y / BY), NP));
  const rho = Math.pow(t, 1 / NP) * Math.pow(Math.pow(Math.abs(ca / AX), NP) + Math.pow(Math.abs(sa / CZ), NP), -1 / NP);
  const l = Math.hypot(rho, y);
  return shape(ca * rho / l, y / l, sa * rho / l, out);
}

// the caramel seam squeezing out around the sides, with a few fat drips
const BEAD_DRIPS = {
  1: [{ a: 1.18, len: 0.2, s: 0.085 }, { a: 0.62, len: 0.09, s: 0.06 }, { a: 0.12, len: 0.15, s: 0.075 }, { a: -0.95, len: 0.17, s: 0.08 }],
  "-1": [{ a: 2.05, len: 0.12, s: 0.07 }, { a: 2.75, len: 0.19, s: 0.085 }, { a: 3.6, len: 0.1, s: 0.06 }, { a: 4.25, len: 0.16, s: 0.08 }],
};
function buildBead(sgn) {
  const NA = 150, NJ = 12, pos = [], p = [0, 0, 0], p0 = [0, 0, 0];
  // the bead runs exactly from tear to tear around this half's outside
  const mid = sgn > 0 ? 0 : Math.PI, side = (a) => { shellSide(a, 0, p0); return sgn * (p0[0] - tearX(layerY(p0[0], p0[2]), p0[2])); };
  let aLo = mid, aHi = mid;
  while (aLo > mid - Math.PI / 2 - 0.4 && side(aLo - 0.008) > 0.004) aLo -= 0.008;
  while (aHi < mid + Math.PI / 2 + 0.4 && side(aHi + 0.008) > 0.004) aHi += 0.008;
  for (let i = 0; i <= NA; i++) {
    const a = lerp(aLo, aHi, i / NA), ca = Math.cos(a), sa = Math.sin(a);
    shellSide(a, 0, p0);
    const yc = layerY(p0[0], p0[2]);
    const fade = sstep(0, 0.025, i / NA) * sstep(1, 0.975, i / NA);
    let w = 0.002 + 0.07 * Math.max(0, fbm(ca * 2.4 + 3, sa * 2.4 + 7, 1.3, 3) - 0.42) + 0.02 * Math.max(0, vnoise(ca * 9, sa * 9, 4.2) - 0.5);
    let drip = 0, fat = 0;
    for (const d of BEAD_DRIPS[sgn]) {
      const g = Math.exp(-Math.pow(Math.abs(a - d.a) / d.s, 3));
      drip += d.len * g; fat += g;
    }
    fat = Math.min(1, fat);
    w += 0.04 * fat;
    w = w * fade - 0.03 * (1 - fade);
    drip *= fade;
    for (let j = 0; j <= NJ; j++) {
      const psi = Math.PI / 2 - Math.PI * (j / NJ), c = Math.cos(psi), s = Math.sin(psi);
      const vy = s > 0 ? HB * 0.9 * s : (HB * 0.9 + drip) * s;
      // drips are fattest near the bottom (teardrop), the band is a plain bulge
      const prof = s > 0 ? c : Math.pow(c, 0.7) * (1 + 0.35 * fat * Math.max(0, -s) * (drip > 0.03 ? 1 : 0));
      const out = (w + 0.016) * prof - 0.016;
      shellSide(a, clamp(yc + vy, -BY * 0.96, BY * 0.9), p);
      pos.push(p[0] + ca * out, yc + vy, p[2] + sa * out);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(gridIndex(NJ, NA));
  fixWinding(g, (nx, ny, nz, px, py, pz) => nx * px + nz * pz);
  g.computeVertexNormals();
  return g;
}

// glossy puddle: unit lumpy disc, scaled at runtime
function buildPuddle() {
  const NR = 16, NS_ = 72, pos = [];
  for (let j = 0; j <= NR; j++) {
    const rr = Math.pow(j / NR, 0.6);
    for (let i = 0; i <= NS_; i++) {
      const a = (i % NS_) / NS_ * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const R = 0.8 + 0.45 * (fbm(c * 1.1 + 2, s * 1.1 + 5, 3.3, 3) - 0.3) + 0.1 * (vnoise(c * 3.5 + 1, s * 3.5, 7.1) - 0.5);
      const r = rr * R;
      const h = Math.pow(Math.max(0, 1 - Math.pow(rr, 5)), 0.5) * (0.82 + 0.3 * vnoise(c * r * 2.5 + 4, s * r * 2.5 + 1, 2.2));
      pos.push(c * r, h, s * r);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(gridIndex(NS_, NR));
  fixWinding(g, (nx, ny) => ny);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let j = 0; j <= NR; j++) {
    const a = j * (NS_ + 1), b = a + NS_;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

/* ------------------------------------------------------------------ GLSL */
const GLSL_NOISE = /* glsl */ `
float h31(vec3 p){ p=fract(p*0.3183099+vec3(.1,.2,.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vn(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vn(p); p=p*2.03+vec3(17.1,3.3,9.7); a*=.5; } return s; }
float fbm2(vec3 p){ return .6*vn(p)+.4*vn(p*2.1+vec3(7.3,1.1,4.2)); }
vec3 h33(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
vec2 worley(vec3 p){ vec3 i=floor(p), f=fract(p); float d=9.; float id=0.;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
    vec3 g=vec3(float(x),float(y),float(z)); vec3 o=h33(i+g); vec3 r=g+o-f; float dd=dot(r,r);
    if(dd<d){ d=dd; id=fract(o.x*13.7+o.y*7.1+o.z*3.3); } }
  return vec2(sqrt(d),id); }
vec3 worley2(vec2 p){ vec2 i=floor(p), f=fract(p); float d1=9., d2=9., id=0.;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++){
    vec2 g=vec2(float(x),float(y)); vec3 o=h33(vec3(i+g,7.3)); vec2 r=g+o.xy-f; float dd=dot(r,r);
    if(dd<d1){ d2=d1; d1=dd; id=o.z; } else if(dd<d2){ d2=dd; } }
  return vec3(sqrt(d1),sqrt(d2),id); }
vec3 bwBump(vec3 N, float h, float k){
  vec3 dpdx=dFdx(-vViewPosition), dpdy=dFdy(-vViewPosition);
  float hx=dFdx(h), hy=dFdy(h);
  vec3 r1=cross(dpdy,N), r2=cross(N,dpdx); float det=dot(dpdx,r1);
  vec3 g=sign(det)*(hx*r1+hy*r2);
  return normalize(abs(det)*N-k*g);
}
`;

const GLSL_SURF = /* glsl */ `
uniform vec3 uTop, uTopPale, uCrumb, uCrumbLo, uHole, uCaramel, uCaramelDeep;
varying vec3 vP; varying vec3 vN0; varying float vS;
float bwH; float bwRough;
float layerY(float x, float z){ return .012+.034*sin(x*2.3+.5)*cos(z*1.9+1.)+.018*sin(z*4.1+x*3.3); }
// dense, moist, sandy cocoa crumb with small air pockets
vec3 crumbColor(vec3 p){
  vec3 q=p+.035*(vec3(vn(p*9.),vn(p*9.+5.),vn(p*9.+11.))-.5);
  vec2 w=worley(q*vec3(10.,12.,10.)); vec2 w2=worley(q*23.+3.);
  float hole=smoothstep(mix(.16,.36,fract(w.y*5.7)),.05,w.x)*step(.42,w.y);
  float hole2=smoothstep(.3,.1,w2.x)*step(.45,w2.y);
  float n=fbm(p*7.), g=vn(p*70.), g2=vn(p*150.+4.);
  vec3 col=mix(uCrumbLo,uCrumb,smoothstep(.28,.72,n));
  col*=.78+.34*g+.18*g2;                                  // sugary grain
  col+=vec3(.09,.04,.02)*smoothstep(.72,.95,g*g2*2.2);    // little glints
  float hh=max(hole,hole2*.7);
  col=mix(col,uHole,hh*.9);
  bwH=.03*n-.075*hole-.03*hole2+.012*g+.006*g2;
  bwRough=.84-.12*smoothstep(.5,.9,g);
  return col;
}
vec3 caramelPaint(vec3 col, vec3 p, float mask){
  float yl=layerY(p.x,p.z), d=p.y-yl;
  float edge=.014*(vn(p*11.)-.5)+.008*(vn(p*31.)-.5);
  float band=smoothstep(.074,.058,abs(d)+edge)*mask;
  float below=smoothstep(-.3,-.06,d)*step(d,0.)*mask;
  float streak=smoothstep(.45,.8,vn(vec3(p.x*13.,p.y*1.6,p.z*13.)));
  col*=1.-.3*below*(.4+.6*streak);                         // moist, soaked crumb under the layer
  col=mix(col,uCaramelDeep*.55,below*streak*.3);
  vec3 cc=mix(uCaramel,uCaramelDeep,smoothstep(.3,.75,fbm2(p*6.))*.7);
  cc*=.8+.2*smoothstep(.0,.07,abs(d));                     // darker where it meets the crumb
  col=mix(col,cc,band);
  bwH=mix(bwH,.02*(1.-d*d/.005),band); bwRough=mix(bwRough,.22,band);
  return col;
}
vec3 shellColor(vec3 p, vec3 N){
  float top=smoothstep(.5,.82,N.y), bot=smoothstep(-.55,-.85,N.y);
  vec3 side=crumbColor(p);
  float hs=bwH, rs=bwRough;
  side*=.86+.14*smoothstep(-.42,.2,p.y);
  side=caramelPaint(side,p,(1.-top)*(1.-bot));
  hs=bwH; rs=bwRough;
  // crackly, flaky, half-shiny top crust: thin plates separated by cracks
  vec2 pp=p.xz*2.6+.55*vec2(vn(p*2.6),vn(p*2.6+7.))+.1*vec2(vn(p*13.),vn(p*13.+3.));
  vec3 w1=worley2(pp), w2=worley2(pp*2.6+3.7);
  float m1=smoothstep(.34,.6,fbm2(p*1.2+3.)), m2=smoothstep(.45,.7,fbm2(p*2.1+8.));
  float crack=smoothstep(.1,.02,w1.y-w1.x)*m1;
  float crack2=smoothstep(.09,.02,w2.y-w2.x)*m2*.7;
  float ck=max(crack,crack2);
  float n=fbm(p*4.+2.), nf=fbm(p*17.);
  vec3 tc=mix(uTop,uTopPale,smoothstep(.3,.72,n)*.7+.3*w1.z-.1);
  tc*=.86+.3*nf;
  tc=mix(tc,uTopPale*1.25,smoothstep(.6,.8,nf)*.3);       // dry sugar bloom
  tc=mix(tc,uHole*1.6,ck*.9);
  tc*=1.-.3*smoothstep(.7,1.,max(abs(p.x)/.95,abs(p.z)/.92)); // darker baked rim
  float ht=.016*n+.005*nf-.045*ck+.02*w1.z*m1+.012*smoothstep(.0,.25,w1.y-w1.x)*m1;
  float rt=mix(.46,.74,smoothstep(.35,.7,fbm2(p*6.+5.)))+.3*ck;
  vec3 col=mix(side,tc,top);
  col=mix(col,uCrumbLo*.55,bot*.8);
  bwH=mix(hs,ht,top); bwRough=mix(rs,rt,top);
  return col;
}
vec3 faceColor(vec3 p){
  vec3 col=crumbColor(p);
  col*=1.06;
  col=caramelPaint(col,p,1.);
  // thin crust rind along the top of the tear
  float rind=smoothstep(.955,.992,vS+.01*(vn(p*20.)-.5))*smoothstep(.2,.34,p.y);
  col=mix(col,uTop*.85,rind); bwRough=mix(bwRough,.6,rind);
  bwRough-=.1; // freshly torn: moist
  return col;
}
`;

function brownieMaterial(isFace, uniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, envMapIntensity: 0.55 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aS; varying vec3 vP; varying vec3 vN0; varying float vS;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP=position; vN0=normal; vS=aS;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\n" + GLSL_NOISE + GLSL_SURF)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" +
        (isFace ? "diffuseColor.rgb=faceColor(vP);" : "diffuseColor.rgb=shellColor(vP,normalize(vN0));"))
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor=clamp(bwRough,.08,1.);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal=bwBump(normal,bwH,1.0);");
  };
  m.customProgramCacheKey = () => "bw-brownie-" + (isFace ? "face" : "shell");
  return m;
}

// thick, opaque-ish, glossy dulce de leche
function caramelMaterial(moving, fres = 1) {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xa5621c, roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.16,
    emissive: 0x5a2a06, emissiveIntensity: 0.22, envMapIntensity: 0.5,
  });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP=position;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vP;\n" + GLSL_NOISE)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + (moving ? "" :
        "diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.25,.08,.01),smoothstep(.32,.78,fbm(vP*4.5))*.5);"))
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + (moving ? "" : "normal=bwBump(normal,.006*fbm(vP*6.),1.);"))
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      { float fr=pow(1.-abs(dot(normalize(normal),normalize(vViewPosition))),2.4);
        totalEmissiveRadiance+=vec3(.6,.26,.04)*fr*${(0.1 * fres).toFixed(3)};          // warm light scattering at thin edges
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.5,.24,.05),fr*${(0.3 * fres).toFixed(3)}); }`);
  };
  m.customProgramCacheKey = () => "bw-caramel" + (moving ? "-m" : "") + fres;
  if (moving) m.side = THREE.DoubleSide;
  return m;
}

/* ------------------------------------------------------------------ environment (tiny, generated once) */
function makeEnv(renderer) {
  const s = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: "varying vec3 d; void main(){ d=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `varying vec3 d; void main(){ float t=d.y*.5+.5;
      vec3 c=mix(vec3(.55,.40,.42),vec3(1.05,.98,.95),smoothstep(.15,.95,t));
      c+=vec3(.25,.33,.36)*smoothstep(.2,1.,-d.z)*(1.-t); gl_FragColor=vec4(c,1.); }`,
  }));
  s.add(sky);
  const box = (c, i, x, y, z, w, h) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box(0xfff1de, 9, 6, 8, 5, 6, 6);     // warm key softbox
  box(0xffffff, 5, -7, 5, 3, 3, 7);    // strip
  box(0xcfe9ee, 5, -3, 4, -8, 7, 4);   // cool rim
  box(0xffffff, 3, 0, 9, 0, 5, 5);     // top
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.03);
  pm.dispose();
  s.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return rt;
}

/* ------------------------------------------------------------------ main */
export function mountBrownie(container, opts = {}) {
  const o = Object.assign({
    clickToOpen: true, autoRotate: true, rotation: -0.55, pitch: 0.5, open: 0,
    shadows: true, scale: 1, maxPixelRatio: 2,
  }, opts);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !!o.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { width: "100%", height: "100%", display: "block", touchAction: "pan-y", cursor: "grab", outline: "none", userSelect: "none", webkitUserSelect: "none", webkitTapHighlightColor: "transparent" });
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const envRT = makeEnv(renderer);
  scene.environment = envRT.texture;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const disposables = [envRT];
  const track = (x) => { disposables.push(x); return x; };

  // lights: warm key, cool rim, soft fill
  const key = new THREE.DirectionalLight(0xffe2bd, 2.5);
  key.position.set(3.2, 5.2, 3.4);
  key.castShadow = !!o.shadows;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.8, right: 2.8, top: 2.8, bottom: -2.8, near: 1, far: 14 });
  key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03; key.shadow.radius = 5;
  const rim = new THREE.DirectionalLight(0xbfe4ea, 1.7); rim.position.set(-3.5, 2.6, -4);
  const fill = new THREE.DirectionalLight(0xffe9ee, 0.9); fill.position.set(-4, 1.5, 3.5);
  const hemi = new THREE.HemisphereLight(0xfff6f2, 0xe9b9c8, 0.55);
  const rig = new THREE.Group(); rig.add(key, key.target, rim, fill, hemi); scene.add(rig);

  /* ---- build brownie */
  const uniforms = {
    uTop: { value: new THREE.Color(0x3d1d0d) }, uTopPale: { value: new THREE.Color(0x5f3520) },
    uCrumb: { value: new THREE.Color(0x4b2110) }, uCrumbLo: { value: new THREE.Color(0x2a1208) },
    uHole: { value: new THREE.Color(0x0d0402) },
    uCaramel: { value: new THREE.Color(0xb06a20) }, uCaramelDeep: { value: new THREE.Color(0x884a12) },
  };
  const shellMat = track(brownieMaterial(false, uniforms));
  const faceMat = track(brownieMaterial(true, uniforms));
  const caramelMat = track(caramelMaterial(false));
  const flowMat = track(caramelMaterial(true));
  const root = new THREE.Group(); scene.add(root);
  root.scale.setScalar(o.scale);

  const rimData = rimPoints();
  const ground = -BY;
  const D0 = 0.21; // how far behind the tear surface the caramel sheet's zero level sits
  const NU = 104, NV = 40, Y0 = -BY, Y1 = 0.2, ZW = 0.8;
  const halves = [];
  for (const sgn of [1, -1]) {
    const g = new THREE.Group(); g.matrixAutoUpdate = false;
    const crustGeo = track(buildCrust(sgn));
    const crust = new THREE.Mesh(crustGeo, shellMat);
    const face = new THREE.Mesh(track(buildFace(sgn, rimData)), faceMat);
    crust.castShadow = face.castShadow = crust.receiveShadow = face.receiveShadow = !!o.shadows;
    const bead = new THREE.Mesh(track(buildBead(sgn)), caramelMat);
    bead.receiveShadow = !!o.shadows;
    // dynamic caramel sheet oozing over the torn face (a height field on the tear surface)
    const nV = (NU + 1) * (NV + 1);
    const sp = new Float32Array(nV * 3), X0 = new Float32Array(nV);
    const cols = [];
    const DR = (sgn > 0
      ? [[-0.63, 0.06, 0.5, 0.14, 0.05], [-0.4, 0.075, 0.2, 0.32, 0.04], [-0.13, 0.09, 0.56, 0.05, 0.06], [0.13, 0.05, 0.3, 0.42, 0.036], [0.36, 0.08, 0.52, 0.2, 0.052], [0.6, 0.055, 0.15, 0.36, 0.04]]
      : [[-0.58, 0.07, 0.24, 0.3, 0.042], [-0.33, 0.085, 0.54, 0.1, 0.056], [-0.06, 0.05, 0.16, 0.4, 0.036], [0.2, 0.08, 0.5, 0.22, 0.05], [0.45, 0.06, 0.3, 0.34, 0.04], [0.66, 0.065, 0.5, 0.16, 0.048]]
    ).map((d, i) => ({ z: d[0], w: d[1], L: d[2], p0: d[3], a: d[4], ph: i * 1.7 + sgn, sp: 0.07 + 0.03 * hash3(i, sgn, 2.2), cur: 0, yl: layerY(0, d[0]) }));
    for (let iu = 0; iu <= NU; iu++) {
      const z = lerp(-ZW, ZW, iu / NU);
      cols.push({
        z, yl: layerY(tearX(0, z), z),
        hbU: HB * (1 + 0.25 * (vnoise(z * 5 + sgn, 2.1, 3.3) - 0.5)),
        hbD: HB * (1.15 + 0.7 * Math.max(0, vnoise(z * 3.4 + 4 * sgn, 7.7, 1.2) - 0.35)),
        bul: 0.035 + 0.05 * vnoise(z * 4.1 + 2 * sgn, 5.2, 8.8),
        zf: Math.pow(Math.max(0, 1 - Math.pow(Math.abs(z) / 0.78, 8)), 0.5),
        dr: DR.filter((d) => Math.abs(z - d.z) < d.w * 2.4 + 0.03),
      });
      for (let iv = 0; iv <= NV; iv++) {
        const y = lerp(Y0, Y1, iv / NV), k = iv * (NU + 1) + iu;
        X0[k] = tearX(y, z);
        sp[k * 3] = X0[k] + sgn * D0; sp[k * 3 + 1] = y; sp[k * 3 + 2] = z;
      }
    }
    const sheetGeo = track(new THREE.BufferGeometry());
    sheetGeo.setAttribute("position", new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage));
    sheetGeo.setIndex(gridIndex(NU, NV));
    {
      // orient: normals must point out of the face (towards -sgn x)
      const idx = sheetGeo.index.array;
      const a = idx[0] * 3, b = idx[1] * 3, c = idx[2] * 3;
      const nx = (sp[b + 1] - sp[a + 1]) * (sp[c + 2] - sp[a + 2]) - (sp[b + 2] - sp[a + 2]) * (sp[c + 1] - sp[a + 1]);
      if (nx * -sgn < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    }
    sheetGeo.computeVertexNormals();
    const sheet = new THREE.Mesh(sheetGeo, caramelMat);
    sheet.frustumCulled = false; sheet.receiveShadow = !!o.shadows;
    g.add(crust, face, bead, sheet);
    root.add(g);
    // lowest point vs tilt lookup so the half always rests on the ground
    const P = crustGeo.attributes.position.array, low = [];
    for (let k = 0; k <= 24; k++) {
      const th = -sgn * (k / 24) * 0.6, s = Math.sin(th), c = Math.cos(th);
      let m = 1e9;
      for (let i = 0; i < P.length; i += 9) { const y = P[i] * s + P[i + 1] * c; if (y < m) m = y; }
      low.push(m);
    }
    halves.push({ sgn, g, low, aMax: sgn > 0 ? 0.3 : 0.24, yaw: sgn > 0 ? 0.16 : 0.1, pos: new THREE.Vector3(), sheetGeo, sp, X0, cols, DR });
  }

  function updateSheet(h, p, t) {
    const { sgn, sp, X0, cols, DR } = h;
    const pb = 0.3 + 0.7 * sstep(0.0, 0.4, p);
    for (const d of DR) {
      d.cur = d.L * sstep(d.p0, d.p0 + 0.5, p) * (1 + 0.05 * Math.sin(t * 0.45 + d.ph)) + (d.L < 0.4 ? 0.035 * tGrow * sstep(0.6, 1, p) : 0);
      d.pulse = (t * d.sp + d.ph * 0.37) % 1.3; // a slow bulge crawling down each drip
    }
    for (let iu = 0; iu <= NU; iu++) {
      const c = cols[iu], z = c.z;
      const breathe = 1 + 0.05 * Math.sin(t * 0.8 + z * 4.0) * sstep(0.2, 0.6, p);
      const bulA = c.bul * pb * breathe * c.zf;
      const sagD = c.hbD * (0.75 + 0.45 * sstep(0.05, 0.7, p));
      for (let iv = 0; iv <= NV; iv++) {
        const k = iv * (NU + 1) + iu, y = sp[k * 3 + 1];
        const dy = y - c.yl;
        const e = dy > 0 ? dy / c.hbU : dy / sagD;
        // P: flat-topped plateau that brings the caramel up to the tear surface; R: the rounded bulge on top of it
        let P = 0, R = 0;
        if (e > -1 && e < 1) { const e2 = e * e; P = Math.sqrt(1 - e2 * e2 * e2) * c.zf; R = bulA * Math.pow(1 - e2, 0.75); }
        if (dy < 0 && c.dr.length) {
          let p4 = P * P; p4 *= p4; let r4 = R * R; r4 *= r4;
          for (const d of c.dr) {
            if (d.cur < 0.012) continue;
            const q = (d.yl - 0.03 - y) / d.cur;
            if (q < 0 || q > 1) continue;
            const tip = q > 0.72 ? Math.sqrt(Math.max(0, 1 - Math.pow((q - 0.72) / 0.28, 2))) : 1;
            const wq = d.w * (1 + 1.1 * Math.exp(-q * 7)) * (0.55 + 0.45 * tip) * (0.8 + 0.25 * Math.min(1, q * 3));
            const dz = (z - d.z - 0.04 * Math.sin(q * 4 + d.ph * 2.3) * Math.min(1, q * 2)) / wq;
            if (dz <= -1 || dz >= 1) continue;
            const bead = Math.exp(-Math.pow((q - 0.78) / 0.2, 2)) * (d.cur < d.L * 0.98 || d.L < 0.4 ? 1 : 0.3);
            const pulse = 0.35 * Math.exp(-Math.pow((q - d.pulse) / 0.13, 2));
            const d2 = dz * dz, tp = Math.pow(tip, 0.6);
            const pd = Math.sqrt(1 - d2 * d2 * d2) * tp, rd = d.a * (0.7 + 0.55 * bead + pulse) * Math.pow(1 - d2, 0.75) * tp;
            let t2 = pd * pd; p4 += t2 * t2; t2 = rd * rd; r4 += t2 * t2;
          }
          P = Math.min(1, Math.sqrt(Math.sqrt(p4))); R = Math.sqrt(Math.sqrt(r4));
        }
        const H = D0 * P + R;
        sp[k * 3] = X0[k] + sgn * (D0 - H);
      }
    }
    h.sheetGeo.attributes.position.needsUpdate = true;
    h.sheetGeo.computeVertexNormals();
  }

  /* ---- stretching caramel ropes between the halves */
  // z along the tear, r = radius, brk = openness at which it snaps (9 = never), sag multiplier
  const STR = [
    { z: -0.6, r: 0.066, brk: 0.55, sag: 1.2 },
    { z: -0.31, r: 0.08, brk: 9, sag: 3.8 },
    { z: -0.03, r: 0.085, brk: 9, sag: 1.15 },
    { z: 0.2, r: 0.07, brk: 0.8, sag: 1.5 },
    { z: 0.4, r: 0.076, brk: 9, sag: 4.6 },
    { z: 0.71, r: 0.055, brk: 0.4, sag: 1.4 },
  ];
  for (const s of STR) { s.y = layerY(tearX(0, s.z), s.z); s.x = tearX(s.y, s.z); }
  STR.forEach((s, i) => { const a = STR[i - 1], b = STR[i + 1]; s.terr = 0.56 * Math.max(a ? s.z - a.z : 0.2, b ? b.z - s.z : 0.2) * 0.98; });
  const NS = 18, RS = 14, ringV = RS + 1, tubeV = (NS + 1) * ringV;
  const sPos = new Float32Array(STR.length * 2 * tubeV * 3), sNor = new Float32Array(sPos.length);
  const sIdx = [];
  for (let t = 0; t < STR.length * 2; t++) {
    const base = t * tubeV;
    for (let j = 0; j < NS; j++) for (let i = 0; i < RS; i++) {
      const a = base + j * ringV + i, b = a + 1, c = a + ringV, d = c + 1;
      sIdx.push(a, b, c, b, d, c);
    }
  }
  const strandGeo = track(new THREE.BufferGeometry());
  strandGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
  strandGeo.setAttribute("normal", new THREE.BufferAttribute(sNor, 3).setUsage(THREE.DynamicDrawUsage));
  strandGeo.setIndex(sIdx);
  const strandMesh = new THREE.Mesh(strandGeo, flowMat);
  strandMesh.frustumCulled = false; strandMesh.castShadow = !!o.shadows;
  root.add(strandMesh);

  /* ---- puddle + falling drops */
  const puddleMat = track(caramelMaterial(false, 0.25));
  puddleMat.envMapIntensity = 0.2; puddleMat.clearcoat = 0.45; puddleMat.clearcoatRoughness = 0.14; puddleMat.roughness = 0.34; puddleMat.specularIntensity = 0.45; puddleMat.clearcoat = 0.22;
  const puddle = new THREE.Mesh(track(buildPuddle()), puddleMat);
  puddle.receiveShadow = !!o.shadows; puddle.visible = false; puddle.position.y = ground;
  root.add(puddle);
  const dropGeo = track(new THREE.SphereGeometry(1, 14, 10));
  const drops = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(dropGeo, flowMat); m.visible = false; root.add(m);
    drops.push({ m, period: 3.4 + 1.3 * i, off: i * 0.37 });
  }
  const tips = STR.map(() => [new THREE.Vector4(), new THREE.Vector4()]); // xyz + radius; w=0 when not dripping

  /* ---- crumbs */
  const crumbGeo = track(new THREE.IcosahedronGeometry(1, 1));
  { const p = crumbGeo.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = 0.7 + 0.6 * vnoise(x * 2 + 3, y * 2, z * 2 + 9); p.setXYZ(i, x * r, y * r * 0.8, z * r); }
    crumbGeo.computeVertexNormals(); }
  const crumbMat = track(new THREE.MeshStandardMaterial({ color: 0x5a2c17, roughness: 0.85, envMapIntensity: 0.5 }));
  const crumbMatB = track(new THREE.MeshStandardMaterial({ color: 0x3a1b0d, roughness: 0.9, envMapIntensity: 0.5 }));
  const crumbs = [];
  for (let i = 0; i < 22; i++) {
    const r = (k) => hash3(i * 1.7 + k, k * 3.1, 5.5);
    const m = new THREE.Mesh(crumbGeo, r(1) > 0.6 ? crumbMatB : crumbMat);
    m.castShadow = !!o.shadows; m.visible = false; root.add(m);
    const size = 0.016 + 0.045 * r(2) * r(2);
    crumbs.push({
      m, size, p0: 0.05 + 0.6 * r(3), dur: 0.16 + 0.12 * r(4),
      x0: (r(5) - 0.5) * 0.12, y0: 0.1 + 0.3 * r(6), z0: (r(7) - 0.5) * 1.5,
      vx: (r(8) - 0.5) * 0.7, vz: (r(9) - 0.5) * 0.6 + 0.1, spin: 3 + 9 * r(10), ax: r(11), az: r(12),
    });
  }

  /* ---- shadows on the "table" */
  const blobShadowMat = track(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { c1: { value: new THREE.Vector3() }, c2: { value: new THREE.Vector3() }, col: { value: new THREE.Color(0x4a1f2c) } },
    vertexShader: "varying vec2 vXZ; void main(){ vXZ=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `uniform vec3 c1,c2; uniform vec3 col; varying vec2 vXZ;
      float bl(vec3 c){ vec2 d=(vXZ-c.xy)/vec2(c.z*.72,c.z*1.2); float r=pow(dot(d*d,d*d),.5); return exp(-r*2.2)*.8+exp(-r*.8)*.2; }
      void main(){ float a=clamp(max(bl(c1),bl(c2))+.35*min(bl(c1),bl(c2)),0.,.85); gl_FragColor=vec4(col,a*.6); }`,
  }));
  const planeGeo = track(new THREE.PlaneGeometry(9, 9));
  const blobShadow = new THREE.Mesh(planeGeo, blobShadowMat);
  blobShadow.rotation.x = -Math.PI / 2; blobShadow.position.y = ground + 0.004; blobShadow.renderOrder = -1;
  root.add(blobShadow);
  let castPlane = null;
  if (o.shadows) {
    castPlane = new THREE.Mesh(planeGeo, track(new THREE.ShadowMaterial({ color: 0x5a2238, opacity: 0.22 })));
    castPlane.rotation.x = -Math.PI / 2; castPlane.position.y = ground + 0.002; castPlane.receiveShadow = true; castPlane.renderOrder = -2;
    root.add(castPlane);
  }

  /* ---- pose as a function of openness p (and time, for the slow ooze) */
  const m4 = new THREE.Matrix4(), mR = new THREE.Matrix4(), mY = new THREE.Matrix4();
  const va = new THREE.Vector3(), vb = new THREE.Vector3();
  const T = new THREE.Vector3(), Nn = new THREE.Vector3(), Bn = new THREE.Vector3(), REF = new THREE.Vector3(0, 0, 1);
  const cA = new Float32Array((NS + 1) * 3), rA = new Float32Array(NS + 1), wA = new Float32Array(NS + 1);
  let tGrow = 0; // 0..1, creeps up while it sits open

  function writeTube(tubeIndex) {
    const base = tubeIndex * tubeV * 3;
    for (let j = 0; j <= NS; j++) {
      const j0 = Math.max(0, j - 1), j1 = Math.min(NS, j + 1);
      T.set(cA[j1 * 3] - cA[j0 * 3], cA[j1 * 3 + 1] - cA[j0 * 3 + 1], cA[j1 * 3 + 2] - cA[j0 * 3 + 2]);
      if (T.lengthSq() < 1e-10) T.set(0, -1, 0); T.normalize();
      Nn.crossVectors(T, REF); if (Nn.lengthSq() < 1e-6) Nn.set(1, 0, 0); Nn.normalize();
      Bn.crossVectors(T, Nn);
      const rn = rA[j], rb = rA[j] * wA[j]; // rb: along the tear, so the caramel starts out as a sheet
      for (let i = 0; i <= RS; i++) {
        const a = (i / RS) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const k = base + (j * ringV + i) * 3;
        sPos[k] = cA[j * 3] + (Nn.x * ca * rn + Bn.x * sa * rb);
        sPos[k + 1] = cA[j * 3 + 1] + (Nn.y * ca * rn + Bn.y * sa * rb);
        sPos[k + 2] = cA[j * 3 + 2] + (Nn.z * ca * rn + Bn.z * sa * rb);
        let nx = Nn.x * ca * rb + Bn.x * sa * rn, ny = Nn.y * ca * rb + Bn.y * sa * rn, nz = Nn.z * ca * rb + Bn.z * sa * rn;
        const l = Math.hypot(nx, ny, nz) || 1;
        sNor[k] = nx / l; sNor[k + 1] = ny / l; sNor[k + 2] = nz / l;
      }
    }
  }

  function applyPose(pRaw, t) {
    const p = clamp(pRaw, 0, 1.12), pc = Math.min(1, p);
    const sep = 0.5 * Math.pow(p, 1.3);
    for (const h of halves) {
      const a = h.aMax * sstep(0, 0.65, p) * (1 - 0.3 * sstep(0.65, 1, pc)) * (p > 1 ? 1 + (p - 1) * 0.8 : 1);
      const yaw = h.yaw * sstep(0.05, 0.9, p);
      const d = BY * Math.sin(a) + sep;
      const li = clamp(a / 0.6, 0, 1) * 24, l0 = Math.floor(li), l1 = Math.min(24, l0 + 1);
      const lowY = lerp(h.low[l0], h.low[l1], li - l0);
      mR.makeRotationZ(-h.sgn * a); mY.makeRotationY(h.sgn * yaw);
      m4.makeTranslation(h.sgn * d, ground - lowY, 0.04 * p * h.sgn).multiply(mY).multiply(mR);
      h.g.matrix.copy(m4); h.g.matrixWorldNeedsUpdate = true;
      h.pos.set(h.sgn * 0.47, 0, 0).applyMatrix4(m4);
      updateSheet(h, pc, t);
    }
    const u = blobShadowMat.uniforms;
    u.c1.value.set(halves[0].pos.x - 0.02, -halves[0].pos.z, 1.0);
    u.c2.value.set(halves[1].pos.x + 0.02, -halves[1].pos.z, 1.0);

    // ropes: one wide sheet at first, splitting into ropes that sag, neck and snap
    strandMesh.visible = p > 0.02;
    if (strandMesh.visible) {
      const floor = ground + 0.018;
      STR.forEach((s, si) => {
        va.set(s.x + 0.035, s.y, s.z).applyMatrix4(halves[0].g.matrix);
        vb.set(s.x - 0.035, s.y, s.z).applyMatrix4(halves[1].g.matrix);
        const dist = va.distanceTo(vb);
        const sag = s.sag * (0.04 * dist + 0.16 * dist * dist) * sstep(0.06, 0.55, p) * (1 + 0.035 * Math.sin(t * 0.7 + si * 1.9));
        const k = sstep(s.brk, s.brk + 0.06, p); // 0 bridging .. 1 snapped
        const drape = sstep(2, 3.5, s.sag), sagPow = lerp(0.85, 0.7, drape * sstep(0.35, 0.8, p));
        // where the sagging rope meets the puddle: each side then pours down to that point and ends there
        const cTouch = sag > 1e-4 ? Math.pow(Math.max(0, (Math.min(va.y, vb.y) - floor) / sag), 1 / sagPow) : 2;
        const tEnd = cTouch >= 1 ? 0.5 : Math.max(0.24, (1 - Math.sqrt(1 - cTouch)) / 2 * 1.06);
        const touch = cTouch >= 1 ? 0 : sstep(1, 0.8, cTouch);
        const thin = Math.max(lerp(0.22, 0.42, drape), 0.1 + 0.75 / (1 + 3.2 * dist * dist)) * (1 - 0.45 * sstep(s.brk - 0.14, s.brk, p));
        const appear = sstep(0.02, 0.1, p);
        for (let h = 0; h < 2; h++) {
          const A = h ? vb : va, sg = h ? -1 : 1;
          const dripLen = (0.13 + 0.05 * s.sag + 0.03 * Math.sin(t * 0.35 + si * 2.3 + h) + 0.04 * tGrow) * (0.55 + 0.45 * k);
          for (let j = 0; j <= NS; j++) {
            const uu = j / NS, tt = h ? 1 - uu * tEnd : uu * tEnd;
            // bridging curve (heavy: sags most where it is thinnest)
            const bx = lerp(va.x, vb.x, tt), by = lerp(va.y, vb.y, tt) - sag * Math.pow(4 * tt * (1 - tt), sagPow), bz = lerp(va.z, vb.z, tt);
            const flare = s.r * 0.5 * Math.exp(-uu / 0.09);
            const br = (s.r * (thin + (1 - thin) * Math.pow(1 - uu, lerp(1.6, 3, drape))) + flare) * (1 + 0.5 * touch * Math.exp(-Math.pow((1 - uu) / 0.16, 2))) * Math.sqrt(1 - touch * Math.pow(uu, 6));
            // snapped: sags off its own half as a fat tapering tongue
            const dx = A.x - sg * (0.07 + 0.04 * s.sag * 0.3) * (1 - Math.exp(-uu * 2.2)), dy = A.y - dripLen * Math.pow(uu, 1.25), dz = A.z;
            let dr = s.r * (0.34 + 0.62 * Math.pow(1 - uu, 1.4)) + flare + s.r * 0.16 * Math.exp(-Math.pow((uu - 0.8) / 0.17, 2));
            dr *= Math.pow(Math.max(0, 1 - Math.pow(uu, 7)), 0.5);
            cA[j * 3] = lerp(bx, dx, k); cA[j * 3 + 1] = Math.max(floor - 0.006, lerp(by, dy, k)); cA[j * 3 + 2] = lerp(bz, dz, k);
            const rr = lerp(br, dr, k) * appear;
            // webbing: one continuous sheet while the gap is small, pulling back into fat fillets at the roots
            const web = 1 / (1 + Math.pow(dist / (0.22 + 0.5 * Math.pow(1 - uu, 3)), 2));
            rA[j] = rr;
            wA[j] = lerp(Math.max(1.1, lerp(rr, s.terr, web) / Math.max(1e-4, rr)), 1.25, k);
          }
          tips[si][h].set(cA[NS * 3 - 3], cA[NS * 3 - 2], cA[NS * 3 - 1], k > 0.97 ? s.r : 0);
          writeTube(si * 2 + h);
        }
      });
      strandGeo.attributes.position.needsUpdate = true; strandGeo.attributes.normal.needsUpdate = true;
    }

    // puddle: grows with p and keeps creeping while open
    const pg = sstep(0.2, 0.95, pc);
    puddle.visible = pg > 0.001;
    if (puddle.visible) {
      const grow = 1 + 0.14 * tGrow;
      puddle.scale.set((0.1 + 1.05 * sep * (0.5 + 0.5 * pg)) * grow, 0.02 + 0.035 * pg + 0.006 * tGrow, (0.2 + 0.5 * pg) * grow);
      puddle.position.set(0.01, ground - 0.004, 0.02);
    }
    // slow drops letting go of the snapped tongues
    const dripping = [];
    for (const tp of tips) for (const v of tp) if (v.w > 0) dripping.push(v);
    drops.forEach((d, i) => {
      const v = dripping[(i * 3 + 1) % Math.max(1, dripping.length)];
      const f = ((t / d.period + d.off) % 1);
      d.m.visible = !!v && p > 0.9 && f > 0.62 + 0.38 * 0.45;
      if (!d.m.visible) return;
      const g = (f - 0.62) / 0.38, fall = g < 0.45 ? 0 : Math.pow((g - 0.45) / 0.55, 2);
      const r = v.w * (g < 0.45 ? 0.25 + 0.3 * (g / 0.45) : 0.55) * sstep(1.0, 0.8, fall);
      const y = lerp(v.y - r * 0.4, ground + 0.03, fall);
      d.m.position.set(v.x, y, v.z);
      d.m.scale.set(r, r * (1.25 + 0.5 * Math.min(1, fall * 4)), r);
      if (fall >= 0.999) d.m.visible = false;
    });

    // crumbs: deterministic in p so scrubbing works
    for (const c of crumbs) {
      const tt = clamp((p - c.p0) / c.dur, 0, 1);
      c.m.visible = p > c.p0;
      if (!c.m.visible) continue;
      const yEnd = ground + c.size * 0.6;
      c.m.position.set(c.x0 + c.vx * tt, lerp(c.y0, yEnd, tt * tt), c.z0 + c.vz * tt);
      c.m.rotation.set(c.ax * 6 + c.spin * tt, c.az * 6, c.spin * 0.7 * tt);
      c.m.scale.setScalar(c.size * Math.min(1, (p - c.p0) * 40));
    }
  }

  /* ---- interaction state */
  let open = clamp(o.open, 0, 1), target = open, vel = 0, springy = false, lastApplied = -1;
  let yaw = o.rotation, yawVel = 0, pitch = o.pitch, pitchTarget = o.pitch;
  let lastInteract = -1e9, autoBlend = o.autoRotate ? 1 : 0;
  let dragging = false, dragMode = 0, pid = null, sx = 0, sy = 0, lx = 0, ly = 0, st = 0, moved = 0, lt = 0;

  const onDown = (e) => {
    if (e.button !== undefined && e.button > 0) return;
    pid = e.pointerId; dragging = true; dragMode = 0; moved = 0;
    sx = lx = e.clientX; sy = ly = e.clientY; st = lt = performance.now();
  };
  const onMove = (e) => {
    if (!dragging || e.pointerId !== pid) return;
    const dx = e.clientX - lx, dy = e.clientY - ly, now = performance.now();
    moved = Math.max(moved, Math.hypot(e.clientX - sx, e.clientY - sy));
    if (!dragMode && moved > 6) {
      const horiz = Math.abs(e.clientX - sx) >= Math.abs(e.clientY - sy);
      if (e.pointerType === "touch" && !horiz) { dragging = false; return; } // let the page scroll
      dragMode = 1; canvas.style.cursor = "grabbing";
      try { canvas.setPointerCapture(pid); } catch (_) {}
    }
    if (dragMode) {
      const w = canvas.clientWidth || 300, k = (Math.PI * 1.6) / w;
      yaw += dx * k;
      const dt = Math.max(1, now - lt) / 1000;
      yawVel = lerp(yawVel, (dx * k) / dt, 0.5);
      if (e.pointerType !== "touch") pitchTarget = clamp(pitchTarget + dy * k * 0.6, 0.08, 1.05);
      lastInteract = now;
    }
    lx = e.clientX; ly = e.clientY; lt = now;
  };
  const onUp = (e) => {
    if (e.pointerId !== pid) return;
    const wasTap = dragging && !dragMode && moved <= 6 && performance.now() - st < 500;
    if (dragMode && performance.now() - lt > 80) yawVel = 0;
    dragging = false; dragMode = 0; canvas.style.cursor = "grab";
    try { canvas.releasePointerCapture(pid); } catch (_) {}
    if (wasTap && e.type === "pointerup" && o.clickToOpen !== false) {
      target = target > 0.5 ? 0 : 1; springy = true; lastInteract = performance.now() - 1200;
    }
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);

  /* ---- sizing */
  let W = 0, H = 0;
  function resize() {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    if (w === W && h === H) return;
    W = w; H = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, o.maxPixelRatio));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function placeCamera() {
    const tanH = Math.tan((camera.fov * Math.PI) / 360);
    const dist = Math.max(1.5 / tanH, 2.2 / (tanH * camera.aspect)) * o.scale;
    const ty = -0.1 * o.scale;
    camera.position.set(0, ty + Math.sin(pitch) * dist, Math.cos(pitch) * dist);
    camera.lookAt(0, ty, 0);
  }

  /* ---- loop */
  let raf = 0, visible = true, disposed = false, last = 0, clock = 0;
  function frame(now) {
    raf = 0;
    if (disposed) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    clock += dt;
    // openness
    if (springy) {
      const sub = 2;
      for (let i = 0; i < sub; i++) { vel += (-46 * (open - target) - 9 * vel) * (dt / sub); open += vel * (dt / sub); }
      if (Math.abs(open - target) < 0.0005 && Math.abs(vel) < 0.002) { open = target; vel = 0; }
    } else { open += (target - open) * (1 - Math.exp(-dt * 12)); if (Math.abs(target - open) < 0.0005) open = target; }
    tGrow += ((open > 0.6 ? 1 : 0) - tGrow) * (1 - Math.exp(-dt * (open > 0.6 ? 0.16 : 2.5)));
    // orbit
    if (!dragMode) {
      yaw += yawVel * dt; yawVel *= Math.exp(-dt * 2.6);
      const idle = o.autoRotate && performance.now() - lastInteract > 2200 ? 1 : 0;
      autoBlend += (idle - autoBlend) * (1 - Math.exp(-dt * 1.5));
      yaw += autoBlend * 0.22 * dt;
    }
    pitch += (pitchTarget - pitch) * (1 - Math.exp(-dt * 10));
    root.rotation.y = yaw;
    // the caramel keeps moving while there is any gap, so re-pose every frame then
    if (Math.abs(open - lastApplied) > 1e-5 || open > 0.02) { applyPose(open, clock); lastApplied = open; }
    resize(); placeCamera();
    renderer.render(scene, camera);
    schedule();
  }
  function schedule() { if (!raf && visible && !disposed) raf = requestAnimationFrame(frame); }

  const ro = new ResizeObserver(() => { resize(); schedule(); });
  ro.observe(container);
  const io = new IntersectionObserver((es) => {
    visible = es[es.length - 1].isIntersecting;
    if (visible) { last = 0; schedule(); } else if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }, { rootMargin: "80px" });
  io.observe(container);
  const onCtxLost = (e) => e.preventDefault();
  canvas.addEventListener("webglcontextlost", onCtxLost);

  resize(); applyPose(open, 0); lastApplied = open; placeCamera();
  schedule();

  return {
    /** p in 0..1. Pass {spring:true} for a bouncy move, {immediate:true} to jump. */
    setOpen(p, how = {}) {
      target = clamp(+p || 0, 0, 1); springy = !!how.spring;
      if (how.immediate) { open = target; vel = 0; }
      schedule();
    },
    getOpen: () => open,
    toggle() { target = target > 0.5 ? 0 : 1; springy = true; schedule(); },
    setRotation(r) { yaw = r; yawVel = 0; schedule(); },
    canvas,
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp); canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("webglcontextlost", onCtxLost);
      for (const d of disposables) d.dispose && d.dispose();
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
}
