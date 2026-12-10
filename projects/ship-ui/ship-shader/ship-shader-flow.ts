import { SHIP_SHADER_PRECISION } from './ship-shader-programs';
import { ShipShaderPass, ShipShaderPassFactory } from './ship-shader-renderer';

/**
 * One step of a tiny fluid, run on a low-resolution buffer between frames. Not a full solver (no pressure), just what
 * reads as liquid: the velocity carries itself along and settles, the pointer stirs it, and a displacement carried by
 * the same flow tells the preset how far to push its pattern. RG = velocity (range VEL, 0..1 units per second),
 * BA = displacement (range DISP, 0..1 units), both stored around 0.5 so RGBA8 textures (all WebGL 1 has without
 * extensions) can hold them.
 */
export const SHIP_SHADER_FLOW_SOURCE =
  SHIP_SHADER_PRECISION +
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

const FLOW_SIZE = 128;

/**
 * The fluid pass for the dots preset: two small ping-pong buffers (at most FLOW_SIZE on the long side; the fluid is
 * smooth, so it can be small) that each frame advances and leaves bound for the preset to read as `u_flow`. Returns
 * null, and the dots simply don't react to the pointer, where the buffers can't be created.
 */
export const shipShaderFlow: ShipShaderPassFactory = (renderer) => {
  const gl = renderer.gl;
  const textures: WebGLTexture[] = [];
  const buffers: WebGLFramebuffer[] = [];
  let program: WebGLProgram | null = null;

  // Also the cleanup when setup fails part-way, so a failed pass leaves nothing behind on the GPU.
  const dispose = () => {
    gl.deleteProgram(program);
    textures.forEach((texture) => gl.deleteTexture(texture));
    buffers.forEach((buffer) => gl.deleteFramebuffer(buffer));
  };

  try {
    const linked = renderer.link(SHIP_SHADER_FLOW_SOURCE);
    const u = linked.uniforms;
    program = linked.program;
    let width = 0;
    let height = 0;
    let read = 0;

    for (let i = 0; i < 2; i++) {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      for (const [key, value] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) {
        gl.texParameteri(gl.TEXTURE_2D, key, value);
      }
      textures.push(texture);
      buffers.push(gl.createFramebuffer()!);
    }

    const pass: ShipShaderPass = {
      // Match the buffers to the canvas's aspect ratio and reset them to rest.
      resize() {
        const k = FLOW_SIZE / Math.max(gl.drawingBufferWidth, gl.drawingBufferHeight, 1);
        const w = Math.max(8, Math.ceil(gl.drawingBufferWidth * k));
        const h = Math.max(8, Math.ceil(gl.drawingBufferHeight * k));
        if (w === width && h === height) return;

        // 128 is 0.5 in 8 bits: no velocity, no displacement.
        const rest = new Uint8Array(w * h * 4).fill(128);
        for (let i = 0; i < 2; i++) {
          gl.bindTexture(gl.TEXTURE_2D, textures[i]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rest);
          gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[i]);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textures[i], 0);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        width = w;
        height = h;
      },

      // Advance the fluid one step (none for a still frame) and leave its latest state bound to texture unit 0.
      step(frame) {
        gl.activeTexture(gl.TEXTURE0);

        if (frame.dt > 0) {
          const write = 1 - read;
          gl.useProgram(program);
          gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[write]);
          gl.viewport(0, 0, width, height);
          gl.bindTexture(gl.TEXTURE_2D, textures[read]);
          gl.uniform1i(u['u_flow'], 0);
          gl.uniform2f(u['u_flow_res'], width, height);
          gl.uniform1f(u['u_aspect'], width / height);
          gl.uniform1f(u['u_dt'], Math.min(frame.dt, 1 / 30));
          gl.uniform2fv(u['u_mouse'], frame.mouse);
          gl.uniform2fv(u['u_vel'], frame.velocity);
          gl.uniform1f(u['u_hover'], frame.hover);
          gl.uniform1f(u['u_scale'], frame.scale);
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
          read = write;
        }

        gl.bindTexture(gl.TEXTURE_2D, textures[read]);
        return true;
      },

      dispose,
    };

    pass.resize();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[0]);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete) throw new Error('framebuffer incomplete');

    return pass;
  } catch (error) {
    // The pattern still draws and animates; it just doesn't react to the pointer.
    console.warn('sh-shader: the fluid buffer is unavailable', error);
    dispose();
    return null;
  }
};
