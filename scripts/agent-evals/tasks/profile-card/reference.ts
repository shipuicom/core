import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipCard } from '@ship-ui/core/ship-card';
import { ShipAvatar } from '@ship-ui/core/ship-avatar';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';

@Component({
  selector: 'app-profile-card',
  imports: [ShipCard, ShipAvatar, ShipProgressBar],
  templateUrl: './profile-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileCard {
  completion = signal(70);
}
