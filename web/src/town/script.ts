// What the town tour says. Totals only: a voice may be made online, so no customer's name, phone or address belongs here.
export interface Facts { contacted: number; rescued: number; needsOps: number; inrPerRescue: number | null; demo?: boolean }
export type SceneName = 'town' | 'roads' | 'busiest' | 'agent' | 'reply' | 'booked' | 'desk' | 'safety' | 'end';
export interface Scene { name: SceneName; title: string; say: string }

const SPOKEN: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'customer not reachable', ADDRESS_ISSUE: 'a problem with the address', COD_NOT_READY: 'cash not ready',
  FUTURE_DELIVERY_REQUESTED: 'customer asked for a later day', CUSTOMER_REFUSED: 'customer refused the parcel',
};
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const money = (inr: number) => (inr < 1 ? `${Math.round(inr * 100)} paise` : `${inr.toFixed(2)} rupees`);

export function script(f: Facts, busiest: { reason: string; count: number }): Scene[] {
  return [
    { name: 'town', title: `${many(f.contacted, 'failed delivery', 'failed deliveries')}. One town.`, say: `Welcome to the NDR desk. In this town, ${many(f.contacted, 'delivery', 'deliveries')} failed. Every house is one customer still waiting to be helped, or already sorted.` },
    { name: 'roads', title: 'Every road is a reason', say: 'Each coloured road is a reason the parcel did not arrive. Customer not reachable, a wrong address, cash not ready, a later day, or refused.' },
    { name: 'busiest', title: 'The busiest road', say: `The busiest road right now: ${SPOKEN[busiest.reason] ?? 'other reasons'}, with ${many(busiest.count, 'customer', 'customers')}.` },
    { name: 'agent', title: 'The agent starts the chat', say: "The agent reads each failed delivery from the delivery system, and starts a chat in the customer's language: English, Hinglish, Hindi or Tamil." },
    { name: 'reply', title: 'Customers reply in their own words', say: 'The customer can pick a new day, correct the address, pay online, or send the parcel back. The agent always confirms before it saves.' },
    { name: 'booked', title: 'Lights on: the visit is booked', say: 'Once the customer says yes, the new visit is booked, and the lights come on. If the network fails, it tries again, without booking twice.' },
    { name: 'desk', title: f.needsOps ? `${f.needsOps} need a person` : 'A person can always step in', say: `${f.needsOps ? `Some cases need a person. ${many(f.needsOps, 'customer is', 'customers are')} waiting for the desk right now.` : 'Nobody is waiting for the desk right now.'} Staff can take over any chat with one click.` },
    { name: 'safety', title: 'Safe by design', say: 'Private details are hidden before any AI sees a message. The agent never promises a refund. And if a customer says stop, the messages stop.' },
    { name: 'end', title: `${f.rescued} of ${f.contacted} rescued so far`, say: `So far, ${f.rescued} of ${many(f.contacted, 'delivery is', 'deliveries are')} rescued${f.inrPerRescue === null ? '' : `, at an estimated ${money(f.inrPerRescue)} each`}. One short chat, and the parcel gets another chance to reach home.` },
  ];
}
/** About how long a sentence takes to say, used for the camera and when there is no voice. */
export const seconds = (say: string) => say.split(/\s+/).length / 2.5 + 1;
