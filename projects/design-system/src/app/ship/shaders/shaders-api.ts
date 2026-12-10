import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ApiReference } from '../../api-reference/api-reference';

@Component({
  selector: 'app-shaders-api',
  imports: [ApiReference],
  template: `
    @for (name of names; track name) {
      <app-api-reference [name]="name" />
    }
  `,
  styleUrl: './shaders-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ShadersApi {
  names = [
    'ShipShaderMesh',
    'ShipShaderAurora',
    'ShipShaderWaves',
    'ShipShaderDots',
    'ShipShaderGlow',
    'ShipShaderLines',
  ];
}
