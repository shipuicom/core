import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShipColor } from '@ship-ui/core';
import { ShipButtonGroup } from '@ship-ui/core/ship-button-group';
import { ShipRangeSlider } from '@ship-ui/core/ship-range-slider';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { Previewer } from '../../previewer/previewer';
import { ShaderCustom } from './examples/shader-custom/shader-custom';
import { ShaderPreset, ShaderSandbox } from './examples/shader-sandbox/shader-sandbox';

@Component({
  selector: 'app-shaders-examples',
  imports: [Previewer, ShipButtonGroup, ShipToggle, ShipRangeSlider, FormsModule, ShaderSandbox, ShaderCustom],
  templateUrl: './shaders-examples.html',
  styleUrl: './shaders-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ShadersExamples {
  types: ShaderPreset[] = ['mesh', 'aurora', 'waves', 'dots', 'glow', 'lines'];
  colors: ShipColor[] = ['primary', 'accent', 'warn', 'error', 'success'];

  type = signal<ShaderPreset>('mesh');
  color = signal<ShipColor>('primary');
  interactive = signal(true);
  paused = signal(false);
  speed = signal(1);
  scale = signal(1);
  intensity = signal(1);
  grain = signal(0.04);
  grainSpeed = signal(0);
}
