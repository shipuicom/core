import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ShipColor } from '@ship-ui/core';
import {
  ShipShaderAurora,
  ShipShaderDots,
  ShipShaderGlow,
  ShipShaderLines,
  ShipShaderMesh,
  ShipShaderWaves,
} from '@ship-ui/core/ship-shader';

export type ShaderPreset = 'mesh' | 'aurora' | 'waves' | 'dots' | 'glow' | 'lines';

@Component({
  selector: 'app-shader-sandbox',
  imports: [ShipShaderMesh, ShipShaderAurora, ShipShaderWaves, ShipShaderDots, ShipShaderGlow, ShipShaderLines],
  templateUrl: './shader-sandbox.html',
  styleUrl: './shader-sandbox.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderSandbox {
  type = input<ShaderPreset>('mesh');
  color = input<ShipColor>('primary');
  interactive = input(true);
  paused = input(false);
  speed = input(1);
  scale = input(1);
  intensity = input(1);
  grain = input(0.04);
  grainSpeed = input(0);
}
