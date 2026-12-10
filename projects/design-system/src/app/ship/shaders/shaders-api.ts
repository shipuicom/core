import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ApiReference } from '../../api-reference/api-reference';

@Component({
  selector: 'app-shaders-api',
  imports: [ApiReference],
  template: `
    <app-api-reference name="ShipShader" />
  `,
  styleUrl: './shaders-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ShadersApi {}
