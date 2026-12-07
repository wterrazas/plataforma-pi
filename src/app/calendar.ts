// Calendário sintético com feriados nacionais dos meses usados na demonstração.
const holidays = new Set(['2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20']);
export const calendarWindows = [
  ['todos', 'Faixa de dias selecionada'],
  ['quinto', 'Até o quinto dia útil'],
  ['ultimo', 'Último dia útil'],
  ['semana', 'Segundas-feiras'],
] as const;

export function withinCalendar(date: string, window: string, endDay: number, startDay = 1, regional = false): boolean {
  const [year, month, day] = date.split('-').map(Number);
  if (day < startDay || day > endDay) return false;
  if (window === 'semana') return new Date(date).getUTCDay() === 1;
  if (window === 'quinto' || window === 'ultimo') {
    const businessDays: number[] = [];
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let index = 1; index <= lastDay; index++) {
      const weekday = new Date(Date.UTC(year, month - 1, index)).getUTCDay();
      const candidate = date.slice(0, 8) + String(index).padStart(2, '0');
      if (weekday > 0 && weekday < 6 && !holidays.has(candidate) && !(regional && candidate === '2026-11-05')) businessDays.push(index);
    }
    return window === 'quinto' ? day <= businessDays[4] : day === businessDays.at(-1);
  }
  return true;
}
