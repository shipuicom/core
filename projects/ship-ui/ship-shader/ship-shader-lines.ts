import { booleanAttribute, ChangeDetectionStrategy, Component, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, ShipColor } from '@ship-ui/core';
import { shipShader } from './ship-shader';
import { ShipShaderInputs } from './ship-shader-inputs';

export const SHIP_SHADER_LINES =
  // The terrain stays put and reshapes itself: a bounded, slowly changing warp bends it in place instead of sliding it.
  `
float height(vec2 p, vec2 m, float t) {
  vec2 q = p * 1.4;
  vec2 warp = vec2(noise(q * 0.7 + vec2(t, 3.7)), noise(q * 0.7 + vec2(8.3, t))) - 0.5;
  vec2 d = p - m;
  return fbm(q + warp * 0.6) + u_hover * 0.2 * exp(-dot(d, d) * 10.0);
}
void main() {
  float t = u_time * 0.12;
  vec2 p = point() / u_scale;
  vec2 m = pointer() / u_scale;
  float e = 1.0 / (u_res.y * u_scale);
  float n = 14.0;
  float h = height(p, m, t);
  float hx = height(p + vec2(e, 0.0), m, t);
  float hy = height(p + vec2(0.0, e), m, t);
` +
  // The contour levels drift too, so the lines flow out of the valleys and into the peaks like rings on water; wrapped
  // at five levels to keep the precision and the major lines in step. Then the distance to the nearest contour in
  // pixels, so every line is the same width whatever the slope, with every fifth line a major one.
  `
  float x = h * n - mod(u_time * 0.35, 5.0);
  float d = abs(fract(x + 0.5) - 0.5);
  float slope = length(vec2(hx - h, hy - h)) * n + 1e-4;
  float line = 1.0 - smoothstep(0.5, 1.5, d / slope / u_px);
  float major = 1.0 - step(0.5, mod(floor(x + 0.5), 5.0));
  vec3 lc = mix(u_c2, u_c1, clamp(h, 0.0, 1.0));
  vec3 col = u_bg + (lc - u_bg) * h * 0.08 * u_intensity;
  col = mix(col, lc, line * mix(0.35, 0.9, major) * u_intensity);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

/**
 * Contour lines flowing over a terrain that reshapes itself in place. With `interactive`, the pointer raises a hill.
 *
 * An animated WebGL background with the content you put inside it on top. Colours and motion come from the host's
 * `--shader-*` custom properties, which default to the palette. No dependencies; it stops off screen and in hidden
 * tabs, paints one still frame for `prefers-reduced-motion` and falls back to a CSS gradient without WebGL.
 *
 * ```html
 * <sh-shader-lines interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader-lines>
 * ```
 */
@Component({
  selector: 'sh-shader-lines',
  template: '<canvas aria-hidden="true"></canvas><i hidden></i><ng-content />',
  styleUrl: './ship-shader.scss',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ShipShaderInputs],
  host: {
    '[class]': 'hostClasses()',
    '[class.ready]': 'shader.ready()',
    '[class.unsupported]': 'shader.unsupported()',
  },
})
export class ShipShaderLines {
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });
  protected shader = shipShader({
    fragment: SHIP_SHADER_LINES,
    interactive: this.interactive,
    paused: this.paused,
  });

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    this.shader.refresh();
  }
}
