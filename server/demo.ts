import { FakeTms } from '../fake-tms/server.ts';
import type { buildApp } from './app.ts';
import { addDays, istDate, weekday } from './time.ts';

/**
 * Demo mode: made-up customers and a small TMS inside this process, so every feature can be shown without the real TMS.
 * The judges' test endpoints are not affected. They always use TMS_URL with the key they are given.
 */
type Row = [name: string, reason: string, language: string | null, brand: string, item: string, amount: number, city: string, pincode: string, turns?: [minute: number, text: string][]];
const N = 'CUSTOMER_NOT_REACHABLE', A = 'ADDRESS_ISSUE', F = 'FUTURE_DELIVERY_REQUESTED', R = 'CUSTOMER_REFUSED', C = 'COD_NOT_READY';

/** Two hours of history. Minutes count from the first message. */
const history = (tomorrowIsSunday: boolean): Row[] => {
  const d = tomorrowIsSunday ? { en: 'day after tomorrow', hing: 'parso', hi: 'परसों', ta: 'நாளை மறுநாள்' } : { en: 'tomorrow', hing: 'kal', hi: 'कल', ta: 'நாளை' };
  return [
    ['Rahul Sharma', N, null, 'boAt', 'Wireless earbuds', 1299, 'Delhi', '110021', [[4, `${d.hing} shaam ko bhej do`], [6, 'haan']]],
    ['Lakshmi Nair', N, 'ta', 'Plum', 'Face wash', 449, 'Chennai', '600021', [[7, `${d.ta} மாலை வாருங்கள்`], [9, 'ஆம், சரி']]],
    ['Suresh Yadav', F, 'hi', 'Wakefit', 'Pillow', 899, 'Patna', '800021', [[11, `${d.hi} सुबह भेज दीजिए`], [15, 'हाँ, सही है']]],
    ['Priya Reddy', A, 'en', 'Snitch', 'Cotton T-shirt', 699, 'Mumbai', '400021', [[8, 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 40005'], [10, 'Sorry, it is 400050'], [11, 'Yes'], [13, `${d.en} afternoon`], [14, 'yes']]],
    ['Arjun Gupta', C, 'en', 'Mamaearth', 'Face wash', 549, 'Bengaluru', '560021', [[5, 'Can I pay by UPI instead?'], [6, 'Yes'], [8, `${d.en} evening`], [9, 'yes']]],
    ['Divya Rao', R, 'en', 'Sugar Cosmetics', 'Lipstick', 599, 'Hyderabad', '500021', [[18, 'I never ordered this. Cancel it.'], [20, 'Yes, return it']]],
    ['Ganesh Pillai', N, 'en', 'boAt', 'Trimmer', 1099, 'Coimbatore', '641021', [[3, 'STOP']]],
    ['Kavya Mishra', R, null, 'Bewakoof', 'Kurta', 799, 'Lucknow', '226021', [[25, '20% discount do toh le lungi']]],
    ['Vikram Singh', F, 'en', 'Wakefit', 'Pillow', 1499, 'Jaipur', '302021', [[12, `${d.en} morning`], [13, 'yes'], [31, 'Please change it to evening']]],
    ['Meena Iyer', C, 'ta', 'Plum', 'Lipstick', 349, 'Chennai', '600028', [[22, 'I want to talk to a person']]],
    ['Rohit Verma', N, 'hi', 'Snitch', 'Cotton T-shirt', 999, 'Delhi', '110045', [[70, `${d.hi} दोपहर को आ जाइए`], [72, 'हाँ']]], // answers only after the reminder
    ['Imran Krishnan', N, 'en', 'Mamaearth', 'Trimmer', 749, 'Pune', '411021', []], // never answers, so the desk gets it
  ];
};
/** Contacted just now and waiting. Open "Customer view" to answer as one of them. */
const WAITING: Row[] = [
  ['Anjali Verma', N, null, 'Bewakoof', 'Kurta', 599, 'Mumbai', '400034'], ['Karthik Rao', A, 'ta', 'boAt', 'Wireless earbuds', 1799, 'Chennai', '600041'],
  ['Pooja Mishra', C, 'hi', 'Mamaearth', 'Face wash', 399, 'Patna', '800013'], ['Sneha Nair', F, 'en', 'Plum', 'Lipstick', 499, 'Bengaluru', '560034'],
  ['Asha Yadav', R, null, 'Snitch', 'Cotton T-shirt', 849, 'Lucknow', '226010'], ['Karan Reddy', N, 'en', 'Wakefit', 'Pillow', 1199, 'Hyderabad', '500034'],
  ['Farah Khan', A, 'en', 'Sugar Cosmetics', 'Lipstick', 699, 'Pune', '411014'], ['Manoj Gupta', C, null, 'boAt', 'Trimmer', 999, 'Delhi', '110019'],
];

export class Demo {
  /** The demo's clock. It runs behind real time only while the history is played, before the server accepts requests. */
  private offset = 0;
  private readonly clock: () => number;
  constructor(clock: () => number = Date.now) { this.clock = clock; }
  readonly now = () => this.clock() + this.offset;
  /** Loses the first answer to every write and fails some reads, so the retries in the timeline are real. */
  readonly tms = new FakeTms({ now: this.now, readFailRate: 0.07, loseWriteResponses: 1 });

  async play({ poller, engine, store, db }: ReturnType<typeof buildApp>) {
    const zero = this.clock() - 125 * 60_000;
    const at = (minute: number) => { this.offset = zero + minute * 60_000 - this.clock(); };
    const add = ([name, reason, language, brand, item, cod_amount, city, pincode]: Row, minute: number) => {
      const ndr = this.tms.add({ reason_code: reason, language, brand, cod_amount, attempted_at: new Date(zero + minute * 60_000).toISOString(), address: { line1: '12, Station Road', city, pincode }, items: [{ sku: 'DEMO', name: item, qty: 1 }] });
      this.tms.ndrs.get(ndr.awb)!.customer.name = name;
      return ndr.awb;
    };
    const drain = async () => {
      await poller!.poll();
      for (let i = 0; i < 40 && db.get("SELECT 1 FROM shipments WHERE contact_state = 'waiting'"); i++) await poller!.contact();
    };
    at(0);
    const rows = history(weekday(addDays(istDate(this.now()), 1)) === 0);
    const awbs = rows.map((r, i) => add(r, -4 - i));
    await drain();
    const chat = (awb: string) => db.get<{ id: string }>('SELECT id FROM conversations WHERE tenant = ? AND awb = ?', poller!.tenant, awb)!.id;
    const steps = rows.flatMap((r, i) => (r[8] ?? []).map(([minute, text]) => ({ minute, run: () => engine.receive(chat(awbs[i]!), text) as Promise<unknown> })));
    steps.push({ minute: 61, run: () => engine.chase() }, { minute: 122, run: () => engine.chase() });
    for (const s of steps.sort((a, b) => a.minute - b.minute)) { at(s.minute); await s.run(); }
    this.offset = 0;
    WAITING.forEach((r, i) => add(r, 123 - i));
    await drain();
    return store.db.get<{ n: number }>('SELECT count(*) n FROM conversations')!.n;
  }
}
