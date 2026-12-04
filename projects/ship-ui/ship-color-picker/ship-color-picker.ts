import { isPlatformBrowser } from '@angular/common';
import { booleanAttribute, ChangeDetectionStrategy, Component, computed, DOCUMENT, effect, ElementRef, inject, input, model, output, PLATFORM_ID, signal, untracked, viewChild, ViewEncapsulation } from '@angular/core';
import { rgbToHsv, rgbToHex, rgbToHsl, hslToRgbExact, hsvToRgbExact, rgbaToHex8 } from '@ship-ui/core';

type R = number;
type G = number;
type B = number;
type A = number;

@Component({
  selector: 'sh-color-picker',
  styleUrl: './ship-color-picker.scss',
  encapsulation: ViewEncapsulation.None,
  imports: [],
  template: `
    <canvas #colorCanvas></canvas>
    <div
      class="marker"
      [style.left]="markerPosition().x"
      [style.top]="markerPosition().y"
      [style.background]="selectedColorRgb()"></div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'renderingType()',
    '[class.vertical]': '(renderingType() === "hue" || renderingType() === "saturation") && direction() === "vertical"',
    'role': 'slider',
    'tabindex': '0',
    '[attr.aria-label]': 'ariaLabel()',
    '[attr.aria-valuenow]': 'ariaValueNow()',
    '[attr.aria-valuetext]': 'ariaValueText()',
    '(window:resize)': 'onResize()',
  },
})
export class ShipColorPicker {
  #document = inject(DOCUMENT);
  #platformId = inject(PLATFORM_ID);

  canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('colorCanvas');
  #canvasData = signal<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    centerX: number;
    centerY: number;
    radius: number;
  } | null>(null);

  /** Extend the wheel/gradients into darker lightness values. */
  showDarkColors = input<boolean, boolean | string>(false, { transform: booleanAttribute });
  /** Which picker surface to render (`hsl` wheel, `grid`, `hue`, `rgb`, `saturation`, or `alpha`). */
  renderingType = input<'hsl' | 'grid' | 'hue' | 'rgb' | 'saturation' | 'alpha'>('hsl');
  /** Number of cells per axis for the `grid` rendering type. */
  gridSize = input(20);
  /** Two-way base hue in degrees driving the gradients. */
  hue = model(0);
  /** Orientation for linear pickers (`horizontal` or `vertical`). */
  direction = input<'horizontal' | 'vertical'>('horizontal');
  /** Two-way selected color as an `[r, g, b, a?]` tuple. */
  selectedColor = model<[R, G, B, A?]>([255, 255, 255, 1]);
  /** Two-way alpha channel (0–1). */
  alpha = model(1);
  /** Emits the current color in every format (`rgb`, `rgba`, `hex`, `hex8`, `hsl`, `hsla`) plus hue, saturation and alpha. */
  currentColor = output<{
    rgb: string;
    rgba: string;
    hex: string;
    hex8: string;
    hsl: string;
    hsla: string;
    hue: number;
    saturation: number;
    alpha: number;
  }>();

  /** Accessible name announced by screen readers; defaults per rendering type. */
  label = input<string>('');

  ariaLabel = computed(() => {
    if (this.label()) return this.label();
    switch (this.renderingType()) {
      case 'hue':
        return 'Hue';
      case 'saturation':
        return 'Saturation';
      case 'alpha':
        return 'Opacity';
      default:
        return 'Color picker';
    }
  });

  ariaValueNow = computed(() => {
    switch (this.renderingType()) {
      case 'hue':
        return Math.round(this.hue());
      case 'alpha':
        return Math.round(this.alpha() * 100);
      default:
        return null;
    }
  });

  ariaValueText = computed(() => {
    switch (this.renderingType()) {
      case 'hue':
        return `${Math.round(this.hue())} degrees`;
      case 'alpha':
        return `${Math.round(this.alpha() * 100)}%`;
      default:
        return this.selectedColorRgb();
    }
  });

  centerLightness = computed(() => (this.showDarkColors() ? 200 : 100));
  isDragging = signal(false);
  markerPosition = signal({ x: '50%', y: '50%' });
  _pos = { x: '0', y: '0' };
  _markerPosition = effect(() => (this._pos = this.markerPosition()));
  #skipMarkerUpdate = false;

  selectedColorRgb = computed(() => {
    const c = this.selectedColor();
    return c[3] !== undefined ? `rgba(${c[0]},${c[1]},${c[2]},${c[3]})` : `rgb(${c[0]},${c[1]},${c[2]})`;
  });
  selectedColorHex = computed(() => rgbToHex(...(this.selectedColor() as [number, number, number])));
  selectedColorHsl = computed(() => rgbToHsl(...(this.selectedColor() as [number, number, number])).string);

  alphaEffect = effect(() => {
    const a = this.alpha();
    const current = untracked(() => this.selectedColor());

    if (current[3] !== a) {
      this.#skipMarkerUpdate = false;
      this.selectedColor.set([current[0], current[1], current[2], a]);
    }
  });

  _prevColorStr = '';
  selectedColorEffect = effect(() => {
    const selectedColor = this.selectedColor();
    const r = selectedColor[0];
    const g = selectedColor[1];
    const b = selectedColor[2];
    const a = selectedColor[3] ?? 1;

    untracked(() => {
      if (this.alpha() !== a) {
        this.alpha.set(a);
      }
    });

    const str = `${r},${g},${b},${a}`;

    if (this._prevColorStr === str && !this.#skipMarkerUpdate) {
      // We still want to clear skipMarkerUpdate if it was set
      // wait, actually if skipMarkerUpdate is true, it means we JUST dragged.
      // In that case we do want to emit currentColor.
    }

    const hsl = rgbToHsl(r, g, b);
    const hex = rgbToHex(r, g, b);

    if (this.#skipMarkerUpdate) {
      this.#skipMarkerUpdate = false;
      this._prevColorStr = str;
    } else {
      if (this._prevColorStr !== str) {
        this.#updateMarkerFromColor(selectedColor);
        this._prevColorStr = str;
      } else {
        // Color is structurally identical and not from a drag event, skip marker jump
      }
    }

    this.currentColor.emit({
      rgb: `rgb(${r}, ${g}, ${b})`,
      rgba: `rgba(${r}, ${g}, ${b}, ${a})`,
      hex: hex,
      hex8: rgbaToHex8(r, g, b, a),
      hsl: hsl.string,
      hsla: `hsla(${hsl.h}, ${hsl.s}%, ${hsl.l}%, ${a})`,
      hue: hsl.h,
      saturation: hsl.s,
      alpha: a,
    });
  });

  #alphaColorRedrawEffect = effect(() => {
    const color = this.selectedColor();
    if (this.renderingType() === 'alpha' && this.#canvasData()) {
      untracked(() => this.#drawAlpha());
    }
  });

  onResize() {
    this.#setCanvasSize();
  }

  #previousLayoutHash = '';
  #previousHue: number | null = null;

  #getLayoutHash() {
    return `${this.renderingType()}-${this.direction()}-${this.gridSize()}-${this.showDarkColors()}`;
  }

  #renderingTypeEffect = effect(() => {
    const currentHue = this.hue();
    const layoutHash = this.#getLayoutHash();

    const canvasData = untracked(() => this.#canvasData());

    if (canvasData) {
      untracked(() => this.#drawColorPicker());

      if (this.#previousLayoutHash !== layoutHash) {
        if (this.renderingType() === 'hsl') {
          this.#adjustMarkerPosition();
          queueMicrotask(() => this.#updateMarkerFromColor(untracked(() => this.selectedColor())));
        } else {
          this.#updateMarkerFromColor(untracked(() => this.selectedColor()));
        }
        this.#previousLayoutHash = layoutHash;
        this.#previousHue = currentHue;
      } else if (this.#previousHue !== currentHue) {
        const pos = untracked(() => this.markerPosition());
        const { canvas, ctx } = canvasData;
        let x = (parseFloat(pos.x.replace('%', '')) / 100) * Math.max(1, canvas.width - 1);
        let y = (parseFloat(pos.y.replace('%', '')) / 100) * Math.max(1, canvas.height - 1);
        x = Math.max(0, Math.min(canvas.width - 1, Math.round(x)));
        y = Math.max(0, Math.min(canvas.height - 1, Math.round(y)));

        const color = untracked(() => this.#getColorAtPosition(x, y));

        if (this.renderingType() !== 'alpha') {
          color[3] = untracked(() => this.selectedColor()[3] ?? 1);
        }

        this.#skipMarkerUpdate = true;
        this.selectedColor.set(color as any);
        this.#previousHue = currentHue;
      }
    }
  });

  #resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
              this.#setCanvasSize();
            }
          }
        })
      : null;

  initColor: [R, G, B, A?] | null = null;
  ngAfterViewInit() {
    this.initColor = this.selectedColor();

    const canvas = this.canvasRef()?.nativeElement;
    if (canvas?.parentElement) {
      this.#resizeObserver?.observe(canvas.parentElement);
    }

    this.#setCanvasSize();
    this.#initCanvasEvents();
  }

  ngOnDestroy() {
    this.#resizeObserver?.disconnect();
    this.#destroyController.abort();
    this.#dragController?.abort();
    this.#dragController = null;
  }

  #updateMarkerFromColor(rgba: [R, G, B, A?]) {
    const [r, g, b, a] = rgba;
    const coords = this.#findPositionByColor(r, g, b, a);

    if (coords === null) return;

    const { x, y } = coords;

    const mockEvent = {
      offsetX: x,
      offsetY: y,
      clientX: x,
      clientY: y,
      touches: [{ clientX: x, clientY: y }],
    };

    this.#updateColorAndMarker(mockEvent as any, false, true);
  }

  #findPositionByColor(r: number, g: number, b: number, a?: number): { x: number; y: number } | null {
    const canvasData = this.#canvasData();
    if (!canvasData || !canvasData.canvas) return null;

    const { canvas, ctx } = canvasData;
    if (canvas.width === 0 || canvas.height === 0) return null;

    if (this.renderingType() === 'alpha') {
      const aVal = a ?? 1;
      if (this.direction() === 'horizontal') {
        return { x: Math.round(aVal * (canvas.width - 1)), y: Math.round((canvas.height - 1) / 2) };
      } else {
        return { x: Math.round((canvas.width - 1) / 2), y: Math.round(aVal * (canvas.height - 1)) };
      }
    }

    if (this.renderingType() === 'hue') {
      const hsl = rgbToHsl(r, g, b);
      const ratio = hsl.h / 360;
      if (this.direction() === 'horizontal') {
        return { x: Math.round(ratio * (canvas.width - 1)), y: Math.round((canvas.height - 1) / 2) };
      } else {
        return { x: Math.round((canvas.width - 1) / 2), y: Math.round(ratio * (canvas.height - 1)) };
      }
    }

    if (this.renderingType() === 'rgb') {
      const hsv = rgbToHsv(r, g, b);
      return {
        x: Math.round((hsv.s / 100) * (canvas.width - 1)),
        y: Math.round((1 - hsv.v / 100) * (canvas.height - 1)),
      };
    }

    if (this.renderingType() === 'saturation') {
      const hsl = rgbToHsl(r, g, b);
      const ratio = hsl.s / 100;
      if (this.direction() === 'horizontal') {
        return { x: Math.round(ratio * (canvas.width - 1)), y: Math.round((canvas.height - 1) / 2) };
      } else {
        return { x: Math.round((canvas.width - 1) / 2), y: Math.round(ratio * (canvas.height - 1)) };
      }
    }

    if (this.renderingType() === 'hsl') {
      const { centerX, centerY, radius } = canvasData;
      const hsl = rgbToHsl(r, g, b);
      const centerL = this.centerLightness();
      let distance = 0;
      if (centerL > 0) {
        distance = ((100 - hsl.l) * radius) / ((50 * centerL) / 100);
      }
      const angle = (hsl.h / 360) * 2 * Math.PI - Math.PI;
      return {
        x: Math.round(centerX + distance * Math.cos(angle)),
        y: Math.round(centerY + distance * Math.sin(angle)),
      };
    }

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    let bestMatch = { x: 0, y: 0, distance: Infinity };

    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const index = (y * canvas.width + x) * 4;
        const pixelR = imageData[index];
        const pixelG = imageData[index + 1];
        const pixelB = imageData[index + 2];

        const distance = Math.sqrt(Math.pow(r - pixelR, 2) + Math.pow(g - pixelG, 2) + Math.pow(b - pixelB, 2));

        if (distance < bestMatch.distance) {
          bestMatch = { x, y, distance };
        }
      }
    }

    return { x: bestMatch.x, y: bestMatch.y };
  }

  #adjustMarkerPosition() {
    const { canvas, centerX, centerY, radius } = this.#canvasData()!;
    let { x, y } = this._pos;

    let markerX = (parseFloat(x.replace('%', '')) / 100) * canvas.width;
    let markerY = (parseFloat(y.replace('%', '')) / 100) * canvas.height;

    const distance = Math.sqrt(Math.pow(markerX - centerX, 2) + Math.pow(markerY - centerY, 2));

    if (distance > radius) {
      const angle = Math.atan2(markerY - centerY, markerX - centerX);
      markerX = centerX + radius * Math.cos(angle);
      markerY = centerY + radius * Math.sin(angle);

      x = ((markerX / canvas.width) * 100).toFixed(2) + '%';
      y = ((markerY / canvas.height) * 100).toFixed(2) + '%';
      this.markerPosition.set({ x, y });
    }
  }

  /** Aborted on destroy; removes the canvas listeners and any in-flight drag listeners. */
  #destroyController = new AbortController();
  /** Document move/end listeners of the current drag; only present while dragging. */
  #dragController: AbortController | null = null;

  #initCanvasEvents() {
    const data = this.#canvasData();
    if (!data) return;
    const { canvas } = data;
    const signal = this.#destroyController.signal;

    canvas.addEventListener(
      'mousedown',
      (event) => {
        this.#startDrag('mouse');
        this.#updateColorAndMarker(event);
      },
      { signal }
    );

    canvas.addEventListener('touchstart', () => this.#startDrag('touch'), { signal });
  }

  #startDrag(kind: 'mouse' | 'touch') {
    this.#endDrag();
    this.isDragging.set(true);

    const controller = new AbortController();
    this.#dragController = controller;
    const opts = { signal: controller.signal };
    const end = () => this.#endDrag();

    if (kind === 'mouse') {
      this.#document.addEventListener(
        'mousemove',
        (event) => {
          event.preventDefault();
          this.#updateColorAndMarker(event, true);
        },
        opts
      );
      this.#document.addEventListener('mouseup', end, opts);
    } else {
      // Non-passive so preventDefault stops the page scrolling while dragging.
      this.#document.addEventListener(
        'touchmove',
        (event) => {
          event.preventDefault();
          this.#updateColorAndMarker(event.touches[0], true);
        },
        { ...opts, passive: false }
      );
      this.#document.addEventListener('touchend', end, opts);
      this.#document.addEventListener('touchcancel', end, opts);
    }
  }

  #endDrag() {
    this.#dragController?.abort();
    this.#dragController = null;
    this.isDragging.set(false);
  }

  #setCanvasSize() {
    if (!isPlatformBrowser(this.#platformId)) return;

    const canvas = this.canvasRef()?.nativeElement;

    if (canvas) {
      const ctx = canvas.getContext('2d', {
        willReadFrequently: true,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      }) as CanvasRenderingContext2D;
      const parentWidth = canvas.parentElement?.offsetWidth || canvas.offsetWidth;
      canvas.width = parentWidth;
      canvas.height = parentWidth;

      this.#canvasData.set({
        canvas,
        ctx,
        centerX: canvas.width / 2,
        centerY: canvas.height / 2,
        radius: Math.min(canvas.width, canvas.height) / 2,
      });

      this.#drawColorPicker();

      setTimeout(() => {
        if (!this.isDragging()) {
          this.#updateMarkerFromColor(untracked(() => this.selectedColor()));
        }
      });
    }
  }

  #getColorAtPosition(mouseX: number, mouseY: number): [R, G, B, A?] {
    const { canvas, ctx } = this.#canvasData()!;
    const w = Math.max(1, canvas.width - 1);
    const h = Math.max(1, canvas.height - 1);
    const xRatio = mouseX / w;
    const yRatio = mouseY / h;

    if (this.renderingType() === 'rgb') {
      return hsvToRgbExact(this.hue(), xRatio * 100, (1 - yRatio) * 100);
    } else if (this.renderingType() === 'saturation') {
      const ratio = this.direction() === 'horizontal' ? xRatio : yRatio;
      return hslToRgbExact(this.hue(), ratio * 100, 50);
    } else if (this.renderingType() === 'hue') {
      const ratio = this.direction() === 'horizontal' ? xRatio : yRatio;
      return hslToRgbExact(ratio * 360, 100, 50);
    } else if (this.renderingType() === 'alpha') {
      const ratio = this.direction() === 'horizontal' ? xRatio : yRatio;
      const current = this.selectedColor();
      return [current[0], current[1], current[2], parseFloat(ratio.toFixed(2))];
    } else {
      const pixelData = ctx.getImageData(mouseX, mouseY, 1, 1).data;
      return [pixelData[0], pixelData[1], pixelData[2]];
    }
  }

  #updateColorAndMarker(event: MouseEvent | Touch, outsideCanvas = false, onlyMarker = false) {
    const { canvas, ctx } = this.#canvasData()!;

    let mouseX = event instanceof MouseEvent ? event.offsetX : event.clientX;
    let mouseY = event instanceof MouseEvent ? event.offsetY : event.clientY;

    if (outsideCanvas) {
      const rect = canvas.getBoundingClientRect();
      mouseX = Math.round(event.clientX - rect.left);
      mouseY = Math.round(event.clientY - rect.top);
    }

    if (this.renderingType() === 'hsl') {
      const centerX = canvas.width / 2;
      const centerY = canvas.height / 2;
      const radius = Math.min(canvas.width, canvas.height) / 2;

      const distance = Math.sqrt(Math.pow(mouseX - centerX, 2) + Math.pow(mouseY - centerY, 2));

      if (distance > radius) {
        const angle = Math.atan2(mouseY - centerY, mouseX - centerX);
        mouseX = centerX + radius * Math.cos(angle);
        mouseY = centerY + radius * Math.sin(angle);
      }
    }

    mouseX = Math.max(0, Math.min(canvas.width - 1, Math.round(mouseX)));
    mouseY = Math.max(0, Math.min(canvas.height - 1, Math.round(mouseY)));

    if (!onlyMarker) {
      const newColor = this.#getColorAtPosition(mouseX, mouseY);
      if (this.renderingType() !== 'alpha') {
        newColor[3] = this.selectedColor()[3] ?? 1;
      }
      this.#skipMarkerUpdate = true;
      this.selectedColor.set(newColor as any);
    }

    const xPercent = ((mouseX / Math.max(1, canvas.width - 1)) * 100).toFixed(2) + '%';
    const yPercent = ((mouseY / Math.max(1, canvas.height - 1)) * 100).toFixed(2) + '%';

    this.markerPosition.set({ x: xPercent, y: yPercent });
  }

  #drawColorPicker() {
    switch (this.renderingType()) {
      case 'hsl':
        this.#drawColorWheel();
        break;
      case 'grid':
        this.#drawGrid();
        break;
      case 'hue':
        this.#drawHue();
        break;
      case 'alpha':
        this.#drawAlpha();
        break;
      case 'rgb':
        this.#drawRgb();
        break;
      case 'saturation':
        this.#drawSaturation();
        break;
    }
  }

  #drawAlpha() {
    const { canvas, ctx } = this.#canvasData()!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const w = Math.max(1, canvas.width - 1);
    const h = Math.max(1, canvas.height - 1);

    const gradient = ctx.createLinearGradient(
      0,
      0,
      this.direction() === 'horizontal' ? w : 0,
      this.direction() === 'horizontal' ? 0 : h
    );

    const [r, g, b] = this.selectedColor();

    gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
    gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 1)`);

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  #drawRgb() {
    const { canvas, ctx } = this.#canvasData()!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const w = Math.max(1, canvas.width - 1);
    const h = Math.max(1, canvas.height - 1);

    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(1, `hsl(${this.hue()}, 100%, 50%)`);

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const gradient2 = ctx.createLinearGradient(0, 0, 0, h);
    gradient2.addColorStop(0, 'rgba(0, 0, 0, 0)');
    gradient2.addColorStop(1, '#000000');

    ctx.fillStyle = gradient2;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  #drawSaturation() {
    const { canvas, ctx } = this.#canvasData()!;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const w = Math.max(1, canvas.width - 1);
    const h = Math.max(1, canvas.height - 1);

    if (this.direction() === 'horizontal') {
      const gradient = ctx.createLinearGradient(0, 0, w, 0);
      gradient.addColorStop(0, `hsl(${this.hue()}, 0%, 50%)`);
      gradient.addColorStop(1, `hsl(${this.hue()}, 100%, 50%)`);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, `hsl(${this.hue()}, 0%, 50%)`);
      gradient.addColorStop(1, `hsl(${this.hue()}, 100%, 50%)`);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  #drawHue() {
    const { canvas, ctx } = this.#canvasData()!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const w = Math.max(1, canvas.width - 1);
    const h = Math.max(1, canvas.height - 1);

    const gradient = ctx.createLinearGradient(
      0,
      0,
      this.direction() === 'horizontal' ? w : 0,
      this.direction() === 'horizontal' ? 0 : h
    );

    for (let i = 0; i <= 360; i += 10) {
      gradient.addColorStop(i / 360, `hsl(${i}, 100%, 50%)`);
    }

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  #drawColorWheel() {
    const { canvas, ctx, centerX, centerY, radius } = this.#canvasData()!;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const distance = Math.sqrt(Math.pow(x - centerX, 2) + Math.pow(y - centerY, 2));

        if (distance <= radius + 2) {
          const angle = Math.atan2(y - centerY, x - centerX);
          const hue = ((angle + Math.PI) / (2 * Math.PI)) * 360;
          ctx.fillStyle = `hsl(${hue}, 100%, ${100 - (this.centerLightness() / 100) * (distance / radius) * 50}%)`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }

  #drawGrid() {
    const { canvas, ctx } = this.#canvasData()!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const gridSize = this.gridSize();
    const cellSize = canvas.width / gridSize;
    const inputHue = this.hue();
    const reversedHue = (inputHue + 180) % 360;
    const maxDistance = Math.sqrt(2) * (gridSize - 1);

    for (let y = 0; y < canvas.height; y += cellSize) {
      for (let x = 0; x < canvas.width; x += cellSize) {
        const cellX = Math.floor(x / cellSize);
        const cellY = Math.floor(y / cellSize);
        const distanceTopLeft = Math.sqrt(cellX * cellX + cellY * cellY);
        const l = Math.floor((distanceTopLeft / maxDistance) * 100);
        const h = cellX >= cellY ? inputHue : reversedHue;
        const distanceFromCenter = Math.abs(cellX - cellY) / (gridSize - 1);
        const s = Math.floor(distanceFromCenter * 100);

        ctx.fillStyle = `hsl(${h}, ${s}%, ${l}%)`;
        ctx.fillRect(x, y, cellSize, cellSize);
      }
    }
  }
}
