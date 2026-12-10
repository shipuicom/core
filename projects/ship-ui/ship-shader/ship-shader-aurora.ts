import { booleanAttribute, ChangeDetectionStrategy, Component, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, ShipColor } from '@ship-ui/core';
import { shipShader } from './ship-shader';
import { ShipShaderInputs } from './ship-shader-inputs';

// Each curtain has a sharp lower edge with rays fading upwards. The rays are soft vertical streaks: low-frequency
// noise along x only, so they read as rays, not stripes.
export const SHIP_SHADER_AURORA = `
void main() {
  vec2 p = point();
  vec2 uv = gl_FragCoord.xy / u_res;
  float t = u_time * 0.12;
  vec2 d0 = p - pointer();
  float lift = u_hover * exp(-dot(d0, d0) * 5.0);
  vec3 col = u_bg;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = p.x / u_scale;
    float center = 0.58 - fi * 0.1 + (fbm(vec2(x * 1.1 + fi * 3.1, t + fi)) - 0.5) * 0.45;
    float d = uv.y - center;
    float band = d < 0.0 ? exp(-d * d * 260.0) : exp(-d * (5.0 - fi));
    float rays = 0.55 + 0.45 * fbm(vec2(x * 5.0 + fi * 7.0, t * 1.5));
    vec3 c = i == 0 ? u_c1 : (i == 1 ? u_c2 : u_c3);
    col += c * band * rays * (0.55 + lift) * u_intensity;
  }
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

/**
 * Curtains of light with soft rays, in `--shader-c1` to `--shader-c3`. With `interactive`, the curtains brighten near the pointer.
 *
 * An animated WebGL background with the content you put inside it on top. Colours and motion come from the host's
 * `--shader-*` custom properties, which default to the palette. No dependencies; it stops off screen and in hidden
 * tabs, paints one still frame for `prefers-reduced-motion` and falls back to a CSS gradient without WebGL.
 *
 * ```html
 * <sh-shader-aurora interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader-aurora>
 * ```
 */
@Component({
  selector: 'sh-shader-aurora',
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
export class ShipShaderAurora {
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });
  protected shader = shipShader({
    fragment: SHIP_SHADER_AURORA,
    interactive: this.interactive,
    paused: this.paused,
  });

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    this.shader.refresh();
  }
}
