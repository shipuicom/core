import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Previewer } from '../../previewer/previewer';
import { PropertyViewer } from '../../property-viewer/property-viewer';
import { ShaderGallery } from './examples/shader-gallery/shader-gallery';
import { ShaderHero } from './examples/shader-hero/shader-hero';

@Component({
  selector: 'app-shaders-overview',
  imports: [Previewer, PropertyViewer, ShaderGallery, ShaderHero],
  templateUrl: './shaders-overview.html',
  styleUrl: './shaders-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ShadersOverview {}
