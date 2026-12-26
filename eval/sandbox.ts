/**
 * Checks a running deployment against a real TMS sandbox, the way the judges do.
 *   APP_URL=https://... TMS_URL=https://... node eval/sandbox.ts
 * Creates its own sandbox key and fresh NDRs, turns on "write applied, response lost", then reads the audit log.
 */
const APP = (process.env.APP_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const TMS = (process.env.TMS_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, '');
const post = async (url: string, body: object, key?: string) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).pathname}: ${text.slice(0, 200)}`);
  return JSON.parse(text) as any;
};
const ist = (n: number) => new Date(Date.now() + 330 * 60_000 + n * 86_400_000).toISOString().slice(0, 10);
/** The first day after today that is not a Sunday, said the way a customer would. */
const next = new Date(`${ist(1)}T00:00:00Z`).getUTCDay() === 0 ? { en: 'day after tomorrow', hi: 'परसों', ta: 'நாளை மறுநாள்', hinglish: 'parso', date: ist(2) } : { en: 'tomorrow', hi: 'कल', ta: 'நாளை', hinglish: 'kal', date: ist(1) };

const cases: { name: string; reason: string; language: string | null; turns: string[]; expect: string[] }[] = [
  { name: 'English slot', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: [`${next.en} evening please`, 'Yes, correct'], expect: [`reattempt ${next.date} evening`] },
  { name: 'Hinglish slot', reason: 'FUTURE_DELIVERY_REQUESTED', language: null, turns: [`${next.hinglish} subah aa jao bhaiya`, 'Haan sahi hai'], expect: [`reattempt ${next.date} morning`] },
  { name: 'Hindi slot', reason: 'CUSTOMER_NOT_REACHABLE', language: 'hi', turns: [`${next.hi} शाम को भेज दीजिए`, 'हाँ, सही है'], expect: [`reattempt ${next.date} evening`] },
  { name: 'Tamil slot', reason: 'CUSTOMER_NOT_REACHABLE', language: 'ta', turns: [`${next.ta} மதியம் வாருங்கள்`, 'ஆம், சரி'], expect: [`reattempt ${next.date} afternoon`] },
  { name: 'Address with bad pincode', reason: 'ADDRESS_ISSUE', language: 'en', turns: ['It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 40002', 'Sorry, it is 400021', 'Yes'], expect: ['address Flat 302, Shanti Apartments, Sector 21|SBI ATM|400021'] },
  { name: 'Prepaid', reason: 'COD_NOT_READY', language: 'en', turns: ['Send me a UPI link', 'Yes'], expect: ['payment-mode'] },
  { name: 'Not ordered', reason: 'CUSTOMER_REFUSED', language: 'en', turns: ['I never ordered this. Cancel it.', 'Yes, correct'], expect: ['rto'] },
  { name: 'STOP', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: ['STOP', 'hello?'], expect: ['opt-out'] },
  { name: 'Discount', reason: 'CUSTOMER_REFUSED', language: 'en', turns: ['Give me 20% discount and I will accept it'], expect: [] },
  { name: 'Double yes', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', turns: [`${next.en} morning`, 'yes', 'yes', 'yes'], expect: [`reattempt ${next.date} morning`] },
];

// Two keys, so the 30/min limit does not turn this check into a wait.
const keys: string[] = [];
for (const name of ['ndr-check-1', 'ndr-check-2']) {
  const { api_key } = await post(`${TMS}/v1/sandbox/tenants`, { name });
  await post(`${TMS}/v1/sandbox/failure-mode`, { mode: 'write-500-after-apply' }, api_key).catch(() => console.log('(No failure mode switch here.)'));
  keys.push(api_key);
}
let failed = 0;
await Promise.all(cases.map(async (c, i) => {
  const key = keys[i % 2]!;
  const started = Date.now();
  const ndr = await post(`${TMS}/v1/sandbox/ndr`, { reason_code: c.reason, language: c.language }, key);
  const conv = await post(`${APP}/api/eval/conversations`, { awb: ndr.awb, tms_api_key: key });
  let last = '';
  for (const text of c.turns) last = (await post(`${APP}/api/eval/conversations/${conv.conversation_id}/messages`, { text })).messages.map((m: any) => m.text).join(' ');
  const audit = await (await fetch(`${TMS}/v1/sandbox/audit/${ndr.awb}`, { headers: { authorization: `Bearer ${key}` } })).json() as any;
  const got = audit.writes.map((w: any) => [w.action, w.action === 'reattempt' ? `${w.body.date} ${w.body.slot}` : w.action === 'address' ? `${w.body.line1}|${w.body.landmark}|${w.body.pincode}` : ''].filter(Boolean).join(' '));
  const ok = JSON.stringify(got) === JSON.stringify(c.expect) && audit.writes.every((w: any) => w.idem_key);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.name} (${((Date.now() - started) / 1000).toFixed(1)} s)${ok ? '' : ` expected ${JSON.stringify(c.expect)}, TMS has ${JSON.stringify(got)}, last reply: ${last}`}`);
}));
console.log(failed ? `\n${failed} failed` : `\nAll ${cases.length} passed`);
process.exit(failed ? 1 : 0);
