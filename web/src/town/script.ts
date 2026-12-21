// What the town tour says. The voice is recorded (see scripts/record-tour.mjs), so spoken lines hold no numbers. Live numbers go in the titles.
import { REASONS } from '../api.ts';

export interface Facts { contacted: number; rescued: number; needsOps: number; inrPerRescue: number | null }
export const LINES_SPOKEN = {
  town: 'Welcome to the NDR desk. Every house in this town is a customer whose delivery failed. Some are still waiting. Others are already sorted.',
  roads: 'Each coloured road is a reason the parcel did not arrive. Customer not reachable, a wrong address, cash not ready, a later day, or refused.',
  busiest: 'This is the busiest road right now. One look shows the team what is going wrong most.',
  agent: "The agent reads each failed delivery from the delivery system, and starts a chat in the customer's language: English, Hinglish, Hindi, or Tamil.",
  reply: 'Customers answer in their own words. They can pick a new day, correct the address, pay online, or send the parcel back. The agent always confirms before it saves.',
  booked: 'Once the customer says yes, the new visit is booked, and the lights come on. If the network fails, it tries again, without booking twice.',
  desk: 'Some cases need a person. They come straight to the desk, and staff can take over any chat with one click.',
  safety: 'Private details are hidden before any AI sees a message. The agent never promises a refund. And if a customer says stop, the messages stop.',
  end: 'That is how a failed delivery gets rescued. One short chat, and the parcel gets another chance to reach home.',
};
export type SceneName = keyof typeof LINES_SPOKEN;
export interface Scene { name: SceneName; title: string; say: string }

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export function script(f: Facts, busiest: { reason: string; count: number }): Scene[] {
  const titles: Record<SceneName, string> = {
    town: `${many(f.contacted, 'failed delivery', 'failed deliveries')}. One town.`,
    roads: 'Every road is a reason',
    busiest: `${REASONS[busiest.reason] ?? 'Other'}: ${many(busiest.count, 'customer', 'customers')}`,
    agent: 'The agent starts the chat',
    reply: 'Customers reply in their own words',
    booked: 'Lights on: the visit is booked',
    desk: f.needsOps ? `${many(f.needsOps, 'customer needs', 'customers need')} a person` : 'A person can always step in',
    safety: 'Safe by design',
    end: `${f.rescued} of ${f.contacted} rescued so far${f.inrPerRescue === null ? '' : `, about ₹${f.inrPerRescue.toFixed(2)} each`}`,
  };
  return (Object.keys(LINES_SPOKEN) as SceneName[]).map((name) => ({ name, title: titles[name], say: LINES_SPOKEN[name] }));
}
/** About how long a sentence takes to say, used for the camera and when there is no voice. */
export const seconds = (say: string) => say.split(/\s+/).length / 2.5 + 1;
