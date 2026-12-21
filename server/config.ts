import crypto from 'node:crypto';

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(v) ? v : fallback;
};
const flag = (name: string, fallback = false) =>
  process.env[name] === undefined ? fallback : ['1', 'true', 'yes'].includes(process.env[name]!.toLowerCase());

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig() {
  const opsPassword = process.env.OPS_PASSWORD || crypto.randomBytes(9).toString('base64url');
  return {
    port: num('PORT', 8080),
    dbPath: process.env.DB_PATH || 'data/ndr.db',
    tmsUrl: (process.env.TMS_URL || 'https://d1koyi9gmfyw6w.cloudfront.net').replace(/\/$/, ''),
    /** Key for the pilot feed. Without it the app still serves the eval hooks and the console. */
    tmsKey: process.env.TMS_API_KEY || '',
    /** Shows made-up customers from a TMS inside this app. A real TMS_API_KEY turns it off. */
    demo: flag('DEMO') && !process.env.TMS_API_KEY,
    /** The TMS allows 30/min. We stay just under it. */
    tmsRpm: num('TMS_RPM', 28),
    /** Share of the budget background polling may use, so customers never queue behind it. */
    tmsBackgroundRpm: num('TMS_BACKGROUND_RPM', 18),
    /** How long a customer waits for a TMS write before we carry on in the background. */
    writeWaitMs: num('WRITE_WAIT_MS', 20_000),
    evalHooks: flag('EVAL_HOOKS'),
    opsPassword,
    opsPasswordGenerated: !process.env.OPS_PASSWORD,
    /** Signs console sessions and encrypts eval TMS keys at rest. */
    appSecret: process.env.APP_SECRET || opsPassword,
    pollSeconds: num('POLL_SECONDS', 60),
    /** How many NDRs already in the feed at first start are contacted. New NDRs are always contacted. */
    backlogContacts: num('BACKLOG_CONTACTS', 100),
    reminderMinutes: num('REMINDER_MINUTES', 60),
    handoffMinutes: num('HANDOFF_MINUTES', 60),
    llmKey: process.env.ANTHROPIC_API_KEY || '',
    llmModel: process.env.LLM_MODEL || 'claude-haiku-5-5',
    llmInputUsdPerMTok: num('LLM_INPUT_USD_PER_MTOK', 0.1),
    llmOutputUsdPerMTok: num('LLM_OUTPUT_USD_PER_MTOK', 0.5),
    usdInr: num('USD_INR', 90),
    whatsappInrPerMessage: num('WHATSAPP_INR_PER_MESSAGE', 0.145),
    log: flag('LOG', true),
  };
}
