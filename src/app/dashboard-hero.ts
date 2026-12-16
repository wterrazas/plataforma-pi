import { Component, Injectable, computed, inject, input, signal } from '@angular/core';
import { Period, PeriodPicker, PixPeriod, QueriedPeriod } from './pix-period';

@Injectable()
export class DashboardPeriod {
  private readonly period = inject(PixPeriod);
  readonly submitted = signal<Period | null>(null);
  readonly active = computed(() => {
    const selected = this.submitted(), current = this.period.explicitPeriod();
    return !!selected && !!current && selected.de === current.de && selected.ate === current.ate
      && selected.periodo === current.periodo;
  });
}

@Component({
  selector: 'pix-dashboard-hero',
  imports: [PeriodPicker, QueriedPeriod],
  template: `
    <section class="card hero">
      <p class="eyebrow">Plataforma Pix</p>
      <h1>{{ title() }}</h1>
      <pix-period-picker [showTimeZone]="false" [initialMode]="dashboard.active()?undefined:'15m'"
        (applied)="dashboard.submitted.set($event)" />
      <pix-queried-period [active]="dashboard.active()" />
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
  protected readonly dashboard = inject(DashboardPeriod);
  readonly title = input.required<string>();
}
