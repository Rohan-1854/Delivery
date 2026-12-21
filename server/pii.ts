import { looksLikeAddress, parseAddress } from './nlu/address.ts';

/** Hides emails and any run of 4 or more digits: phones, pincodes, OTPs, account numbers. */
export const maskDigits = (text: string) => text
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g, '[EMAIL]')
  .replace(/\+?\d(?:[\s().-]?\d){6,}/g, '[PHONE]')
  .replace(/(?<!\d)\d{3}\s?\d{3}(?!\d)/g, '[PINCODE]')
  .replace(/\d{4,}/g, '[NUMBER]');

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Text that is safe to send to an LLM, or null when an address may be present and cannot be separated reliably.
 * null means: do not call the LLM, ask the customer for one address part at a time instead.
 */
export function maskForLlm(text: string, known: { name?: string } = {}): string | null {
  if (looksLikeAddress(text)) return null;
  const a = parseAddress(text);
  if (a.line1 || a.landmark || a.pincode || a.badPincode) return null;
  let out = maskDigits(text);
  for (const part of (known.name ?? '').split(/\s+/)) {
    if (part.length > 2) out = out.replace(new RegExp(`(?<!\\p{L})${escape(part)}(?!\\p{L})`, 'giu'), '[NAME]');
  }
  return out;
}
