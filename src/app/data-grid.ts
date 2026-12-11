import { NgTemplateOutlet } from '@angular/common';
import { Component, Directive, TemplateRef, computed, input, linkedSignal, output, signal } from '@angular/core';

export interface DataGridColumn<T> {
  label: string;
  key?: keyof T;
  width?: string;
}

@Directive({ selector: 'ng-template[pixGridRows]' })
export class DataGridRows<T> {
  readonly pixGridRows = input.required<readonly T[]>();

  static ngTemplateContextGuard<T>(_directive: DataGridRows<T>, _context: unknown): _context is { $implicit: T } {
    return true;
  }
}

@Component({
  selector: 'pix-data-grid',
  imports: [NgTemplateOutlet],
  template: `
    <div class="library-table record-scroll table-scroll" tabindex="0" role="region" [attr.aria-label]="label()">
      <table [attr.aria-label]="label()">
        <thead>
          <tr>
            @for (column of columns(); track column.label) {
              <th scope="col" [style.width]="column.width" [attr.aria-sort]="sortDirection(column)">
                @if (column.key !== undefined) {
                  <button class="column-sort" type="button" (click)="sortBy(column.key)">
                    {{ column.label }}
                    <span class="sort-indicator" aria-hidden="true">{{ sortIndicator(column) }}</span>
                  </button>
                } @else {
                  {{ column.label }}
                }
                @if (headerTemplate(); as template) {
                  <ng-container [ngTemplateOutlet]="template" [ngTemplateOutletContext]="{ $implicit: column }" />
                }
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of visibleRows(); track row) {
            <tr><ng-container [ngTemplateOutlet]="rowTemplate()" [ngTemplateOutletContext]="{ $implicit: row }" /></tr>
          } @empty {
            <tr><td [attr.colspan]="columns().length">{{ emptyLabel() }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    @if (pageSizes().length && rows().length) {
      <div class="record-toolbar" aria-label="Paginação">
        <label class="page-size">Registros por página
          <select class="select" #size (change)="resize(+size.value)">
            @for (choice of pageSizes(); track choice) { <option [value]="choice" [selected]="choice === pageSize()">{{ choice }}</option> }
          </select>
        </label>
        <button type="button" class="btn secondary" [disabled]="!page()" (click)="page.update(value => value - 1)">Anterior</button>
        <span role="status">{{ firstRow() + 1 }}–{{ lastRow() }} de {{ rows().length }}</span>
        <button type="button" class="btn secondary" [disabled]="lastRow() >= rows().length"
          (click)="page.update(value => value + 1)">Próxima</button>
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-inline-size: 0; margin-block: 12px; }
    .record-scroll { max-block-size: 31rem; border: 1px solid var(--line); border-radius: 6px; }
    table { table-layout: var(--data-grid-layout, auto); min-inline-size: var(--data-grid-min-width, 0); }
    thead th { position: sticky; inset-block-start: 0; background: var(--card); z-index: 2;
      box-shadow: 0 1px var(--line); }
    .column-sort { display: inline-flex; align-items: center; gap: 6px; text-align: start; font-weight: inherit; }
    .sort-indicator { color: var(--primary); }
    .record-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-block-start: 12px; }
    .page-size { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  `],
})
export class DataGrid<T> {
  readonly label = input.required<string>();
  readonly rows = input.required<readonly T[]>();
  readonly columns = input.required<readonly DataGridColumn<T>[]>();
  readonly rowTemplate = input.required<TemplateRef<{ $implicit: T }>>();
  readonly headerTemplate = input<TemplateRef<{ $implicit: DataGridColumn<T> }>>();
  readonly pageSizes = input<readonly number[]>([25, 50, 100]);
  readonly remoteSort = input<{key: keyof T; ascending: boolean} | null>(null);
  readonly sortChange = output<{key: keyof T; ascending: boolean}>();
  readonly emptyLabel = input('Nenhum registro encontrado.');

  protected readonly pageSize = linkedSignal(() => this.pageSizes().includes(100) ? 100 : this.pageSizes()[0] ?? 0);
  protected readonly page = linkedSignal({ source: this.rows, computation: () => 0 });
  protected readonly firstRow = computed(() => this.page() * this.pageSize());
  protected readonly lastRow = computed(() => this.pageSize()
    ? Math.min(this.firstRow() + this.pageSize(), this.rows().length) : this.rows().length);
  private readonly sort = signal<{ key: keyof T; ascending: boolean } | null>(null);
  private readonly collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
  private readonly sortedRows = computed(() => {
    const sort = this.sort();
    if (!sort || this.remoteSort()) return this.rows();
    return [...this.rows()].sort((a, b) => {
      const left = a[sort.key];
      const right = b[sort.key];
      if (left == null) return right == null ? 0 : 1;
      if (right == null) return -1;
      const comparison = typeof left === 'number' && typeof right === 'number'
        ? left - right : this.collator.compare(String(left), String(right));
      return sort.ascending ? comparison : -comparison;
    });
  });
  protected readonly visibleRows = computed(() => this.sortedRows().slice(this.firstRow(), this.lastRow()));

  protected resize(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
  }

  protected sortBy(key: keyof T): void {
    const current = this.remoteSort() ?? this.sort();
    const next = {key, ascending:current?.key !== key || !current.ascending};
    if (this.remoteSort()) this.sortChange.emit(next);
    else this.sort.set(next);
    this.page.set(0);
  }

  protected sortDirection(column: DataGridColumn<T>): 'ascending' | 'descending' | null {
    const sort = this.remoteSort() ?? this.sort();
    return sort?.key === column.key && sort ? (sort.ascending ? 'ascending' : 'descending') : null;
  }

  protected sortIndicator(column: DataGridColumn<T>): string {
    const direction = this.sortDirection(column);
    return direction === 'ascending' ? '↑' : direction === 'descending' ? '↓' : '↕';
  }
}
