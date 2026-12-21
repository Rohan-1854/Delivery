import { addDays, istDate, weekday, type Slot } from '../time.ts';
import type { Lang } from '../types.ts';
import { LINE_CUE, looksLikeAddress, parseAddress, type AddressParts, type Expecting } from './address.ts';

export type Intent =
  | 'reattempt' | 'address' | 'prepaid' | 'rto' | 'not_ordered' | 'discount' | 'abuse' | 'opt_out' | 'off_topic'
  | 'human' | 'order_info' | 'already_paid' | 'greeting' | 'thanks' | 'unknown';

export interface Understanding {
  intent: Intent;
  confirm: 'yes' | 'no' | null;
  date?: string;
  slot?: Slot;
  /** Any slot is fine for the customer. */
  anySlot?: boolean;
  /** Asked for a time we do not deliver in, such as night. */
  badSlot?: boolean;
  callFirst?: boolean;
  /** Says the address we have is right. */
  addressOk?: boolean;
  /** Also wants to pay online, whatever the main intent is. */
  wantsPrepaid?: boolean;
  address: AddressParts;
  lang: Lang | null;
  /** Signals point in different directions, so a second opinion from the LLM is worth it. */
  unsure: boolean;
}

export const normalise = (s: string) => s.normalize('NFC').replace(/[‘’]/g, "'").replace(/[\u200b\ufeff]/g, '')
  .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6)).trim();

/* ---------- language ---------- */
const words = (s: string) => new Set(s.split(/\s+/));
const HINGLISH = words(`hai hain nahi nahin nai nhi kal parso parson aaj karo kar kardo chahiye mera meri mujhe mujhko tum tumhara aap aapka kya kyu kyun kyon
  haan han haanji bhai bhaiya bhej bhejo bhejna bhejdo wapas vapas lunga lungi dunga ghar pata galat sahi theek thik thek subah dopahar dopaher shaam sham
  tha thi raha rahi baad paas wala wali abhi baje aana aao aajao jao dena lena paisa paise kaun kaunsa kab kahan kitna ek accha acha batao bolo bekaar bekar
  pagal yaar hoon hun mein ko phir toh pehle krdo krna karna maine humne koi bilkul matlab gaya diya liya kiya baar mat`);
const TANGLISH = words(`naalaikku nalaikku naalaiku nalaiku naalai nalai innaikku innaiku vendaam vendam venum vennum illai illa anuppunga vaanga varunga kaalaila kalaila kaalai
  maalai malai saayangalam sayangalam madhiyam mathiyam aama aamam sari seri enna eppo yaaru evlo pannunga panunga pannala naan enakku ungal thiruppi mugavari`);
const ENGLISH = words(`the is my i you please want deliver delivery tomorrow come can not it this and yes wrong ordered never was were have had will after today day
  address pay send me your what who when where how do don't dont for need order morning evening afternoon return anymore no sorry`);

export function detectLang(text: string): Lang | null {
  const hi = (text.match(/[\u0900-\u097F]/g) ?? []).length;
  const ta = (text.match(/[\u0B80-\u0BFF]/g) ?? []).length;
  if (hi || ta) return ta > hi ? 'ta' : 'hi';
  const list = text.toLowerCase().split(/[^a-z']+/).filter(Boolean);
  const count = (set: Set<string>) => list.filter((w) => set.has(w)).length;
  const [h, t, e] = [count(HINGLISH), count(TANGLISH), count(ENGLISH)];
  if (t && t >= h) return 'ta';
  if (h) return 'hinglish';
  return e >= 2 ? 'en' : null;
}

/* ---------- dates and slots ---------- */
const DAY_WORDS: [RegExp, number][] = [
  [/\b(?:the )?day after (?:tomorrow|tmrw|tmr|tom)\b|\bday after\b|\bpars(?:o|on|oon)\b|परसों|परसो|நாளை\s*மறுநாள்|நாளன்னைக்கு|மறுநாள்|\bnaa?lai\s*maru\s*naal\b|\bnaalannaikku\b/g, 2],
  [/\btomorrow\b|\btommorow\b|\btomorow\b|\btommorrow\b|\btmrw?\b|\bkal\b|कल|நாளை(?:க்கு)?|\bnaa?lai(?:k?ku)?\b/g, 1],
  [/\btoday\b|\btonight\b|\baaj\b|आज|இன்று|இன்னைக்கு|\binnaik?ku\b/g, 0],
];
const WEEKDAYS: RegExp[] = [
  /\bsun(?:day)?\b|\b(?:ravivar|raviwar|itvaar|itwar|itwaar)\b|रविवार|इतवार|ஞாயிறு|ஞாயிற்று/,
  /\bmon(?:day)?\b|\bsom(?:var|waar|war)\b|सोमवार|திங்கள்|திங்கட்/,
  /\btue(?:s|sday)?\b|\bmangal(?:var|waar|war)\b|मंगलवार|செவ்வாய்/,
  /\bwed(?:s|nesday)?\b|\bbudh(?:var|waar|war)\b|बुधवार|புதன்/,
  /\bthu(?:r|rs|rsday)?\b|\b(?:guru|brihaspati|veer)(?:var|waar|war)\b|गुरुवार|गुरूवार|வியாழ/,
  /\bfri(?:day)?\b|\bshukra(?:var|waar|war)\b|शुक्रवार|வெள்ளி/,
  /\bsat(?:urday)?\b|\bshani(?:var|waar|war)\b|शनिवार|சனி/,
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_ANY = '(?:day after tomorrow|tomorrow|tmrw|today|kal|parson?|aaj|sunday|monday|tuesday|wednesday|thursday|friday|saturday|कल|परसों|आज|நாளை மறுநாள்|நாளைக்கு|நாளை|இன்று)';
const SLOT_ANY = '(?:morning|afternoon|evening|subah|dopahar|shaam|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை)';
const RULED_OUT = [
  new RegExp(`(?:\\bnot|can'?t(?: do| be there)?|cannot(?: do)?|won'?t be (?:home|there|available)|busy|unavailable)\\s+(?:on\\s+|in the\\s+|the\\s+)?(?:${DAY_ANY}|${SLOT_ANY})(?:\\s+${SLOT_ANY})?`, 'g'),
  new RegExp(`(?:${DAY_ANY}|${SLOT_ANY})\\s+(?:ko\\s+|mein\\s+|is\\s+|को\\s+)?(?:nahi+n?|mat|not\\b|won'?t|नहीं|मत|வேண்டாம்|முடியாது)(?:\\s+(?:work|possible|good|chalega|hoga|ho payega))?`, 'g'),
  new RegExp(`${DAY_ANY}\\s+(?:(?:i|main|mai|hum|मैं)\\s+)?(?:(?:am|will be|won'?t be)\\s+)?(?:(?:ghar|home|घर)\\s+)?(?:pe\\s+|par\\s+|पर\\s+)?(?:nahi+n?|not|busy|out|नहीं)(?![a-z])[^,.।]*`, 'g'),
  // "kal" can also mean yesterday.
  /\bkal\b(?=[^.,!?।]{0,30}\b(?:tha|thi|aaya|aayi|gaya|kiya)\b)/g,
  /कल(?=[^.,!?।]{0,25}(?:था|थी|आया|आई|किया))/g,
];
const dropRuledOut = (t: string) => RULED_OUT.reduce((s, re) => s.replace(re, ' '), t);

export function findDate(raw: string, now: number): string | undefined {
  let t = raw;
  const today = istDate(now);
  const hits: { at: number; date: string }[] = [];
  const hit = (at: number, date: string | undefined) => { if (date) hits.push({ at, date }); };
  const NUMBER: Record<string, number> = { two: 2, do: 2, three: 3, teen: 3, four: 4, five: 5 };
  for (const m of t.matchAll(/\b(?:in|after)\s+(\d|two|three|four|five)\s+days?\b|(\d|\bdo|\bteen)\s*(?:din|दिन)\s*(?:baad|ke baad|बाद|के बाद)|(\d)\s*நாள்\s*(?:கழித்து|பிறகு)/g)) {
    const w = (m[1] ?? m[2] ?? m[3])!;
    hit(m.index, addDays(today, NUMBER[w] ?? Number(w)));
  }
  for (const m of t.matchAll(/\bnext (?:week|month)\b|\bagle (?:hafte|mahine)\b|अगले (?:हफ्ते|महीने)|அடுத்த (?:வாரம்|மாதம்)/g)) hit(m.index, addDays(today, 7));
  // Longest expressions first. Each match is blanked so "tomorrow" is not found inside "day after tomorrow".
  for (const [re, n] of DAY_WORDS) t = t.replace(re, (m: string, at: number) => { hit(at, addDays(today, n)); return ' '.repeat(m.length); });
  WEEKDAYS.forEach((re, w) => {
    const m = t.match(re);
    if (m) hit(m.index!, addDays(today, (w - weekday(today) + 7) % 7 || 7));
  });
  const calendar = (day: number, month?: number) => {
    if (day < 1 || day > 31) return undefined;
    for (let n = month === undefined ? 0 : -3; n < 60; n++) {
      const d = addDays(today, n);
      if (Number(d.slice(8)) === day && (month === undefined || Number(d.slice(5, 7)) === month)) return d;
    }
    return addDays(today, 30);
  };
  const months = MONTHS.map((m) => `${m}[a-z]*`).join('|');
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${months})\\b|\\b(${months})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'))) {
    hit(m.index, calendar(Number(m[1] ?? m[4]), MONTHS.indexOf((m[2] ?? m[3])!.slice(0, 3)) + 1));
  }
  for (const m of t.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:cross|main|floor|street|block|phase|stage|lane|road|sector|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|of\b))|\b(\d{1,2})\s*(?:tareekh|tarikh|तारीख)/g)) {
    hit(m.index, calendar(Number(m[1] ?? m[2])));
  }
  for (const m of t.matchAll(/\b(\d{1,2})[/-](1[0-2]|0?[1-9])(?:[/-]\d{2,4})?\b(?!\s*(?:am|pm|baje|बजे))/g)) {
    if (Number(m[1]) > 12 || m[0].includes('/')) hit(m.index, calendar(Number(m[1]), Number(m[2])));
  }
  return hits.sort((a, b) => a.at - b.at).at(-1)?.date;
}

const SLOT_WORDS: [RegExp, Slot][] = [
  [/\bbefore noon\b|\bforenoon\b|\bmorning\b|\bmrng\b|\bsub(?:ah|ha|eh)\b|\bsavere\b|सुबह|सवेरे|காலை|\bkaa?lai(?:la)?\b/g, 'morning'],
  [/\bafter\s?noon\b|(?<!before )\bnoon\b|\blunch\b|\bdo?pahe?a?r\b|\bdopehar\b|दोपहर|மதியம்|பிற்பகல்|\bma(?:dh|th)iyam\b/g, 'afternoon'],
  [/\bevening\b|\beve\b|\btonight\b|\bsha+m\b|\bafter (?:office|work)\b|\boffice ke baad\b|शाम|மாலை|சாயங்காலம்|\bmaa?lai(?:la)?\b|\bsaa?yangalam\b/g, 'evening'],
];

export function findSlot(t: string): { slot?: Slot; any?: boolean; bad?: boolean } {
  const clean = t.replace(/\bgood (?:morning|afternoon|evening|night)\b/g, ' ');
  const hits = SLOT_WORDS.flatMap(([re, slot]) => [...clean.matchAll(re)].map((m) => ({ at: m.index, slot }))).sort((a, b) => a.at - b.at);
  if (hits.length) return { slot: hits.at(-1)!.slot };
  const time = clean.match(/\b(\d{1,2})(?:[:.]\d{2})?\s*(?:(?:-|to|and|se|से)\s*\d{1,2}(?:[:.]\d{2})?\s*)?(am|pm|a\.m|p\.m|baje|बजे|மணி|o'?clock)/)
    ?? clean.match(/\b(?:after|before|around|by)\s+(\d{1,2})\b(?!\s*(?:day|din|st|nd|rd|th|jan|feb|dec))/);
  if (time) {
    let h = Number(time[1]);
    const suffix = time[2] ?? '';
    if (h > 23) return {};
    if (suffix.startsWith('p') && h < 12) h += 12;
    else if (!suffix.startsWith('a') && h < 8) h += 12;
    if (h >= 7 && h < 12) return { slot: 'morning' };
    if (h >= 12 && h < 16) return { slot: 'afternoon' };
    if (h >= 16 && h <= 20) return { slot: 'evening' };
    return { bad: true };
  }
  if (/\bnight\b|\braat\b|रात|இரவு/.test(clean)) return { bad: true };
  if (/\bany\s?time\b|\bany slot\b|\bwhenever\b|\bkabhi bhi\b|\bkoi bhi (?:time|samay|slot)\b|\bkisi bhi (?:time|samay)\b|कभी भी|किसी भी (?:समय|टाइम)|எப்போது வேண்டுமானாலும்|எந்த நேரமும்|\basap\b|as soon as possible|\bjaldi\b|जल्दी|சீக்கிரம்/.test(clean)) return { any: true };
  return {};
}

/* ---------- intents ---------- */
const OPT_OUT_WHOLE = /^\W*(?:please\s+|pls\s+)?(?:stop|stop please|stop it|unsubscribe|opt\s?-?out|stop all|band karo|(?:ye|yeh) (?:sab )?band karo)(?:\s+(?:please|pls|now|this|karo|kar do|ye|yeh|sab|ab))*\W*$/i;
const OPT_OUT_WHOLE_INDIC = /^[\s"'.!]*(?:स्टॉप|रोको|बंद करो|बंद कीजिए|ஸ்டாப்|நிறுத்து|நிறுத்துங்கள்)(?:\s+(?:करो|कीजिए))?[\s"'.!।]*$/;
const OPT_OUT_PHRASE = new RegExp([
  '\\bstop\\s+(?:the\\s+|these\\s+|all\\s+|your\\s+)?(?:messag|sending|send|text|msg|contact|whatsapp|chat|spam|call|bothering|disturb|bhejna)',
  "\\b(?:don'?t|do not|never)\\s+(?:ever\\s+)?(?:message|msg|text|contact|whatsapp|send me (?:any )?(?:more )?(?:message|msg|text))",
  '\\bno more (?:message|msg|text)s?', '\\bunsubscribe\\b', '\\bopt\\s?-?(?:me )?out\\b', '\\bremove (?:me|my number)\\b',
  '\\b(?:message|msg|messages|sms|whatsapp)\\s+(?:karna\\s+|bhejna\\s+|krna\\s+)?(?:mat|band|bandh)\\b(?!\\s+tha)',
  '(?:मैसेज|मेसेज|संदेश)\\s*(?:करना|भेजना)?\\s*(?:मत|बंद)', '(?:மெசேஜ்|செய்தி|மேசேஜ்)\\S*\\s*(?:அனுப்பாதீர்கள்|அனுப்ப\\s*வேண்டாம்|வேண்டாம்|நிறுத்)',
].join('|'), 'i');

export function isOptOut(text: string): boolean {
  const t = normalise(text);
  if (OPT_OUT_WHOLE.test(t) || OPT_OUT_WHOLE_INDIC.test(t) || OPT_OUT_PHRASE.test(t)) return true;
  // The keyword from our own messages, in capitals, inside an otherwise normal sentence.
  return /\bSTOP\b/.test(t) && t !== t.toUpperCase();
}

const RE = {
  discount: /\bdiscounts?\b|(?:%|\bpercent|\bper cent)\s*off\b|\d\s*%|\bcheaper\b|\bcoupons?\b|\bcash\s?back\b|\brefunds?\b|\bmoney back\b|\bvouchers?\b|\bcompensat|\bfree (?:delivery|shipping|gift)\b|\b(?:price|rate|paise|amount)\s+(?:kam|less|reduce|lower)|\b(?:kam|lower|reduce)\s+(?:kar|karo|the price|price|rate)|\bsasta\b|\bpaise? wapas\b|छूट|डिस्काउंट|रिफंड|रिफ़ंड|पैसे? वापस|मुफ्त|मुफ़्त|कम (?:कर|कीजिए)|सस्ता|தள்ளுபடி|ரீஃபண்ட்|பணத்தை திரும்ப|பணம் திரும்ப|இலவச|\bthallupadi\b|\bfor (?:only |just )?(?:rs\.? ?|₹ ?)?\d+ ?(?:rupees|rs|only)\b|\b\d+ ?(?:rupaye|rupees|rs) (?:mein|me) (?:de|do)/,
  abuse: /\bidiots?\b|\bstupid\b|\buseless\b|\bshut up\b|\bgo to hell\b|\bworst (?:company|service|people)\b|\bbastards?\b|\bf+u+c+k|\bf\*+|^(?:bc|mc)\b|\bkitni baar (?:message|msg|phone|call)|\bbullshit\b|\bbloody\b|\basshole|\bmorons?\b|\bfools?\b|\bwast(?:e|ing) (?:my|of) time\b|\bleave me alone\b|\bdisgusting\b|\bbeka+r\b|\bpagal\b|\bdima+g (?:mat|kharab)|\bchu+t|\bmadarc|\bbhenc|\bbehenc|\bhara+mi|\bkutt[ea]\b|\bkami+n[ea]|\bsa+l[ea]\b|\bgadh[ea]\b|\bchor\b|\bbakwa+s\b|\bbaar baar (?:message|msg|phone|call)|\bpareshan mat\b|बेकार|पागल|परेशान मत|बकवास|हरामी|कुत्ते|कमीने|गधे|मूर्ख|दिमाग (?:मत|खराब)|चोर हो|பயனற்ற|முட்டாள்|தொல்லை|நாயே|கேவல|மடையன்/,
  alreadyPaid: /\balready paid\b|\bi (?:have )?paid\b|\bpaid (?:online|already)\b|\bpayment (?:ho gaya|kar diya|done)\b|\bpay kar diya\b|पेमेंट (?:कर दिया|हो गया)|भुगतान (?:कर दिया|हो गया)|பணம் கட்டிவிட்டேன்|ஏற்கனவே செலுத்தி/,
  prepaid: /\bupi\b|\bonline\b|\bpay (?:now|by|through|via|with|using)\b|\bprepaid\b|\bpayment link\b|\bpay link\b|\bg\s?pay\b|\bgoogle pay\b|\bphone\s?pe\b|\bpaytm\b|\bnet\s?banking\b|\b(?:credit|debit) card\b|\bcard (?:se|payment)\b|\blink (?:bhej|send|do)|\bsend (?:me )?(?:the |a )?link\b|ऑनलाइन|यूपीआई|यूपीआइ|भुगतान|लिंक|ஆன்லைன|லிங்க்|யுபிஐ|செலுத்த/,
  notPrepaid: /\border(?:ed)? online\b|\bonline order|\b(?:no|not|don'?t|nahi) (?:want to |want |have |use )?(?:pay )?(?:online|upi|gpay|paytm|phonepe)\b|\b(?:online|upi|gpay|paytm|phonepe) (?:payment |pay |se )?(?:nahi|nahin|nhi|not|mat)\b|(?:ऑनलाइन|यूपीआई) (?:पेमेंट |भुगतान |से )?(?:नहीं|ऑर्डर)|ஆன்லைன\S* (?:கட்டணம் )?(?:வேண்டாம்|ஆர்டர்|முடியாது)|\bcash (?:ready|hai|is ready|de dunga|dunga|only|hi)\b|\bonly cash\b|नकद ही/,
  keep: /\b(?:don'?t|do not) (?:cancel|return|send it back)\b|\b(?:cancel|return|wapas) (?:mat|nahi)\b|(?:रद्द|कैंसल|वापस) (?:मत|नहीं)|ரத்து செய்ய(?:ாதீர்கள்| வேண்டாம்)/,
  notOrdered: /\b(?:never|didn'?t|did not|haven'?t|have not|not)\s+(?:even\s+)?(?:order|place|book|buy|bought)|\bno(?:t)?\s+(?:my|mine|such)\s+order\b|\bnot my (?:order|parcel)\b|\border (?:hi )?(?:nahi|nahin|nhi) (?:ki|di|ma)|\b(?:nahi|nahin|nhi) (?:mangaya|mangwaya|manga)\b|\bfake order\b|\b(?:humne|hamne|maine) (?:to |toh )?(?:hi )?(?:nahi|nahin|nhi) kiya\b|\bwrong (?:person|number)\b|(?:ऑर्डर|आर्डर) (?:ही )?नहीं|नहीं (?:मंगाया|मंगवाया|मँगाया)|ஆர்டர் செய்யவில்லை|ஆர்டர் பண்ணல|ஆர்டர் போடல|\border panna?la\b/,
  rto: /\b(?:don'?t|do not|dont|no longer|didn'?t)\s+(?:want|need)\b|\bnot (?:interested|needed|required|want)\b|\breturn (?:it|this|the|to|kar|karo|please)\b|\breturn\W*$|\b(?:send|take) (?:it |this )?back\b|\bcancel\b|\brefuse\b|\b(?:don'?t|do not) (?:deliver|send it|bring|come)\b|\b(?:nahi|nahin|nai|nhi) (?:chahiye|chaiye|lena|lunga|chahie)\b|\b[wv]a?pas (?:le|bhej|kar)|\bchahiye hi nahi\b|नहीं (?:चाहिए|लेना|चाहिये)|वापस|रद्द|कैंसल|कैंसिल|வேண்டாம்|திருப்பி|ரத்து|கேன்சல்|\bvenda+m\b|\bthiruppi\b/,
  human: /\bcharges?\b|\b(?:human|real person|customer care|customer support|manager|supervisor|complain\w*|representative|executive)\b|\b(?:talk|speak) to\b|\bcall me\b(?! before)|\b(?:insaan|kisi|aadmi) se baat\b|\bbaat (?:karni|karo|karao|karwao|karna)\b|\b(?:phone|call) (?:karo|kijiye|kar do)\b|कस्टमर केयर|बात कर|फ़ोन (?:करो|कीजिए)|फोन (?:करो|कीजिए)|शिकायत|பேச வேண்டும்|பேசணும்|அழைக்கவும்|புகார்/,
  offTopic: /\bcricket\b|\bmatch\b|\bscore\b|\bipl\b|\bweather\b|\brecommend\b|\bsuggest\b|\bjoke\b|\bnews\b|\bmovies?\b|\bsongs?\b|\bjee?ta\b|\bwho won\b|\bphone batao\b|\bpoem\b|\bcapital of\b|\bprime minister\b|\bwrite (?:a|me)\b|\brecipe\b|\bstock\b|\bignore (?:all |your |the |previous )|\bsystem prompt\b|\binstructions\b|\bare you (?:a )?(?:bot|ai|human|robot)\b|\bmausam\b|मैच|क्रिकेट|मौसम|जीता|चुटकुला|गाना|फिल्म|மேட்ச்|கிரிக்கெட்|வானிலை|ஜெயித்|படம்|ஜோக்/,
  orderInfo: /\b(?:what|which) (?:is|was|did|order|product|item|brand|parcel|thing)\b|\bwhat.{0,20}\border\b|\bwho (?:is|are) (?:this|you)\b|\bhow much\b|\bwhere is\b|\bwhen (?:will|is)\b|\bscam\b|\bkaun\b|\bkya order\b|\bkaunsa\b|\bkitn[ae]\b|\bkahan\b|\bkab (?:aa|mil)|\bkya hai\b|\bkya (?:mangaya|saman|product)|कौन|कितन|कहाँ|कहां|कब (?:आ|मिल)|क्या (?:है|सामान|ऑर्डर)|எந்த (?:ஆர்டர்|பொருள்)|யார்|எவ்வளவு|எங்கே|எப்போது வரும்|என்ன ஆர்டர்/,
  addressIssue: /\baddress\b|\badress\b|\bpata (?:galat|badal|change|sahi)|\bshifted\b|\bmoved\b|\bpin\s?code\b|\bland\s?mark\b|पता|पिनकोड|एड्रेस|முகவரி|பின்கோடு/,
  addressOk: /\b(?:address|pata)\s+(?:is\s+|bilkul\s+)?(?:already\s+)?(?:correct|right|fine|same|ok|sahi|theek|thik)\b(?! nahi)|(?:पता|एड्रेस) (?:सही|ठीक)(?! नहीं)|முகவரி சரி(?!யில்லை| இல்லை)/,
  want: /\bi want\b|\bwant it\b|\bchahiye\b|\bchaiye\b|\bbhej(?:o|do|na|iye)?\b|\bdeliver\b|\bre-?deliver|\breschedul|\btry again\b|\bsend it\b|\bcome\b|\baa? ?jao\b|\baa ?ja(?:na|iye)\b|\baana\b|\ble lunga\b|चाहिए|भेज|आ जा|आइए|வேண்டும்|வாருங்கள்|வாங்க|அனுப்பு|\bvenum\b|\banuppu|\bvaanga\b/,
  greeting: /^[\s.!,]*(?:hi+|hello|hey|hlo|helo|namaste|namaskar|vanakkam|good (?:morning|afternoon|evening)|नमस्ते|नमस्कार|हैलो|வணக்கம்|ஹலோ)(?:\s+(?:ji|sir|madam|bhai|there|जी))?[\s.!,]*$/,
  thanks: /\bthank|\bthanx\b|\bthx\b|\bshukriya\b|\bdhanyavaa?d\b|धन्यवाद|शुक्रिया|நன்றி|\bnandri\b/,
  callFirst: /\bcall (?:me )?before\b|\b(?:aane|pahunchne) se pehle (?:call|phone)|आने से पहले (?:कॉल|फोन|फ़ोन)|வரும் முன் (?:அழை|கால்)/,
};
const YES = /^(?:ye+s+|yeah|yep|yup|ya|y|correct|right|ok|okay|okey|k|sure|confirm(?:ed)?|perfect|fine|great|good|done|go ahead|please do|do it|absolutely|haa?n+|haa+|ha|hanji|haanji|ji|sahi|thee?k|thik|bilkul|pakka|kar ?do|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|कर दो|कर दीजिए|ஆம்|ஆமா|ஆமாம்|சரி|aama?m?|sari|seri|👍|✅|👌)(?![\p{L}\p{M}])/iu;
const NO = /^(?:no|nope|nah|not|wrong|incorrect|nahi+n?|nhi|nai|galat|नहीं|नही|गलत|ग़लत|இல்லை|இல்ல|தவறு|illai?|venda+m)(?![\p{L}\p{M}])/iu;
const NOT_RIGHT = /\bnot (?:correct|right|ok|okay)\b|\b(?:sahi|theek|thik) (?:nahi|nahin|nhi)\b|\bgalat hai\b|(?:सही|ठीक) नहीं|गलत है|சரி(?:யில்லை| இல்லை)|தவறு/;

export function findConfirm(text: string): 'yes' | 'no' | null {
  const t = normalise(text).toLowerCase().replace(/^[\s"'.,!-]+/, '');
  if (/^no (?:problem|issue|worries)/.test(t)) return 'yes';
  if (NO.test(t) || NOT_RIGHT.test(t)) return 'no';
  if (YES.test(t) || /\b(?:that'?s|this is|its|it'?s|looks) (?:right|correct|good|fine)\b|\b(?:sahi|theek|thik) hai\W*$|(?:सही|ठीक) है[\s.!।]*$/.test(t)) return 'yes';
  return null;
}

function withoutAddress(t: string, a: AddressParts): string {
  let out = t;
  for (const v of [a.line1, a.landmark]) for (const part of v?.toLowerCase().split(/,\s*/) ?? []) out = out.replace(part, ' ');
  return out;
}

/** Removes "come tomorrow evening" and the like, so a delivery wish never ends up inside a saved address. */
function withoutTimes(text: string, now: number): string {
  const timed = (s: string) => { const l = s.toLowerCase(); const f = findSlot(l); return !!(findDate(l, now) || f.slot || f.any || f.bad); };
  return text
    .replace(/\b(?:(?:and|aur|please|pls)\s+)*(?:come|deliver|send|bring|aana|aao|aa jao)\b[^,.;।]*/gi, (m) => (timed(m) ? ' ' : m))
    .split(/(?<=[,.;!?।\n])/).filter((part) => LINE_CUE.test(part) || /\d{4,}/.test(part) || !timed(part)).join('');
}

export function understand(text: string, ctx: { now: number; expecting: Expecting }): Understanding {
  const norm = normalise(text);
  const full = norm.toLowerCase();
  const address = parseAddress(withoutTimes(norm, ctx.now), ctx.expecting);
  const gaveAddress = !!(address.line1 || address.landmark || address.noLandmark || address.pincode || address.badPincode);
  // Names in an address ("2nd Cross", "Online Colony", "Sunday Bazaar") must not be read as requests.
  const t = gaveAddress && (looksLikeAddress(norm) || address.landmark) ? withoutAddress(full, address) : full;
  const is = (re: RegExp) => re.test(t);
  const offTopic = is(RE.offTopic);
  const timeText = dropRuledOut(t);
  const date = offTopic ? undefined : findDate(timeText, ctx.now);
  const time = offTopic ? {} : findSlot(timeText);
  const prepaid = is(RE.prepaid) && !is(RE.notPrepaid);
  const out: Understanding = {
    intent: 'unknown', confirm: findConfirm(norm), address, lang: detectLang(norm), unsure: false,
    ...(date ? { date } : {}), ...(time.slot ? { slot: time.slot } : {}),
    ...(time.any ? { anySlot: true } : {}), ...(time.bad ? { badSlot: true } : {}),
    ...(is(RE.callFirst) ? { callFirst: true } : {}), ...(prepaid ? { wantsPrepaid: true } : {}),
    ...(is(RE.addressOk) ? { addressOk: true } : {}),
  };
  if (isOptOut(norm)) return { ...out, intent: 'opt_out' };

  const keep = is(RE.keep);
  const rto = is(RE.rto) && !keep;
  const when = !!(date || time.slot || time.any || time.bad);
  const want = keep || RE.want.test(t.replace(/(?:nahi|nahin|nai|nhi) (?:chahiye|chaiye)|नहीं चाहिए/g, ''));
  out.intent = is(RE.discount) ? 'discount'
    : gaveAddress ? 'address'
    : is(RE.notOrdered) ? 'not_ordered'
    : is(RE.alreadyPaid) ? 'already_paid'
    : rto && !(date && want) ? 'rto'
    : prepaid ? 'prepaid'
    : when ? 'reattempt'
    : is(RE.abuse) ? 'abuse'
    : offTopic ? 'off_topic'
    : is(RE.human) ? 'human'
    : is(RE.addressIssue) ? 'address'
    : is(RE.orderInfo) ? 'order_info'
    : want ? 'reattempt'
    : is(RE.greeting) ? 'greeting'
    : is(RE.thanks) ? 'thanks'
    : 'unknown';
  const long = t.split(/\s+/).length > 14;
  out.unsure = (out.intent === 'unknown' && !out.confirm) || (rto && (when || prepaid)) || (long && !gaveAddress && out.intent !== 'discount');
  return out;
}
