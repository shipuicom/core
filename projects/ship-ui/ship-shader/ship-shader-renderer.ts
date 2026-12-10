import { ShipShaderType } from '@ship-ui/core';
import {
  SHIP_SHADER_FLOW,
  SHIP_SHADER_FLOW_TYPES,
  SHIP_SHADER_VERTEX,
  shipShaderFragment,
} from './ship-shader-programs';

/** Everything a frame needs. Colours are 0..1 sRGB triples. */
export interface ShipShaderFrame {
  time: number;
  /** Seconds since the last frame; 0 for a still frame, which leaves the fluid as it is. */
  dt: number;
  mouse: readonly [number, number];
  /** Pointer velocity in 0..1 units per second, smoothed. */
  velocity: readonly [number, number];
  hover: number;
  pixelRatio: number;
  bg: readonly number[];
  c1: readonly number[];
  c2: readonly number[];
  c3: readonly number[];
  c4: readonly number[];
  scale: number;
  intensity: number;
  grain: number;
  /** Grain patterns elapsed; the fraction cross-fades from one pattern to the next. */
  grainTime: number;
}

const UNIFORMS = [
  'u_res',
  'u_px',
  'u_time',
  'u_mouse',
  'u_vel',
  'u_hover',
  'u_bg',
  'u_c1',
  'u_c2',
  'u_c3',
  'u_c4',
  'u_scale',
  'u_intensity',
  'u_grain',
  'u_grain_t',
  'u_flow',
  'u_flow_on',
] as const;

type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

interface Program {
  program: WebGLProgram;
  uniforms: Uniforms;
  flow: boolean;
}

const FLOW_UNIFORMS = ['u_flow', 'u_flow_res', 'u_aspect', 'u_dt', 'u_mouse', 'u_vel', 'u_hover', 'u_scale'] as const;

/** The fluid's two ping-pong buffers, sized at most FLOW_SIZE on the long side: it is smooth, so it can be small. */
interface Flow {
  program: WebGLProgram;
  uniforms: Record<(typeof FLOW_UNIFORMS)[number], WebGLUniformLocation | null>;
  textures: [WebGLTexture, WebGLTexture];
  buffers: [WebGLFramebuffer, WebGLFramebuffer];
  width: number;
  height: number;
  read: 0 | 1;
}

const FLOW_SIZE = 128;

// The cheapest context that does the job: no depth, stencil, MSAA or alpha, and a hint for the integrated GPU.
const CONTEXT: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  premultipliedAlpha: false,
  preserveDrawingBuffer: false,
  powerPreference: 'low-power',
};

/**
 * A minimal WebGL 1 renderer for the `sh-shader` presets: one full-screen triangle, one fragment program per preset
 * (compiled on first use, then cached), a handful of uniforms. No dependencies and nothing framework specific, so it
 * can also drive a canvas outside Angular.
 */
export class ShipShaderRenderer {
  readonly gl: WebGLRenderingContext;
  #programs = new Map<ShipShaderType, Program>();
  #current: Program | null = null;
  #vertex: WebGLShader;
  #buffer: WebGLBuffer;
  #flow: Flow | null | undefined; // undefined: not tried yet; null: unavailable

  /** `null` when the browser has no WebGL or the context cannot be created; the caller keeps its CSS fallback. */
  static create(canvas: HTMLCanvasElement): ShipShaderRenderer | null {
    try {
      const gl =
        (canvas.getContext('webgl', CONTEXT) as WebGLRenderingContext | null) ??
        (canvas.getContext('experimental-webgl', CONTEXT) as WebGLRenderingContext | null);

      return gl ? new ShipShaderRenderer(gl) : null;
    } catch {
      return null;
    }
  }

  private constructor(gl: WebGLRenderingContext) {
    this.gl = gl;
    this.#vertex = compile(gl, gl.VERTEX_SHADER, SHIP_SHADER_VERTEX);

    // One oversized triangle instead of a quad: no diagonal seam, one fewer vertex.
    this.#buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  }

  /** Switch to a preset, compiling it the first time. Returns false if it failed to compile. */
  use(type: ShipShaderType): boolean {
    const gl = this.gl;
    let entry = this.#programs.get(type);

    if (!entry) {
      try {
        const fragment = compile(gl, gl.FRAGMENT_SHADER, shipShaderFragment(type));
        const program = gl.createProgram()!;

        gl.attachShader(program, this.#vertex);
        gl.attachShader(program, fragment);
        gl.bindAttribLocation(program, 0, 'a_pos');
        gl.linkProgram(program);
        gl.deleteShader(fragment);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
        }

        const uniforms = {} as Uniforms;
        for (const name of UNIFORMS) uniforms[name] = gl.getUniformLocation(program, name);

        entry = { program, uniforms, flow: SHIP_SHADER_FLOW_TYPES.includes(type) };
        this.#programs.set(type, entry);
      } catch (error) {
        console.warn(`sh-shader: the "${type}" shader did not compile`, error);
        return false;
      }
    }

    this.#current = entry;
    gl.useProgram(entry.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return true;
  }

  /** Size the drawing buffer in device pixels. Cheap when nothing changed. */
  resize(width: number, height: number) {
    const canvas = this.gl.canvas as HTMLCanvasElement;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    this.gl.viewport(0, 0, w, h);
    if (this.#flow) this.#sizeFlow(this.#flow);
  }

  render(frame: ShipShaderFrame) {
    const gl = this.gl;
    const current = this.#current;
    if (!current) return;
    const u = current.uniforms;

    const flow = current.flow ? this.#stepFlow(frame) : null;
    gl.useProgram(current.program);
    gl.uniform1i(u.u_flow, 0);
    gl.uniform1f(u.u_flow_on, flow ? 1 : 0);

    gl.uniform2f(u.u_res, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1f(u.u_px, frame.pixelRatio);
    gl.uniform1f(u.u_time, frame.time);
    gl.uniform2f(u.u_mouse, frame.mouse[0], frame.mouse[1]);
    gl.uniform2f(u.u_vel, frame.velocity[0], frame.velocity[1]);
    gl.uniform1f(u.u_hover, frame.hover);
    gl.uniform3f(u.u_bg, frame.bg[0], frame.bg[1], frame.bg[2]);
    gl.uniform3f(u.u_c1, frame.c1[0], frame.c1[1], frame.c1[2]);
    gl.uniform3f(u.u_c2, frame.c2[0], frame.c2[1], frame.c2[2]);
    gl.uniform3f(u.u_c3, frame.c3[0], frame.c3[1], frame.c3[2]);
    gl.uniform3f(u.u_c4, frame.c4[0], frame.c4[1], frame.c4[2]);
    gl.uniform1f(u.u_scale, frame.scale);
    gl.uniform1f(u.u_intensity, frame.intensity);
    gl.uniform1f(u.u_grain, frame.grain);
    gl.uniform1f(u.u_grain_t, frame.grainTime);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Advance the fluid one step (none for a still frame) and leave its latest state bound to texture unit 0. */
  #stepFlow(frame: ShipShaderFrame): Flow | null {
    if (this.#flow === undefined) this.#flow = this.#createFlow();
    const flow = this.#flow;
    if (!flow) return null;

    const gl = this.gl;
    if (frame.dt > 0) {
      const u = flow.uniforms;
      const write = (1 - flow.read) as 0 | 1;

      gl.useProgram(flow.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, flow.buffers[write]);
      gl.viewport(0, 0, flow.width, flow.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, flow.textures[flow.read]);
      gl.uniform1i(u.u_flow, 0);
      gl.uniform2f(u.u_flow_res, flow.width, flow.height);
      gl.uniform1f(u.u_aspect, flow.width / flow.height);
      gl.uniform1f(u.u_dt, Math.min(frame.dt, 1 / 30));
      gl.uniform2f(u.u_mouse, frame.mouse[0], frame.mouse[1]);
      gl.uniform2f(u.u_vel, frame.velocity[0], frame.velocity[1]);
      gl.uniform1f(u.u_hover, frame.hover);
      gl.uniform1f(u.u_scale, frame.scale);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      flow.read = write;
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, flow.textures[flow.read]);
    return flow;
  }

  #createFlow(): Flow | null {
    const gl = this.gl;
    try {
      const fragment = compile(gl, gl.FRAGMENT_SHADER, SHIP_SHADER_FLOW);
      const program = gl.createProgram()!;
      gl.attachShader(program, this.#vertex);
      gl.attachShader(program, fragment);
      gl.bindAttribLocation(program, 0, 'a_pos');
      gl.linkProgram(program);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');

      const uniforms = {} as Flow['uniforms'];
      for (const name of FLOW_UNIFORMS) uniforms[name] = gl.getUniformLocation(program, name);

      const make = () => {
        const texture = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const buffer = gl.createFramebuffer()!;
        return { texture, buffer };
      };
      const a = make();
      const b = make();

      const flow: Flow = {
        program,
        uniforms,
        textures: [a.texture, b.texture],
        buffers: [a.buffer, b.buffer],
        width: 0,
        height: 0,
        read: 0,
      };
      this.#sizeFlow(flow);

      gl.bindFramebuffer(gl.FRAMEBUFFER, flow.buffers[0]);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!complete) throw new Error('framebuffer incomplete');

      return flow;
    } catch (error) {
      // The pattern still draws and animates; it just doesn't react to the pointer.
      console.warn('sh-shader: the fluid buffer is unavailable', error);
      return null;
    }
  }

  /** Match the buffers to the canvas's aspect ratio and reset them to rest. */
  #sizeFlow(flow: Flow) {
    const gl = this.gl;
    const k = FLOW_SIZE / Math.max(gl.drawingBufferWidth, gl.drawingBufferHeight, 1);
    const width = Math.max(8, Math.ceil(gl.drawingBufferWidth * k));
    const height = Math.max(8, Math.ceil(gl.drawingBufferHeight * k));
    if (width === flow.width && height === flow.height) return;

    // 128 is 0.5 in 8 bits: no velocity, no displacement.
    const rest = new Uint8Array(width * height * 4).fill(128);
    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, flow.textures[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rest);
      gl.bindFramebuffer(gl.FRAMEBUFFER, flow.buffers[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, flow.textures[i], 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    flow.width = width;
    flow.height = height;
  }

  /** Free the GPU resources and give the context back, so pages with many shaders don't hit the context limit. */
  dispose() {
    const gl = this.gl;

    if (this.#flow) {
      gl.deleteProgram(this.#flow.program);
      for (const texture of this.#flow.textures) gl.deleteTexture(texture);
      for (const buffer of this.#flow.buffers) gl.deleteFramebuffer(buffer);
      this.#flow = null;
    }

    for (const { program } of this.#programs.values()) gl.deleteProgram(program);
    this.#programs.clear();
    gl.deleteShader(this.#vertex);
    gl.deleteBuffer(this.#buffer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function compile(gl: WebGLRenderingContext, kind: number, source: string): WebGLShader {
  const shader = gl.createShader(kind)!;

  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(log ?? 'compile failed');
  }

  return shader;
}

let colorContext: CanvasRenderingContext2D | null | undefined;

/**
 * Any CSS colour the browser understands (hex, rgb, hsl, oklch, color-mix, …) as a 0..1 sRGB triple, by painting it
 * into a 1×1 canvas. Unparseable input gives black.
 */
export function shipShaderColor(css: string): [number, number, number] {
  if (colorContext === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    colorContext = canvas.getContext('2d', { willReadFrequently: true });
  }

  const ctx = colorContext;
  if (!ctx) return [0, 0, 0];

  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#000';
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);

  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}
