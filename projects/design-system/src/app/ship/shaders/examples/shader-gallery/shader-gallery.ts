import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipShaderType } from '@ship-ui/core';
import { ShipShader } from '@ship-ui/core/ship-shader';

@Component({
  selector: 'app-shader-gallery',
  imports: [ShipShader],
  templateUrl: './shader-gallery.html',
  styleUrl: './shader-gallery.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderGallery {
  presets: { type: ShipShaderType; text: string }[] = [
    { type: 'mesh', text: 'Four colours melting into each other' },
    { type: 'aurora', text: 'Curtains of light with rays' },
    { type: 'waves', text: 'Layered ribbons that bend to the pointer' },
    { type: 'dots', text: 'A dot field that swells around the pointer' },
    { type: 'glow', text: 'Soft orbs, one follows the pointer' },
    { type: 'lines', text: 'Contour lines over a moving terrain' },
  ];
}
