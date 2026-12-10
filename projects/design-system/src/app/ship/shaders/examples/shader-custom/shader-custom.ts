import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipShaderMesh } from '@ship-ui/core/ship-shader';

@Component({
  selector: 'app-shader-custom',
  imports: [ShipShaderMesh],
  templateUrl: './shader-custom.html',
  styleUrl: './shader-custom.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderCustom {}
