import { Component, input } from '@angular/core';
import { PeriodPicker, QueriedPeriod } from './pix-period';

@Component({
  selector: 'pix-dashboard-hero',
  imports: [PeriodPicker, QueriedPeriod],
  template: `
    <section class="card hero">
      <p class="eyebrow">Plataforma Pix</p>
      <h1>{{ title() }}</h1>
      <pix-period-picker [showTimeZone]="false" />
      <pix-queried-period />
      <div class="hero-actions"><ng-content /></div>
    </section>
  `,
  styles: `
    .hero { overflow: hidden; }
    .hero::after {
      width: 276px;
      height: 276px;
      right: -40px;
      top: -70px;
      border: 0;
      border-radius: 0;
      background: #2f368e12;
      mask: url("../../public/modelo-ui/pix-symbol.svg") center / contain no-repeat;
    }
    .hero .eyebrow { color: var(--primary); margin-top: 0; }
    .hero h1 { font-size: clamp(1.55rem, 3vw, 1.8rem); margin: 0; overflow-wrap: anywhere; }
    .hero-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 16px; }
  `,
})
export class DashboardHero {
  readonly title = input.required<string>();
}
