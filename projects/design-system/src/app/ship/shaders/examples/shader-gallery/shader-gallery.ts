import { ChangeDetectionStrategy, Component } from '@angular/core';
import {
  ShipShaderAurora,
  ShipShaderDots,
  ShipShaderGlow,
  ShipShaderLines,
  ShipShaderMesh,
  ShipShaderWaves,
} from '@ship-ui/core/ship-shader';

@Component({
  selector: 'app-shader-gallery',
  imports: [ShipShaderMesh, ShipShaderAurora, ShipShaderWaves, ShipShaderDots, ShipShaderGlow, ShipShaderLines],
  templateUrl: './shader-gallery.html',
  styleUrl: './shader-gallery.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderGallery {}
