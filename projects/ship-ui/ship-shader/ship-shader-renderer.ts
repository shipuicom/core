import { SHIP_SHADER_HEADER, SHIP_SHADER_VERTEX } from './ship-shader-programs';

/** Everything a frame needs. Colours are 0..1 sRGB triples. */
export interface ShipShaderFrame {
  time: number;
  /** Seconds since the last frame; 0 for a still frame. */
  dt: number;
  mouse: number[];
  /** Pointer velocity in 0..1 units per second, smoothed. */
  velocity: number[];
  hover: number;
  pixelRatio: number;
  bg: number[];
  c1: number[];
  c2: number[];
  c3: number[];
  c4: number[];
  scale: number;
  intensity: number;
  grain: number;
  /** Grain patterns elapsed; the fraction cross-fades from one pattern to the next. */
  grainTime: number;
}

/**
 * An extra GPU pass that runs before each frame, such as the fluid the dots preset reads. `step` leaves its result
 * bound to texture unit 0 and returns whether it did; the preset's program reads it as `u_flow`.
 */
export interface ShipShaderPass {
  step(frame: ShipShaderFrame): boolean;
  resize(): void;
  dispose(): void;
}

export type ShipShaderPassFactory = (renderer: ShipShaderRenderer) => ShipShaderPass | null;

export type ShipShaderUniforms = Record<string, WebGLUniformLocation | null>;

// The cheapest context that does the job: no alpha, depth or MSAA, and a hint for the integrated GPU. Stencil and
// preserveDrawingBuffer are already off by default.
const CONTEXT: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: false,
  powerPreference: 'low-power',
};

/**
 * A minimal WebGL 1 renderer for one shader preset: one full-screen triangle, one fragment program, a handful of
 * uniforms. No dependencies and nothing framework specific, so it can also drive a canvas outside Angular.
 */
export class ShipShaderRenderer {
  readonly gl: WebGLRenderingContext;
  #vertex: WebGLShader;
  #buffer: WebGLBuffer;
  #program: WebGLProgram;
  #uniforms: ShipShaderUniforms;
  #pass: ShipShaderPass | null;

  /**
   * `null` when the browser has no WebGL, the context cannot be created or the shader does not compile; the caller
   * keeps its CSS fallback. `fragment` is the preset's GLSL, appended to the shared header.
   */
  static create(canvas: HTMLCanvasElement, fragment: string, pass?: ShipShaderPassFactory): ShipShaderRenderer | null {
    let gl: WebGLRenderingContext | null = null;

    try {
      gl = canvas.getContext('webgl', CONTEXT);
      return gl ? new ShipShaderRenderer(gl, fragment, pass) : null;
    } catch (error) {
      console.warn('sh-shader: WebGL is unavailable or the shader did not compile', error);
      // Give the context back (which frees everything created on it): browsers cap live contexts per page, and a
      // failed shader shouldn't push out a working one.
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return null;
    }
  }

  private constructor(gl: WebGLRenderingContext, fragment: string, pass?: ShipShaderPassFactory) {
    this.gl = gl;
    this.#vertex = compile(gl, gl.VERTEX_SHADER, SHIP_SHADER_VERTEX);

    // One oversized triangle instead of a quad: no diagonal seam, one fewer vertex.
    this.#buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const { program, uniforms } = this.link(SHIP_SHADER_HEADER + fragment);
    this.#program = program;
    this.#uniforms = uniforms;
    this.#pass = pass?.(this) ?? null;
  }

  /** Compile a fragment shader against the shared vertex shader and look up its active uniforms. Throws on failure. */
  link(source: string): { program: WebGLProgram; uniforms: ShipShaderUniforms } {
    const gl = this.gl;
    const fragment = compile(gl, gl.FRAGMENT_SHADER, source);
    const program = gl.createProgram()!;

    gl.attachShader(program, this.#vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'a_pos');
    gl.linkProgram(program);
    gl.deleteShader(fragment);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
    }

    // Read the names from the program itself rather than keeping a list in sync with the GLSL.
    const uniforms: ShipShaderUniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(program, i)!.name;
      uniforms[name] = gl.getUniformLocation(program, name);
    }

    return { program, uniforms };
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
    this.#pass?.resize();
  }

  render(frame: ShipShaderFrame) {
    const gl = this.gl;
    const u = this.#uniforms;
    const pass = !!this.#pass?.step(frame);

    gl.useProgram(this.#program);
    gl.uniform1i(u['u_flow'], 0);
    gl.uniform1f(u['u_flow_on'], pass ? 1 : 0);
    gl.uniform2f(u['u_res'], gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1f(u['u_px'], frame.pixelRatio);
    gl.uniform1f(u['u_time'], frame.time);
    gl.uniform2fv(u['u_mouse'], frame.mouse);
    gl.uniform2fv(u['u_vel'], frame.velocity);
    gl.uniform1f(u['u_hover'], frame.hover);
    gl.uniform3fv(u['u_bg'], frame.bg);
    gl.uniform3fv(u['u_c1'], frame.c1);
    gl.uniform3fv(u['u_c2'], frame.c2);
    gl.uniform3fv(u['u_c3'], frame.c3);
    gl.uniform3fv(u['u_c4'], frame.c4);
    gl.uniform1f(u['u_scale'], frame.scale);
    gl.uniform1f(u['u_intensity'], frame.intensity);
    gl.uniform1f(u['u_grain'], frame.grain);
    gl.uniform1f(u['u_grain_t'], frame.grainTime);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Free the GPU resources and give the context back, so pages with many shaders don't hit the context limit. */
  dispose() {
    const gl = this.gl;

    this.#pass?.dispose();
    this.#pass = null;
    gl.deleteProgram(this.#program);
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
export function shipShaderColor(css: string): number[] {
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
