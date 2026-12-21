/** Prints full conversations for reading by eye: node eval/probe.ts "ADDRESS_ISSUE|first message|second message" ... */
import { world } from '../tests/helpers.ts';
import { loadConfig } from '../server/config.ts';
import { createLlmReader } from '../server/nlu/llm.ts';

const w = await world({ llm: createLlmReader(loadConfig()) });
for (const arg of process.argv.slice(2)) {
  const [reason, ...turns] = arg.split('|');
  const c = await w.chat({ reason_code: reason });
  console.log(`\n== ${reason}`);
  for (const t of turns) console.log(`  customer: ${t}\n  agent:    ${(await c.say(t)).replaceAll('\n', ' / ') || '(silent)'}`);
  console.log(`  TMS: ${JSON.stringify(c.writes().map((x) => [x.action, x.body]))}`);
}
await w.close();
process.exit(0);
