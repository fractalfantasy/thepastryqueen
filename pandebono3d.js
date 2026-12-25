// pandebono3d.js — procedural 3D pan de bono that tears open to reveal guava.
// Usage: import { mountPanDeBono } from "./pandebono3d.js";
//        const pdb = mountPanDeBono(el, { clickToOpen: true }); pdb.setOpen(0.6);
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

/* ------------------------------------------------------------------ roll shape */
// direction (unit) -> surface point of the whole roll
function shape(dx, dy, dz, out) {
  const n1 = fbm(dx * 1.3 + 4.1, dy * 1.3 + 1.7, dz * 1.3 + 8.3) - 0.47;
  const n2 = vnoise(dx * 3.7 + 11, dy * 3.7 + 5, dz * 3.7 + 2) - 0.5;
  const n3 = vnoise(dx * 9 + 3, dy * 9 + 7, dz * 9 + 13) - 0.5;
  const r = 1 + 0.17 * n1 + 0.06 * n2 + 0.016 * n3;
  let x = dx * r, y = dy * r * 0.8, z = dz * r * 0.95;
  const c = 0.4, k = 0.12;
  if (y < -c) y = -c - k * Math.tanh((-c - y) / k);
  const f = 1 + 0.06 * sstep(0.3, -0.5, y);
  out[0] = x * f; out[1] = y; out[2] = z * f;
  return out;
}
// seam polar angle (from +X) as a function of azimuth phi
function seamTheta(phi) {
  const c = Math.cos(phi), s = Math.sin(phi);
  return Math.PI / 2
    + 0.34 * (vnoise(c * 1.3 + 5, s * 1.3 + 9, 3.3) - 0.5)
    + 0.22 * (vnoise(c * 3.1 + 1, s * 3.1 + 2, 7.7) - 0.5)
    + 0.07 * (vnoise(c * 9 + 4, s * 9 + 6, 1.1) - 0.5);
}
const dirOf = (theta, phi, out) => {
  const st = Math.sin(theta);
  out[0] = Math.cos(theta); out[1] = st * Math.cos(phi); out[2] = st * Math.sin(phi);
  return out;
};

const SEG_PHI = 96, SEG_TH = 52, SEG_S = 36, SEG_C = 16; // SEG_C rings line the cavity, the rest reach the crust

function fixWinding(geo, wantSign /* fn(nx,ny,nz,px,py,pz) > 0 when ok */) {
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
      const ts = seamTheta(phi);
      const th = sgn > 0 ? u * ts : ts + u * (Math.PI - ts);
      dirOf(th, phi, d);
      shape(d[0], d[1], d[2], p);
      pos.push(p[0], p[1], p[2]);
      // analytic-ish normal by finite differences on the sphere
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
      if (nx * d[0] + ny * d[1] + nz * d[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
      nor.push(nx, ny, nz);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aS", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
  g.setAttribute("aG", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(9), 1));
  g.setIndex(gridIndex(SEG_PHI, SEG_TH));
  fixWinding(g, (nx, ny, nz, px, py, pz) => nx * px + ny * py * 1.5 + nz * pz);
  return g;
}

function rimPoints() {
  const pts = [], d = [0, 0, 0];
  let cy = 0, cz = 0, cx = 0;
  for (let i = 0; i < SEG_PHI; i++) {
    const phi = i / SEG_PHI * Math.PI * 2;
    dirOf(seamTheta(phi), phi, d);
    const p = shape(d[0], d[1], d[2], [0, 0, 0]);
    pts.push(p); cx += p[0]; cy += p[1]; cz += p[2];
  }
  return { pts, C: [cx / SEG_PHI, cy / SEG_PHI, cz / SEG_PHI] };
}

// how far (in s) the jam reaches along each azimuth: lumpy edge, smeared downward
function jamEdge(sgn, phi) {
  const c = Math.cos(phi), sn = Math.sin(phi);
  return 0.5 + 0.14 * (vnoise(c * 1.5 + sgn * 5, sn * 1.5 + 2, 3.1) - 0.5)
    + 0.07 * (vnoise(c * 3.2 + sgn * 2, sn * 3.2 + 7, 1.3) - 0.5)
    + 0.03 * Math.pow(Math.max(0, -c), 2);
}
function facePos(sgn, s, i, rim, out, smooth) {
  const { pts, C } = rim, R = pts[i % SEG_PHI];
  let x = lerp(C[0], R[0], s * s * s), y = lerp(C[1], R[1], s), z = lerp(C[2], R[2], s); // seam jaggedness fades inward
  // shared tear relief (both halves follow it, so they mate when closed)
  const s4 = s * s * s * s;
  x += 0.2 * (fbm(y * 2.2 + 3, z * 2.2 + 8, 1.5, 3) - 0.47) * (1 - s4);
  // own bumpy, slightly hollowed crumb (always recedes into own half)
  const lip = sstep(1.0, 0.9, s);
  const lump = fbm(y * 5.5 + sgn * 9, z * 5.5 + 2, 4.4 + sgn, 3);
  const big = vnoise(y * 2.2 + sgn * 3, z * 2.2, 6.1);
  const gr = s / jamEdge(sgn, (i % SEG_PHI) / SEG_PHI * Math.PI * 2);
  x += sgn * lip * (0.03 + 0.16 * Math.max(0, lump - 0.28) * sstep(0.85, 1.35, gr) + 0.1 * big);
  // the air pocket in the middle of the roll: a rounded hollow in each half
  x += sgn * (0.34 * (gr < 1 ? Math.pow(1 - gr * gr, 0.5) : 0) * (1 + 0.25 * (big - 0.5)) + 0.025 * sstep(1.4, 1.0, gr));
  out[0] = x; out[1] = y; out[2] = z; out[3] = gr;
  return out;
}
function weldWrap(g, rows) {
  const n = g.attributes.normal;
  for (let j = 0; j <= rows; j++) {
    const a = j * (SEG_PHI + 1), b = a + SEG_PHI;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
}
// ring j -> s, with ring SEG_C sitting exactly on the cavity edge for every azimuth
function ringS(j, sg) {
  if (j <= SEG_C) return sg * Math.sin((j / SEG_C) * Math.PI / 2) ** 0.8;
  return sg + (1 - sg) * Math.pow((j - SEG_C) / (SEG_S - SEG_C), 0.9);
}
// thin guava coat on the cavity walls, pooled at the bottom, patchy near the rim (shader discards)
function buildJam(sgn, rim) {
  const pos = [], aT = [], q = [0, 0, 0, 0], Cy = rim.C[1];
  for (let j = 0; j <= SEG_C; j++) for (let i = 0; i <= SEG_PHI; i++) {
    const phi = (i % SEG_PHI) / SEG_PHI * Math.PI * 2, sg = jamEdge(sgn, phi);
    facePos(sgn, ringS(j, sg), i, rim, q);
    pos.push(q[0], q[1], q[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(gridIndex(SEG_PHI, SEG_C));
  fixWinding(g, (nx) => -sgn * nx);
  g.computeVertexNormals(); weldWrap(g, SEG_C);
  const P = g.attributes.position, N = g.attributes.normal;
  for (let j = 0; j <= SEG_C; j++) for (let i = 0; i <= SEG_PHI; i++) {
    const k = j * (SEG_PHI + 1) + i, t = Math.sin((j / SEG_C) * Math.PI / 2) ** 0.8;
    const x = P.getX(k), y = P.getY(k), z = P.getZ(k);
    let nx = N.getX(k), ny = N.getY(k), nz = N.getZ(k);
    if (j === 0) { nx = -sgn; ny = 0; nz = 0; }
    const low = sstep(0.02, -0.2, y - Cy);                       // toward the floor of the cavity
    const lum = fbm(y * 7 + sgn * 4, z * 7 + 1, x * 7, 2) - 0.47;
    const th = 0.012 + 0.012 * lum + 0.06 * low * low * (0.6 + 0.4 * (1 - t));
    P.setXYZ(k, x + nx * th, y + ny * th + 0.02 * low * low, z + nz * th);
    aT.push(t - 0.42 * low);
  }
  g.setAttribute("aT", new THREE.Float32BufferAttribute(aT, 1));
  g.computeVertexNormals(); weldWrap(g, SEG_C);
  return g;
}

function buildFace(sgn, rim) {
  const pos = [], aS = [], aG = [], q = [0, 0, 0, 0];
  for (let j = 0; j <= SEG_S; j++) {
    for (let i = 0; i <= SEG_PHI; i++) {
      const s = ringS(j, jamEdge(sgn, (i % SEG_PHI) / SEG_PHI * Math.PI * 2));
      facePos(sgn, s, i, rim, q);
      pos.push(q[0], q[1], q[2]); aS.push(s); aG.push(q[3]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aS", new THREE.Float32BufferAttribute(aS, 1));
  g.setAttribute("aG", new THREE.Float32BufferAttribute(aG, 1));
  g.setIndex(gridIndex(SEG_PHI, SEG_S));
  fixWinding(g, (nx) => -sgn * nx);
  g.computeVertexNormals();
  // weld normals across the phi wrap seam
  const n = g.attributes.normal;
  for (let j = 0; j <= SEG_S; j++) {
    const a = j * (SEG_PHI + 1), b = a + SEG_PHI;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

function buildBlob(seed, sx, sy, sz, amp = 0.16) {
  const g = new THREE.SphereGeometry(1, 36, 26);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = 1 + amp * (fbm(x * 1.5 + seed, y * 1.5 + 3, z * 1.5 + 7, 2) - 0.47) * 2;
    const droop = y < 0 ? 1 + 0.18 * -y : 1; // heavier at the bottom
    p.setXYZ(i, x * r * sx * droop, y * r * sy, z * r * sz * droop);
  }
  g.computeVertexNormals();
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
vec3 pdbBump(vec3 N, float h, float k){
  vec3 dpdx=dFdx(-vViewPosition), dpdy=dFdy(-vViewPosition);
  float hx=dFdx(h), hy=dFdy(h);
  vec3 r1=cross(dpdy,N), r2=cross(N,dpdx); float det=dot(dpdx,r1);
  vec3 g=sign(det)*(hx*r1+hy*r2);
  return normalize(abs(det)*N-k*g);
}
`;

const GLSL_SURF = /* glsl */ `
uniform vec3 uCream, uPale, uGold, uBrown, uCrumb, uCrumbLo, uHole, uStain;
varying vec3 vP; varying vec3 vN0; varying float vS; varying float vG;
float pdbH; float pdbRough;
vec3 crustColor(vec3 p, float top){
  float n=fbm(p*2.6), nf=fbm(p*11.);
  vec3 col=mix(uCream,uPale,smoothstep(.3,.68,n));
  float g=smoothstep(.47,.7,fbm(p*1.7+vec3(5.2))+.1*top);
  col=mix(col,uGold,g*.62);
  float cap=smoothstep(.12,.72,top+.5*(fbm(p*2.3+vec3(1.7))-.47)+.22*(vn(p*7.)-.5));
  vec3 capCol=mix(uGold,uBrown,smoothstep(.38,.7,fbm(p*5.+9.))*.62);
  col=mix(col,capCol,cap*.78);
  float bot=smoothstep(-.18,-.5,p.y);
  col=mix(col,uGold,bot*.65); col=mix(col,uBrown,smoothstep(-.4,-.54,p.y)*.35);
  vec3 q=p+.14*(vec3(vn(p*5.),vn(p*5.+9.),vn(p*5.+21.))-.5)+.03*(vec3(vn(p*16.),vn(p*16.+4.),vn(p*16.+2.))-.5);
  vec2 w=vec2(1.,0.);
  float present=step(.2,w.y);
  float sz=mix(.14,.4,fract(w.y*7.3));
  float fleck=0.;
  vec3 fc=mix(uGold,uBrown,smoothstep(.45,1.,fleck)*fract(w.y*3.1));
  col=mix(col,fc,fleck*.92);
  vec2 w2=vec2(1.,0.);
  float bl=0.;
  col=mix(col,uBrown,bl*.6*(.25+.75*g+.3*bot));
  float pit=0.;
  col=mix(col,uPale,pit*.5);
  vec3 cw=p*2.6+.5*vec3(vn(p*5.),vn(p*5.+3.),vn(p*5.+8.))+.1*vec3(vn(p*23.),vn(p*23.+3.),vn(p*23.+8.));
  float rd=1.-abs(2.*vn(cw)-1.);
  float crack=smoothstep(.972,.998,rd)*smoothstep(.05,.55,top)*smoothstep(.4,.58,fbm2(p*1.1+3.));
  col=mix(col,uGold*.9,crack*.45);
  col=mix(col,vec3(1.,.985,.95),.2*smoothstep(.42,.75,nf)*(.45+.55*top)*(1.-fleck)*(1.-.7*cap));
  pdbH=.016*nf+.012*(n-.5)+.007*fleck+.004*bl-.012*pit-.022*crack;
  pdbRough=.95-.3*fleck;
  return col;
}
vec3 crumbColor(vec3 p){
  vec3 q=p+.05*(vec3(vn(p*9.),vn(p*9.+5.),vn(p*9.+11.))-.5);
  vec3 qs=q*vec3(1.,.75,1.); vec2 w=worley(qs*6.); vec2 w2=worley(qs*14.+3.);
  float hole=smoothstep(mix(.2,.42,fract(w.y*5.7)),.1,w.x)*step(.25,w.y);
  float hole2=smoothstep(.34,.14,w2.x)*step(.35,w2.y);
  float n=fbm(p*6.);
  vec3 col=mix(uCrumb,uCrumbLo,smoothstep(.25,.75,n));
  float hh=max(hole,hole2*.75);
  col=mix(col,uHole,hh*.8); col*=1.-.08*smoothstep(.55,.25,w.x);
  col+=.05*smoothstep(.5,.2,w.x)*(1.-hh); // glossy stretched cheese walls
  pdbH=.035*n-.1*hole-.04*hole2+.012*vn(p*30.);
  pdbRough=.78;
  // guava bleeding into the crumb around the core
  float sn=vG+.5*(fbm2(p*5.+2.)-.5);
  float st=smoothstep(1.3,.92,sn);
  col*=1.-.3*smoothstep(1.02,.35,vG);              // it gets darker down in the hollow
  col=mix(col,uStain,st*.7);
  col=mix(col,uStain*.6,smoothstep(.95,.6,sn)*.7);
  pdbRough=mix(pdbRough,.3,st);
  // crust rind
  float rind=smoothstep(.9,.965,vS+.02*(n-.5));
  vec3 cc=mix(uGold,uCream,.45);
  col=mix(col,cc,rind); col=mix(col,uGold*.8,smoothstep(.975,1.,vS)*.6);
  pdbH*=1.-rind; pdbRough=mix(pdbRough,.92,rind);
  return col;
}
`;

function breadMaterial(isFace, uniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, envMapIntensity: 0.42 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aS; attribute float aG; varying vec3 vP; varying vec3 vN0; varying float vS; varying float vG;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP=position; vN0=normal; vS=aS; vG=aG;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\n" + GLSL_NOISE + GLSL_SURF)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" +
        (isFace ? "diffuseColor.rgb=crumbColor(vP);" : "diffuseColor.rgb=crustColor(vP,normalize(vN0).y);"))
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor=pdbRough;")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal=pdbBump(normal,pdbH," + (isFace ? "1.0" : "1.0") + ");");
  };
  m.customProgramCacheKey = () => "pdb-bread-" + (isFace ? "face" : "crust");
  return m;
}

function guavaMaterial(thin) {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x5a0416, roughness: 0.18, metalness: 0, clearcoat: thin ? 0.5 : 1, clearcoatRoughness: 0.12,
    emissive: 0x4a0410, emissiveIntensity: thin ? 0.7 : 0.45, envMapIntensity: thin ? 0.4 : 0.32,
  });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vP;" + (thin ? "" : "attribute float aT; varying float vT;"))
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP=position;" + (thin ? "" : "vT=aT;"));
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vP;\n" + (thin ? "" : "varying float vT;\n") + GLSL_NOISE)
      .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n" + (thin ? "" : "if(vT+.5*(fbm(vP*4.5)-.47)+.16*(vn(vP*15.)-.5)>.8) discard;"))
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + (thin ? "" : "normal=pdbBump(normal,.009*fbm(vP*7.)+.002*vn(vP*30.),1.);"))
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      { float fr=pow(1.-abs(dot(normalize(normal),normalize(vViewPosition))),2.2);
        totalEmissiveRadiance+=vec3(.7,.05,.1)*fr*.22;            // light bleeding through thin edges
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.5,.03,.08),fr*.3); }`);
  };
  m.customProgramCacheKey = () => "pdb-guava" + (thin ? "-thin" : "");
  if (thin) m.side = THREE.DoubleSide;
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
export function mountPanDeBono(container, opts = {}) {
  const o = Object.assign({
    clickToOpen: true, autoRotate: true, rotation: -0.55, pitch: 0.5, open: 0,
    shadows: true, scale: 1, maxPixelRatio: 2,
  }, opts);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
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
  const key = new THREE.DirectionalLight(0xffe6c4, 2.0);
  key.position.set(3.2, 5.2, 3.4);
  key.castShadow = !!o.shadows;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.8, right: 2.8, top: 2.8, bottom: -2.8, near: 1, far: 14 });
  key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03; key.shadow.radius = 5;
  const rim = new THREE.DirectionalLight(0xbfe4ea, 1.5); rim.position.set(-3.5, 2.6, -4);
  const fill = new THREE.DirectionalLight(0xffe9ee, 0.55); fill.position.set(-4, 1.5, 3.5);
  const hemi = new THREE.HemisphereLight(0xfff6f2, 0xe9b9c8, 0.38);
  const rig = new THREE.Group(); rig.add(key, key.target, rim, fill, hemi); scene.add(rig);

  /* ---- build roll */
  const uniforms = {
    uCream: { value: new THREE.Color(0xecd193) }, uPale: { value: new THREE.Color(0xf5e4b6) },
    uGold: { value: new THREE.Color(0xdc9a3a) }, uBrown: { value: new THREE.Color(0xa85e1c) },
    uCrumb: { value: new THREE.Color(0xfff0c4) }, uCrumbLo: { value: new THREE.Color(0xf2d68e) },
    uHole: { value: new THREE.Color(0xc39a5c) }, uStain: { value: new THREE.Color(0xb3142f) },
  };
  const crustMat = track(breadMaterial(false, uniforms));
  const faceMat = track(breadMaterial(true, uniforms));
  const guavaMat = track(guavaMaterial(false));
  const strandMat = track(guavaMaterial(true));
  const root = new THREE.Group(); scene.add(root);
  root.scale.setScalar(o.scale);

  const rimData = rimPoints();
  const C = rimData.C;
  const halves = [];
  let ground = 0;
  for (const sgn of [1, -1]) {
    const g = new THREE.Group(); g.matrixAutoUpdate = false;
    const crustGeo = track(buildCrust(sgn));
    const crust = new THREE.Mesh(crustGeo, crustMat);
    const face = new THREE.Mesh(track(buildFace(sgn, rimData)), faceMat);
    crust.castShadow = face.castShadow = crust.receiveShadow = face.receiveShadow = !!o.shadows;
    // guava paste pressed into its pocket and smeared over the cut face
    const jam = new THREE.Mesh(track(buildJam(sgn, rimData)), guavaMat);
    jam.receiveShadow = !!o.shadows;
    g.add(crust, face, jam);
    root.add(g);
    // lowest point vs tilt lookup so the half always rests on the ground
    const P = crustGeo.attributes.position.array, low = [];
    for (let k = 0; k <= 24; k++) {
      const th = -sgn * (k / 24) * 1.1, s = Math.sin(th), c = Math.cos(th);
      let m = 1e9;
      for (let i = 0; i < P.length; i += 9) { const y = P[i] * s + P[i + 1] * c; if (y < m) m = y; }
      low.push(m);
    }
    ground = Math.min(ground, low[0]);
    halves.push({ sgn, g, low, aMax: sgn > 0 ? 0.8 : 0.68, yaw: sgn > 0 ? 0.34 : 0.26, pos: new THREE.Vector3() });
  }

  /* ---- guava strands */
  const STR = [
    { dy: 0.1, dz: -0.2, r: 0.062, brk: 9, sag: 1.5, w: 1.0 },
    { dy: -0.15, dz: 0.2, r: 0.07, brk: 9, sag: 2.2, w: -0.8 },
    { dy: -0.17, dz: -0.12, r: 0.055, brk: 0.66, sag: 1.0, w: 0.6 },
  ];
  const NS = 16, RS = 8, ringV = RS + 1, tubeV = (NS + 1) * ringV;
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
  const strandMesh = new THREE.Mesh(strandGeo, strandMat);
  strandMesh.frustumCulled = false; strandMesh.castShadow = !!o.shadows;
  root.add(strandMesh);

  /* ---- crumbs */
  const crumbGeo = track(new THREE.IcosahedronGeometry(1, 1));
  { const p = crumbGeo.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = 0.7 + 0.6 * vnoise(x * 2 + 3, y * 2, z * 2 + 9); p.setXYZ(i, x * r, y * r * 0.8, z * r); }
    crumbGeo.computeVertexNormals(); }
  const crumbMat = track(new THREE.MeshStandardMaterial({ color: 0xf7e6b8, roughness: 0.9, envMapIntensity: 0.5 }));
  const crumbMatB = track(new THREE.MeshStandardMaterial({ color: 0xe3b668, roughness: 0.9, envMapIntensity: 0.5 }));
  const crumbs = [];
  for (let i = 0; i < 18; i++) {
    const r = (k) => hash3(i * 1.7 + k, k * 3.1, 5.5);
    const m = new THREE.Mesh(crumbGeo, r(1) > 0.7 ? crumbMatB : crumbMat);
    m.castShadow = !!o.shadows; m.visible = false; root.add(m);
    const size = 0.018 + 0.04 * r(2) * r(2);
    crumbs.push({
      m, size, p0: 0.06 + 0.6 * r(3), dur: 0.16 + 0.12 * r(4),
      x0: (r(5) - 0.5) * 0.1, y0: C[1] + 0.05 + 0.4 * r(6), z0: (r(7) - 0.5) * 1.3,
      vx: (r(8) - 0.5) * 0.45, vz: (r(9) - 0.5) * 0.5 + 0.12, spin: 3 + 9 * r(10), ax: r(11), az: r(12),
    });
  }

  /* ---- shadows on the "table" */
  const blobShadowMat = track(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { c1: { value: new THREE.Vector3() }, c2: { value: new THREE.Vector3() }, col: { value: new THREE.Color(0x5b2436) } },
    vertexShader: "varying vec2 vXZ; void main(){ vXZ=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `uniform vec3 c1,c2; uniform vec3 col; varying vec2 vXZ;
      float bl(vec3 c){ vec2 d=(vXZ-c.xy)/vec2(c.z,c.z*1.05); float r=dot(d,d); return exp(-r*2.4)*.75+exp(-r*.75)*.22; }
      void main(){ float a=clamp(max(bl(c1),bl(c2))+.35*min(bl(c1),bl(c2)),0.,.8); gl_FragColor=vec4(col,a*.62); }`,
  }));
  const planeGeo = track(new THREE.PlaneGeometry(9, 9));
  const blobShadow = new THREE.Mesh(planeGeo, blobShadowMat);
  blobShadow.rotation.x = -Math.PI / 2; blobShadow.position.y = ground + 0.004; blobShadow.renderOrder = -1;
  root.add(blobShadow);
  let castPlane = null;
  if (o.shadows) {
    castPlane = new THREE.Mesh(planeGeo, track(new THREE.ShadowMaterial({ color: 0x6b2a40, opacity: 0.2 })));
    castPlane.rotation.x = -Math.PI / 2; castPlane.position.y = ground + 0.002; castPlane.receiveShadow = true; castPlane.renderOrder = -2;
    root.add(castPlane);
  }

  /* ---- pose as a function of openness p */
  const m4 = new THREE.Matrix4(), mR = new THREE.Matrix4(), mY = new THREE.Matrix4();
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const nA = new THREE.Vector3(), nB = new THREE.Vector3();
  const T = new THREE.Vector3(), Nn = new THREE.Vector3(), Bn = new THREE.Vector3(), REF = new THREE.Vector3(0, 0, 1);
  const cA = new Float32Array((NS + 1) * 3), rA = new Float32Array(NS + 1);

  function writeTube(tubeIndex, flip) {
    const base = tubeIndex * tubeV * 3;
    for (let j = 0; j <= NS; j++) {
      const j0 = Math.max(0, j - 1), j1 = Math.min(NS, j + 1);
      T.set(cA[j1 * 3] - cA[j0 * 3], cA[j1 * 3 + 1] - cA[j0 * 3 + 1], cA[j1 * 3 + 2] - cA[j0 * 3 + 2]);
      if (T.lengthSq() < 1e-10) T.set(0, -1, 0); T.normalize();
      Nn.crossVectors(T, REF); if (Nn.lengthSq() < 1e-6) Nn.set(1, 0, 0); Nn.normalize();
      Bn.crossVectors(T, Nn);
      const r = rA[j];
      for (let i = 0; i <= RS; i++) {
        const a = (i / RS) * Math.PI * 2 * (flip ? -1 : 1), ca = Math.cos(a), sa = Math.sin(a);
        const nx = Nn.x * ca + Bn.x * sa, ny = Nn.y * ca + Bn.y * sa, nz = Nn.z * ca + Bn.z * sa;
        const k = base + (j * ringV + i) * 3;
        const wx = Nn.x * ca * 1.2 + Bn.x * sa * 0.82, wy = Nn.y * ca * 1.2 + Bn.y * sa * 0.82, wz = Nn.z * ca * 1.2 + Bn.z * sa * 0.82; // slightly ribbon-like
        sPos[k] = cA[j * 3] + wx * r; sPos[k + 1] = cA[j * 3 + 1] + wy * r; sPos[k + 2] = cA[j * 3 + 2] + wz * r;
        sNor[k] = nx; sNor[k + 1] = ny; sNor[k + 2] = nz;
      }
    }
  }

  function applyPose(pRaw) {
    const p = clamp(pRaw, 0, 1.12);
    for (const h of halves) {
      const a = h.aMax * (p < 1 ? p * (0.55 + 0.45 * p) + 0.0 : 1 + (p - 1) * 0.6);
      const yaw = h.yaw * sstep(0.05, 0.9, p);
      const d = 0.5 * Math.sin(a) + 0.3 * Math.pow(p, 1.25);
      const li = clamp(a / 1.1, 0, 1) * 24, l0 = Math.floor(li), l1 = Math.min(24, l0 + 1);
      const lowY = lerp(h.low[l0], h.low[l1], li - l0);
      mR.makeRotationZ(-h.sgn * a); mY.makeRotationY(h.sgn * yaw);
      m4.makeTranslation(h.sgn * d, ground - lowY, 0.05 * p * h.sgn).multiply(mY).multiply(mR);
      h.g.matrix.copy(m4); h.g.matrixWorldNeedsUpdate = true;
      h.pos.set(h.sgn * 0.42, 0, 0).applyMatrix4(m4);
    }
    const u = blobShadowMat.uniforms;
    u.c1.value.set(halves[0].pos.x - 0.02, -halves[0].pos.z, 1.0);
    u.c2.value.set(halves[1].pos.x + 0.02, -halves[1].pos.z, 1.0);

    // strands
    strandMesh.visible = p > 0.03;
    if (strandMesh.visible) {
      const floor = ground + 0.02;
      STR.forEach((s, si) => {
        va.set(C[0] + 0.17, C[1] + s.dy, C[2] + s.dz).applyMatrix4(halves[0].g.matrix);
        vb.set(C[0] - 0.17, C[1] + s.dy, C[2] + s.dz).applyMatrix4(halves[1].g.matrix);
        const dist = va.distanceTo(vb);
        // roots leave each cut face along its normal, then arc across
        const L = 0.1 + 0.3 * dist;
        nA.set(-1, 0, 0).transformDirection(halves[0].g.matrix); nB.set(1, 0, 0).transformDirection(halves[1].g.matrix);
        const a1x = va.x + nA.x * L, a1y = va.y + nA.y * L, a1z = va.z + nA.z * L;
        const b1x = vb.x + nB.x * L, b1y = vb.y + nB.y * L, b1z = vb.z + nB.z * L;
        const sag = s.sag * (0.05 * dist + 0.13 * dist * dist) * sstep(0.1, 0.6, p);
        const k = sstep(s.brk, s.brk + 0.07, p); // 0 bridging .. 1 snapped
        const thin = Math.max(0.3, 0.2 + 0.55 / (1 + 2.2 * dist * dist));
        const appear = sstep(0.03, 0.14, p);
        for (let h = 0; h < 2; h++) {
          const A = h ? vb : va, sg = h ? -1 : 1;
          const dripLen = (0.2 + 0.12 * s.sag) * (0.6 + 0.4 * k);
          for (let j = 0; j <= NS; j++) {
            const uu = j / NS, t = h ? 1 - uu * 0.5 : uu * 0.5;
            // bridging curve
            const m = 1 - t, w0 = m * m * m, w1 = 3 * m * m * t, w2 = 3 * m * t * t, w3 = t * t * t;
            let bx = w0 * va.x + w1 * a1x + w2 * b1x + w3 * vb.x, bz = w0 * va.z + w1 * a1z + w2 * b1z + w3 * vb.z;
            let by = w0 * va.y + w1 * a1y + w2 * b1y + w3 * vb.y - sag * 4 * t * (1 - t);
            const sw = 4 * t * (1 - t) * (0.4 + 0.6 * Math.min(1, dist));
            bx += sway.x * sw * s.w; by += sway.y * sw; bz += sway.z * sw * (0.7 + 0.3 * s.w);
            let br = s.r * (thin + (1 - thin) * Math.pow(1 - uu, 1.7)) + s.r * 0.45 * Math.exp(-uu / 0.1);
            // snapped: hangs from its own half and beads at the tip
            const nH = h ? nB : nA, out = 0.2 * uu * (1.6 - uu);
            const dx = A.x + nH.x * out, dy = A.y + nH.y * out - dripLen * uu * uu, dz = A.z + nH.z * out;
            let dr = s.r * (0.36 + 0.7 * Math.pow(1 - uu, 2)) + s.r * 0.45 * Math.exp(-uu / 0.1) + s.r * 0.95 * Math.exp(-Math.pow((uu - 0.8) / 0.15, 2));
            dr *= Math.sqrt(Math.max(0, 1 - Math.pow(uu, 10)));
            const dsw = uu * uu * 1.6;
            cA[j * 3] = lerp(bx, dx + sway.x * dsw, k); cA[j * 3 + 1] = Math.max(floor, lerp(by, dy, k)); cA[j * 3 + 2] = lerp(bz, dz + sway.z * dsw, k);
            rA[j] = lerp(br, dr, k) * appear;
          }
          writeTube(si * 2 + h, false);
        }
      });
      strandGeo.attributes.position.needsUpdate = true; strandGeo.attributes.normal.needsUpdate = true;
    }

    // crumbs: deterministic in p so scrubbing works
    for (const c of crumbs) {
      const t = clamp((p - c.p0) / c.dur, 0, 1);
      c.m.visible = p > c.p0;
      if (!c.m.visible) continue;
      const yEnd = ground + c.size * 0.6;
      const tt = t * t;
      const bounce = t >= 1 ? 0 : 0;
      c.m.position.set(c.x0 + c.vx * t, lerp(c.y0, yEnd, tt) + bounce, c.z0 + c.vz * t);
      c.m.rotation.set(c.ax * 6 + c.spin * t, c.az * 6, c.spin * 0.7 * t);
      c.m.scale.setScalar(c.size * Math.min(1, (p - c.p0) * 40));
    }
  }

  /* ---- interaction state */
  const sway = new THREE.Vector3(), swayV = new THREE.Vector3(), swayT = new THREE.Vector3();
  let prevOpen = clamp(o.open, 0, 1), prevYaw = o.rotation;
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
    needsRender = true;
  }
  function placeCamera() {
    const tanH = Math.tan((camera.fov * Math.PI) / 360);
    const dist = Math.max(1.5 / tanH, 2.1 / (tanH * camera.aspect)) * o.scale;
    const ty = 0.06 * o.scale;
    camera.position.set(0, ty + Math.sin(pitch) * dist, Math.cos(pitch) * dist);
    camera.lookAt(0, ty, 0);
  }

  /* ---- loop */
  let raf = 0, visible = true, disposed = false, last = 0, needsRender = true;
  function frame(now) {
    raf = 0;
    if (disposed) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    // openness
    if (springy) {
      const sub = 2;
      for (let i = 0; i < sub; i++) { vel += (-70 * (open - target) - 8.5 * vel) * (dt / sub); open += vel * (dt / sub); }
      if (Math.abs(open - target) < 0.0005 && Math.abs(vel) < 0.002) { open = target; vel = 0; }
    } else { open += (target - open) * (1 - Math.exp(-dt * 12)); if (Math.abs(target - open) < 0.0005) open = target; }
    // orbit
    if (!dragMode) {
      yaw += yawVel * dt; yawVel *= Math.exp(-dt * 2.6);
      const idle = o.autoRotate && performance.now() - lastInteract > 2200 ? 1 : 0;
      autoBlend += (idle - autoBlend) * (1 - Math.exp(-dt * 1.5));
      yaw += autoBlend * 0.22 * dt;
    }
    pitch += (pitchTarget - pitch) * (1 - Math.exp(-dt * 10));
    root.rotation.y = yaw;
    // strands lag behind the motion and wobble back (cheap spring)
    const yawRate = clamp((yaw - prevYaw) / dt, -6, 6), openRate = clamp((open - prevOpen) / dt, -4, 4);
    prevYaw = yaw; prevOpen = open;
    swayT.set(0.02 * yawRate, -0.045 * Math.abs(openRate) - 0.008 * Math.abs(yawRate), -0.05 * yawRate);
    swayV.x += (-55 * (sway.x - swayT.x) - 3.2 * swayV.x) * dt; swayV.y += (-55 * (sway.y - swayT.y) - 3.2 * swayV.y) * dt; swayV.z += (-55 * (sway.z - swayT.z) - 3.2 * swayV.z) * dt;
    sway.addScaledVector(swayV, dt);
    const swaying = open > 0.03 && (swayV.lengthSq() > 1e-6 || sway.distanceToSquared(swayT) > 1e-7 || Math.abs(yawRate) > 1e-3);
    if (Math.abs(open - lastApplied) > 1e-5 || swaying) { applyPose(open); lastApplied = open; }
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

  resize(); applyPose(open); lastApplied = open; placeCamera();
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
