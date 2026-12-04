import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipFileUpload } from '@ship-ui/core/ship-file-upload';

@Component({
  selector: 'app-photo-upload',
  imports: [ShipFileUpload],
  templateUrl: './photo-upload.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhotoUpload {
  photos = signal<File[]>([]);
}
