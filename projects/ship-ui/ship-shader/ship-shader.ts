import {
  afterNextRender,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Signal,
  signal,
  untracked,
} from '@angular/core';
import { ShipShaderInputs } from './ship-shader-inputs';
import { ShipShaderPassFactory, ShipShaderRenderer } from './ship-shader-renderer';

// Never draw more than this many pixels, whatever the element size, DPR and `--shader-res`.
const MAX_PIXELS = 2_000_000;
// Wrap the clock before float precision runs out (highp keeps about 0.01 s at 100 000). The presets don't repeat at
// any period, so the wrap is a jump: about once a day at the default speed, every 80 minutes at the fastest.
const TIME_WRAP = 100_000;

export interface ShipShaderOptions {
  /** The preset's GLSL, appended to the shared header. */
  fragment: string;
  /** An extra pass to run before each frame, such as the fluid the dots preset reads. */
  pass?: ShipShaderPassFactory;
  interactive: Signal<boolean>;
  paused: Signal<boolean>;
}

/** What `shipShader` gives the component, mostly for its host bindings. */
export interface ShipShaderRef {
  /** True once the first frame is on screen; the canvas fades in over the CSS fallback. */
  ready: Signal<boolean>;
  /** True when WebGL is unavailable; the CSS fallback stays. */
  unsupported: Signal<boolean>;
  /** Re-read the `--shader-*` custom properties, after setting them from script. */
  refresh(): void;
}

/**
 * Draws a shader preset into the component's canvas. Call it from a field initialiser of a component that provides
 * `ShipShaderInputs` and renders a `<canvas>` and a hidden `<i hidden>` colour probe before its content. The inputs
 * service supplies colours, settings, size, pointer and visibility as signals; this runs the frame loop only while
 * they say the shader is on screen and allowed to move.
 */
export function shipShader(options: ShipShaderOptions): ShipShaderRef {
  const inputs = inject(ShipShaderInputs);
  const el: HTMLElement = inject(ElementRef).nativeElement;

  const ready = signal(false);
  const unsupported = signal(false);
  const live = signal(false); // a renderer exists
  let renderer: ShipShaderRenderer | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let raf = 0;
  let last = 0;
  let time = 12; // not 0, so a still frame shows an interesting moment rather than the symmetric start
  let grainTime = 0;
  let pixelRatio = 1;

  const running = computed(
    () => live() && inputs.visible() && !inputs.pageHidden() && !inputs.reducedMotion() && !options.paused()
  );

  const draw = (dt = 0) => {
    if (!renderer || !el.clientWidth || !el.clientHeight) return;

    renderer.render({
      ...inputs.colors(),
      ...inputs.settings(),
      ...inputs.pointer(),
      time,
      dt,
      pixelRatio,
      grainTime,
    });
    ready.set(true);
  };

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const settings = inputs.settings();

    // Cap the frame rate at --shader-fps; the small tolerance keeps 60 on 60 Hz screens.
    const elapsed = now - last;
    if (elapsed < 1000 / settings.fps - 2) return;

    const dt = Math.min(elapsed, 100) / 1000;
    last = now;
    time = (time + dt * settings.speed) % TIME_WRAP;
    // Real time, not scaled by --shader-speed: the grain's own rate is set on its own.
    grainTime = (grainTime + dt * settings.grainSpeed) % 1000;
    inputs.follow(dt);
    draw(dt);
  };

  // Only cancels a frame that was scheduled, so it is safe on the server, where there is no animation frame API.
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  const start = () => {
    renderer = canvas && ShipShaderRenderer.create(canvas, options.fragment, options.pass);
    unsupported.set(!renderer);
    live.set(!!renderer);
  };

  afterNextRender(() => {
    canvas = el.querySelector('canvas');
    start();
    if (!renderer || !canvas) return;

    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      stop();
      live.set(false);
      ready.set(false);
    });
    canvas.addEventListener('webglcontextrestored', start);
    inputs.connect(el.querySelector<HTMLElement>(':scope > i[hidden]')!);
  });

  // Run the loop, and follow the pointer, only while the shader is on screen and allowed to move.
  effect(() => {
    const on = running();
    const interactive = options.interactive();

    untracked(() => {
      if (on && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      } else if (!on) {
        stop();
      }
      // Also detaches when the context is lost: `running` needs a live renderer.
      inputs.listen(on && interactive);
    });
  });

  // Size the drawing buffer. Each canvas pixel covers a whole n×n block of device pixels: a fractional stretch (say
  // ×1.67) makes the browser resample the grain into a regular moiré, a whole one keeps it random.
  effect(() => {
    const { width, height } = inputs.size();
    const { res } = inputs.settings();
    const dpr = inputs.devicePixelRatio();
    if (!live() || !renderer || !canvas) return;

    let n = Math.max(1, Math.round(dpr / (Math.min(dpr, 2) * res)));
    while (n < 16 && width * height * (dpr / n) ** 2 > MAX_PIXELS) n++;

    pixelRatio = dpr / n;
    const w = Math.max(1, Math.ceil(width * pixelRatio));
    const h = Math.max(1, Math.ceil(height * pixelRatio));
    renderer.resize(w, h);

    // Size the element to the exact multiple (a hair past the host, which clips it) so the stretch stays whole.
    canvas.style.width = `${(w * n) / dpr}px`;
    canvas.style.height = `${(h * n) / dpr}px`;
    untracked(() => raf || draw());
  });

  // Not animating (paused, reduced motion, off screen): repaint once when the colours or settings change.
  effect(() => {
    inputs.colors();
    inputs.settings();
    if (live()) untracked(() => raf || draw());
  });

  inject(DestroyRef).onDestroy(() => {
    stop();
    renderer?.dispose();
    renderer = null;
  });

  return { ready, unsupported, refresh: () => inputs.refresh() };
}
