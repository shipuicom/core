import { booleanAttribute, ChangeDetectionStrategy, Component, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, ShipColor } from '@ship-ui/core';
import { shipShader } from './ship-shader';
import { ShipShaderInputs } from './ship-shader-inputs';

export const SHIP_SHADER_WAVES =
  `
void main() {
  vec2 p = point();
  vec2 uv = gl_FragCoord.xy / u_res;
  float t = u_time * 0.4;
  vec2 m = pointer();
  float x = p.x / u_scale;
  vec3 col = u_bg;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float near = u_hover * exp(-(p.x - m.x) * (p.x - m.x) * 10.0);
    float amp = 0.07 + 0.03 * fi + near * 0.08;
    float y = 0.26 + fi * 0.14
      + sin(x * (1.6 + fi * 0.45) + t * (0.6 + fi * 0.17) + fi * 1.7) * amp
      + (noise(vec2(x * 1.5 + fi * 4.0, t * 0.3)) - 0.5) * 0.1;
    float thick = 0.05 + 0.015 * fi;
    float dist = uv.y - y;
    float ribbon = 1.0 - smoothstep(0.0, thick, abs(dist));
` +
  // Lit along the top edge, like a fold catching the light.
  `
    float shade = 0.6 + 0.4 * smoothstep(-thick, thick, dist);
    vec3 c = i == 0 ? u_c1 : (i == 1 ? u_c2 : (i == 2 ? u_c3 : u_c4));
` +
  // The ribbon nearest the pointer lights up like a neon tube: a bright core line along its middle and a glow that
  // hugs its edges, running along the wave for a stretch either side of the pointer rather than a spot around it.
  `
    float along = exp(-(p.x - m.x) * (p.x - m.x) * 2.5 / (u_scale * u_scale));
    float across = exp(-(y - m.y) * (y - m.y) * 40.0);
    float lit = u_hover * along * across;
    float core = exp(-dist * dist / (thick * thick * 0.04));
    float edge = exp(-abs(dist) / (thick * 1.4));
    col = mix(col, c * shade, ribbon * 0.85 * u_intensity);
    col += (c * edge * 0.6 + mix(c, vec3(1.0), 0.5) * core * 0.65) * lit * u_intensity;
  }
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

/**
 * Layered ribbons in the four colours. With `interactive`, the ribbons bend towards the pointer and glow like neon where they pass it.
 *
 * An animated WebGL background with the content you put inside it on top. Colours and motion come from the host's
 * `--shader-*` custom properties, which default to the palette. No dependencies; it stops off screen and in hidden
 * tabs, paints one still frame for `prefers-reduced-motion` and falls back to a CSS gradient without WebGL.
 *
 * ```html
 * <sh-shader-waves interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader-waves>
 * ```
 */
@Component({
  selector: 'sh-shader-waves',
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
export class ShipShaderWaves {
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });
  protected shader = shipShader({
    fragment: SHIP_SHADER_WAVES,
    interactive: this.interactive,
    paused: this.paused,
  });

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    this.shader.refresh();
  }
}
