import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipShaderAurora } from '@ship-ui/core/ship-shader';

@Component({
  selector: 'app-shader-hero',
  imports: [ShipShaderAurora, ShipButton],
  templateUrl: './shader-hero.html',
  styleUrl: './shader-hero.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShaderHero {}
