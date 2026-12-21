/** Local address extraction. Runs without any LLM, because addresses may not leave our server. */
export interface AddressParts { line1?: string; landmark?: string; noLandmark?: boolean; pincode?: string; badPincode?: string; city?: string }
export type Expecting = 'line1' | 'landmark' | 'pincode' | 'address' | 'slot' | 'choice' | null;

/** First three pincode digits of the pilot cities. */
export const CITY_PREFIX: Record<string, string> = {
  Mumbai: '400', Delhi: '110', Bengaluru: '560', Chennai: '600', Lucknow: '226',
  Jaipur: '302', Coimbatore: '641', Pune: '411', Patna: '800', Hyderabad: '500',
};
const CITY_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai', kovai: 'Coimbatore',
  मुंबई: 'Mumbai', दिल्ली: 'Delhi', लखनऊ: 'Lucknow', पटना: 'Patna', जयपुर: 'Jaipur', पुणे: 'Pune',
  சென்னை: 'Chennai', கோயம்புத்தூர்: 'Coimbatore',
};
for (const c of Object.keys(CITY_PREFIX)) CITY_ALIASES[c.toLowerCase()] = c;
export const cityForPincode = (pin: string) => Object.keys(CITY_PREFIX).find((c) => pin.startsWith(CITY_PREFIX[c]!));

const PIN_WORD = '(?:pin\\s*-?\\s*code|pincode|postal\\s*code|zip(?:\\s*code)?|pin|पिन\\s*कोड|पिनकोड|पिन|பின்\\s*கோடு|பின்கோடு|பின்)';
export const LINE_CUE = /\b(flat|house|h\.?\s?no|hno|plot|door|d\.?\s?no|shop|room|block|tower|wing|floor|building|bldg|apartments?|apts?|villa|quarter|gali|galli|lane|road|rd|street|st|cross|nagar|colony|sector|phase|layout|society|soc|extension|enclave|vihar|marg|salai|theru|chawl|makaan|makan|ward|village|near|opp)\b|मकान|फ्लैट|गली|रोड|नगर|कॉलोनी|सेक्टर|मोहल्ला|வீட|தெரு|நகர்|சாலை|பிளாட்|\b[A-Za-z]{1,2}\s?[-/]\s?\d+|^\s*#?\d+[A-Za-z]?\s*[,/]/i;
const LINE_CUES = new RegExp(LINE_CUE.source, 'gi');

export const looksLikeAddress = (text: string) =>
  LINE_CUE.test(text) && (/\d/.test(text) || /,/.test(text) || (text.match(LINE_CUES) ?? []).length > 1);

function takePincode(text: string, expecting: Expecting): { rest: string; pincode?: string; bad?: string } {
  const found = (raw: string, at: number, len: number) => {
    const digits = raw.replace(/\D/g, '');
    const rest = `${text.slice(0, at)} , ${text.slice(at + len)}`;
    return /^[1-9]\d{5}$/.test(digits) ? { rest, pincode: digits } : { rest, bad: digits };
  };
  // Last one wins, so "not 400012, it is 400021" picks the correction.
  const labelled = [...text.matchAll(new RegExp(`${PIN_WORD}\\s*(?:is|no\\.?|number|hai|है|:|-|=)*\\s*(\\d[\\d ]{1,8}\\d)(?!\\d)`, 'gi'))].at(-1);
  if (labelled) return found(labelled[1]!, labelled.index, labelled[0].length);
  const six = [...text.matchAll(/(?<!\d)([1-9]\d{2})\s?(\d{3})(?!\d)/g)].at(-1);
  if (six) return found(six[0], six.index, six[0].length);
  const lonely = text.match(/(?:^|,)\s*(\d{4,8})\s*[.!]?\s*$/)
    ?? (expecting === 'pincode' ? text.match(/(?<!\d)(\d{3,9})(?!\d)/) : null);
  if (lonely) return found(lonely[1]!, lonely.index!, lonely[0].length);
  return { rest: text };
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,.;:।\-–]+|[\s,;:।\-–]+$/g, '').replace(/\.$/, '').trim();

/** Phrases customers put before the address itself. */
const LEAD_INS = [
  /^.*?\b(?:full|complete|correct|right|new|proper|pura|poora|sahi|naya)\s+(?:address|pata|adress)\s*(?:is|hai|ye hai|yeh hai|:|-|=)*\s*/i,
  /^.*?(?:पूरा|सही|नया)\s+(?:पता|एड्रेस)\s*(?:है|यह है|:|-)*\s*/,
  /^.*?(?:முழு|சரியான|புதிய)\s+முகவரி\s*[:-]*\s*/,
  /^.*?\b(?:address|adress|pata)\b[^.,:।]*?\b(?:wrong|incorrect|galat|missing|incomplete|changed?|badal\w*)\b[^.,:।]*[.,:।]\s*/i,
  /^.*?\b(?:house|flat|ghar|makaan)\s*(?:no|number|ka number)?\.?\s*(?:is|was)?\s*(?:missing|galat|wrong|nahi|chhoot|reh)\b[^.:।]*[.:।]\s*/i,
  /^.*?(?:पता|एड्रेस|मकान नंबर|घर का नंबर)[^.,:।]*(?:गलत|अधूरा|छूट|नहीं)[^.,:।]*[.,:।]\s*/,
  /^.*?(?:முகவரி|வீட்டு எண்)[^.,:]*(?:தவறு|இல்லை|விடுபட்ட)[^.,:]*[.,:]\s*/,
  /^\s*(?:it(?:'s| is)|its|this is|yes|haan|हाँ|ok|sorry|address is|address|my address is|i live (?:at|in)|deliver (?:it )?(?:to|at)|send (?:it )?to|mera (?:address|pata)|मेरा पता|पता)\s*(?:hai|है|:|,|-)*\s+/i,
];

const NO_LANDMARK = /^\s*(?:(?:no|none|nothing|na|n\/a|nil|skip|nahi|nahin|koi nahi|नहीं|कोई नहीं|இல்லை|எதுவும் இல்லை)\s*(?:landmarks?|लैंडमार्क)?|(?:koi |कोई )?(?:landmarks?|लैंडमार्क) (?:nahi|nahin|नहीं)|there is no(?:ne| landmark))\s*(?:hai|है)?\s*[.!]*\s*$/i;

export function parseAddress(raw: string, expecting: Expecting = null): AddressParts {
  const out: AddressParts = {};
  // "400012 not 400021": forget the number the customer ruled out.
  const input = raw.replace(/[,\s]*(?:\b(?:and\s+)?not|नहीं)\s+\d{3}\s?\d{3}(?!\d)/gi, ' ');
  if (expecting === 'landmark' && NO_LANDMARK.test(input)) return { noLandmark: true };
  const pin = takePincode(input, expecting);
  if (pin.pincode) out.pincode = pin.pincode;
  if (pin.bad) out.badPincode = pin.bad;
  let rest = pin.rest;

  const landmark = rest.match(/\b(?:land\s?mark)\s*(?:is|hai|:|-|=)*\s*(?:near\s+)?([^,.;।]+)/i)
    ?? rest.match(/(?:लैंडमार्क|அடையாளம்)\s*(?:है|:|-)*\s*([^,.;।]+)/)
    ?? rest.match(/\b(?:near(?:by)?(?:\s+to)?|next to|close to|beside)\s+(?:the\s+)?([^,.;।]+)/i)
    ?? rest.match(/\b((?:opposite|opp\.?|behind|in front of)\s+[^,.;।]+)/i)
    ?? rest.match(/([^,.;।]+?)\s+(?:ke|k)\s+(?:paas|pas|bagal|saamne|samne|peeche|piche)(?:\s+(?:hai|mein|me))?/i)
    ?? rest.match(/([^,.;।]+?)\s+के\s+(?:पास|सामने|पीछे|बगल)(?:\s+है)?/)
    ?? rest.match(/([^,.;।]+?)\s+(?:அருகில்|பக்கத்தில்|எதிரில்|அருகே)/);
  if (landmark) {
    const value = tidy(landmark[1]!);
    if (value.length > 1) out.landmark = value.slice(0, 120);
    rest = rest.replace(landmark[0], ' , ');
  }

  for (const re of LEAD_INS) {
    const next = rest.replace(re, '');
    if (tidy(next)) rest = next;
  }
  // "Can you come to my office? 3rd floor, Orion Tower": the address starts at the first sentence that looks like one.
  const sentences = rest.split(/(?<=[?!।])\s*|(?<=\.)\s+/);
  const start = sentences.findIndex((s) => LINE_CUE.test(s) && /\d/.test(s));
  if (start > 0) rest = sentences.slice(start).join(' ');
  const kept: string[] = [];
  for (const raw of rest.split(/[,;।\n]+/)) {
    const p = tidy(raw);
    if (!p || /^(?:and|aur|pe|par|mein|me|hai|है|the|at|only|please|is)$/i.test(p)) continue;
    const city = CITY_ALIASES[p.toLowerCase()];
    if (city) out.city = city; else kept.push(p);
  }
  const line = tidy(kept.join(', '));
  if (expecting === 'landmark' && !out.landmark && !out.pincode && line) { out.landmark = line.slice(0, 120); return out; }
  if (line && (looksLikeAddress(line) || ((expecting === 'address' || expecting === 'line1') && LINE_CUE.test(line)) || (expecting === 'line1' && line.length >= 2) || (expecting === 'address' && /\d/.test(line)))) {
    out.line1 = line.slice(0, 200);
  }
  return out;
}

/** "House 14" on its own is a missing house number, not a whole address. */
export const isHouseOnly = (line1: string) => !line1.includes(',') && line1.split(/\s+/).length <= 4 && /\d/.test(line1)
  && !/\b(road|street|nagar|colony|sector|lane|cross|marg|salai)\b/i.test(line1);
