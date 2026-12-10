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
    { type: 'waves', text: 'Ribbons that glow where the pointer passes' },
    { type: 'dots', text: 'A dot pattern on a fluid the pointer stirs' },
    { type: 'glow', text: 'Soft orbs and a light that trails the pointer' },
    { type: 'lines', text: 'Contour lines flowing over a shifting terrain' },
  ];
}
