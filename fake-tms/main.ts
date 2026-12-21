import { FakeTms } from './server.ts';
const reasons = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
const names = ['Asha Verma', 'Karthik Iyer', 'Imran Khan', 'Meena Pillai', 'Rohit Singh'];
const brands = ['Bewakoof', 'Plum', 'boAt', 'Snitch', 'Mamaearth'];
const tms = new FakeTms({ rpm: 30, readFailRate: 0.07, loseWriteResponses: 1 });
for (let i = 0; i < 120; i++) {
  const ndr = tms.add({
    reason_code: reasons[i % 5], language: ['hi', 'en', 'ta', null][i % 4], brand: brands[(i * 3) % 5],
    cod_amount: 299 + (i % 20) * 50,
  });
  ndr.customer.name = names[i % 5]!;
}
await tms.start(Number(process.env.PORT ?? 9090));
console.log(`Fake TMS on ${tms.url}. Use any TMS_API_KEY.`);
