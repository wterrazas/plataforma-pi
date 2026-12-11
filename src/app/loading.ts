import { Component } from '@angular/core';
import { input } from '@angular/core';

@Component({
  selector: 'pix-loading',
  template: `
    <div class="pix-progress">
      <div class="pix-progress-label">
        <span aria-live="polite">{{ activity() }}</span>
        @if (percent() != null) { <strong aria-hidden="true">{{ percent() }}%</strong> }
      </div>
      <div class="progress" role="progressbar" [attr.aria-label]="activity()"
        aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="percent()"
        [class.pix-progress-indeterminate]="percent() == null">
        <span [style.width.%]="percent()"></span>
      </div>
    </div>
  `,
})
export class PixLoading {
  readonly activity = input('Preparando consulta');
  readonly percent = input<number | null>(null);
}
