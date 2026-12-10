import { booleanAttribute, ChangeDetectionStrategy, Component, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, ShipColor } from '@ship-ui/core';
import { shipShader } from './ship-shader';
import { shipShaderFlow } from './ship-shader-flow';
import { ShipShaderInputs } from './ship-shader-inputs';

export const SHIP_SHADER_DOTS =
  `
uniform sampler2D u_flow;
uniform float u_flow_on;
` +
  // The pattern changes shape where it is instead of scrolling past: a slow, bounded warp reshapes it in place.
  `
float field(vec2 p, float t) {
  vec2 q = p * 2.2;
  vec2 warp = vec2(noise(q * 0.6 + vec2(t, 3.7)), noise(q * 0.6 + vec2(8.3, -t))) - 0.5;
  return smoothstep(0.45, 0.8, fbm(q + warp * 1.4 + vec2(0.0, sin(t * 0.7) * 0.15)));
}
void main() {
  float cell = max(6.0, 16.0 * u_scale * u_px);
  vec2 fc = gl_FragCoord.xy;
  vec2 id = floor(fc / cell);
  vec2 f = fract(fc / cell) - 0.5;
  vec2 c = (id + 0.5) * cell / u_res;
  vec2 cp = vec2(c.x * aspect(), c.y);
` +
  // The pattern sits on a fluid the pointer stirs: read it where the flow has pushed it from, and let stirred fluid
  // catch a little light.
  `
  vec4 fl = (texture2D(u_flow, c) * 2.0 - 1.0) * u_flow_on;
  vec2 disp = fl.zw * 0.25;
  float stir = clamp(length(fl.xy) * 1.5, 0.0, 1.0);
  float v = field(cp - vec2(disp.x * aspect(), disp.y), u_time * 0.12);
  v = clamp(v + stir * 0.2, 0.0, 1.0);
  float r = mix(0.08, 0.42, v);
  float aa = 1.5 / cell;
  float dotMask = 1.0 - smoothstep(r - aa, r + aa, length(f));
  vec3 dc = mix(u_c2, u_c1, v);
  vec3 col = mix(u_bg, dc, dotMask * mix(0.3, 1.0, v) * u_intensity);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

/**
 * A dot pattern that reshapes itself in place. With `interactive`, it sits on a small fluid the pointer stirs: the pattern is dragged along and settles back.
 *
 * An animated WebGL background with the content you put inside it on top. Colours and motion come from the host's
 * `--shader-*` custom properties, which default to the palette. No dependencies; it stops off screen and in hidden
 * tabs, paints one still frame for `prefers-reduced-motion` and falls back to a CSS gradient without WebGL.
 *
 * ```html
 * <sh-shader-dots interactive>
 *   <h1>Ship faster</h1>
 * </sh-shader-dots>
 * ```
 */
@Component({
  selector: 'sh-shader-dots',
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
export class ShipShaderDots {
  /** Palette colour the default `--shader-c*` read from (project default via `ShipConfig.shader.color`); primary when unset. */
  color = input<ShipColor | null>(null);
  /** Follow the pointer while it is over the shader. */
  interactive = input(false, { transform: booleanAttribute });
  /** Hold the current frame. */
  paused = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('shader', { color: this.color });
  protected shader = shipShader({
    fragment: SHIP_SHADER_DOTS,
    pass: shipShaderFlow,
    interactive: this.interactive,
    paused: this.paused,
  });

  /** Re-read the `--shader-*` custom properties. Theme switches are picked up automatically; call this after setting them from script. */
  refresh() {
    this.shader.refresh();
  }
}
