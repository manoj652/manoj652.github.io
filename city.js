/* The 3D model behind the page: a city on a blueprint, in three layers.
   Top: the business process. Middle: the data under it. Bottom: the platform.
   An element with data-stop="name" moves the camera to STOPS[name] when it is centred.
   Needs three.js r160 (the UMD build) loaded first. */
{
const T = window.THREE, root = document.documentElement, canvas = document.getElementById('city');
let gl = null;
try { if (!root.classList.contains('still')) gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }) } catch (e) { gl = null }
try { if (gl) build(); else throw Error('no WebGL') } catch (e) { root.classList.add('still') }

function build() {

/* ---------- helpers ---------- */
const { PI, sin, cos, tan, atan, floor, round, ceil, min, max, abs, sqrt, exp, hypot } = Math;
const clamp = (v, a = 0, b = 1) => min(b, max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) };
const V = (x, y, z) => new T.Vector3(x, y, z);
let seed = 20161101;
const rand = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- the tower: one floor for every three months in a job ---------- */
const months = (y, m) => (y - 2016) * 12 + m - 11; // counted from Nov 2016
const today = new Date();
const FLOORS = {
  techm: floor(months(2021, 5) / 3),
  vlink: floor((months(2021, 11) - months(2021, 5)) / 3),
  wells: floor((months(today.getFullYear(), today.getMonth() + 1) - months(2021, 11)) / 3)
};

/* ---------- sizes, in model units ---------- */
const PITCH = 5.3, BLOCK = 4.4, KERB = .07, SPAN = 26, FLOOR = .25, POD = .42;
const mid = i => (i - 1.5) * PITCH;
const TOWER = { x: mid(1), z: mid(1) };
const Y1 = KERB + POD + FLOORS.techm * FLOOR, Y2 = Y1 + FLOORS.vlink * FLOOR, Y3 = Y2 + FLOORS.wells * FLOOR;

/* ---------- light and colour, day and night ---------- */
const LOOK = {
  day: { sun: 0xfffcf6, sunI: 2.55, sky: 0xcad7ff, ground: 0x6684f6, hemiI: 1.5, lamp: 0xff5a2a, lampI: .55, lit: .045, share: .15, glow: .16, line: .5, shade: .42, env: 1 },
  night: { sun: 0xa9bcff, sunI: .78, sky: 0x7c92f2, ground: 0x24309a, hemiI: .62, lamp: 0xffdcae, lampI: 1.15, lit: .2, share: .5, glow: .42, line: .3, shade: .55, env: .16 }
};

const U = {
  uT: { value: 0 }, uGl: { value: new T.Color(0x2347d6) }, uHot: { value: new T.Color(0xff4f1f) },
  uLamp: { value: new T.Color() }, uLampI: { value: 1 }, uLit: { value: .1 }, uShare: { value: .3 }, uWave: { value: 0 }
};
const under = { data: { gap: { value: 3 }, base: { value: 3 } }, plat: { gap: { value: 2 }, base: { value: 0 } } };

/* A soft studio sky, for reflections in glass, water and pipes */
const env = (() => {
  const s = new T.Scene(), g = new T.SphereGeometry(10, 24, 16), p = g.attributes.position, c = [], q = new T.Color();
  const up = new T.Color(0xffffff), rim = new T.Color(0xb9caff), low = new T.Color(0x1238c8);
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 10; q.copy(rim).lerp(y > 0 ? up : low, sqrt(abs(y))); c.push(q.r, q.g, q.b) }
  g.setAttribute('color', new T.Float32BufferAttribute(c, 3));
  s.add(new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide })));
  for (const [x, y, z, w, h, i] of [[-6, 6, 3, 5, 5, 6], [6, 4, 6, 2, 6, 3]]) {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(i, i, i), side: T.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  }
  const pm = new T.PMREMGenerator(gl), t = pm.fromScene(s, .03).texture; pm.dispose(); return t;
})();

/* ---------- materials ----------
   win   façades drawn in the shader, so windows stay crisp at any distance
   pipe  drawn progressively along its length, with pulses running through it
   dash  moving dashes, for the process route
   under darker the further it lies beneath the plate above */
const HEAD = `varying float vSty, vAo, vLen; varying vec2 vBay; varying vec3 vWp;
uniform vec3 uGl, uHot, uLamp; uniform float uT, uLampI, uLit, uShare, uWave, uHeat, uDraw, uGlow, uGap, uBase;
float ar(float x, float a, float b) { return floor(x) * (b - a) + clamp(fract(x) - a, 0., b - a); }
float band(float x, float w, float a, float b) { w = max(w, 1e-3); return clamp((ar(x + .5 * w, a, b) - ar(x - .5 * w, a, b)) / w, 0., 1.); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;
const FACADE = `
float st = floor(vSty), tone = (fract(vSty) - .1) * 2., gls = 0., dk = 0.;
vec2 fw = fwidth(vBay); float da = vBay.x + vBay.y, db = vBay.x - vBay.y, wa = fwidth(da), wb = fwidth(db), wy = fwidth(vWp.y * 5.);
if (st == 1.) { gls = band(vBay.x, fw.x, .24, .76) * band(vBay.y, fw.y, .18, .78); dk = band(vBay.y, fw.y, .58, .78); }
else if (st == 2.) { gls = band(vBay.y, fw.y, .28, .8) * (1. - band(vBay.x, fw.x, 0., .07)); dk = band(vBay.y, fw.y, .62, .8); }
else if (st == 3.) { gls = band(vBay.x, fw.x, .1, 1.) * band(vBay.y, fw.y, .12, 1.); dk = band(vBay.y, fw.y, .7, 1.) * .6; }
else if (st == 4.) { gls = band(da, wa, .13, 1.) * band(db, wb, .13, 1.); }
else if (st == 5.) gls = 1.;
else if (st == 6.) gls = band(vWp.y * 5., wy, 0., .3);
vec2 cell = (st == 4. ? floor(vec2(da, db)) : floor(vBay)) + vec2(3.7, 11.9);
float inside = 1. - smoothstep(uWave - 2.5, uWave, length(vWp.xz - vec2(5.3, 2.6)));
float share = max(uLit, inside * uShare);
float on = step(st, 4.5) * gls * mix(step(hash(cell), share), share, smoothstep(.45, 1.1, max(fw.x, fw.y)));
diffuseColor.rgb = mix(diffuseColor.rgb * (1. - .06 * tone), mix(uGl, uHot, uHeat) * (1. - .42 * dk), gls);
diffuseColor.rgb = mix(diffuseColor.rgb, uLamp * .6, on);
`;
function skin(o = {}) {
  const m = new T.MeshStandardMaterial({ color: o.color ?? 0xffffff, map: o.map ?? null, roughness: o.rough ?? .92, side: o.side ?? T.FrontSide });
  if (o.env) { m.envMap = env; m.userData.env = o.env; shiny.push(m) }
  const lay = o.under ?? under.data;
  const own = { uHeat: o.heat ?? { value: 0 }, uDraw: o.draw ?? { value: 1e4 }, uGlow: glow, uGap: lay.gap, uBase: lay.base };
  m.customProgramCacheKey = () => ['win', 'pipe', 'dash', 'under', 'hot'].map(k => +!!o[k]).join('');
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, own);
    s.vertexShader = 'attribute float aSty, aAo, aLen; varying float vSty, vAo, vLen; varying vec2 vBay; varying vec3 vWp;\n' +
      s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vSty = aSty; vAo = aAo; vLen = aLen; vBay = uv; vec4 wp = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
        wp = instanceMatrix * wp;
        #endif
        vWp = (modelMatrix * wp).xyz;`);
    let f = s.fragmentShader;
    const after = (chunk, code) => { f = f.replace(`#include <${chunk}>`, `#include <${chunk}>\n${code}`) };
    if (o.pipe) after('clipping_planes_fragment', 'if (vLen > uDraw) discard;');
    if (o.dash) after('clipping_planes_fragment', 'if (fract(vLen * 1.15 - uT * .45) > .58) discard;');
    if (o.win) {
      after('color_fragment', FACADE);
      after('roughnessmap_fragment', 'roughnessFactor = mix(roughnessFactor, .15, gls);');
      after('emissivemap_fragment', 'totalEmissiveRadiance += uLamp * on * uLampI * (.5 + .7 * hash(cell + 7.7)) + uHot * uHeat * gls * (.35 + .4 * uGlow);');
      after('aomap_fragment', 'reflectedLight.indirectDiffuse *= vAo; reflectedLight.indirectSpecular *= vAo;');
    }
    if (o.hot) after('emissivemap_fragment', 'totalEmissiveRadiance += diffuseColor.rgb * uGlow;');
    if (o.pipe) after('emissivemap_fragment', `float fl = fract(vLen * .13 - uT * .32);
      float pulse = smoothstep(0., .05, fl) * (1. - smoothstep(.05, .3, fl));
      totalEmissiveRadiance += diffuseColor.rgb * pulse * .55 + vec3(1., .55, .3) * smoothstep(uDraw - .8, uDraw, vLen) * .5;`);
    if (o.under) after('aomap_fragment', `{ float e = max(0., min(min(vWp.x + 11.3, 11.3 - vWp.x), min(vWp.z + 11.3, 12.8 - vWp.z)));
      float g = max(.15, uGap - (vWp.y - uBase)); vec3 v = mix(vec3(.4, .45, .66), vec3(1.), g / sqrt(g * g + e * e));
      reflectedLight.indirectDiffuse *= v; reflectedLight.indirectSpecular *= v; }`);
    s.fragmentShader = HEAD + f;
  };
  return m;
}
/* Shadows of a pipe that is only partly drawn */
const pipeShadow = draw => {
  const m = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
  m.onBeforeCompile = s => {
    s.uniforms.uDraw = draw;
    s.vertexShader = 'attribute float aLen; varying float vLen;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLen = aLen;');
    s.fragmentShader = 'varying float vLen; uniform float uDraw;\n' + s.fragmentShader.replace('#include <clipping_planes_fragment>', 'if (vLen > uDraw) discard;');
  };
  return m;
};
const shiny = [], glow = { value: .2 };

/* ---------- height map of the city, used to bake soft shade into every corner ---------- */
const HN = 320, hc = document.createElement('canvas'); hc.width = hc.height = HN;
const hx = hc.getContext('2d', { willReadFrequently: true }), hk = HN / SPAN;
hx.fillStyle = '#000'; hx.fillRect(0, 0, HN, HN); hx.globalCompositeOperation = 'lighten'; hx.setTransform(hk, 0, 0, hk, HN / 2, HN / 2);
const tint = h => { const v = round(min(1, h / 13) * 255); hx.fillStyle = `rgb(${v},${v},${v})` };
const stamp = (x, z, w, d, h, rot = 0) => { tint(h); hx.save(); hx.translate(x, z); hx.rotate(-rot); hx.fillRect(-w / 2, -d / 2, w, d); hx.restore() };
const dot = (x, z, r, h) => { tint(h); hx.beginPath(); hx.arc(x, z, r, 0, 7); hx.fill() };
let heights = null;
const STEPS = [.1, .22, .4, .65, 1, 1.5, 2.2, 3.2, 4.6, 6.6, 9];
const DIRS = Array.from({ length: 12 }, (_, k) => [cos((k + .5) / 6 * PI), sin((k + .5) / 6 * PI)]);
function sky(x, y, z, nx, ny, nz) { // share of the sky seen from a point facing (nx, ny, nz)
  let got = 0, all = 0;
  for (const [dx, dz] of DIRS) {
    const a = nx * dx + nz * dz; let t = 0;
    for (const r of STEPS) {
      const i = floor((x + dx * r + SPAN / 2) * hk), j = floor((z + dz * r + SPAN / 2) * hk);
      if (i < 0 || j < 0 || i >= HN || j >= HN) break;
      const h = heights[j * HN + i] - y; if (h > t * r) t = h / r;
    }
    const e = atan(t);
    if (a > 0) { got += a * ((PI / 2 - e) / 2 - sin(2 * e) / 4); all += a * PI / 4 }
    if (ny > 0) { got += ny * cos(e) ** 2 / 2; all += ny / 2 }
  }
  return all ? got / all : 1;
}

/* ---------- geometry ---------- */
class Shape {
  constructor() { this.p = []; this.n = []; this.u = []; this.s = []; this.i = []; this.m = null; this.tone = rand() * .8 }
  put(p, n, u, s) {
    if (this.m) { p = V(...p).applyMatrix4(this.m).toArray(); n = V(...n).transformDirection(this.m).toArray() }
    this.p.push(...p); this.n.push(...n); this.u.push(...u); this.s.push(s + .1 + this.tone / 2);
  }
  quad(o, a, b, nu, nv, uv = [0, 0, 1, 1], s = 0) {
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = hypot(...n), k = this.p.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const f = i / nu, g = j / nv;
      this.put([0, 1, 2].map(c => o[c] + a[c] * f + b[c] * g), n.map(c => c / l), [mix(uv[0], uv[2], f), mix(uv[1], uv[3], g)], s);
      if (i < nu && j < nv) { const q = k + j * (nu + 1) + i; this.i.push(q, q + 1, q + nu + 2, q, q + nu + 2, q + nu + 1) }
    }
  }
  tri(a, b, c, s = 0) {
    const k = this.p.length / 3, n = V(...b).sub(V(...a)).cross(V(...c).sub(V(...a))).normalize().toArray();
    for (const p of [a, b, c]) this.put(p, n, [0, 0], s); this.i.push(k, k + 1, k + 2);
  }
  box(x, y, z, w, h, d, s = 0, bay = .3, fl = .3) {
    const shift = floor(rand() * 90) * 8, nf = max(1, round(h / fl)), nv = clamp(ceil(h / .8), 1, 9);
    const l = x - w / 2, r = x + w / 2, f = z + d / 2, b = z - d / 2;
    const side = (o, a, len) => this.quad(o, a, [0, h, 0], clamp(ceil(len / .9), 1, 6), nv, [shift, 0, shift + max(1, round(len / bay)), nf], s);
    side([l, y, f], [w, 0, 0], w); side([r, y, f], [0, 0, -d], d); side([r, y, b], [-w, 0, 0], w); side([l, y, b], [0, 0, d], d);
    this.quad([l, y + h, f], [w, 0, 0], [0, 0, -d], clamp(ceil(w / .9), 1, 6), clamp(ceil(d / .9), 1, 6));
  }
  cyl(x, y, z, r, h, seg = 20, s = 0, nu = seg, nf = 1, r2 = r) {
    const k = this.p.length / 3;
    for (let j = 0; j <= nf; j++) for (let i = 0; i <= seg; i++) {
      const a = i / seg * 2 * PI, q = mix(r, r2, j / nf);
      this.put([x + q * cos(a), y + h * j / nf, z - q * sin(a)], [cos(a), 0, -sin(a)], [i / seg * nu, j], s);
      if (i < seg && j < nf) { const v = k + j * (seg + 1) + i; this.i.push(v, v + 1, v + seg + 2, v, v + seg + 2, v + seg + 1) }
    }
    const c = this.p.length / 3; this.put([x, y + h, z], [0, 1, 0], [0, 0], 0);
    for (let i = 0; i <= seg; i++) { const a = i / seg * 2 * PI; this.put([x + r2 * cos(a), y + h, z - r2 * sin(a)], [0, 1, 0], [0, 0], 0); if (i < seg) this.i.push(c, c + 1 + i, c + 2 + i) }
  }
  lathe(x, y, z, prof, seg, nu, nv, s) { // prof: [radius, height] from the bottom up
    const k = this.p.length / 3, N = prof.length - 1;
    prof.forEach(([r, h], j) => {
      const [r0, h0] = prof[max(0, j - 1)], [r1, h1] = prof[min(N, j + 1)], l = hypot(h1 - h0, r1 - r0) || 1, nr = (h1 - h0) / l, ny = (r0 - r1) / l;
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * 2 * PI;
        this.put([x + r * cos(a), y + h, z - r * sin(a)], [cos(a) * nr, ny, -sin(a) * nr], [i / seg * nu, j / N * nv], s);
        if (i < seg && j < N) { const v = k + j * (seg + 1) + i; this.i.push(v, v + 1, v + seg + 2, v, v + seg + 2, v + seg + 1) }
      }
    });
  }
  gable(x, y, z, w, h, d, s = 0) { // roof with its ridge along x
    const l = x - w / 2, r = x + w / 2, f = z + d / 2, b = z - d / 2;
    this.quad([l, y, f], [w, 0, 0], [0, h, -d / 2], 1, 1); this.quad([r, y, b], [-w, 0, 0], [0, h, d / 2], 1, 1);
    this.tri([r, y, f], [r, y, b], [r, y + h, z], s); this.tri([l, y, b], [l, y, f], [l, y + h, z], s);
  }
  beam(a, b, t) { // a square bar between two points
    const A = V(...a), d = V(...b).sub(A), u = V(0, 1, 0).cross(d); if (u.lengthSq() < 1e-6) u.set(1, 0, 0);
    u.normalize().multiplyScalar(t); const v = d.clone().cross(u).normalize().multiplyScalar(t), D = d.toArray();
    for (const [p, q] of [[u, v], [v, u.clone().negate()], [u.clone().negate(), v.clone().negate()], [v.clone().negate(), u]]) {
      const o = A.clone().addScaledVector(p, .5).addScaledVector(q, -.5); this.quad(o.toArray(), q.toArray(), D, 1, 1);
    }
  }
  done(x = 0, z = 0, rot = 0, shade = true) {
    const n = this.p.length / 3, ao = new Float32Array(n).fill(1), c = cos(rot), s = sin(rot), P = this.p, N = this.n;
    if (shade) for (let i = 0; i < n; i++) {
      const a = i * 3, nx = N[a] * c + N[a + 2] * s, nz = N[a + 2] * c - N[a] * s;
      ao[i] = .12 + .88 * sky(x + P[a] * c + P[a + 2] * s + nx * .2, P[a + 1] + .03, z + P[a + 2] * c - P[a] * s + nz * .2, nx, N[a + 1], nz);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.u, 2)); g.setAttribute('aSty', new T.Float32BufferAttribute(this.s, 1));
    g.setAttribute('aAo', new T.BufferAttribute(ao, 1)); g.setIndex(this.i); return g;
  }
}

/* A pipe through a list of points, with rounded bends and flanges */
function tube(points, r, { bend = .7, seg = 14, from = 0, rings = [], ends = true } = {}) {
  const P = points.map(p => V(...p)), S = []; let len = from;
  const add = (p, t) => { if (S.length) len += p.distanceTo(S[S.length - 1].p); S.push({ p, t: t.clone().normalize(), l: len }) };
  P.forEach((p, i) => {
    if (!i) return add(p, P[1].clone().sub(p));
    if (i === P.length - 1) return add(p, p.clone().sub(P[i - 1]));
    const a = p.clone().sub(P[i - 1]).normalize(), b = P[i + 1].clone().sub(p).normalize(), c = min(bend, p.distanceTo(P[i - 1]) * .49, p.distanceTo(P[i + 1]) * .49);
    const A = p.clone().addScaledVector(a, -c), B = p.clone().addScaledVector(b, c);
    const q = new T.CubicBezierCurve3(A, A.clone().addScaledVector(a, c * .5523), B.clone().addScaledVector(b, -c * .5523), B);
    for (let k = 0; k <= 8; k++) add(q.getPoint(k / 8), q.getTangent(k / 8));
  });
  const pos = [], nor = [], len_ = [], idx = [], q = new T.Quaternion();
  const up = abs(S[0].t.y) > .9 ? V(1, 0, 0) : V(0, 1, 0), n = up.cross(S[0].t).normalize();
  const ring = (p, n, b, rad, l, axial) => { for (let j = 0; j <= seg; j++) { const a = j / seg * 2 * PI, e = n.clone().multiplyScalar(cos(a)).addScaledVector(b, sin(a)); pos.push(...p.clone().addScaledVector(e, rad).toArray()); nor.push(...(axial ?? e).toArray()); len_.push(l) } };
  const join = k => { for (let j = 0; j < seg; j++) { const a = k + j, c = a + seg + 1; idx.push(a, a + 1, c, a + 1, c + 1, c) } };
  S.forEach((s, i) => {
    if (i) { q.setFromUnitVectors(S[i - 1].t, s.t); n.applyQuaternion(q) }
    s.n = n.clone(); s.b = s.t.clone().cross(n);
    ring(s.p, s.n, s.b, r, s.l); if (i) join((i - 1) * (seg + 1));
  });
  const L = len - from;
  for (const at of ends ? [.09, ...rings, L - .09] : rings) {
    const s = walk(S, from + at), w = .09, R = r * 1.42, back = s.t.clone().negate(), a = s.p.clone().addScaledVector(s.t, -w), b = s.p.clone().addScaledVector(s.t, w);
    for (const [p0, r0, p1, r1, ax] of [[a, r * .2, a, R, back], [a, R, b, R, undefined], [b, R, b, r * .2, s.t]]) { const k = pos.length / 3; ring(p0, s.n, s.b, r0, from + at, ax); ring(p1, s.n, s.b, r1, from + at, ax); join(k) }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new T.BufferAttribute(new Float32Array(len_.length * 2), 2)); g.setAttribute('aLen', new T.Float32BufferAttribute(len_, 1)); g.setIndex(idx);
  return { g, S, from, to: len };
}
function walk(S, l) { // the point at length l
  let i = 1; while (i < S.length - 1 && S[i].l < l) i++;
  const a = S[i - 1], b = S[i], f = clamp((l - a.l) / ((b.l - a.l) || 1));
  return { p: a.p.clone().lerp(b.p, f), t: b.p.clone().sub(a.p).normalize(), n: a.n, b: a.b };
}

/* ---------- scene ---------- */
let look = LOOK.day;
const scene = new T.Scene(), cam = new T.PerspectiveCamera(24, 1, 20, 260);
const world = new T.Group(), city = new T.Group(), data = new T.Group(), plat = new T.Group();
world.add(city, data, plat); scene.add(world); scene.fog = new T.Fog(0, 50, 200);
const sun = new T.DirectionalLight(0xffffff, 1), hemi = new T.HemisphereLight(0xffffff, 0xffffff, 1);
sun.castShadow = true; sun.shadow.bias = -.0005; sun.shadow.normalBias = .035; scene.add(sun, sun.target, hemi);
const SUN = V(-.62, 1, .56).normalize();
gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap; gl.shadowMap.autoUpdate = false;

const add = (to, g, m, cast = true) => { const o = new T.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; to.add(o); return o };
const mCity = skin({ win: 1, env: .5 }), mData = skin({ win: 1, env: .4, under: under.data }), mPlat = skin({ win: 1, env: .4, under: under.plat });

/* Flat sheets painted in model units */
const painted = (paint, size = 2048) => {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), k = size / SPAN; x.setTransform(k, 0, 0, k, size / 2, size / 2);
  x.fillStyle = '#fff'; x.fillRect(-13, -13, 26, 26); paint(x);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = gl.capabilities.getMaxAnisotropy(); return t;
};
const outline = (x0, z0, x1, z1, r) => {
  const s = new T.Shape(); s.moveTo(x0 + r, -z1); s.lineTo(x1 - r, -z1); s.quadraticCurveTo(x1, -z1, x1, -z1 + r); s.lineTo(x1, -z0 - r); s.quadraticCurveTo(x1, -z0, x1 - r, -z0);
  s.lineTo(x0 + r, -z0); s.quadraticCurveTo(x0, -z0, x0, -z0 - r); s.lineTo(x0, -z1 + r); s.quadraticCurveTo(x0, -z1, x0 + r, -z1); return s;
};
const slab = (shape, y, h, bevel = 0) => { // a sheet of card, mapped from above
  const g = new T.ExtrudeGeometry(shape, { depth: h - 2 * bevel, bevelEnabled: !!bevel, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 6 });
  g.rotateX(-PI / 2); g.translate(0, y + bevel, 0);
  const p = g.attributes.position, u = g.attributes.uv; for (let i = 0; i < p.count; i++) u.setXY(i, (p.getX(i) + 13) / 26, (13 - p.getZ(i)) / 26);
  return g;
};
const PLATE = outline(-11.3, -11.3, 11.3, 12.8, .5);

/* ---------- top layer: the city ---------- */
const roof = (g, w, d, h) => {
  const t = .07, e = .1; g.box(0, h, d / 2 - t / 2, w, e, t); g.box(0, h, t / 2 - d / 2, w, e, t); g.box(w / 2 - t / 2, h, 0, t, e, d - 2 * t); g.box(t / 2 - w / 2, h, 0, t, e, d - 2 * t);
  const n = 1 + floor(rand() * 2.6); for (let i = 0; i < n; i++) { const a = .22 + rand() * .3, b = .2 + rand() * .25; g.box((rand() - .5) * (w - a - .3), h, (rand() - .5) * (d - b - .3), a, .12 + rand() * .2, b) }
};
const slabs = (g, w, d, y, n, fl = FLOOR, inset = .24) => { for (let i = 0; i < n; i++) { g.box(0, y + i * fl, 0, w - inset, fl, d - inset, 3, .21, fl); g.box(0, y + (i + 1) * fl - .07, 0, w, .07, d) } };
const KIND = {
  punch(g, w, d, h) { g.box(0, 0, 0, w, h, d, 1, .29, .3); roof(g, w, d, h) },
  ribbon(g, w, d, h) { g.box(0, 0, 0, w, h, d, 2, .45, .3); roof(g, w, d, h) },
  curtain(g, w, d, h) { g.box(0, 0, 0, w, h, d, 3, .22, .3); roof(g, w, d, h) },
  slab(g, w, d, h) { const n = round((h - .3) / .28); g.box(0, 0, 0, w - .4, .3, d - .4, 3, .3, .3); slabs(g, w, d, .3, n, .28); roof(g, w - .3, d - .3, .3 + n * .28) },
  step(g, w, d, h) { let y = 0; for (const [f, s] of [[.46, 1], [.32, .74], [.22, .5]]) { g.box(0, y, 0, w * s, h * f, d * s, 1, .27, .3); y += h * f } g.beam([0, y, 0], [0, y + 1.1, 0], .05); g.box(0, y, 0, w * .22, .22, d * .22) },
  saw(g, w, d, h) {
    g.box(0, 0, 0, w, h, d, 1, .5, h); const n = 4, t = d / n, l = -w / 2, r = w / 2;
    for (let i = 0; i < n; i++) { const z = d / 2 - i * t; g.quad([l, h, z], [w, 0, 0], [0, .42, 0], 3, 1, [0, 0, round(w / .3), 1], 3); g.quad([l, h + .42, z], [w, 0, 0], [0, -.42, -t], 3, 1); g.tri([r, h, z], [r, h, z - t], [r, h + .42, z]); g.tri([l, h, z - t], [l, h, z], [l, h + .42, z]) }
  },
  homes(g, w, d, h) { g.box(0, 0, 0, w, h, d, 1, .3, h); g.gable(0, h, 0, w + .1, h * .85, d + .12); g.box(w * .28, h + .1, -d * .2, .1, h * .8, .1) },
  gherkin(g, w, d, h) { g.lathe(0, 0, 0, [[.8, 0], [.87, .1], [.93, .2], [.98, .32], [1, .44], [.98, .56], [.92, .67], [.82, .77], [.67, .86], [.46, .94], [.24, .985], [.02, 1]].map(([r, t]) => [r * w / 2, t * h]), 36, 16, 13, 4) },
  bank(g) {
    [[3.5, 2.9], [3.25, 2.65], [3, 2.4]].forEach(([w, d], i) => g.box(0, i * .1, 0, w, .1, d));
    g.box(0, .3, -.3, 2.35, 1.3, 1.5, 1, .47, 1.3);
    const col = (x, z) => { g.box(x, .3, z, .25, .06, .25); g.cyl(x, .36, z, .09, 1.18, 12, 0, 12, 1, .075); g.box(x, 1.54, z, .25, .06, .25) };
    for (let i = 0; i < 6; i++) col(-1.25 + i * .5, .98); for (let i = 1; i < 4; i++) { col(-1.25, .98 - i * .6); col(1.25, .98 - i * .6) }
    g.box(0, 1.6, 0, 2.86, .26, 2.3); g.m = new T.Matrix4().makeRotationY(PI / 2); g.gable(0, 1.86, 0, 2.4, .62, 3); g.m = null;
  }
};
/* column, row, then lots measured from the middle of the block: x, z, width, depth, height, kind, turn */
const LOTS = [
  [0, 0, [[-1.1, -1.1, 1.9, 1.9, 5.3, 'slab'], [1.1, -1.15, 1.8, 1.7, 3.6, 'punch'], [-1.15, 1.15, 1.7, 1.7, 3, 'ribbon'], [1.1, 1.1, 1.8, 1.8, 4.5, 'curtain']]],
  [1, 0, [[-.9, -.8, 2.3, 2.3, 6, 'step'], [1.35, -1, 1.3, 2, 3.6, 'punch'], [-.9, 1.45, 2.2, 1.1, 2.4, 'ribbon'], [1.35, 1.2, 1.3, 1.6, 4.4, 'slab']]],
  [2, 0, [[-1.15, 0, 1.8, 3.9, 3, 'curtain'], [1.05, -1.05, 1.9, 1.9, 6.4, 'slab'], [1.05, 1.2, 1.9, 1.5, 2.4, 'punch']]],
  [3, 0, [[-1, -1, 2, 2, 4.8, 'curtain'], [1.2, -1.1, 1.6, 1.8, 3, 'punch'], [0, 1.25, 4, 1.4, 2.1, 'ribbon']]],
  [0, 1, [[-.1, -.35, 2.7, 2.7, 6.9, 'gherkin'], [-1.45, 1.6, 1.1, .9, 1.2, 'punch'], [1.2, 1.6, 1.5, .9, .9, 'ribbon']]],
  [2, 1, [[-1.15, -.5, 1.7, 2.8, 2.7, 'ribbon'], [1.1, -1.1, 1.8, 1.8, 3.9, 'punch'], [1.1, 1.15, 1.8, 1.6, 1.98, 'slab'], [-1.15, 1.6, 1.7, .9, .9, 'punch']]],
  [3, 1, [[-.2, -.85, 3.7, 2.1, 2.54, 'slab'], [-1.15, 1.35, 1.7, 1.3, 1.5, 'punch'], [1, 1.35, 1.9, 1.3, 1.8, 'curtain']]],
  [0, 2, [[-1.1, -1, 1.8, 2, 3.3, 'curtain'], [1.1, -1, 1.8, 2, 2.4, 'punch'], [0, 1.3, 4, 1.4, 1.5, 'ribbon']]],
  [1, 2, [[-1.15, 0, 1.8, 3.9, 1.8, 'punch'], [1.05, -1.1, 1.8, 1.7, 1.2, 'ribbon'], [1.05, 1.1, 1.8, 1.7, .9, 'punch']]],
  [2, 2, [[0, -.35, 3.5, 2.9, 1.6, 'bank']]],
  [3, 2, [[-.05, -1.05, 3.9, 1.9, .75, 'saw'], [-.05, 1.1, 3.9, 1.9, .75, 'saw']]],
  [0, 3, [[-1.1, -1.1, 1.8, 1.8, 2.7, 'step'], [1.1, -1.1, 1.8, 1.8, 1.5, 'punch'], [0, 1.25, 4, 1.4, 1.14, 'slab']]],
  [1, 3, [-1.7, -.57, .57, 1.7].flatMap(x => [-1.35, .1, 1.55].map(z => [x, z, .74, .62, .42, 'homes']))],
  [2, 3, [[-1.35, 0, 1.3, 3.8, 1.2, 'ribbon'], ...[-1.35, .1, 1.55].map(z => [.45, z, .74, .62, .42, 'homes'])]]
];
const jobs = [], trees = [];
for (const [c, r, lots] of LOTS) for (const [x, z, w, d, h, kind, rot = 0] of lots) {
  const X = mid(c) + x, Z = mid(r) + z; jobs.push([X, Z, w, d, h, kind, rot]);
  if (kind === 'gherkin') { dot(X, Z, w * .42, h); dot(X, Z, w * .3, h) } else if (kind === 'bank') { stamp(X, Z, 3, 2.4, .3); stamp(X, Z - .3, 2.35, 1.5, 1.6) }
  else if (kind === 'step') { stamp(X, Z, w, d, h * .46); stamp(X, Z, w * .74, d * .74, h * .78); stamp(X, Z, w * .5, d * .5, h) } else stamp(X, Z, w, d, h, rot);
}
stamp(TOWER.x, TOWER.z, 4, 4, POD); stamp(TOWER.x, TOWER.z, 2.7, 2.7, Y1); stamp(TOWER.x, TOWER.z, 2.4, 2.4, Y3);

/* Trees: along the kerbs, round the lake, behind the bank */
const LAKE = [[-1.5, -.9], [-.4, -1.55], [.9, -1.3], [1.6, -.3], [1.15, .75], [.2, .85], [-.35, 1.5], [-1.4, 1.2], [-1.75, .1]].map(([x, z]) => V(mid(3) + x, 0, mid(3) + z));
const lake = new T.CatmullRomCurve3(LAKE, true).getPoints(64);
const clear = (x, z, r) => heights[floor((z + 13) * hk) * HN + floor((x + 13) * hk)] === 0 && lake.every(p => hypot(p.x - x, p.z - z) > r + .12);
const scan = () => { const d = hx.getImageData(0, 0, HN, HN).data; heights = new Float32Array(HN * HN); for (let i = 0; i < heights.length; i++) heights[i] = d[i * 4] / 255 * 13 };
scan();
const inLake = (x, z) => { let c = false; for (let i = 0, j = lake.length - 1; i < lake.length; j = i++) if ((lake[i].z > z) !== (lake[j].z > z) && x < (lake[j].x - lake[i].x) * (z - lake[i].z) / (lake[j].z - lake[i].z) + lake[i].x) c = !c; return c };
for (let i = 0; i < 90; i++) { const x = mid(3) + (rand() - .5) * 4.1, z = mid(3) + (rand() - .5) * 4.1, r = .15 + rand() * .15; if (!inLake(x, z) && clear(x, z, r) && trees.every(t => hypot(t[0] - x, t[1] - z) > (t[2] + r) * .8)) trees.push([x, z, r]) }
for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 7; k++) for (const [x, z] of [[-1.95 + k * .65, 2.06], [2.06, 1.95 - k * .65]]) if (rand() < .62 && clear(mid(c) + x, mid(r) + z, .1)) trees.push([mid(c) + x, mid(r) + z, .1 + rand() * .06]);
for (const x of [-1.95, 1.95]) for (const z of [-1.9, -1.3, .9, 1.6]) trees.push([mid(2) + x, mid(2) + z, .17]);
for (const t of trees) dot(t[0], t[1], t[2] * .8, .34); scan();

/* Streets, lanes and crossings, with the soft shade baked in */
const cityMap = painted(x => {
  x.fillStyle = '#c4d0f6'; x.fillRect(-11.05, -11.05, 22.1, 22.1); x.strokeStyle = '#fff'; x.lineWidth = .05; x.setLineDash([.34, .3]);
  for (const c of [-10.6, -5.3, 0, 5.3, 10.6]) { x.beginPath(); x.moveTo(c, -11); x.lineTo(c, 11); x.moveTo(-11, c); x.lineTo(11, c); x.stroke() }
  x.setLineDash([]); x.fillStyle = '#c4d0f6'; for (const a of [-5.3, 0, 5.3]) for (const b of [-5.3, 0, 5.3]) x.fillRect(a - .8, b - .8, 1.6, 1.6);
  x.fillStyle = '#fff'; for (const a of [-5.3, 0, 5.3]) for (const b of [-5.3, 0, 5.3]) for (let k = -3; k <= 3; k++) for (const s of [-1, 1]) { x.fillRect(a + k * .125 - .035, b + s * .6 - .13, .07, .26); x.fillRect(a + s * .6 - .13, b + k * .125 - .035, .26, .07) }
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { x.fillStyle = '#fff'; x.fillRect(mid(c) - 2.2, mid(r) - 2.2, 4.4, 4.4); x.strokeStyle = '#d5def9'; x.lineWidth = .03; x.strokeRect(mid(c) - 1.94, mid(r) - 1.94, 3.88, 3.88) }
  x.strokeStyle = '#d5def9'; x.lineWidth = .022; for (const c of [1, 2]) for (let k = -8; k <= 8; k++) { const q = mid(c) + k * .24; x.beginPath(); x.moveTo(q, mid(c) - 1.94); x.lineTo(q, mid(c) + 1.94); x.moveTo(mid(c) - 1.94, q); x.lineTo(mid(c) + 1.94, q); x.stroke() }
  x.strokeStyle = '#c4d0f6'; x.lineWidth = .15; x.lineJoin = 'round'; x.beginPath(); lake.forEach((p, i) => { const a = mid(3) + (p.x - mid(3)) * 1.17, b = mid(3) + (p.z - mid(3)) * 1.17; i ? x.lineTo(a, b) : x.moveTo(a, b) }); x.closePath(); x.stroke();
  const n = 224, c = document.createElement('canvas'); c.width = c.height = n; const y = c.getContext('2d'), im = y.createImageData(n, n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = sky((i + .5) / n * SPAN - 13, 0, (j + .5) / n * SPAN - 13, 0, 1, 0) ** 1.15, k = (j * n + i) * 4; im.data.set([mix(92, 255, a), mix(112, 255, a), mix(205, 255, a), 255], k) }
  y.putImageData(im, 0, 0); x.globalCompositeOperation = 'multiply'; x.imageSmoothingQuality = 'high'; x.drawImage(c, -13, -13, 26, 26);
});
const mStreet = skin({ map: cityMap });
add(city, slab(PLATE, -.3, .3, .04), mStreet);
for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) add(city, slab(outline(mid(c) - 2.2, mid(r) - 2.2, mid(c) + 2.2, mid(r) + 2.2, .22), 0, KERB), mStreet, false);
{ const s = new T.Shape(lake.map(p => new T.Vector2(p.x, -p.z))), g = new T.ShapeGeometry(s); g.rotateX(-PI / 2); add(city, g, skin({ color: 0x1d40cc, rough: .07, env: .9 }), false).position.y = KERB + .008 }

const rising = []; // buildings grow out of the plan when the page opens
const raise = (g, x, z, m = mCity, rot = 0, y = KERB, late = 0) => { const o = add(city, g, m); o.position.set(x, y, z); o.rotation.y = rot; rising.push({ o, at: .5 + hypot(x - 5.3, z - 5.3) * .045 + rand() * .22 + late }); return o };
for (const [x, z, w, d, h, kind, rot] of jobs) { const g = new Shape(); KIND[kind](g, w, d, h); raise(g.done(x, z, rot), x, z, mCity, rot) }

/* The tower. Three stacked volumes, one for each job; the top one has a crane because it is still going up */
const heat = { techm: { value: 0 }, vlink: { value: 0 }, wells: { value: 0 } };
{
  const pod = new Shape(); pod.tone = 0; pod.box(0, 0, 0, 3.9, POD - .1, 3.9, 3, .3, POD - .1); pod.box(0, POD - .1, 0, 4.05, .1, 4.05); raise(pod.done(TOWER.x, TOWER.z), TOWER.x, TOWER.z);
  const part = (job, w, y, n) => { const g = new Shape(); g.tone = 0; slabs(g, w, w, y - KERB, n); return raise(g.done(TOWER.x, TOWER.z, 0, job !== 'vlink'), TOWER.x, TOWER.z, skin({ win: 1, env: .55, heat: heat[job] }), 0, KERB, .25) };
  part('techm', 2.7, KERB + POD, FLOORS.techm); part('vlink', 1.95, Y1, FLOORS.vlink); part('wells', 2.4, Y2, FLOORS.wells);
  const g = new Shape(), y = Y3 - KERB; g.tone = 0; // the floor in progress
  for (const a of [-1.05, -.35, .35, 1.05]) for (const b of [-1.05, 1.05]) { g.box(a, y, b, .07, .22, .07); g.box(b, y, a, .07, .22, .07) }
  g.box(-.35, y + .2, 0, 1.55, .05, 2.2); g.box(.2, y, .1, .5, .5, .5); raise(g.done(TOWER.x, TOWER.z, 0, false), TOWER.x, TOWER.z, mCity, 0, KERB, .25);
}
const mHot = skin({ color: 0xff4f1f, rough: .5, hot: 1, env: .3 });
const crane = new T.Group(), jib = new T.Group(), load = new T.Group(); crane.position.set(TOWER.x + .2, Y3, TOWER.z + .1); jib.position.y = 2.25; crane.add(jib); city.add(crane);
{
  const mast = new Shape(), arm = new Shape(), t = .035, w = .13;
  const truss = (g, from, to, step, at) => { let k = 0; for (let q = from; q < to - 1e-6; q += step, k++) { const e = min(to, q + step), s = k % 2 ? 1 : -1; for (const [a, b] of [[w, w], [-w, w], [w, -w], [-w, -w]]) g.beam(at(a, b, q), at(a, b, e), t); for (const f of [w, -w]) { g.beam(at(-w * s, f, q), at(w * s, f, e), t * .7); g.beam(at(f, -w * s, q), at(f, w * s, e), t * .7) } } };
  truss(mast, 0, 2.2, .275, (a, b, q) => [a, q, b]); truss(arm, .2, 3.5, .3, (a, b, q) => [q, a * .7, b * .7]); truss(arm, -1.4, -.2, .3, (a, b, q) => [q, a * .7, b * .7]);
  for (const [a, b] of [[.13, .13], [-.13, .13], [.13, -.13], [-.13, -.13]]) arm.beam([a, 0, b], [0, .8, 0], t); arm.beam([0, .78, 0], [2.7, .09, 0], .022); arm.beam([0, .78, 0], [-1.25, .09, 0], .022);
  arm.box(-1.15, -.42, 0, .42, .36, .3); arm.box(.27, -.2, .2, .2, .26, .2);
  add(crane, mast.done(0, 0, 0, false), mHot); add(jib, arm.done(0, 0, 0, false), mHot);
  const rope = new Shape(), beam = new Shape(); rope.beam([0, 0, 0], [0, -1.05, 0], .018); beam.beam([-.42, -1.1, 0], [.42, -1.1, 0], .09); add(load, rope.done(0, 0, 0, false), mHot); add(load, beam.done(0, 0, 0, false), mCity); load.position.x = 2.5; jib.add(load);
}

/* Trees and cars */
const spot = new T.Object3D();
{ const g = new Shape(); g.tone = .25; g.lathe(0, 0, 0, [[.02, .32], [.62, .5], [.94, .9], [1, 1.3], [.86, 1.75], [.5, 2.12], [.02, 2.25]], 9, 1, 1, 0); g.cyl(0, 0, 0, .1, .5, 5);
  const m = new T.InstancedMesh(g.done(0, 0, 0, false), mCity, trees.length); m.castShadow = m.receiveShadow = true; city.add(m);
  trees.forEach(([x, z, r], i) => { spot.position.set(x, KERB, z); spot.scale.setScalar(r); spot.rotation.y = rand() * 6; spot.updateMatrix(); m.setMatrixAt(i, spot.matrix) }); m.userData.trees = 1 }
const cars = Array.from({ length: 36 }, () => ({ way: rand() < .5, line: [-10.6, -5.3, 0, 5.3, 10.6][floor(rand() * 5)], dir: rand() < .5 ? 1 : -1, s: rand() * 22, v: .45 + rand() * .6 }));
const fleet = (() => { const g = new Shape(); g.tone = 0; g.box(0, .03, 0, .38, .11, .18); g.box(-.02, .14, 0, .21, .08, .155, 5); const m = new T.InstancedMesh(g.done(0, 0, 0, false), mCity, cars.length); m.receiveShadow = true; m.frustumCulled = false; city.add(m); return m })();
const drive = dt => { cars.forEach((c, i) => {
  c.s = (c.s + c.v * dt) % 22; const p = c.dir * (c.s - 11), e = 11 - abs(p); // traffic keeps left, as in Bengaluru
  c.way ? spot.position.set(p, .01, c.line - c.dir * .22) : spot.position.set(c.line + c.dir * .22, .01, p);
  spot.rotation.y = c.way ? (c.dir > 0 ? 0 : PI) : (c.dir > 0 ? -PI / 2 : PI / 2); spot.scale.setScalar(max(.001, ease(0, .7, e))); spot.updateMatrix(); fleet.setMatrixAt(i, spot.matrix) }); fleet.instanceMatrix.needsUpdate = true };

/* The process: a route through the streets, papers carried by hand, then agents */
const loop = tube([[2.65, .09, 0], [5.3, .09, 0], [5.3, .09, 5.3], [-5.3, .09, 5.3], [-5.3, .09, 0], [2.65, .09, 0]], .075, { bend: .45, seg: 8 });
const mRoute = skin({ color: 0x1238c8, rough: .5, dash: 1 }), route = add(city, loop.g, mRoute, false);
const stops = new T.Group(); city.add(stops);
{ const ring = new Shape(), dotg = new Shape(); ring.cyl(0, 0, 0, .3, .07, 24, 5); dotg.tone = 0; dotg.cyl(0, 0, 0, .17, .1, 20); const a = ring.done(0, 0, 0, false), b = dotg.done(0, 0, 0, false), m = skin({ color: 0x1238c8, rough: .5 });
  for (const [x, z] of [[5.3, 2.65], [2.65, 5.3], [-2.65, 5.3], [-5.3, 2.65], [-2.65, 0], [2.65, 0]]) { const s = new T.Group(); s.position.set(x, .03, z); add(s, a, m, false); add(s, b, mCity, false); stops.add(s) } }
const papers = Array.from({ length: 7 }, (_, i) => { const g = new Shape(); g.tone = 0; g.box(0, -.3, 0, .46, .6, .025, 2, .46, .15); const o = add(city, g.done(0, 0, 0, false), mCity); return o });
const orb = new T.SphereGeometry(1, 28, 18), hoop = new T.TorusGeometry(1.55, .075, 8, 48), mHoop = skin({ color: 0xffffff, rough: .4 });
const agent = (to, r) => { const o = new T.Group(), a = add(o, orb, mHot), b = add(o, hoop, mHoop); o.scale.setScalar(r); o.userData = { ring: b }; to.add(o); return o };
const agents = Array.from({ length: 5 }, () => agent(city, .27));

/* ---------- middle layer: the data ---------- */
const ground = (x, list) => { x.save(); for (const [X, Z, w, d, r] of list) { x.shadowColor = 'rgba(28,48,140,.55)'; x.shadowBlur = 46; x.fillStyle = '#eef2ff'; x.beginPath(); r ? x.arc(X, Z, r, 0, 7) : x.rect(X - w / 2, Z - d / 2, w, d); x.fill() } x.restore() };
const TANKS = [[-8.4, -6.4, 1.15, 3], [-8.4, -1.4, 1.3, 4], [-8.4, 3.9, 1.15, 3]], FRAMES = [[-3.6, -9], [-1.2, -9], [1.2, -9]];
const APPS = [[2.6, -4.4, 1.2, 1, 1.1], [5.6, -7.2, 1.1, 1.3, .8], [-1.6, -3.6, 1, 1, 1.3], [2.4, .3, 1.4, 1, .8], [-2.9, 1.6, 1.1, 1.2, .9], [5.8, -1.6, 1, 1, 1.2]], UNITS = [-2.9, .9, 4.7], HUB = [.9, 4.4];
add(data, slab(PLATE, -.3, .3, .04), skin({ under: under.data, map: painted(x => {
  x.strokeStyle = '#dbe3fb'; x.lineWidth = .025; for (let k = -11; k <= 12; k++) { x.beginPath(); x.moveTo(k, -11); x.lineTo(k, 11); x.moveTo(-11, k > 11 ? 11 : k); x.lineTo(11, k > 11 ? 11 : k); x.stroke() }
  ground(x, [...TANKS.map(t => [t[0], t[1], 0, 0, t[2] + .18]), ...FRAMES.map(f => [f[0], f[1], 2, 1.1]), ...APPS.map(a => [a[0], a[1], a[2] + .1, a[3] + .1]), ...UNITS.map(u => [u, 8.7, 1.6, 1.7]), [...HUB, 0, 0, 1.5]]);
}) }));
{
  const g = new Shape(); g.tone = 0;
  for (const [x, z, r, n] of TANKS) { g.cyl(x, 0, z, r + .12, .08, 40); for (let i = 0; i < n; i++) { g.cyl(x, .08 + i * .5, z, r - .06, .09, 40, 5); g.cyl(x, .17 + i * .5, z, r, .41, 40) } }
  for (const [x, z] of FRAMES) { g.box(x, 0, z, 1.9, .12, .95, 5); g.box(x, .12, z, 1.9, 1.85, 1); g.quad([x - .8, 1.05, z + .505], [1.6, 0, 0], [0, .75, 0], 1, 1, [0, 0, 1, 1], 5); g.quad([x - .8, .3, z + .505], [1.6, 0, 0], [0, .55, 0], 1, 1, [0, 0, 1, 5], 2);
    for (const s of [-.4, .4]) { g.m = new T.Matrix4().makeRotationX(PI / 2).setPosition(x + s, 1.42, z + .51); g.cyl(0, 0, 0, .31, .06, 28); g.m = new T.Matrix4().makeRotationX(PI / 2).setPosition(x + s, 1.42, z + .57); g.cyl(0, 0, 0, .1, .03, 14, 5); g.m = null } }
  for (const [x, z, w, d, h] of APPS) { g.box(x, 0, z, w, h, d, 2, w, .22); }
  for (const u of UNITS) { g.box(u, 0, 8.7, 1.5, .18, 1.6); g.box(u, .18, 8.7, 1.25, 1.35, 1.3); g.quad([u - .45, .55, 9.355], [.9, 0, 0], [0, .62, 0], 1, 1, [0, 0, 4, 1], 3); g.quad([u + .63, .62, 9.1], [0, 0, -.8], [0, .5, 0], 1, 1, [0, 0, 1, 1], 5); g.cyl(u, 1.53, 8.7, .34, .14, 24); g.cyl(u, 1.67, 8.7, .2, .06, 20, 5) }
  g.cyl(HUB[0], 0, HUB[1], 1.35, .14, 48); g.cyl(HUB[0], .14, HUB[1], 1.02, .05, 48, 5); g.cyl(HUB[0], .19, HUB[1], .86, .07, 48);
  add(data, g.done(0, 0, 0, false), mData);
}
/* How it is today: old jobs crossing each other */
const old = { value: 0 }, mOld = skin({ color: 0x2a4ddb, rough: .45, pipe: 1, draw: old, under: under.data, env: .4 }), oldShadow = pipeShadow(old);
{ const from = [...TANKS.map(t => [t[0] + t[2] - .1, t[1]]), ...FRAMES.map(f => [f[0], f[1] + .45])];
  for (let i = 0; i < 17; i++) {
    const [a, b] = from[i % from.length], t = APPS[floor(rand() * APPS.length)], y = .3 + (i * .37 % 1) * 1.35, m = mix(a, t[0], .25 + rand() * .5), n = mix(b, t[1], .25 + rand() * .5), o = (rand() - .5) * .6, u = i % 2;
    const g = tube(u ? [[a, y, b + o], [m, y, b + o], [m, y, t[1] + o], [t[0], y, t[1] + o], [t[0], .1, t[1] + o]] : [[a + o, y, b], [a + o, y, n], [t[0] + o, y, n], [t[0] + o, y, t[1]], [t[0] + o, .1, t[1]]], .055 + rand() * .035, { bend: .3, seg: 8 });
    const q = add(data, g.g, mOld); q.customDepthMaterial = oldShadow;
  } }
/* What I build: one pipeline from the sources to the platform, and an agent on it */
const draw = { value: 0 }, mPipe = skin({ color: 0xff4f1f, rough: .32, pipe: 1, hot: 1, draw, under: under.data, env: .8 }), mPipeLow = skin({ color: 0xff4f1f, rough: .32, pipe: 1, hot: 1, draw, under: under.plat, env: .8 }), pipeCast = pipeShadow(draw);
const pipe = (to, m, ...a) => { const t = tube(...a), o = add(to, t.g, m); o.customDepthMaterial = pipeCast; return t };
const main = pipe(data, mPipe, [[-7.4, .86, -6.4], [-6.1, .86, -6.4], [-6.1, .86, 8.7], [8.7, .86, 8.7], [8.7, .86, -4.4], [8.7, -.3, -4.4]], .3, { rings: [6, 11, 18.6, 20.2, 22.4, 24, 26.2, 27.8, 36, 40] });
pipe(data, mPipe, [[-7.2, .86, -1.4], [-6.1, .86, -1.4]], .22, { from: 5.4 }); pipe(data, mPipe, [[-7.4, .86, 3.9], [-6.1, .86, 3.9]], .22, { from: 10.4 });
pipe(data, mPipe, [[-3.6, .86, -8.5], [-3.6, .86, -6.4], [-6.1, .86, -6.4]], .22, { from: 0 });
pipe(data, mPipe, [[-6.1, .4, 4.4], [-.4, .4, 4.4]], .1, { from: 13, seg: 10 }); pipe(data, mPipe, [[.9, .4, 5.7], [.9, .4, 8.1]], .1, { from: 21, seg: 10 }); pipe(data, mPipe, [[2.2, .4, 4.4], [9.9, .4, 4.4], [9.9, 1.4, 4.4]], .1, { from: 24, seg: 10 });
const low = pipe(plat, mPipeLow, [[8.7, .62, -4.4], [10.1, .62, -4.4], [10.1, .62, 10.4], [-9.6, .62, 10.4]], .3, { from: main.to + 3, rings: [6, 11, 20, 26, 32] });
const hubAgent = agent(data, .56);
/* Upright pipes between the layers; they stretch as the layers move apart */
const tall = (x, z, r, from) => { const t = tube([[0, 0, 0], [0, 1, 0]], r, { ends: false }), a = t.g.attributes.aLen; for (let i = 0; i < a.count; i++) a.setX(i, from + a.getX(i) * 3); const o = add(world, t.g, mPipe); o.customDepthMaterial = pipeCast; o.position.set(x, 0, z); return o };
const drop = tall(8.7, -4.4, .3, main.to), lifts = [tall(9.9, 4.4, .16, 34), tall(.9, 11, .24, 36), tall(9.9, 9.6, .24, 40)];
pipe(data, mPipe, [[.9, .86, 9.3], [.9, .86, 11], [.9, 1.6, 11]], .24, { from: 33, bend: .5 }); pipe(data, mPipe, [[8.7, .86, 8.9], [8.7, .86, 9.6], [9.9, .86, 9.6], [9.9, 1.6, 9.6]], .24, { from: 37, bend: .45 });

/* ---------- bottom layer: the platform ---------- */
const RACKS = []; for (let i = 0; i < 11; i++) for (let j = 0; j < 8; j++) RACKS.push([-8.6 + i * 1.66, -3.3 + j * 1.66, .45 + rand() ** 1.6 * 1.25]);
add(plat, slab(PLATE, -.3, .3, .04), skin({ under: under.plat, map: painted(x => { ground(x, RACKS.map(r => [r[0], r[1], 1.2, 1.2])); ground(x, [[8.7, -4.4, 0, 0, .7]]) }, 1024) }));
const racks = (() => { const g = new Shape(); g.tone = 0; g.box(0, 0, 0, 1.16, 1, 1.16, 6); const m = new T.InstancedMesh(g.done(0, 0, 0, false), mPlat, RACKS.length); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; plat.add(m); return m })();
{ const g = new Shape(); g.tone = 0; g.cyl(8.7, 0, -4.4, .55, .3, 30); g.cyl(8.7, .3, -4.4, .45, .75, 30); add(plat, g.done(0, 0, 0, false), mPlat) }
let filled = -1;
const fill = v => { if (abs(v - filled) < .002) return; filled = v; RACKS.forEach(([x, z, h], i) => { spot.position.set(x, 0, z); spot.rotation.set(0, 0, 0); spot.scale.set(1, mix(.16, h, ease(0, .45, v * 1.45 - (8.6 - x + 10 - z) / 34)), 1); spot.updateMatrix(); racks.setMatrixAt(i, spot.matrix) }); racks.instanceMatrix.needsUpdate = true; moved = true };

/* Rods that carry the layers, and the names printed on them */
const rods = [[-10.75, -10.75], [10.75, -10.75], [10.75, 12.25], [-10.75, 12.25]].map(([x, z]) => { const o = add(world, new T.CylinderGeometry(.07, .07, 1, 12).translate(0, .5, 0), skin({ rough: .4, env: .5 })); o.position.set(x, -1.1, z); return o });
const names = [['Process', city], ['Data', data], ['Platform', plat]].map(([text, to]) => {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 208; const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = gl.capabilities.getMaxAnisotropy();
  const m = new T.Mesh(new T.PlaneGeometry(9.6, 1.56), new T.MeshStandardMaterial({ map: t, transparent: true, roughness: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -PI / 2; m.position.set(-5.3, .006, 11.95); m.receiveShadow = true; to.add(m);
  return () => { const x = c.getContext('2d'); x.clearRect(0, 0, 1280, 208); x.font = '750 172px "Sofia Sans", "Segoe UI", sans-serif'; x.fillStyle = look === LOOK.day ? '#1238c8' : '#040a30'; x.textBaseline = 'middle'; x.fillText(text, 6, 112); t.needsUpdate = true };
});

/* ---------- the blueprint: the rest of the city, still a drawing ---------- */
const plan = { uLine: { value: .4 }, uOpen: { value: 0 } };
const paper = new T.Mesh(new T.PlaneGeometry(190, 190).rotateX(-PI / 2), new T.ShaderMaterial({
  transparent: true, depthWrite: false, uniforms: plan, extensions: { derivatives: true },
  vertexShader: 'varying vec2 p; void main() { p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `varying vec2 p; uniform float uLine, uOpen;
  float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float rect(vec2 q, vec2 c, vec2 s) { vec2 d = abs(q - c) - s; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
  void main() {
    float r = length(p - vec2(0., .7)), px = max(fwidth(p.x), fwidth(p.y)) * .8;
    #define LINE(d, w) (clamp(.5 + (w * .5 - abs(d)) / px, 0., 1.) * min(1., w / px + .25))
    vec2 id = floor(p / 5.3), q = p - (id + .5) * 5.3; float a = 0.;
    a = max(a, LINE(rect(q, vec2(0.), vec2(2.2)), .05) * .8);
    vec2 cut = (vec2(h1(id), h1(id + 31.7)) - .5) * 1.3, side = step(cut, q), lo = mix(vec2(-2.2), cut, side), hi = mix(cut, vec2(2.2), side), c = (lo + hi) * .5, s = (hi - lo) * .5 - .2;
    float k = h1(id * 3.1 + side * 17.3); vec2 lot = q - c;
    if (k < .8) { float d = rect(q, c, s); a = max(a, LINE(d, .045));
      if (k < .3) a = max(a, LINE(rect(q, c, s - .2), .03) * .7);
      else if (k < .45) a = max(a, step(d, 0.) * LINE(fract((lot.x + lot.y) * 2.6) / 2.6 - .19, .025) * .6);
      else if (k < .6) a = max(a, LINE(length(lot) - min(s.x, s.y) * .62, .03) * .8); }
    else { vec2 t = abs(fract(lot / .62) - .5); a = max(a, step(rect(q, c, s), 0.) * LINE((length(t) - .3) * .62, .03) * .7); }
    vec2 m = mod(p, 5.3); m = min(m, 5.3 - m);
    if (m.x < px + .03 && m.x < m.y) a = max(a, LINE(m.x, .03) * step(fract(p.y * .9), .5) * .6); if (m.y < px + .03 && m.y < m.x) a = max(a, LINE(m.y, .03) * step(fract(p.x * .9), .5) * .6);
    float site = rect(p, vec2(0., .75), vec2(12.6, 13.35)); a *= smoothstep(.0, .3, site);
    a = max(a, LINE(site, .07) * step(fract((p.x + p.y) * .55), .7));
    gl_FragColor = vec4(1., 1., 1., a * uLine * smoothstep(62., 15., r) * smoothstep(uOpen, uOpen - 6., r));
  }`
}));
paper.position.y = -1.1; paper.renderOrder = -2; world.add(paper);
const cast = new T.Mesh(new T.PlaneGeometry(90, 90).rotateX(-PI / 2), new T.ShadowMaterial({ color: 0x020a3a, opacity: .4, depthWrite: false })); cast.position.y = -1.12; cast.receiveShadow = true; cast.renderOrder = -3; world.add(cast);

/* ---------- camera stops ----------
   az, el   where the camera stands, in degrees
   on, at   what it looks at: a layer, and a point on it
   fit      how many model units must fit the free part of the screen, across and down
   gT, gB   space between the layers: top to middle, middle to bottom */
const REST = { az: 34, el: 30, on: 'city', at: [0, 0, 0], fit: [33, 29], gT: 3.2, gB: 2.7, old: 0, draw: 90, fill: 1, wave: 0, route: 0, papers: 0, agents: 0, hub: 1, lit: 1, dim: 1, techm: 0, vlink: 0, wells: 0 };
const tower = (y, job) => ({ az: 30, el: 13, at: [TOWER.x, y, TOWER.z], fit: [11, 11.5], [job]: 1 });
const STOPS = {
  hero: { az: 34, el: 25, at: [-.7, .1, .6], fit: [32, 30.5], gT: 4.3, gB: 3.4, dim: .35 },
  process: { az: 24, el: 38, at: [.6, .2, 3], fit: [15, 13], draw: 0, fill: 0, hub: 0, lit: 0, route: 1, papers: 1 },
  data: { az: 38, el: 35, on: 'data', at: [-.4, .4, -1], fit: [28, 20], gT: 21, old: 60, draw: 0, fill: 0, hub: 0, lit: 0 },
  build: { az: 46, el: 31, on: 'data', at: [.2, -2.2, 1.6], fit: [31, 24], gT: 19, gB: 6.4, lit: 0 },
  run: { az: 57, el: 21, at: [2, -1.4, 3], fit: [24, 20], gT: 4.6, gB: 3.6, wave: 30, route: 1, agents: 1 },
  wells: tower((Y2 + Y3) / 2 + .9, 'wells'), vlink: tower((Y1 + Y2) / 2 + .6, 'vlink'), techm: tower(Y1 / 2 + .9, 'techm'),
  contact: { az: -30, el: 17, at: [0, 2.2, 0], fit: [29, 24.5], gT: 4.3, gB: 3.4, dim: .35, wave: 30, agents: 1, route: 1 }
};
const NUM = ['az', 'el', 'x', 'y', 'z', 'k', 'sx', 'sy', 'gT', 'gB', 'old', 'draw', 'fill', 'wave', 'route', 'papers', 'agents', 'hub', 'lit', 'dim', 'techm', 'vlink', 'wells'];
const marks = [...document.querySelectorAll('[data-stop]')];
let W = 1, H = 1, shape = '', wide = true, track = [], cur = null, moved = true, grain = 1, pace = 16, lag = 0; // grain: share of full sharpness, lowered on slow machines

/* Notes in the drawing: text, stops where it shows, anchor point, leader in pixels */
const at = (g, x, y, z) => () => g.localToWorld(V(x, y, z));
const NOTES = [
  ['Business process', ['process'], at(city, 2.65, .15, 5.3), 54, 74],
  ['Source systems', ['data'], at(data, -8.4, 2.1, -1.4), -30, -84],
  ['Legacy systems', ['data'], at(data, 1.2, 2, -9), 40, -52],
  ['Existing jobs', ['data'], at(data, 2.4, .9, .3), 110, 86],
  ['Pipeline', ['build'], at(data, -2.9, 1.7, 8.7), -44, -84],
  ['AI agent', ['build'], at(data, .9, 1.95, 4.4), 60, -70],
  ['Warehouse', ['build'], at(plat, 8, .9, 8), 50, 74],
  ['Today', ['wells'], at(city, TOWER.x + 1.2, Y3, TOWER.z + 1.2), 90, -20],
  ['Nov 2021', ['wells', 'vlink'], at(city, TOWER.x + 1.2, Y2 + .04, TOWER.z + 1.2), 90, -20],
  ['May 2021', ['vlink', 'techm'], at(city, TOWER.x + 1.35, Y1, TOWER.z + 1.35), 84, 26],
  ['Nov 2016', ['techm'], at(city, TOWER.x + 1.95, KERB + POD, TOWER.z + 1.95), 74, -20]
].map(([text, on, pos, dx, dy]) => { const s = document.createElement('span'), i = document.createElement('i'); s.textContent = text; document.getElementById('tags').append(i, s); return { s, i, on, pos, dx, dy, w: 0 } });

function measure() {
  const was = wide; W = canvas.clientWidth; H = canvas.clientHeight; wide = W >= 980; if (wide !== was) cur = null; const vh = innerHeight; // a new layout: jump, do not glide
  const px = min(devicePixelRatio || 1, 2, sqrt((wide ? 3.4e6 : 1.9e6) / (W * H))) * grain, cells = wide ? 4096 : 2048, now = [W, H, px].join(' ');
  if (now !== shape) { shape = now; gl.setPixelRatio(px); gl.setSize(W, H, false) }
  if (sun.shadow.mapSize.x !== cells) { sun.shadow.mapSize.set(cells, cells); sun.shadow.map?.dispose(); sun.shadow.map = null }
  moved = true; // draw the shadows again with the very next frame, never a few frames later
  cam.aspect = W / H;
  track = marks.map(m => {
    const box = m.getBoundingClientRect(), say = m.querySelector('.say').getBoundingClientRect(), top = box.top + scrollY, y = max(0, top + box.height / 2 - vh / 2);
    const s = { ...REST, ...STOPS[m.dataset.stop] }, hero = m.dataset.stop === 'hero', off = top - y; // where the section sits when the stop is reached
    const l = wide ? say.right + 10 : 0, t = wide ? 56 : hero ? off + say.bottom - box.top : 60, b = wide || hero ? vh : off + say.top - box.top + 34;
    const w = W - l, h = max(120, b - t); s.k = min(w / s.fit[0], h / s.fit[1]); s.sx = l + w / 2; s.sy = t + h / 2;
    if (hero && W <= 600) { s.k = min(w / 27, h / 22); s.sy = t + s.fit[1] * s.k / 2 } // phones: larger, and the lowest layer runs off the screen
    [s.x, s.y, s.z] = s.at; s.y += s.on === 'city' ? s.gT + s.gB : s.on === 'data' ? s.gB : 0;
    return { y, s, name: m.dataset.stop };
  }).sort((a, b) => a.y - b.y);
  NOTES.forEach(n => { n.w = n.s.offsetWidth });
}
function aim() { // blend the two stops on either side of the scroll position
  const y = scrollY; let i = 0; while (i < track.length - 2 && track[i + 1].y <= y) i++;
  const a = track[i], b = track[i + 1], p = (y - a.y) / max(1, b.y - a.y), t = calm.matches ? +(p > .5) : ease(.14, .86, p), o = {}; // reduced motion: cut, do not travel
  for (const n of NUM) o[n] = mix(a.s[n], b.s[n], t);
  o.near = t < .5 ? a.name : b.name; o.sure = abs(t - .5) * 2; return o;
}

/* ---------- look ---------- */
function dress() {
  const c = getComputedStyle(document.body).backgroundColor, [r, g, b] = c.match(/[\d.]+/g).map(Number); look = r + g + b < 160 ? LOOK.night : LOOK.day;
  const bg = new T.Color(c); gl.setClearColor(bg, 1); scene.fog.color.copy(bg);
  sun.color.set(look.sun); sun.intensity = look.sunI; hemi.color.set(look.sky); hemi.groundColor.set(look.ground); hemi.intensity = look.hemiI;
  U.uLamp.value.set(look.lamp); U.uLampI.value = look.lampI; U.uShare.value = look.share; glow.value = look.glow; plan.uLine.value = look.line; cast.material.opacity = look.shade;
  for (const m of shiny) m.envMapIntensity = m.userData.env * look.env;
  names.forEach(print => print());
}

/* ---------- turning by hand ---------- */
const hand = { az: 0, v: 0, px: 0, py: 0, mx: 0, my: 0, on: false, home: false }; // home: turn back to the view this stop was set up with
for (const m of marks) m.addEventListener('pointerdown', e => {
  if (e.button || e.target.closest('.say, a, footer')) return;
  hand.on = true; hand.home = false; hand.v = 0; hand.x = e.clientX; hand.id = e.pointerId; m.setPointerCapture(e.pointerId); marks.forEach(n => n.classList.add('turning'));
});
addEventListener('pointermove', e => {
  if (hand.on && e.pointerId === hand.id) { const d = (hand.x - e.clientX) / W * 150; hand.x = e.clientX; hand.az += d; hand.v = clamp(d * 60, -90, 90); wake() }
  else if (e.pointerType === 'mouse') { hand.mx = e.clientX / W - .5; hand.my = e.clientY / H - .5; wake() }
}, { passive: true });
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { hand.on = false; marks.forEach(m => m.classList.remove('turning')) });

/* ---------- drawing a frame ---------- */
let last = 0, time = 0, intro = calm.matches ? 9 : 0, queued = false, beat = 0;
const flat = document.querySelector('.flat');
const veil = document.getElementById('shade'), covered = () => { const r = flat.getBoundingClientRect(); return r.top <= 0 && r.bottom >= innerHeight };
function frame(ms) {
  queued = false; const raw = last ? ms - last : 0, dt = min(.05, raw / 1000); last = ms;
  if (document.hidden || covered()) return;
  const still = calm.matches, to = aim(), f = cur && !still ? 1 - exp(-min(.25, raw / 1000) * 6.5) : 1; cur = cur ?? { ...to };
  for (const n of NUM) cur[n] += (to[n] - cur[n]) * f; if (cur.near !== to.near) hand.home = true; cur.near = to.near; cur.sure = to.sure;
  if (!still) { time += dt; intro += min(1, raw / 1000) } U.uT.value = time; // the opening keeps to real time, even when frames are slow
  if (raw < 250 && intro > 4) { pace += (raw - pace) * .05; lag = pace > 27 ? lag + raw : 0; if (lag > 1200 && grain > .5) { grain *= .8; lag = 0; pace = 16; measure() } }

  // layers, opening like a book when the page loads
  const open = ease(.15, 1.7, intro), gT = max(.36, cur.gT * open), gB = max(.36, cur.gB * open), was = data.position.y + city.position.y;
  data.position.y = gB; city.position.y = gB + gT; if (abs(was - 2 * gB - gT) > 1e-4) moved = true;
  under.data.gap.value = gT - .3; under.data.base.value = gB; under.plat.gap.value = gB - .3;
  const topY = gB + gT; rods.forEach(r => { r.scale.y = topY + 1.1 + .55 });
  drop.scale.y = gB - .3 - .9; drop.position.y = .9; lifts.forEach((l, i) => { l.position.y = gB + [1.4, 1.6, 1.6][i]; l.scale.y = max(.01, gT - .3 - [1.4, 1.6, 1.6][i]) });
  for (const r of rising) { const v = ease(0, 1, (intro - r.at) / .95); if (r.o.scale.y !== v) { r.o.scale.y = max(.001, v); moved = true } }
  crane.visible = intro > 1.6; crane.scale.setScalar(max(.001, ease(1.9, 2.5, intro)));

  // the story
  const d = intro < 9 ? min(cur.draw, max(0, intro - 1.1) * 34) : cur.draw; if (abs(draw.value - d) > .01 || abs(old.value - cur.old * .4) > .01) moved = true;
  draw.value = d; old.value = cur.old * .4; fill(min(cur.fill, ease(1.4, 3.4, intro))); U.uWave.value = cur.wave; U.uLit.value = look.lit * (look === LOOK.day ? cur.lit : 1);
  heat.techm.value = cur.techm; heat.vlink.value = cur.vlink; heat.wells.value = cur.wells;
  route.visible = stops.visible = cur.route > .02; route.scale.y = stops.scale.y = max(.01, cur.route);
  const lap = loop.to - loop.from;
  papers.forEach((o, i) => { const s = walk(loop.S, (time * .55 + i / papers.length * lap) % lap); o.position.copy(s.p); o.position.y = .62 + sin(time * 2 + i * 1.7) * .05; o.rotation.y = .42; o.scale.setScalar(max(.001, cur.papers)); o.visible = cur.papers > .02 });
  agents.forEach((o, i) => { const s = walk(loop.S, (time * 1.5 + i / agents.length * lap) % lap); o.position.copy(s.p); o.position.y = .5; o.scale.setScalar(max(.001, .27 * cur.agents)); o.visible = cur.agents > .02; o.userData.ring.rotation.set(1.2 + sin(time + i) * .3, time * 1.4 + i, 0) });
  const h = ease(.55, 1, cur.hub) * ease(2.6, 3.2, intro); hubAgent.position.set(HUB[0], 1.3 + sin(time * 1.3) * .08, HUB[1]); hubAgent.scale.setScalar(max(.001, .56 * h)); hubAgent.userData.ring.rotation.set(1.25, time * .9, 0);
  if (!still) { drive(dt); jib.rotation.y = -.55 + sin(time * .11) * .9; load.rotation.y = time * .1 } else if (!drive.done) { drive.done = true; drive(0); jib.rotation.y = -.55 }

  veil.style.opacity = cur.dim;

  // camera
  if (hand.on) hand.v *= exp(-dt * 12);
  else if (still) { hand.v = 0; if (hand.home) hand.az = 0 }
  else { hand.az += hand.v * dt; hand.v *= exp(-dt * 4); hand.az *= exp(-dt * (hand.home ? 3 : .12)) }
  hand.az = clamp(hand.az, -170, 170); hand.px += ((still ? 0 : hand.mx) - hand.px) * min(1, dt * 4); hand.py += ((still ? 0 : hand.my) - hand.py) * min(1, dt * 4);
  const az = (cur.az + hand.az + hand.px * 7) * PI / 180, el = clamp(cur.el + hand.py * 5 + (1 - open) * 16, 6, 84) * PI / 180, dist = H / (2 * cur.k * tan(cam.fov * PI / 360));
  cam.position.set(cur.x + dist * sin(az) * cos(el), cur.y + dist * sin(el), cur.z + dist * cos(az) * cos(el)); cam.lookAt(cur.x, cur.y, cur.z);
  cam.near = max(1, dist - 48); cam.far = dist + 130; cam.setViewOffset(W, H, W / 2 - cur.sx, H / 2 - cur.sy, W, H); scene.fog.near = dist + 4; scene.fog.far = dist + 78; plan.uOpen.value = 6 + ease(0, 1.8, intro) * 70;

  // light: redraw shadows only when something large has moved
  const reach = 17.5 + topY * .42, c = sun.shadow.camera; if (abs(c.right - reach) > .05) { c.left = c.bottom = -reach; c.right = c.top = reach; c.near = 5; c.far = 110; c.updateProjectionMatrix() }
  sun.target.position.set(0, topY * .55 + 1.5, .5); sun.position.copy(sun.target.position).addScaledVector(SUN, 55);
  if (moved || !(beat++ % 5)) { gl.shadowMap.needsUpdate = true; moved = false }
  gl.render(scene, cam);

  // notes
  world.updateMatrixWorld(); const small = wide ? 1 : .62;
  for (const n of NOTES) {
    const show = n.on.includes(cur.near) ? ease(.55, .95, cur.sure) * ease(2.4, 3, intro) : 0; n.s.style.opacity = n.i.style.opacity = show; if (!show) continue;
    const p = n.pos().project(cam), x = (p.x + 1) / 2 * W, y = (1 - p.y) / 2 * H, left = clamp(x + n.dx * small - (n.dx < 0 ? n.w : 0), 12, W - n.w - 12), dx = clamp(x + n.dx * small, left, left + n.w) - x, dy = n.dy * small;
    if (x < 0 || x > W) { n.s.style.opacity = n.i.style.opacity = 0; continue }
    n.i.style.transform = `translate(${x}px,${y}px) rotate(${Math.atan2(dy, dx) - PI / 2}rad)`; n.i.style.height = hypot(dx, dy) + 'px';
    n.s.style.transform = `translate(${left}px,${y + dy}px) translateY(${dy < 0 ? -100 : 0}%)`;
  }
  if (!still) wake();
}
function wake() { if (!queued) { queued = true; requestAnimationFrame(frame) } }

/* ---------- start ---------- */
measure(); dress(); drive(0);
const again = () => { measure(); dress(); wake() };
new ResizeObserver(again).observe(document.body); addEventListener('resize', again); addEventListener('scroll', wake, { passive: true }); addEventListener('visibilitychange', wake);
new MutationObserver(again).observe(root, { attributes: true, attributeFilter: ['data-theme'] }); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', again);
document.fonts?.load('750 100px "Sofia Sans"').then(again).catch(() => {}); document.fonts?.ready.then(again); wake();
}
}
