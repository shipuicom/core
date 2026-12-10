import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipShader } from '@ship-ui/core/ship-shader';

@Component({
  selector: 'app-shader-custom',
  imports: [ShipShader],
  templateUrl: './shader-custom.html',
  styleUrl: './shader-custom.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderCustom {}
