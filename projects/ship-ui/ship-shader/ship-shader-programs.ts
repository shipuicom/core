import { ShipShaderType } from '@ship-ui/core';

// GLSL ES 1.00 (WebGL 1) so the shaders run on every browser and GPU that has WebGL at all. No derivatives
// extension, no dynamic loops: each program is arithmetic on one full-screen triangle.
//
// The explanations live in TypeScript comments between the string pieces, not inside the GLSL: the minifier drops
// these, but it can't touch text inside a string, so comments there would ship to every user.

const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

/** The one vertex shader: a triangle that covers the viewport. */
export const SHIP_SHADER_VERTEX = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Uniforms every program receives. Colours arrive as 0..1 sRGB, resolved from the host's CSS custom properties.
// u_res: canvas size in device pixels. u_px: device pixels per CSS pixel. u_time: seconds, already multiplied by
// --shader-speed. u_mouse: pointer in 0..1, y up. u_vel: pointer velocity in 0..1 units per second, smoothed.
// u_hover: 0..1, eased in while the pointer is over the shader. u_grain_t: grain patterns elapsed
// (--shader-grain-speed per second); 0 keeps the grain still.
const HEADER =
  PRECISION +
  `
uniform vec2 u_res;
uniform float u_px;
uniform float u_time;
uniform vec2 u_mouse;
uniform vec2 u_vel;
uniform float u_hover;
uniform vec3 u_bg;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;
uniform vec3 u_c4;
uniform float u_scale;
uniform float u_intensity;
uniform float u_grain;
uniform float u_grain_t;
` +
  // Dave Hoskins' hash without sine: no visible lattice or diagonal streaks, and it holds up on mediump GPUs.
  `
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = r * p * 2.02;
    a *= 0.5;
  }
  return v;
}
` +
  // Aspect-correct coordinates: y runs 0..1, x runs 0..width/height.
  `
float aspect() { return u_res.x / u_res.y; }
vec2 point() { vec2 uv = gl_FragCoord.xy / u_res; return vec2(uv.x * aspect(), uv.y); }
vec2 pointer() { return vec2(u_mouse.x * aspect(), u_mouse.y); }
vec2 velocity() { return vec2(u_vel.x * aspect(), u_vel.y); }
` +
  // Distance from p to the segment a-b, and how far along it (0 at a, 1 at b) the nearest point is.
  `
vec2 segment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return vec2(length(pa - ba * h), h);
}
` +
  // grain(): one grain pattern; the sum of two samples gives the soft triangular distribution of real grain, not a
  // flat speckle. finish(): film grain, which also dithers away the banding of slow gradients. Still by default, since
  // grain that re-rolls every frame flickers; with --shader-grain-speed it cross-fades from one pattern to the next,
  // divided by the blend's spread so the grain doesn't fade mid-way.
  `
float grain(vec2 q, float seed) {
  q += vec2(hash(vec2(seed, 1.7)), hash(vec2(3.1, seed))) * 512.0;
  return hash(q) + hash(q + 71.3) - 1.0;
}
vec3 finish(vec3 c) {
  float s = floor(u_grain_t);
  float f = smoothstep(0.0, 1.0, u_grain_t - s);
  float g = (grain(gl_FragCoord.xy, s) * (1.0 - f) + grain(gl_FragCoord.xy, s + 1.0) * f) / sqrt(1.0 - 2.0 * f + 2.0 * f * f);
  return clamp(c + g * u_grain, 0.0, 1.0);
}
`;

/** Presets that read the fluid buffer: the pointer stirs it, the preset reads the pattern through it. */
export const SHIP_SHADER_FLOW_TYPES: readonly ShipShaderType[] = ['dots'];

/**
 * One step of a tiny fluid, run on a low-resolution buffer between frames. Not a full solver (no pressure), just what
 * reads as liquid: the velocity carries itself along and settles, the pointer stirs it, and a displacement carried by
 * the same flow tells the preset how far to push its pattern. RG = velocity (range VEL, 0..1 units per second),
 * BA = displacement (range DISP, 0..1 units), both stored around 0.5 so RGBA8 textures (all WebGL 1 has without
 * extensions) can hold them.
 */
export const SHIP_SHADER_FLOW =
  PRECISION +
  `
uniform sampler2D u_flow;
uniform vec2 u_flow_res;
uniform float u_aspect;
uniform float u_dt;
uniform vec2 u_mouse;
uniform vec2 u_vel;
uniform float u_hover;
uniform float u_scale;
const float VEL = 1.0;
const float DISP = 0.25;
vec4 read(vec2 uv) {
  vec4 t = texture2D(u_flow, uv) * 2.0 - 1.0;
  return vec4(t.xy * VEL, t.zw * DISP);
}
` +
  // 8-bit storage rounds small values back up forever; take half a step off each frame so everything settles to rest.
  `
vec2 settle(vec2 v, float step) {
  return v - sign(v) * min(abs(v), vec2(step));
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_flow_res;
  vec4 here = read(uv);
` +
  // Semi-Lagrangian advection: fetch what the flow carried here from upstream.
  `
  vec4 f = read(uv - here.xy * u_dt);
  vec2 vel = f.xy * exp(-u_dt * 1.6);
  vec2 disp = f.zw * exp(-u_dt * 0.9) + vel * u_dt * 2.5;
` +
  // Stir: the fluid under the pointer takes on its velocity, in a soft round brush.
  `
  vec2 d = (uv - u_mouse) * vec2(u_aspect, 1.0) / u_scale;
  float brush = u_hover * exp(-dot(d, d) * 70.0);
  vel = mix(vel, u_vel, clamp(brush * u_dt * 18.0, 0.0, 1.0));
  vel = clamp(settle(vel, 0.5 * VEL / 127.0), -VEL, VEL);
  disp = clamp(settle(disp, 0.5 * DISP / 127.0), -DISP, DISP);
  gl_FragColor = vec4(vel / VEL, disp / DISP) * 0.5 + 0.5;
}
`;

const MESH =
  `
void main() {
  vec2 p = point();
  float a = aspect();
  float t = u_time * 0.15;
  vec2 q = p / u_scale;
` +
  // Warp the plane so the colour fields bend instead of meeting in straight lines.
  `
  vec2 w = vec2(fbm(q * 1.3 + vec2(t, -t)), fbm(q * 1.3 + vec2(5.2 - t, 1.3 + t)));
  vec2 s = p + (w - 0.5) * 0.35;
  vec2 p1 = vec2(a * (0.5 + 0.35 * sin(t * 1.1)), 0.5 + 0.35 * cos(t * 0.9));
  vec2 p2 = vec2(a * (0.5 + 0.38 * cos(t * 0.7 + 1.0)), 0.5 + 0.32 * sin(t * 1.3 + 2.0));
  vec2 p3 = vec2(a * (0.5 + 0.30 * sin(t * 0.8 + 4.0)), 0.5 + 0.36 * cos(t * 1.2 + 1.0));
  vec2 p4 = vec2(a * (0.5 + 0.40 * cos(t * 1.05 + 3.0)), 0.5 + 0.30 * sin(t * 0.6 + 5.0));
  p1 = mix(p1, pointer(), u_hover * 0.7);
  float w1 = 1.0 / (dot(s - p1, s - p1) + 0.03);
  float w2 = 1.0 / (dot(s - p2, s - p2) + 0.03);
  float w3 = 1.0 / (dot(s - p3, s - p3) + 0.03);
  float w4 = 1.0 / (dot(s - p4, s - p4) + 0.03);
  vec3 col = (u_c1 * w1 + u_c2 * w2 + u_c3 * w3 + u_c4 * w4) / (w1 + w2 + w3 + w4);
  gl_FragColor = vec4(finish(mix(u_bg, col, u_intensity)), 1.0);
}
`;

// Each curtain has a sharp lower edge with rays fading upwards. The rays are soft vertical streaks: low-frequency
// noise along x only, so they read as rays, not stripes.
const AURORA = `
void main() {
  vec2 p = point();
  vec2 uv = gl_FragCoord.xy / u_res;
  float t = u_time * 0.12;
  vec2 d0 = p - pointer();
  float lift = u_hover * exp(-dot(d0, d0) * 5.0);
  vec3 col = u_bg;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = p.x / u_scale;
    float center = 0.58 - fi * 0.1 + (fbm(vec2(x * 1.1 + fi * 3.1, t + fi)) - 0.5) * 0.45;
    float d = uv.y - center;
    float band = d < 0.0 ? exp(-d * d * 260.0) : exp(-d * (5.0 - fi));
    float rays = 0.55 + 0.45 * fbm(vec2(x * 5.0 + fi * 7.0, t * 1.5));
    vec3 c = i == 0 ? u_c1 : (i == 1 ? u_c2 : u_c3);
    col += c * band * rays * (0.55 + lift) * u_intensity;
  }
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

const WAVES =
  `
void main() {
  vec2 p = point();
  vec2 uv = gl_FragCoord.xy / u_res;
  float t = u_time * 0.4;
  vec2 m = pointer();
  float x = p.x / u_scale;
  vec3 col = u_bg;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float near = u_hover * exp(-(p.x - m.x) * (p.x - m.x) * 10.0);
    float amp = 0.07 + 0.03 * fi + near * 0.08;
    float y = 0.26 + fi * 0.14
      + sin(x * (1.6 + fi * 0.45) + t * (0.6 + fi * 0.17) + fi * 1.7) * amp
      + (noise(vec2(x * 1.5 + fi * 4.0, t * 0.3)) - 0.5) * 0.1;
    float thick = 0.05 + 0.015 * fi;
    float dist = uv.y - y;
    float ribbon = 1.0 - smoothstep(0.0, thick, abs(dist));
` +
  // Lit along the top edge, like a fold catching the light.
  `
    float shade = 0.6 + 0.4 * smoothstep(-thick, thick, dist);
    vec3 c = i == 0 ? u_c1 : (i == 1 ? u_c2 : (i == 2 ? u_c3 : u_c4));
` +
  // The ribbon nearest the pointer lights up like a neon tube: a bright core line along its middle and a glow that
  // hugs its edges, running along the wave for a stretch either side of the pointer rather than a spot around it.
  `
    float along = exp(-(p.x - m.x) * (p.x - m.x) * 2.5 / (u_scale * u_scale));
    float across = exp(-(y - m.y) * (y - m.y) * 40.0);
    float lit = u_hover * along * across;
    float core = exp(-dist * dist / (thick * thick * 0.04));
    float edge = exp(-abs(dist) / (thick * 1.4));
    col = mix(col, c * shade, ribbon * 0.85 * u_intensity);
    col += (c * edge * 0.6 + mix(c, vec3(1.0), 0.5) * core * 0.65) * lit * u_intensity;
  }
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

const DOTS =
  `
uniform sampler2D u_flow;
uniform float u_flow_on;
` +
  // The pattern changes shape where it is instead of scrolling past: a slow, bounded warp reshapes it in place.
  `
float field(vec2 p, float t) {
  vec2 q = p * 2.2;
  vec2 warp = vec2(noise(q * 0.6 + vec2(t, 3.7)), noise(q * 0.6 + vec2(8.3, -t))) - 0.5;
  return smoothstep(0.45, 0.8, fbm(q + warp * 1.4 + vec2(0.0, sin(t * 0.7) * 0.15)));
}
void main() {
  float cell = max(6.0, 16.0 * u_scale * u_px);
  vec2 fc = gl_FragCoord.xy;
  vec2 id = floor(fc / cell);
  vec2 f = fract(fc / cell) - 0.5;
  vec2 c = (id + 0.5) * cell / u_res;
  vec2 cp = vec2(c.x * aspect(), c.y);
` +
  // The pattern sits on a fluid the pointer stirs: read it where the flow has pushed it from, and let stirred fluid
  // catch a little light.
  `
  vec4 fl = (texture2D(u_flow, c) * 2.0 - 1.0) * u_flow_on;
  vec2 disp = fl.zw * 0.25;
  float stir = clamp(length(fl.xy) * 1.5, 0.0, 1.0);
  float v = field(cp - vec2(disp.x * aspect(), disp.y), u_time * 0.12);
  v = clamp(v + stir * 0.2, 0.0, 1.0);
  float r = mix(0.08, 0.42, v);
  float aa = 1.5 / cell;
  float dotMask = 1.0 - smoothstep(r - aa, r + aa, length(f));
  vec3 dc = mix(u_c2, u_c1, v);
  vec3 col = mix(u_bg, dc, dotMask * mix(0.3, 1.0, v) * u_intensity);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

const GLOW =
  `
void main() {
  vec2 p = point();
  float a = aspect();
  float t = u_time * 0.2;
  float k = 5.0 / (u_scale * u_scale);
  vec2 m = pointer();
  vec2 vel = velocity();
  vec2 o1 = vec2(a * (0.28 + 0.14 * sin(t * 1.3)), 0.62 + 0.2 * cos(t * 1.1));
  vec2 o2 = vec2(a * (0.72 + 0.14 * cos(t * 0.9)), 0.38 + 0.2 * sin(t * 1.4));
  vec2 o3 = vec2(a * (0.5 + 0.25 * sin(t * 0.7 + 2.0)), 0.5 + 0.25 * cos(t * 0.8 + 1.0));
` +
  // The big orbs lean towards the pointer, as if drawn to it.
  `
  o1 = mix(o1, m, u_hover * 0.18);
  o2 = mix(o2, m, u_hover * 0.18);
  vec3 col = u_bg;
  col += u_c1 * exp(-dot(p - o1, p - o1) * k) * 0.7 * u_intensity;
  col += u_c2 * exp(-dot(p - o2, p - o2) * k) * 0.7 * u_intensity;
` +
  // The third orb becomes the pointer's own light: a comet, brightest at the pointer and thinning and fading along the
  // way it came, with a small bright core.
  `
  vec3 lc = mix(u_c1, u_c3, 0.5);
  float ambient = exp(-dot(p - o3, p - o3) * k * 1.6);
  vec2 tail = segment(p, m, m - vel * 0.2);
  float fade = 1.0 - tail.y;
  float light = exp(-tail.x * tail.x * k * 5.0 / (0.35 + 0.65 * fade)) * (0.4 + 0.6 * fade * fade);
  col += lc * mix(ambient * 0.65, light * 0.8, u_hover) * u_intensity;
  vec2 dm = p - m;
  col += mix(lc, vec3(1.0), 0.6) * u_hover * exp(-dot(dm, dm) * 160.0 / (u_scale * u_scale)) * 0.35 * u_intensity;
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

const LINES =
  // The terrain stays put and reshapes itself: a bounded, slowly changing warp bends it in place instead of sliding it.
  `
float height(vec2 p, vec2 m, float t) {
  vec2 q = p * 1.4;
  vec2 warp = vec2(noise(q * 0.7 + vec2(t, 3.7)), noise(q * 0.7 + vec2(8.3, t))) - 0.5;
  vec2 d = p - m;
  return fbm(q + warp * 0.6) + u_hover * 0.2 * exp(-dot(d, d) * 10.0);
}
void main() {
  float t = u_time * 0.12;
  vec2 p = point() / u_scale;
  vec2 m = pointer() / u_scale;
  float e = 1.0 / (u_res.y * u_scale);
  float n = 14.0;
  float h = height(p, m, t);
  float hx = height(p + vec2(e, 0.0), m, t);
  float hy = height(p + vec2(0.0, e), m, t);
` +
  // The contour levels drift too, so the lines flow out of the valleys and into the peaks like rings on water; wrapped
  // at five levels to keep the precision and the major lines in step. Then the distance to the nearest contour in
  // pixels, so every line is the same width whatever the slope, with every fifth line a major one.
  `
  float x = h * n - mod(u_time * 0.35, 5.0);
  float d = abs(fract(x + 0.5) - 0.5);
  float slope = length(vec2(hx - h, hy - h)) * n + 1e-4;
  float line = 1.0 - smoothstep(0.5, 1.5, d / slope / u_px);
  float major = 1.0 - step(0.5, mod(floor(x + 0.5), 5.0));
  vec3 lc = mix(u_c2, u_c1, clamp(h, 0.0, 1.0));
  vec3 col = u_bg + (lc - u_bg) * h * 0.08 * u_intensity;
  col = mix(col, lc, line * mix(0.35, 0.9, major) * u_intensity);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

const BODIES: Record<ShipShaderType, string> = {
  mesh: MESH,
  aurora: AURORA,
  waves: WAVES,
  dots: DOTS,
  glow: GLOW,
  lines: LINES,
};

/** The full fragment shader source of a preset. */
export function shipShaderFragment(type: ShipShaderType): string {
  return HEADER + (BODIES[type] ?? MESH);
}
