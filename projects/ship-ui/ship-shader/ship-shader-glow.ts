import { booleanAttribute, ChangeDetectionStrategy, Component, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, ShipColor } from '@ship-ui/core';
import { shipShader } from './ship-shader';
import { ShipShaderInputs } from './ship-shader-inputs';

export const SHIP_SHADER_GLOW =
  `
void main() {
  vec2 p = point();
  float a = aspect();
  float t = u_time * 0.2;
  float k = 5.0 / (u_scale * u_scale);
  vec2 m = pointer();
  vec2 vel = velocity();
  vec2 o1 = vec2(a * (0.28 + 0.14 * sin(t * 1.3)), 0.62 + 0.2 * cos(t * 1.1));
  vec2 o2 = vec2(a * (0.72 + 0.14 * cos(t * 0.9)), 0.38 + 0.2 * sin(t * 1.4));
  vec2 o3 = vec2(a * (0.5 + 0.25 * sin(t * 0.7 + 2.0)), 0.5 + 0.25 * cos(t * 0.8 + 1.0));
` +
  // The big orbs lean towards the pointer, as if drawn to it.
  `
  o1 = mix(o1, m, u_hover * 0.18);
  o2 = mix(o2, m, u_hover * 0.18);
  vec3 col = u_bg;
  col += u_c1 * exp(-dot(p - o1, p - o1) * k) * 0.7 * u_intensity;
  col += u_c2 * exp(-dot(p - o2, p - o2) * k) * 0.7 * u_intensity;
` +
  // The third orb becomes the pointer's own light: a comet, brightest at the pointer and thinning and fading along the
  // way it came, with a small bright core.
  `
  vec3 lc = mix(u_c1, u_c3, 0.5);
  float ambient = exp(-dot(p - o3, p - o3) * k * 1.6);
  vec2 tail = segment(p, m, m - vel * 0.2);
  float fade = 1.0 - tail.y;
  float light = exp(-tail.x * tail.x * k * 5.0 / (0.35 + 0.65 * fade)) * (0.4 + 0.6 * fade * fade);
  col += lc * mix(ambient * 0.65, light * 0.8, u_hover) * u_intensity;
  vec2 dm = p - m;
  col += mix(lc, vec3(1.0), 0.6) * u_hover * exp(-dot(dm, dm) * 160.0 / (u_scale * u_scale)) * 0.35 * u_intensity;
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

/**
 * Soft orbs drifting over the background. With `interactive`, they lean towards the pointer and one becomes a light that trails it.
 *
 * An animated WebGL background with the content you put inside it on top. Colours and motion come from the host's
 * `--shader-*` custom properties, which default to the palette. No dependencies; it stops off screen and in hidden
 * tabs, paints one still frame for `prefers-reduced-motion` and falls back to a CSS gradient without WebGL.
 *
 * ```html
 * <sh-shader-glow interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader-glow>
 * ```
 */
@Component({
  selector: 'sh-shader-glow',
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
export class ShipShaderGlow {
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });
  protected shader = shipShader({
    fragment: SHIP_SHADER_GLOW,
    interactive: this.interactive,
    paused: this.paused,
  });

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    this.shader.refresh();
  }
}
