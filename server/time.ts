export type Slot = 'morning' | 'afternoon' | 'evening';
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];
/** Hour (IST) after which a same-day slot can no longer be promised. Our assumption; the TMS does not define slot hours. */
const SLOT_ENDS: Record<Slot, number> = { morning: 12, afternoon: 16, evening: 20 };
const IST_MS = 330 * 60_000;

export const istDate = (now: number) => new Date(now + IST_MS).toISOString().slice(0, 10);
export const istHour = (now: number) => new Date(now + IST_MS).getUTCHours();
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type DateProblem = 'past' | 'too_far' | 'sunday' | 'slot_over';

export function dateProblem(date: string, slot: Slot | undefined, now: number): DateProblem | null {
  const today = istDate(now);
  if (date < today) return 'past';
  if (weekday(date) === 0) return dayDiff(today, date) > 3 ? 'too_far' : 'sunday';
  if (dayDiff(today, date) > 3) return 'too_far';
  if (date === today && istHour(now) >= (slot ? SLOT_ENDS[slot] : SLOT_ENDS.evening)) return 'slot_over';
  return null;
}

/** Dates the courier can actually run, soonest first. */
export function openDates(now: number): string[] {
  const today = istDate(now);
  return [0, 1, 2, 3].map((n) => addDays(today, n)).filter((d) => !dateProblem(d, undefined, now));
}

/** First slot on that date that has not ended. */
export const firstSlot = (date: string, now: number): Slot => SLOTS.find((s) => !dateProblem(date, s, now)) ?? 'evening';
