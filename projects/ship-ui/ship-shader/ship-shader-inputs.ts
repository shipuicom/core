import { DestroyRef, DOCUMENT, ElementRef, inject, Injectable, signal } from '@angular/core';
import { shipShaderColor } from './ship-shader-renderer';

/** The `--shader-*` colours, resolved to 0..1 sRGB triples. */
export interface ShipShaderColors {
  bg: number[];
  c1: number[];
  c2: number[];
  c3: number[];
  c4: number[];
}

/** The numeric `--shader-*` custom properties, clamped to a sane range. */
export interface ShipShaderSettings {
  speed: number;
  scale: number;
  intensity: number;
  grain: number;
  grainSpeed: number;
  res: number;
  fps: number;
}

/** Where the pointer is over the shader, eased: 0..1 with y up, velocity in 0..1 units per second, hover 0..1. */
export interface ShipShaderPointer {
  mouse: number[];
  velocity: number[];
  hover: number;
}

// Custom property, settings key, default, min, max.
const NUMBERS = [
  ['speed', 'speed', 1, 0, 20],
  ['scale', 'scale', 1, 0.05, 20],
  ['intensity', 'intensity', 1, 0, 4],
  ['grain', 'grain', 0.04, 0, 1],
  ['grain-speed', 'grainSpeed', 0, 0, 30],
  ['res', 'res', 0.6, 0.1, 2],
  ['fps', 'fps', 60, 1, 120],
] as const;

const COLORS = ['bg', 'c1', 'c2', 'c3', 'c4'] as const;

/**
 * What a shader preset reads from the page, as signals: the host's `--shader-*` colours and settings, its size, the
 * pointer over it, and whether it should be animating at all (on screen, tab visible, no reduced motion). Provided per
 * shader component, so each instance observes its own host. Nothing here touches WebGL.
 */
@Injectable()
export class ShipShaderInputs {
  readonly colors = signal<ShipShaderColors>({
    bg: [0, 0, 0],
    c1: [0, 0, 0],
    c2: [0, 0, 0],
    c3: [0, 0, 0],
    c4: [0, 0, 0],
  });
  readonly settings = signal<ShipShaderSettings>({
    speed: 1,
    scale: 1,
    intensity: 1,
    grain: 0.04,
    grainSpeed: 0,
    res: 0.6,
    fps: 60,
  });
  readonly pointer = signal<ShipShaderPointer>({ mouse: [0.5, 0.5], velocity: [0, 0], hover: 0 });
  /** The host's size in CSS pixels. */
  readonly size = signal({ width: 0, height: 0 });
  /** Device pixels per CSS pixel; changes with zoom and when the window moves to another screen. */
  readonly devicePixelRatio = signal(1);
  readonly visible = signal(false);
  readonly pageHidden = signal(false);
  readonly reducedMotion = signal(false);

  #el: HTMLElement = inject(ElementRef).nativeElement;
  #document = inject(DOCUMENT);
  #probe: HTMLElement | null = null;
  #client: { x: number; y: number } | null = null;
  #abort = new AbortController();
  #pointerAbort: AbortController | null = null;
  #observers: { disconnect(): void }[] = [];

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.listen(false);
      this.#abort.abort();
      this.#observers.forEach((observer) => observer.disconnect());
    });
  }

  /**
   * Start observing the host. Browser only: call it after render. `probe` is a hidden element inside the host whose
   * `color` is set to each colour property in turn, so the browser resolves var(), light-dark() and color-mix().
   */
  connect(probe: HTMLElement) {
    const view = this.#document.defaultView;
    if (!view) return;

    this.#probe = probe;
    const signal = this.#abort.signal;

    const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => this.reducedMotion.set(reduced.matches);
    onMotion();
    reduced.addEventListener('change', onMotion, { signal });

    const onVisibility = () => this.pageHidden.set(this.#document.hidden);
    onVisibility();
    this.#document.addEventListener('visibilitychange', onVisibility, { signal });
    view.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.refresh(), { signal });

    // A resolution query only reports leaving its current value, so watch the new one each time it changes.
    const onRatio = () => {
      const ratio = view.devicePixelRatio || 1;
      this.devicePixelRatio.set(ratio);
      view.matchMedia(`(resolution: ${ratio}dppx)`).addEventListener('change', onRatio, { once: true, signal });
    };
    onRatio();

    const resize = new ResizeObserver(() =>
      this.size.set({ width: this.#el.clientWidth, height: this.#el.clientHeight })
    );
    resize.observe(this.#el);

    const intersection = new IntersectionObserver(([entry]) => this.visible.set(entry.isIntersecting), {
      rootMargin: '100px',
    });
    intersection.observe(this.#el);

    // Theme toggles flip a class on <html>; the host's class (its palette colour) and inline styles change the values.
    const mutation = new MutationObserver(() => this.refresh());
    mutation.observe(this.#document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    mutation.observe(this.#el, { attributes: true, attributeFilter: ['class', 'style'] });
    this.#observers.push(resize, intersection, mutation);

    this.size.set({ width: this.#el.clientWidth, height: this.#el.clientHeight });
    this.refresh();
  }

  /** Re-read the `--shader-*` custom properties. Theme and class changes are picked up on their own. */
  refresh() {
    const view = this.#document.defaultView;
    const probe = this.#probe;
    if (!view || !probe) return;

    const css = view.getComputedStyle(this.#el);
    const settings = {} as ShipShaderSettings;
    for (const [property, key, fallback, min, max] of NUMBERS) {
      const value = parseFloat(css.getPropertyValue(`--shader-${property}`));
      settings[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    }

    const colors = {} as ShipShaderColors;
    for (const key of COLORS) {
      probe.style.color = `var(--shader-${key})`;
      colors[key] = shipShaderColor(view.getComputedStyle(probe).color);
    }

    // Only notify when something changed: the mutation observer fires for unrelated class changes too.
    if (JSON.stringify(settings) !== JSON.stringify(this.settings())) this.settings.set(settings);
    if (JSON.stringify(colors) !== JSON.stringify(this.colors())) this.colors.set(colors);
  }

  /**
   * Track the pointer on the window (a background usually sits under the content that receives the events), or stop.
   */
  listen(on: boolean) {
    const view = this.#document.defaultView;
    if (!view || on === !!this.#pointerAbort) return;

    if (on) {
      this.#pointerAbort = new AbortController();
      const options = { passive: true, signal: this.#pointerAbort.signal };
      view.addEventListener('pointermove', (e) => (this.#client = { x: e.clientX, y: e.clientY }), options);
      view.addEventListener('pointerout', (e) => e.relatedTarget || (this.#client = null), options);
    } else {
      this.#pointerAbort!.abort();
      this.#pointerAbort = null;
      this.#client = null;
    }
  }

  /** Ease the pointer towards where it is now, for a frame `dt` seconds long. */
  follow(dt: number) {
    const { mouse, velocity, hover: hovered } = this.pointer();
    let target = mouse;
    let hover = 0;

    if (this.#client) {
      const rect = this.#el.getBoundingClientRect();
      const x = (this.#client.x - rect.left) / rect.width;
      const y = 1 - (this.#client.y - rect.top) / rect.height;

      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        target = [x, y];
        hover = 1;
      }
    }

    // Coming in from outside: start where the pointer is rather than gliding over from where it left.
    const [px, py] = hovered < 0.02 ? target : mouse;
    const k = 1 - Math.exp(-dt * 10);
    const x = px + (target[0] - px) * k;
    const y = py + (target[1] - py) * k;

    // Smoothed speed of the eased pointer, capped so a flick doesn't streak across.
    let vx = dt > 0 ? (x - px) / dt : 0;
    let vy = dt > 0 ? (y - py) / dt : 0;
    const speed = Math.hypot(vx, vy);
    if (speed > 2) {
      vx *= 2 / speed;
      vy *= 2 / speed;
    }
    const kv = 1 - Math.exp(-dt * 8);

    this.pointer.set({
      mouse: [x, y],
      velocity: [velocity[0] + (vx - velocity[0]) * kv, velocity[1] + (vy - velocity[1]) * kv],
      hover: hovered + (hover - hovered) * (1 - Math.exp(-dt * 4)),
    });
  }
}
