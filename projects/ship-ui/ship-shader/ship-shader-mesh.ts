import { booleanAttribute, ChangeDetectionStrategy, Component, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, ShipColor } from '@ship-ui/core';
import { shipShader } from './ship-shader';
import { ShipShaderInputs } from './ship-shader-inputs';

export const SHIP_SHADER_MESH =
  `
void main() {
  vec2 p = point();
  float a = aspect();
  float t = u_time * 0.15;
  vec2 q = p / u_scale;
` +
  // Warp the plane so the colour fields bend instead of meeting in straight lines.
  `
  vec2 w = vec2(fbm(q * 1.3 + vec2(t, -t)), fbm(q * 1.3 + vec2(5.2 - t, 1.3 + t)));
  vec2 s = p + (w - 0.5) * 0.35;
  vec2 p1 = vec2(a * (0.5 + 0.35 * sin(t * 1.1)), 0.5 + 0.35 * cos(t * 0.9));
  vec2 p2 = vec2(a * (0.5 + 0.38 * cos(t * 0.7 + 1.0)), 0.5 + 0.32 * sin(t * 1.3 + 2.0));
  vec2 p3 = vec2(a * (0.5 + 0.30 * sin(t * 0.8 + 4.0)), 0.5 + 0.36 * cos(t * 1.2 + 1.0));
  vec2 p4 = vec2(a * (0.5 + 0.40 * cos(t * 1.05 + 3.0)), 0.5 + 0.30 * sin(t * 0.6 + 5.0));
  p1 = mix(p1, pointer(), u_hover * 0.7);
  float w1 = 1.0 / (dot(s - p1, s - p1) + 0.03);
  float w2 = 1.0 / (dot(s - p2, s - p2) + 0.03);
  float w3 = 1.0 / (dot(s - p3, s - p3) + 0.03);
  float w4 = 1.0 / (dot(s - p4, s - p4) + 0.03);
  vec3 col = (u_c1 * w1 + u_c2 * w2 + u_c3 * w3 + u_c4 * w4) / (w1 + w2 + w3 + w4);
  gl_FragColor = vec4(finish(mix(u_bg, col, u_intensity)), 1.0);
}
`;

/**
 * Four colours melting into each other, warped so they bend instead of meeting in lines. With `interactive`, one colour follows the pointer.
 *
 * An animated WebGL background with the content you put inside it on top. Colours and motion come from the host's
 * `--shader-*` custom properties, which default to the palette. No dependencies; it stops off screen and in hidden
 * tabs, paints one still frame for `prefers-reduced-motion` and falls back to a CSS gradient without WebGL.
 *
 * ```html
 * <sh-shader-mesh interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader-mesh>
 * ```
 */
@Component({
  selector: 'sh-shader-mesh',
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
export class ShipShaderMesh {
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });
  protected shader = shipShader({
    fragment: SHIP_SHADER_MESH,
    interactive: this.interactive,
    paused: this.paused,
  });

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    this.shader.refresh();
  }
}
