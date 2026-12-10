import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { __SHIP_SHADER_TYPES, ShipShaderType } from '@ship-ui/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipShader } from './ship-shader';
import { shipShaderFragment } from './ship-shader-programs';
import { ShipShaderRenderer } from './ship-shader-renderer';

@Component({
  template: `
    <sh-shader [type]="type()" [color]="color()" [paused]="paused()" [interactive]="interactive()">
      <h1>On top</h1>
    </sh-shader>
  `,
  imports: [ShipShader],
})
class Host {
  type = signal<ShipShaderType>('mesh');
  color = signal<'primary' | 'accent' | null>(null);
  paused = signal(false);
  interactive = signal(false);
}

/** Just enough of a WebGL context for the renderer; every call is recorded. */
function fakeGl(canvas: HTMLCanvasElement) {
  const fn = () => vi.fn(() => ({}));
  return {
    canvas,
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
    ACTIVE_UNIFORMS: 14,
    getProgramParameter: vi.fn((_program: unknown, key: number) => (key === 14 ? 2 : true)),
    getActiveUniform: vi.fn((_program: unknown, i: number) => ({ name: ['u_time', 'u_c1'][i] })),
    getProgramInfoLog: vi.fn(() => ''),
    getUniformLocation: fn(),
    useProgram: vi.fn(),
    createBuffer: fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    viewport: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    uniform2fv: vi.fn(),
    uniform3fv: vi.fn(),
    drawArrays: vi.fn(),
    deleteProgram: vi.fn(),
    deleteBuffer: vi.fn(),
    getExtension: vi.fn(() => null),
    // The fluid buffer used by the dots preset.
    TEXTURE_2D: 9,
    TEXTURE0: 10,
    FRAMEBUFFER: 11,
    FRAMEBUFFER_COMPLETE: 12,
    COLOR_ATTACHMENT0: 13,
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
    uniform1i: vi.fn(),
  };
}

let gl: ReturnType<typeof fakeGl> | null;
let intersect: ((entries: { isIntersecting: boolean }[]) => void) | null;
let reducedMotion: boolean;

beforeEach(() => {
  gl = null;
  intersect = null;
  reducedMotion = false;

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
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1)
  );
  // jsdom does no layout; give every element a size so the shader has something to draw into.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(150);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());

  // jsdom has no canvas: WebGL comes from the fake, and the 2D colour probe reads black.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string
  ) {
    if (kind === 'webgl') return (gl as unknown as RenderingContext) ?? null;
    return null;
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function create(withWebGl: boolean) {
  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);
  if (withWebGl) gl = fakeGl(document.createElement('canvas'));
  await fixture.whenStable();
  const element: HTMLElement = fixture.nativeElement.querySelector('sh-shader');
  // Angular's zoneless scheduler uses requestAnimationFrame too; only count the shader's own calls from here on.
  vi.mocked(requestAnimationFrame).mockClear();
  return { fixture, host: fixture.componentInstance, element };
}

describe('ShipShader', () => {
  it('renders a decorative canvas behind the projected content', async () => {
    const { element } = await create(true);

    expect(element.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(element.querySelector('h1')?.textContent).toBe('On top');
    expect(element.dataset['type']).toBe('mesh');
    expect(element.querySelectorAll('.probes > i')).toHaveLength(5);
  });

  it('keeps the CSS fallback when WebGL is unavailable', async () => {
    const { element } = await create(false);

    expect(element.classList).toContain('unsupported');
    expect(element.classList).not.toContain('ready');
  });

  it('starts animating only once it scrolls into view', async () => {
    const { fixture, element } = await create(true);
    expect(requestAnimationFrame).not.toHaveBeenCalled();

    intersect!([{ isIntersecting: true }]);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);

    intersect!([{ isIntersecting: false }]);
    expect(cancelAnimationFrame).toHaveBeenCalled();

    // A frame was still painted for the idle state, so the canvas is shown.
    fixture.detectChanges();
    expect(element.classList).toContain('ready');
  });

  it('draws one still frame instead of a loop under prefers-reduced-motion', async () => {
    reducedMotion = true;
    const { fixture, element } = await create(true);

    intersect!([{ isIntersecting: true }]);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(gl!.drawArrays).toHaveBeenCalled();

    fixture.detectChanges();
    expect(element.classList).toContain('ready');
  });

  it('does not loop while paused', async () => {
    const { fixture, host } = await create(true);
    host.paused.set(true);
    await fixture.whenStable();
    vi.mocked(requestAnimationFrame).mockClear();

    intersect!([{ isIntersecting: true }]);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  it('switches program when the type changes and applies the colour class', async () => {
    const { fixture, host, element } = await create(true);
    const programs = gl!.createProgram.mock.calls.length;

    host.type.set('glow');
    host.color.set('accent');
    await fixture.whenStable();

    expect(element.dataset['type']).toBe('glow');
    expect(element.classList).toContain('accent');
    expect(gl!.createProgram.mock.calls.length).toBe(programs + 1);
  });

  it('steps the fluid buffer for the dots preset', async () => {
    const { fixture, host } = await create(true);
    host.type.set('dots');
    await fixture.whenStable();
    intersect!([{ isIntersecting: true }]);

    // Run one animation frame by hand.
    const tick = vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0];
    tick(performance.now() + 1000);

    expect(gl!.createFramebuffer).toHaveBeenCalledTimes(2);
    expect(gl!.bindFramebuffer).toHaveBeenCalledWith(gl!.FRAMEBUFFER, expect.anything());
    expect(gl!.drawArrays.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('gives the context back on destroy', async () => {
    const { fixture } = await create(true);
    const lose = vi.fn();
    gl!.getExtension.mockReturnValue({ loseContext: lose } as never);

    fixture.destroy();
    expect(lose).toHaveBeenCalled();
  });
});

describe('ship shader programs', () => {
  it('has a complete fragment shader for every type', () => {
    const sources = __SHIP_SHADER_TYPES.map((type) => shipShaderFragment(type));

    for (const source of sources) {
      expect(source).toContain('void main()');
      expect(source).toContain('gl_FragColor');
      expect(source).toContain('uniform vec3 u_c1;');
    }
    expect(new Set(sources).size).toBe(sources.length);
  });

  it('returns null rather than throwing when WebGL cannot be created', () => {
    const canvas = document.createElement('canvas');
    expect(ShipShaderRenderer.create(canvas)).toBeNull();
  });
});
