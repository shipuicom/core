import {
  afterNextRender,
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { shipComponentClasses, ShipColor, ShipShaderType } from '@ship-ui/core';
import { ShipShaderRenderer, shipShaderColor } from './ship-shader-renderer';

// Never draw more than this many pixels, whatever the element size, DPR and `--shader-res`.
const MAX_PIXELS = 2_000_000;
// Wrap the clock so float precision stays fine on GPUs that only have mediump.
const TIME_WRAP = 10_000;

/**
 * An animated background drawn by a WebGL shader, with the content you put inside it on top. Pick a preset with `type`;
 * set the look with custom properties on the host (`--shader-c1`…`--shader-c4`, `--shader-bg`, `--shader-speed`,
 * `--shader-scale`, `--shader-intensity`, `--shader-grain`, `--shader-grain-speed`, `--shader-res`, `--shader-fps`), which default to the
 * theme's palette, and add `interactive` to make it follow the pointer.
 *
 * No dependencies. It draws at a reduced resolution, stops while scrolled out of view or in a hidden tab, renders a
 * single still frame for `prefers-reduced-motion`, and falls back to a CSS gradient of the same colours where WebGL is
 * unavailable.
 *
 * ```html
 * <sh-shader type="aurora" interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader>
 * ```
 */
@Component({
  selector: 'sh-shader',
  template: `
    <canvas #canvas aria-hidden="true"></canvas>
    <span #probes class="probes" aria-hidden="true">
      <i></i>
      <i></i>
      <i></i>
      <i></i>
      <i></i>
    </span>
    <ng-content />
  `,
  styleUrl: './ship-shader.scss',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'hostClasses()',
    '[attr.data-type]': 'type()',
    '[class.ready]': 'ready()',
    '[class.unsupported]': 'unsupported()',
  },
})
export class ShipShader {
  /** The preset: `mesh` gradient, `aurora` curtains, `waves` ribbons, a `dots` field, drifting `glow` orbs or contour `lines`. */
  type = input<ShipShaderType>('mesh');
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });

  /** True once the first frame is on screen; the canvas fades in over the CSS fallback. */
  ready = signal(false);
  /** True when WebGL is unavailable; the CSS fallback stays. */
  unsupported = signal(false);

  #el: HTMLElement = inject(ElementRef).nativeElement;
  #document = inject(DOCUMENT);
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private probes = viewChild.required<ElementRef<HTMLElement>>('probes');

  #renderer: ShipShaderRenderer | null = null;
  #raf = 0;
  #last = 0;
  #time = 12; // not 0, so a still frame shows an interesting moment rather than the symmetric start
  #grainTime = 0;
  #pixelRatio = 1;

  #visible = false;
  #reducedMotion = false;
  #listening = false;
  #pointer: { x: number; y: number } | null = null;
  #mouse: [number, number] = [0.5, 0.5];
  #hover = 0;
  #velocity: [number, number] = [0, 0];

  #style = {
    speed: 1,
    scale: 1,
    intensity: 1,
    grain: 0.04,
    grainSpeed: 0,
    res: 0.6,
    fps: 60,
    bg: [0, 0, 0] as number[],
    c1: [0, 0, 0] as number[],
    c2: [0, 0, 0] as number[],
    c3: [0, 0, 0] as number[],
    c4: [0, 0, 0] as number[],
  };

  #cleanup: (() => void)[] = [];

  constructor() {
    afterNextRender(() => this.#init());

    // Inputs changed: the program, the colour class or the run state. Runs after the DOM has the new classes.
    afterRenderEffect(() => {
      const type = this.type();
      this.hostClasses();
      this.paused();
      this.interactive();

      untracked(() => {
        if (!this.#renderer) return;
        this.#use(type);
        this.refresh();
      });
    });

    inject(DestroyRef).onDestroy(() => this.#destroy());
  }

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    if (!this.#renderer) return;
    this.#readStyle();
    this.#resize();
    this.#update();
    this.#drawIfIdle();
  }

  #init() {
    const canvas = this.canvas().nativeElement;
    const view = this.#document.defaultView;
    if (!view) return;

    this.#renderer = ShipShaderRenderer.create(canvas);
    if (!this.#renderer || !this.#use(this.type())) {
      this.unsupported.set(true);
      return;
    }

    const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
    const scheme = view.matchMedia('(prefers-color-scheme: dark)');
    this.#reducedMotion = reduced.matches;
    const onMotion = () => {
      this.#reducedMotion = reduced.matches;
      this.#update();
      this.#drawIfIdle();
    };
    const onScheme = () => this.refresh();
    reduced.addEventListener('change', onMotion);
    scheme.addEventListener('change', onScheme);

    const resize = new ResizeObserver(() => {
      this.#resize();
      this.#drawIfIdle();
    });
    resize.observe(this.#el);

    const intersection = new IntersectionObserver(
      ([entry]) => {
        this.#visible = entry.isIntersecting;
        this.#update();
      },
      { rootMargin: '100px' }
    );
    intersection.observe(this.#el);

    // Theme toggles flip a class on <html>; inline styles may set the custom properties.
    const mutation = new MutationObserver(() => this.refresh());
    mutation.observe(this.#document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    mutation.observe(this.#el, { attributes: true, attributeFilter: ['style'] });

    const onVisibility = () => this.#update();
    this.#document.addEventListener('visibilitychange', onVisibility);

    const onLost = (event: Event) => {
      event.preventDefault();
      this.#stop();
      this.ready.set(false);
    };
    const onRestored = () => {
      this.#renderer = ShipShaderRenderer.create(canvas);
      if (this.#renderer && this.#use(this.type())) this.refresh();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    this.#cleanup.push(
      () => reduced.removeEventListener('change', onMotion),
      () => scheme.removeEventListener('change', onScheme),
      () => resize.disconnect(),
      () => intersection.disconnect(),
      () => mutation.disconnect(),
      () => this.#document.removeEventListener('visibilitychange', onVisibility),
      () => canvas.removeEventListener('webglcontextlost', onLost),
      () => canvas.removeEventListener('webglcontextrestored', onRestored)
    );

    this.refresh();
  }

  #use(type: ShipShaderType): boolean {
    const ok = !!this.#renderer?.use(type);
    if (!ok) this.unsupported.set(true);
    return ok;
  }

  #readStyle() {
    const view = this.#document.defaultView!;
    const css = view.getComputedStyle(this.#el);
    const num = (name: string, fallback: number, min: number, max: number) => {
      const value = parseFloat(css.getPropertyValue(name));
      return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    };

    const s = this.#style;
    s.speed = num('--shader-speed', 1, 0, 20);
    s.scale = num('--shader-scale', 1, 0.05, 20);
    s.intensity = num('--shader-intensity', 1, 0, 4);
    s.grain = num('--shader-grain', 0.04, 0, 1);
    s.grainSpeed = num('--shader-grain-speed', 0, 0, 30);
    s.res = num('--shader-res', 0.6, 0.1, 2);
    s.fps = num('--shader-fps', 60, 1, 120);

    // Each probe's `color` is one of the custom properties, so the browser resolves var(), light-dark(), color-mix().
    const [bg, c1, c2, c3, c4] = Array.from(this.probes().nativeElement.children, (probe) =>
      shipShaderColor(view.getComputedStyle(probe).color)
    );
    Object.assign(s, { bg, c1, c2, c3, c4 });
  }

  #resize() {
    const renderer = this.#renderer;
    if (!renderer) return;

    const width = this.#el.clientWidth;
    const height = this.#el.clientHeight;
    const dpr = this.#document.defaultView?.devicePixelRatio || 1;

    // Each canvas pixel covers a whole n×n block of device pixels. A fractional stretch (say ×1.67) makes the browser
    // resample the grain into a regular moiré; a whole one keeps it random.
    const target = Math.min(dpr, 2) * this.#style.res;
    let n = Math.max(1, Math.round(dpr / target));
    while (n < 16 && width * height * (dpr / n) ** 2 > MAX_PIXELS) n++;

    const ratio = dpr / n;
    const w = Math.max(1, Math.ceil(width * ratio));
    const h = Math.max(1, Math.ceil(height * ratio));

    this.#pixelRatio = ratio;
    renderer.resize(w, h);

    // Size the element to the exact multiple (a hair past the host, which clips it) so the stretch stays whole.
    const style = this.canvas().nativeElement.style;
    style.width = `${(w * n) / dpr}px`;
    style.height = `${(h * n) / dpr}px`;
  }

  /** Start or stop the loop and the pointer listener to match visibility, the tab, `paused` and reduced motion. */
  #update() {
    const animate =
      !!this.#renderer && this.#visible && !this.#document.hidden && !this.paused() && !this.#reducedMotion;

    if (animate && !this.#raf) {
      this.#last = performance.now();
      this.#raf = requestAnimationFrame(this.#tick);
    } else if (!animate) {
      this.#stop();
    }

    this.#listen(animate && this.interactive());
  }

  #tick = (now: number) => {
    this.#raf = requestAnimationFrame(this.#tick);

    // Cap the frame rate at --shader-fps; the small tolerance keeps 60 on 60 Hz screens.
    const elapsed = now - this.#last;
    if (elapsed < 1000 / this.#style.fps - 2) return;

    const dt = Math.min(elapsed, 100) / 1000;
    this.#last = now;
    this.#time = (this.#time + dt * this.#style.speed) % TIME_WRAP;
    // Real time, not scaled by --shader-speed: the grain's own rate is set on its own.
    this.#grainTime = (this.#grainTime + dt * this.#style.grainSpeed) % 1000;
    this.#follow(dt);
    this.#draw(dt);
  };

  #stop() {
    if (this.#raf) cancelAnimationFrame(this.#raf);
    this.#raf = 0;
  }

  /** Ease the pointer uniforms towards where the pointer is, and the hover amount in or out. */
  #follow(dt: number) {
    let target = this.#mouse;
    let hover = 0;

    if (this.interactive() && this.#pointer) {
      const rect = this.#el.getBoundingClientRect();
      const x = (this.#pointer.x - rect.left) / rect.width;
      const y = 1 - (this.#pointer.y - rect.top) / rect.height;

      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        target = [x, y];
        hover = 1;
      }
    }

    // Coming in from outside: start where the pointer is rather than gliding over from where it left.
    const [px, py] = this.#hover < 0.02 ? target : this.#mouse;
    const k = 1 - Math.exp(-dt * 10);
    const x = px + (target[0] - px) * k;
    const y = py + (target[1] - py) * k;

    // Smoothed speed of the eased pointer in shader units per second, capped so a flick doesn't streak across.
    let vx = dt > 0 ? (x - px) / dt : 0;
    let vy = dt > 0 ? (y - py) / dt : 0;
    const speed = Math.hypot(vx, vy);
    if (speed > 2) {
      vx *= 2 / speed;
      vy *= 2 / speed;
    }
    const kv = 1 - Math.exp(-dt * 8);
    this.#velocity = [
      this.#velocity[0] + (vx - this.#velocity[0]) * kv,
      this.#velocity[1] + (vy - this.#velocity[1]) * kv,
    ];

    this.#mouse = [x, y];
    this.#hover += (hover - this.#hover) * (1 - Math.exp(-dt * 4));
  }

  // The pointer is tracked on the window, not the host: a background usually sits under the content that receives it.
  #onPointer = (event: PointerEvent) => {
    this.#pointer = { x: event.clientX, y: event.clientY };
  };

  #onPointerOut = (event: PointerEvent) => {
    if (!event.relatedTarget) this.#pointer = null;
  };

  #listen(on: boolean) {
    const view = this.#document.defaultView;
    if (!view || on === this.#listening) return;

    this.#listening = on;
    if (on) {
      view.addEventListener('pointermove', this.#onPointer, { passive: true });
      view.addEventListener('pointerout', this.#onPointerOut, { passive: true });
    } else {
      view.removeEventListener('pointermove', this.#onPointer);
      view.removeEventListener('pointerout', this.#onPointerOut);
      this.#pointer = null;
    }
  }

  /** Not animating (paused, reduced motion, off screen): still paint one frame so the shader shows its current state. */
  #drawIfIdle() {
    if (!this.#raf) this.#draw();
  }

  #draw(dt = 0) {
    const renderer = this.#renderer;
    if (!renderer || !this.#el.clientWidth || !this.#el.clientHeight) return;

    const s = this.#style;
    renderer.render({
      time: this.#time,
      dt,
      mouse: this.#mouse,
      velocity: this.#velocity,
      hover: this.#hover,
      pixelRatio: this.#pixelRatio,
      bg: s.bg,
      c1: s.c1,
      c2: s.c2,
      c3: s.c3,
      c4: s.c4,
      scale: s.scale,
      intensity: s.intensity,
      grain: s.grain,
      grainTime: this.#grainTime,
    });

    if (!this.ready()) this.ready.set(true);
  }

  #destroy() {
    this.#stop();
    this.#listen(false);
    for (const fn of this.#cleanup) fn();
    this.#cleanup = [];
    this.#renderer?.dispose();
    this.#renderer = null;
  }
}
