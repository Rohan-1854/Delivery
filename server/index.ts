import crypto from 'node:crypto';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { Demo } from './demo.ts';

const cfg = loadConfig();
const demo = cfg.demo ? new Demo() : null;
if (demo) {
  await demo.tms.start();
  // Every start is a fresh demo. The random key means nobody can reach the demo's data through the test endpoints.
  cfg.tmsKey = crypto.randomBytes(18).toString('hex');
  cfg.dbPath = ':memory:';
}
const built = buildApp(cfg, demo ? { now: demo.now, pilotTms: { baseUrl: demo.tms.url, rpm: 1000, backgroundRpm: 900, baseDelayMs: 60 } } : {});
const { app, db, tenants, outbox, engine, poller, webhookPath } = built;
if (demo) app.log.info({ conversations: await demo.play(built) }, 'demo data ready');

/** Runs a job again and again without overlapping itself. */
const timers: NodeJS.Timeout[] = [];
let stopping = false;
const every = (ms: number, name: string, job: () => Promise<unknown>) => {
  const tick = async () => {
    try { await job(); } catch (e) { app.log.error({ job: name, type: (e as Error).name }, 'job failed'); }
    if (!stopping) timers.push(setTimeout(tick, ms));
  };
  void tick();
};

await app.listen({ port: cfg.port, host: '0.0.0.0' });
every(2_000, 'outbox', () => outbox.drain());
every(30_000, 'chase', () => engine.chase());
if (poller) {
  every(cfg.pollSeconds * 1000, 'poll', () => poller.poll());
  every(5_000, 'contact', () => poller.contact());
  const publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL; // Render sets the second one itself.
  if (publicUrl && !demo) {
    tenants.get(poller.tenant).registerWebhook(publicUrl.replace(/\/$/, '') + webhookPath).catch(() => app.log.warn('webhook not registered, polling continues'));
  }
} else app.log.warn('TMS_API_KEY is not set: no pilot feed');
if (cfg.opsPasswordGenerated) console.log(`\nOps console password for this run: ${cfg.opsPassword}\nSet OPS_PASSWORD to keep it.\n`);
if (!cfg.llmKey) app.log.warn('ANTHROPIC_API_KEY is not set: using local rules only');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    stopping = true;
    timers.forEach(clearTimeout);
    await app.close();
    db.close();
    process.exit(0);
  });
}
