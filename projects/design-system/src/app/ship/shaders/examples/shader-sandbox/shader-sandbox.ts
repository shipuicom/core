import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ShipColor, ShipShaderType } from '@ship-ui/core';
import { ShipShader } from '@ship-ui/core/ship-shader';

@Component({
  selector: 'app-shader-sandbox',
  imports: [ShipShader],
  templateUrl: './shader-sandbox.html',
  styleUrl: './shader-sandbox.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderSandbox {
  type = input<ShipShaderType>('mesh');
  color = input<ShipColor>('primary');
  interactive = input(true);
  paused = input(false);
  speed = input(1);
  scale = input(1);
  intensity = input(1);
  grain = input(0.04);
  grainSpeed = input(0);
}
