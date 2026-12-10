import { Component, signal, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHIP_SHADER_AURORA, ShipShaderAurora } from './ship-shader-aurora';
import { SHIP_SHADER_DOTS, ShipShaderDots } from './ship-shader-dots';
import { shipShaderFlow } from './ship-shader-flow';
import { SHIP_SHADER_GLOW, ShipShaderGlow } from './ship-shader-glow';
import { ShipShaderInputs } from './ship-shader-inputs';
import { SHIP_SHADER_LINES, ShipShaderLines } from './ship-shader-lines';
import { SHIP_SHADER_MESH, ShipShaderMesh } from './ship-shader-mesh';
import { SHIP_SHADER_HEADER } from './ship-shader-programs';
import { ShipShaderRenderer } from './ship-shader-renderer';
import { SHIP_SHADER_WAVES, ShipShaderWaves } from './ship-shader-waves';

@Component({
  template: `
    @if (preset() === 'mesh') {
      <sh-shader-mesh [color]="color()" [paused]="paused()" [interactive]="interactive()">
        <h1>On top</h1>
      </sh-shader-mesh>
    } @else {
      <sh-shader-dots [paused]="paused()" [interactive]="interactive()" />
    }
  `,
  imports: [ShipShaderMesh, ShipShaderDots],
})
class Host {
  preset = signal<'mesh' | 'dots'>('mesh');
  color = signal<'primary' | 'accent' | null>(null);
  paused = signal(false);
  interactive = signal(false);
}

/** Just enough of a WebGL context for the renderer; every call is recorded. */
function fakeGl() {
  const fn = () => vi.fn(() => ({}));
  return {
    canvas: null as unknown,
    drawingBufferWidth: 300,
    drawingBufferHeight: 150,
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TRIANGLES: 8,
    TEXTURE_2D: 9,
    TEXTURE0: 10,
    FRAMEBUFFER: 11,
    FRAMEBUFFER_COMPLETE: 12,
    COLOR_ATTACHMENT0: 13,
    ACTIVE_UNIFORMS: 14,
    createShader: fn(),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ''),
    deleteShader: vi.fn(),
    createProgram: fn(),
    attachShader: vi.fn(),
    bindAttribLocation: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn((_program: unknown, key: number) => (key === 14 ? 2 : true)),
    getProgramInfoLog: vi.fn(() => ''),
    getActiveUniform: vi.fn((_program: unknown, i: number) => ({ name: ['u_time', 'u_c1'][i] })),
    getUniformLocation: fn(),
    useProgram: vi.fn(),
    createBuffer: fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    viewport: vi.fn(),
    uniform1i: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform2fv: vi.fn(),
    uniform3fv: vi.fn(),
    drawArrays: vi.fn(),
    deleteProgram: vi.fn(),
    deleteBuffer: vi.fn(),
    getExtension: vi.fn(() => null as unknown),
    createTexture: fn(),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    activeTexture: vi.fn(),
    createFramebuffer: fn(),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => 12),
    deleteTexture: vi.fn(),
    deleteFramebuffer: vi.fn(),
  };
}

let gl: ReturnType<typeof fakeGl> | null;
let intersect: ((entries: { isIntersecting: boolean }[]) => void) | null;
let reducedMotion: boolean;
let media: Map<string, () => void>;

beforeEach(() => {
  gl = null;
  intersect = null;
  reducedMotion = false;
  media = new Map();

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') && reducedMotion,
    media: query,
    addEventListener: (_type: string, listener: () => void) => media.set(query, listener),
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1)
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  // jsdom does no layout; give every element a size so the shader has something to draw into.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(150);

  // jsdom has no canvas: WebGL comes from the fake, and the 2D colour probe reads black.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string
  ) {
    if (kind !== 'webgl' || !gl) return null;
    gl.canvas = this;
    return gl as unknown as RenderingContext;
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Render the host and let the shader start. */
async function create(withWebGl: boolean, setup?: (host: Host) => void) {
  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);
  setup?.(fixture.componentInstance);
  if (withWebGl) gl = fakeGl();
  await fixture.whenStable();
  const element: HTMLElement = fixture.nativeElement.querySelector('sh-shader-mesh, sh-shader-dots');
  return { fixture, host: fixture.componentInstance, element };
}

/** The shader's own frame callbacks; Angular's scheduler uses requestAnimationFrame too. */
function frames() {
  return vi.mocked(requestAnimationFrame).mock.calls.filter(([callback]) => callback.name === 'tick');
}

/** Scroll the shader into or out of view and let the effects react. */
async function show(fixture: ComponentFixture<Host>, visible: boolean) {
  intersect!([{ isIntersecting: visible }]);
  await fixture.whenStable();
}

describe('shader presets', () => {
  it('render a decorative canvas and a hidden colour probe behind the projected content', async () => {
    const { element } = await create(true);

    expect(element.querySelector(':scope > canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(element.querySelector(':scope > i[hidden]')).not.toBeNull();
    expect(element.querySelector('h1')?.textContent).toBe('On top');
  });

  it('keep the CSS fallback when WebGL is unavailable', async () => {
    const { element } = await create(false);

    expect(element.classList).toContain('unsupported');
    expect(element.classList).not.toContain('ready');
  });

  it('animate only while on screen, and show a still frame otherwise', async () => {
    const { fixture, element } = await create(true);
    expect(frames()).toHaveLength(0);

    await show(fixture, true);
    expect(frames()).toHaveLength(1);

    await show(fixture, false);
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(gl!.drawArrays).toHaveBeenCalled();
    expect(element.classList).toContain('ready');
  });

  it('draw one still frame instead of a loop under prefers-reduced-motion', async () => {
    reducedMotion = true;
    const { fixture } = await create(true);

    await show(fixture, true);
    expect(frames()).toHaveLength(0);
    expect(gl!.drawArrays).toHaveBeenCalled();
  });

  it('do not loop while paused', async () => {
    const { fixture } = await create(true, (host) => host.paused.set(true));

    await show(fixture, true);
    expect(frames()).toHaveLength(0);
  });

  it('apply the palette colour class', async () => {
    const { fixture, host, element } = await create(true);
    host.color.set('accent');
    await fixture.whenStable();

    expect(element.classList).toContain('accent');
  });

  it('give the context back on destroy', async () => {
    const { fixture } = await create(true);
    const lose = vi.fn();
    gl!.getExtension.mockReturnValue({ loseContext: lose });

    fixture.destroy();
    expect(lose).toHaveBeenCalled();
  });

  it('stop on context loss, let go of the pointer, and come back on restore', async () => {
    const { fixture, element } = await create(true, (host) => host.interactive.set(true));
    await show(fixture, true);
    const inputs = fixture.debugElement.children[0].injector.get(ShipShaderInputs);
    const listen = vi.spyOn(inputs, 'listen');
    const canvas = element.querySelector('canvas')!;

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    await fixture.whenStable();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(listen).toHaveBeenLastCalledWith(false);
    expect(element.classList).not.toContain('ready');

    const draws = gl!.drawArrays.mock.calls.length;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await fixture.whenStable();
    expect(frames()).toHaveLength(2);
    expect(listen).toHaveBeenLastCalledWith(true);
    frames().at(-1)![0](performance.now() + 1000);
    await fixture.whenStable();
    expect(gl!.drawArrays.mock.calls.length).toBeGreaterThan(draws);
    expect(element.classList).toContain('ready');
  });

  it('resize the drawing buffer when the device pixel ratio changes', async () => {
    const { fixture, element } = await create(true);
    const canvas = element.querySelector('canvas')!;
    const width = canvas.width;

    vi.stubGlobal('devicePixelRatio', 2);
    media.get('(resolution: 1dppx)')!();
    await fixture.whenStable();

    expect(canvas.width).toBe(width * 2);
    expect(media.has('(resolution: 2dppx)')).toBe(true);
  });

  it('never call the animation frame API when nothing was scheduled, as on the server', async () => {
    vi.stubGlobal('cancelAnimationFrame', undefined);
    const { fixture } = await create(false);

    expect(() => fixture.destroy()).not.toThrow();
  });

  it('only dots runs the fluid pass, and steps it each frame', async () => {
    const mesh = await create(true);
    await show(mesh.fixture, true);
    expect(gl!.createFramebuffer).not.toHaveBeenCalled();
    mesh.fixture.destroy();

    const dots = await create(true, (host) => host.preset.set('dots'));
    await show(dots.fixture, true);
    const tick = frames().at(-1)![0];
    tick(performance.now() + 1000);

    expect(gl!.createFramebuffer).toHaveBeenCalledTimes(2);
    expect(gl!.bindFramebuffer).toHaveBeenCalledWith(gl!.FRAMEBUFFER, expect.anything());
  });
});

describe('ShipShaderInputs', () => {
  @Component({
    template: '<i hidden></i>',
    providers: [ShipShaderInputs],
  })
  class InputsHost {}

  function inputsFor(style: string) {
    const fixture = TestBed.createComponent(InputsHost);
    const el: HTMLElement = fixture.nativeElement;
    el.setAttribute('style', style);
    const inputs = fixture.debugElement.injector.get(ShipShaderInputs);
    return { fixture, el, inputs };
  }

  it('reads and clamps the --shader-* settings, falling back to the defaults', () => {
    const { el, inputs } = inputsFor('--shader-speed: 3; --shader-grain: 5; --shader-fps: nope');
    inputs.connect(el.querySelector('i')!);

    expect(inputs.settings()).toMatchObject({ speed: 3, grain: 1, fps: 60, scale: 1 });
  });

  it('eases the pointer towards where it is over the host', () => {
    const { el, inputs } = inputsFor('');
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    inputs.connect(el.querySelector('i')!);
    inputs.listen(true);

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 75, clientY: 25 }));
    for (let i = 0; i < 60; i++) inputs.follow(1 / 60);

    const { mouse, hover } = inputs.pointer();
    expect(mouse[0]).toBeCloseTo(0.75, 2);
    expect(mouse[1]).toBeCloseTo(0.75, 2);
    expect(hover).toBeGreaterThan(0.9);
  });
});

describe('shader programs', () => {
  const presets: [Type<unknown>, string][] = [
    [ShipShaderMesh, SHIP_SHADER_MESH],
    [ShipShaderAurora, SHIP_SHADER_AURORA],
    [ShipShaderWaves, SHIP_SHADER_WAVES],
    [ShipShaderDots, SHIP_SHADER_DOTS],
    [ShipShaderGlow, SHIP_SHADER_GLOW],
    [ShipShaderLines, SHIP_SHADER_LINES],
  ];

  it('every preset has its own complete fragment shader on top of the shared header', () => {
    const sources = presets.map(([, source]) => source);

    for (const source of sources) {
      expect(source).toContain('void main()');
      expect(source).toContain('gl_FragColor');
    }
    expect(SHIP_SHADER_HEADER).toContain('uniform vec3 u_c1;');
    expect(new Set(sources).size).toBe(sources.length);
  });

  it('ships no GLSL comments', () => {
    for (const [, source] of presets) expect(SHIP_SHADER_HEADER + source).not.toMatch(/\/\/|\/\*/);
  });

  it('a shader that fails to compile gives its context back', () => {
    gl = fakeGl();
    const lose = vi.fn();
    gl.getExtension.mockReturnValue({ loseContext: lose });
    gl.getShaderParameter.mockReturnValue(false);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(ShipShaderRenderer.create(document.createElement('canvas'), SHIP_SHADER_MESH)).toBeNull();
    expect(lose).toHaveBeenCalled();
  });

  it('a fluid pass that cannot be set up frees what it created and leaves the dots without it', () => {
    gl = fakeGl();
    gl.checkFramebufferStatus.mockReturnValue(0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const renderer = ShipShaderRenderer.create(document.createElement('canvas'), SHIP_SHADER_DOTS, shipShaderFlow);
    expect(renderer).not.toBeNull();
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(2);
    expect(gl.deleteTexture).toHaveBeenCalledTimes(2);
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
  });

  it('the renderer returns null rather than throwing when WebGL cannot be created', () => {
    expect(ShipShaderRenderer.create(document.createElement('canvas'), SHIP_SHADER_MESH)).toBeNull();
  });
});
