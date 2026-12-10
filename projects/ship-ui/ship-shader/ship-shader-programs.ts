// GLSL ES 1.00 (WebGL 1) so the shaders run on every browser and GPU that has WebGL at all. No derivatives
// extension, no dynamic loops: each program is arithmetic on one full-screen triangle.
//
// The explanations live in TypeScript comments between the string pieces, not inside the GLSL: the minifier drops
// these, but it can't touch text inside a string, so comments there would ship to every user.

export const SHIP_SHADER_PRECISION = `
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
/** Shared by every preset: precision, the uniforms the renderer sets and the noise, coordinate and grain helpers. */
export const SHIP_SHADER_HEADER =
  SHIP_SHADER_PRECISION +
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
