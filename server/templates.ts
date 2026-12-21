import type { Slot } from './time.ts';
import type { Address, Lang } from './types.ts';

/**
 * Every sentence the agent can say. The LLM never writes to customers, so nothing here can turn into a promise.
 * Order of texts: English, Hinglish, Hindi, Tamil.
 */
type Four = [en: string, hinglish: string, hi: string, ta: string];
const pick = (lang: Lang, t: Four) => t[{ en: 0, hinglish: 1, hi: 2, ta: 3 }[lang]]!;

const SLOT_NAMES: Record<Slot, Four> = {
  morning: ['morning', 'subah', 'सुबह', 'காலை'],
  afternoon: ['afternoon', 'dopahar', 'दोपहर', 'மதியம்'],
  evening: ['evening', 'shaam', 'शाम', 'மாலை'],
};
const LOCALE: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };

export const slotName = (lang: Lang, s: Slot) => pick(lang, SLOT_NAMES[s]);
export const dateName = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const either = (lang: Lang, items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${pick(lang, ['or', 'ya', 'या', 'அல்லது'])} ${items.at(-1)}`;
const addressLine = (a: Address) => [a.line1, a.city, a.pincode].filter(Boolean).join(', ');

export interface OrderFacts { brand: string; item: string; amount: number; name: string }

export function say(lang: Lang, formal: boolean) {
  const p = (...t: Four) => pick(lang, t);
  const slots = () => either(lang, (['morning', 'afternoon', 'evening'] as Slot[]).map((s) => slotName(lang, s)));
  const hello = (name: string) => (formal
    ? p(`Dear ${name}`, `Namaste ${name} ji`, `नमस्ते ${name} जी`, `வணக்கம் ${name}`)
    : p(`Hi ${name}`, `Hi ${name}`, `नमस्ते ${name}`, `வணக்கம் ${name}`));
  const stop = p('Reply STOP to get no more messages.', 'Messages band karne ke liye STOP likhein.', 'संदेश बंद करने के लिए STOP लिखें।', 'செய்திகளை நிறுத்த STOP என பதிலளிக்கவும்.');

  const t = {
    opening(reason: string, o: OrderFacts, remark: string): string {
      const intro = p(
        `${hello(o.name)}, this is Dellivery, about your ${o.brand} order (${o.item}).`,
        `${hello(o.name)}, main Dellivery se, aapke ${o.brand} order (${o.item}) ke baare mein.`,
        `${hello(o.name)}, मैं Dellivery से, आपके ${o.brand} ऑर्डर (${o.item}) के बारे में।`,
        `${hello(o.name)}, இது Dellivery. உங்கள் ${o.brand} ஆர்டர் (${o.item}) பற்றியது.`);
      return `${intro} ${t.question(reason, o, remark)}\n${stop}`;
    },
    /** What we need to know for each failure reason. */
    question(reason: string, o: OrderFacts, remark = ''): string {
      switch (reason) {
        case 'ADDRESS_ISSUE':
          if (/pincode/i.test(remark)) return p(
            'We could not deliver because the pincode does not match your address. What is the correct pincode? If the address is wrong too, please send the full address.',
            'Pincode aapke address se match nahi kar raha, isliye delivery nahi ho payi. Sahi pincode kya hai? Agar address bhi galat hai to pura address bhejein.',
            'पिनकोड आपके पते से मेल नहीं खा रहा, इसलिए डिलीवरी नहीं हो पाई। सही पिनकोड क्या है? अगर पता भी गलत है तो पूरा पता भेजें।',
            'பின்கோடு உங்கள் முகவரியுடன் பொருந்தவில்லை, அதனால் டெலிவரி செய்ய முடியவில்லை. சரியான பின்கோடு என்ன? முகவரியும் தவறாக இருந்தால் முழு முகவரியை அனுப்புங்கள்.');
          return p(
            'We could not find your address. Please send the house number and street, a landmark, and the pincode.',
            'Humein aapka address nahi mila. Ghar ka number aur gali, ek landmark, aur pincode bhejein.',
            'हमें आपका पता नहीं मिला। कृपया घर का नंबर और गली, एक लैंडमार्क और पिनकोड भेजें।',
            'உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், பின்கோடு ஆகியவற்றை அனுப்புங்கள்.');
        case 'COD_NOT_READY':
          return p(
            `The cash of ₹${o.amount} was not ready at delivery. Would you like to pay online instead, or keep the cash ready and choose a new day?`,
            `Delivery ke time ₹${o.amount} cash ready nahi tha. Kya aap online pay karna chahenge, ya cash ready rakhkar naya din chunenge?`,
            `डिलीवरी के समय ₹${o.amount} नकद तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे, या नकद तैयार रखकर नया दिन चुनेंगे?`,
            `டெலிவரியின் போது ₹${o.amount} பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா, அல்லது பணத்தைத் தயாராக வைத்து புதிய நாளைத் தேர்வு செய்கிறீர்களா?`);
        case 'CUSTOMER_REFUSED':
          return p(
            'The courier told us the parcel was not accepted. Do you still want it, or should we return it?',
            'Courier ne bataya ki parcel nahi liya gaya. Kya aapko yeh abhi bhi chahiye, ya hum ise return kar dein?',
            'कूरियर ने बताया कि पार्सल नहीं लिया गया। क्या आपको यह अब भी चाहिए, या हम इसे वापस भेज दें?',
            'பார்சல் ஏற்கப்படவில்லை என்று கூரியர் கூறினார். உங்களுக்கு இது இன்னும் வேண்டுமா, அல்லது திருப்பி அனுப்பலாமா?');
        case 'FUTURE_DELIVERY_REQUESTED':
          return p(
            `You asked us to come later. Which day and time suits you: ${slots()}?`,
            `Aapne baad mein aane ko kaha tha. Kaunsa din aur time theek rahega: ${slots()}?`,
            `आपने बाद में आने को कहा था। कौन सा दिन और समय ठीक रहेगा: ${slots()}?`,
            `பிறகு வரச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதியாக இருக்கும்: ${slots()}?`);
        default:
          return p(
            `We tried to deliver it but could not reach you. Which day and time should we come: ${slots()}?`,
            `Hum delivery ke liye aaye the par aapse baat nahi ho payi. Kis din aur kis time aayein: ${slots()}?`,
            `हम डिलीवरी के लिए आए थे पर आपसे संपर्क नहीं हो पाया। किस दिन और किस समय आएँ: ${slots()}?`,
            `டெலிவரி செய்ய வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. எந்த நாள், எந்த நேரம் வரலாம்: ${slots()}?`);
      }
    },
    askWhen: () => p(
      `Which day and time should we deliver: ${slots()}?`, `Kis din aur kis time deliver karein: ${slots()}?`,
      `किस दिन और किस समय डिलीवर करें: ${slots()}?`, `எந்த நாள், எந்த நேரம் டெலிவரி செய்யலாம்: ${slots()}?`),
    askSlot: (date: string) => p(
      `${dateName(lang, date)} works. What time: ${slots()}?`, `${dateName(lang, date)} theek hai. Kis time: ${slots()}?`,
      `${dateName(lang, date)} ठीक है। किस समय: ${slots()}?`, `${dateName(lang, date)} சரி. எந்த நேரம்: ${slots()}?`),
    askDay: (slot: Slot, dates: string[]) => p(
      `Which day in the ${slotName(lang, slot)}: ${either(lang, dates.map((d) => dateName(lang, d)))}?`,
      `${slotName(lang, slot)} ko kis din: ${either(lang, dates.map((d) => dateName(lang, d)))}?`,
      `${slotName(lang, slot)} को किस दिन: ${either(lang, dates.map((d) => dateName(lang, d)))}?`,
      `${slotName(lang, slot)} எந்த நாள்: ${either(lang, dates.map((d) => dateName(lang, d)))}?`),
    sunday: () => p('We do not deliver on Sundays.', 'Sunday ko delivery nahi hoti.', 'रविवार को डिलीवरी नहीं होती।', 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.'),
    slotOver: () => p('That time has already passed today.', 'Aaj woh time nikal chuka hai.', 'आज वह समय निकल चुका है।', 'இன்று அந்த நேரம் முடிந்துவிட்டது.'),
    tooFar: (dates: string[]) => p(
      `We can only book up to 3 days ahead. Which of these works: ${either(lang, dates.map((d) => dateName(lang, d)))}?`,
      `Hum sirf agle 3 din tak book kar sakte hain. Inmein se kaunsa theek hai: ${either(lang, dates.map((d) => dateName(lang, d)))}?`,
      `हम केवल अगले 3 दिन तक बुक कर सकते हैं। इनमें से कौन सा ठीक है: ${either(lang, dates.map((d) => dateName(lang, d)))}?`,
      `அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும். இதில் எது வசதி: ${either(lang, dates.map((d) => dateName(lang, d)))}?`),
    badSlot: () => p(
      `We deliver only in the ${slots()}. Which one suits you?`, `Hum sirf ${slots()} mein deliver karte hain. Kaunsa theek rahega?`,
      `हम केवल ${slots()} में डिलीवर करते हैं। कौन सा ठीक रहेगा?`, `${slots()} நேரங்களில் மட்டுமே டெலிவரி செய்கிறோம். எது வசதி?`),
    askAddress: () => p(
      'Please send the correct address: house number and street, a landmark, and the pincode.', 'Sahi address bhejein: ghar ka number aur gali, ek landmark, aur pincode.',
      'सही पता भेजें: घर का नंबर और गली, एक लैंडमार्क और पिनकोड।', 'சரியான முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், பின்கோடு.'),
    askLine1: () => p('What is the house or flat number and the street?', 'Ghar ya flat ka number aur gali kya hai?', 'घर या फ्लैट का नंबर और गली क्या है?', 'வீட்டு எண் மற்றும் தெரு என்ன?'),
    askPincode: () => p('What is the 6-digit pincode?', '6 digit ka pincode kya hai?', '6 अंकों का पिनकोड क्या है?', '6 இலக்க பின்கோடு என்ன?'),
    badPincode: (pin: string) => p(
      `${pin} is not a valid pincode, it needs 6 digits. What is the correct one?`, `${pin} sahi pincode nahi hai, 6 digit chahiye. Sahi pincode kya hai?`,
      `${pin} सही पिनकोड नहीं है, इसमें 6 अंक होने चाहिए। सही पिनकोड क्या है?`, `${pin} சரியான பின்கோடு அல்ல, 6 இலக்கங்கள் தேவை. சரியான பின்கோடு என்ன?`),
    notServiceable: (pin: string) => p(
      `We do not deliver to pincode ${pin}. Please check it, or send another address where we can deliver.`, `Pincode ${pin} par hum deliver nahi karte. Ise check karein, ya koi doosra address bhejein.`,
      `पिनकोड ${pin} पर हम डिलीवर नहीं करते। कृपया इसे जाँचें, या कोई दूसरा पता भेजें।`, `பின்கோடு ${pin} பகுதிக்கு டெலிவரி இல்லை. சரிபார்க்கவும், அல்லது வேறு முகவரியை அனுப்புங்கள்.`),

    /* Read-backs. Nothing is written until the customer says yes to one of these. */
    readReattempt: (date: string, slot: Slot) => p(
      `delivery on ${dateName(lang, date)}, ${slotName(lang, slot)}`, `delivery ${dateName(lang, date)}, ${slotName(lang, slot)} ko`,
      `डिलीवरी ${dateName(lang, date)}, ${slotName(lang, slot)} को`, `டெலிவரி ${dateName(lang, date)}, ${slotName(lang, slot)}`),
    readAddress: (a: Address) => {
      const mark = a.landmark
        ? p(` (landmark: ${a.landmark})`, ` (landmark: ${a.landmark})`, ` (लैंडमार्क: ${a.landmark})`, ` (அடையாளம்: ${a.landmark})`)
        : p('. You can also add a landmark', '. Aap ek landmark bhi bata sakte hain', '। आप एक लैंडमार्क भी बता सकते हैं', '. அருகிலுள்ள அடையாளத்தையும் சேர்க்கலாம்');
      return p(`new address ${addressLine(a)}${mark}`, `naya address ${addressLine(a)}${mark}`, `नया पता ${addressLine(a)}${mark}`, `புதிய முகவரி ${addressLine(a)}${mark}`);
    },
    readPrepaid: (amount: number) => p(
      `switch from cash to online payment of ₹${amount}`, `cash ki jagah ₹${amount} online payment`, `नकद की जगह ₹${amount} का ऑनलाइन भुगतान`, `பணத்திற்குப் பதிலாக ₹${amount} ஆன்லைன் கட்டணம்`),
    confirm: (parts: string[]) => {
      const list = parts.join('; ');
      return p(`Please confirm: ${list}. Is that correct?`, `Confirm karein: ${list}. Kya yeh sahi hai?`, `कृपया पुष्टि करें: ${list}। क्या यह सही है?`, `உறுதிப்படுத்துங்கள்: ${list}. இது சரியா?`);
    },
    confirmRto: (notOrdered: boolean) => {
      const family = notOrdered ? p(
        'Understood. Sometimes a family member places the order. ', 'Samajh gaya. Kabhi kabhi ghar mein kisi aur ne order kiya hota hai. ',
        'समझ गया। कभी-कभी घर में किसी और ने ऑर्डर किया होता है। ', 'புரிந்தது. சில நேரம் வீட்டில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம். ') : '';
      return family + p(
        'Should I cancel the delivery and return the parcel to the brand?', 'Kya main delivery cancel karke parcel brand ko return kar doon?',
        'क्या मैं डिलीवरी रद्द करके पार्सल ब्रांड को वापस भेज दूँ?', 'டெலிவரியை ரத்து செய்து பார்சலை பிராண்டுக்குத் திருப்பி அனுப்பட்டுமா?');
    },
    clarifyRto: () => p(
      'Just to be sure: reply 1 to return the parcel, or 2 to have it delivered.', 'Pakka karne ke liye: return ke liye 1 likhein, delivery ke liye 2.',
      'पक्का करने के लिए: वापस भेजने के लिए 1 लिखें, डिलीवरी के लिए 2।', 'உறுதி செய்ய: திருப்பி அனுப்ப 1, டெலிவரி செய்ய 2 என பதிலளிக்கவும்.'),
    whatToChange: () => p('No problem. What should I change?', 'Koi baat nahi. Kya badalna hai?', 'कोई बात नहीं। क्या बदलना है?', 'பரவாயில்லை. எதை மாற்ற வேண்டும்?'),

    /* Results. Sent only after the TMS accepted the write. */
    doneReattempt: (date: string, slot: Slot) => p(
      `Done. We will come on ${dateName(lang, date)}, ${slotName(lang, slot)}. Please keep your phone on.`, `Ho gaya. Hum ${dateName(lang, date)}, ${slotName(lang, slot)} ko aayenge. Phone chalu rakhein.`,
      `हो गया। हम ${dateName(lang, date)}, ${slotName(lang, slot)} को आएँगे। कृपया फ़ोन चालू रखें।`, `பதிவு செய்யப்பட்டது. ${dateName(lang, date)}, ${slotName(lang, slot)} வருகிறோம். போனை ஆன் செய்து வைத்திருங்கள்.`),
    doneAddress: () => p('Your address is updated.', 'Aapka address update ho gaya hai.', 'आपका पता अपडेट हो गया है।', 'உங்கள் முகவரி புதுப்பிக்கப்பட்டது.'),
    donePrepaid: (link: string | null) => p(
      `You can now pay online${link ? ` here: ${link}` : '. You will receive the payment link shortly.'}`, `Ab aap online pay kar sakte hain${link ? `: ${link}` : '. Payment link jaldi milega.'}`,
      `अब आप ऑनलाइन भुगतान कर सकते हैं${link ? `: ${link}` : '। भुगतान लिंक जल्द मिलेगा।'}`, `இப்போது ஆன்லைனில் செலுத்தலாம்${link ? `: ${link}` : '. கட்டண இணைப்பு விரைவில் வரும்.'}`),
    doneRto: () => p(
      'Done. The delivery is cancelled and the parcel is going back to the brand.', 'Ho gaya. Delivery cancel ho gayi hai aur parcel brand ko wapas ja raha hai.',
      'हो गया। डिलीवरी रद्द हो गई है और पार्सल ब्रांड को वापस जा रहा है।', 'டெலிவரி ரத்து செய்யப்பட்டது. பார்சல் பிராண்டுக்குத் திரும்புகிறது.'),
    saving: () => p(
      'I have noted this. Our system is slow right now, so I will message you once it is confirmed. You do not need to repeat it.', 'Maine note kar liya hai. System abhi slow hai, confirm hote hi message karunga. Dobara batane ki zaroorat nahi.',
      'मैंने नोट कर लिया है। सिस्टम अभी धीमा है, पुष्टि होते ही संदेश भेजूँगा। दोबारा बताने की ज़रूरत नहीं।', 'குறித்துக் கொண்டேன். சிஸ்டம் இப்போது மெதுவாக உள்ளது, உறுதியானதும் செய்தி அனுப்புகிறேன். மீண்டும் சொல்ல வேண்டாம்.'),

    /* Edges. */
    noPromise: () => p(
      'I cannot offer discounts or refunds. I can arrange a new delivery, or return the parcel. Which would you like?', 'Main discount ya refund nahi de sakta. Main dobara delivery karwa sakta hoon, ya parcel return kar sakta hoon. Aap kya chahenge?',
      'मैं छूट या रिफंड नहीं दे सकता। मैं दोबारा डिलीवरी करवा सकता हूँ, या पार्सल वापस भेज सकता हूँ। आप क्या चाहेंगे?', 'தள்ளுபடியோ பணத்தைத் திரும்பவோ என்னால் வழங்க முடியாது. மீண்டும் டெலிவரி செய்யலாம், அல்லது பார்சலைத் திருப்பி அனுப்பலாம். எது வேண்டும்?'),
    offTopic: () => p('I can only help with this delivery.', 'Main sirf is delivery mein madad kar sakta hoon.', 'मैं केवल इस डिलीवरी में मदद कर सकता हूँ।', 'இந்த டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.'),
    abuse: () => p(
      'I am sorry for the trouble. I will leave it here. If you need help with this order, our support team can assist you.', 'Aapko hui pareshani ke liye maafi. Main yahin rukta hoon. Is order mein madad chahiye to hamari support team aapki sahayata karegi.',
      'आपको हुई परेशानी के लिए माफ़ी। मैं यहीं रुकता हूँ। इस ऑर्डर में मदद चाहिए तो हमारी सपोर्ट टीम आपकी सहायता करेगी।', 'உங்களுக்கு ஏற்பட்ட சிரமத்திற்கு மன்னிக்கவும். இத்துடன் நிறுத்திக்கொள்கிறேன். இந்த ஆர்டருக்கு உதவி தேவைப்பட்டால் எங்கள் ஆதரவுக் குழு உதவும்.'),
    optedOut: () => p(
      'You will not receive any more messages from us about this.', 'Ab aapko hamari taraf se koi message nahi aayega.', 'अब आपको हमारी ओर से कोई संदेश नहीं आएगा।', 'இனி எங்களிடமிருந்து உங்களுக்குச் செய்திகள் வராது.'),
    human: () => p(
      'I have asked a colleague to join this chat. They will reply here.', 'Maine apne colleague ko bata diya hai. Woh isi chat mein jawab denge.', 'मैंने अपने सहकर्मी को बता दिया है। वे इसी चैट में जवाब देंगे।', 'எங்கள் குழுவினரிடம் தெரிவித்துள்ளேன். அவர்கள் இந்த சாட்டில் பதிலளிப்பார்கள்.'),
    alreadyPaid: () => p(
      'Thank you for telling me. A colleague will check the payment and reply here.', 'Batane ke liye dhanyavaad. Hamare colleague payment check karke yahin jawab denge.',
      'बताने के लिए धन्यवाद। हमारे सहकर्मी भुगतान जाँचकर यहीं जवाब देंगे।', 'தெரிவித்ததற்கு நன்றி. எங்கள் குழுவினர் கட்டணத்தைச் சரிபார்த்து இங்கே பதிலளிப்பார்கள்.'),
    orderInfo: (o: OrderFacts) => p(
      `This is about your ${o.brand} order: ${o.item}, ₹${o.amount}. The delivery attempt did not succeed.`, `Yeh aapke ${o.brand} order ke baare mein hai: ${o.item}, ₹${o.amount}. Delivery nahi ho payi thi.`,
      `यह आपके ${o.brand} ऑर्डर के बारे में है: ${o.item}, ₹${o.amount}। डिलीवरी नहीं हो पाई थी।`, `இது உங்கள் ${o.brand} ஆர்டர் பற்றியது: ${o.item}, ₹${o.amount}. டெலிவரி செய்ய முடியவில்லை.`),
    notClear: () => p('Sorry, I did not understand that.', 'Maaf kijiye, main samajh nahi paya.', 'माफ़ कीजिए, मैं समझ नहीं पाया।', 'மன்னிக்கவும், எனக்குப் புரியவில்லை.'),
    welcome: () => p('You are welcome.', 'Dhanyavaad.', 'धन्यवाद।', 'நன்றி.'),
    alreadyBooked: (date: string, slot: Slot) => p(
      `Your delivery is booked for ${dateName(lang, date)}, ${slotName(lang, slot)}.`, `Aapki delivery ${dateName(lang, date)}, ${slotName(lang, slot)} ke liye book hai.`,
      `आपकी डिलीवरी ${dateName(lang, date)}, ${slotName(lang, slot)} के लिए बुक है।`, `உங்கள் டெலிவரி ${dateName(lang, date)}, ${slotName(lang, slot)} பதிவாகியுள்ளது.`),
    changeToOps: () => p(
      'This is already in our system, so I cannot change it here. I have passed your request to a colleague, who will reply in this chat.', 'Yeh pehle se system mein hai, isliye main ise badal nahi sakta. Aapki request colleague ko de di hai, woh isi chat mein jawab denge.',
      'यह पहले से सिस्टम में है, इसलिए मैं इसे बदल नहीं सकता। आपका अनुरोध सहकर्मी को दे दिया है, वे इसी चैट में जवाब देंगे।', 'இது ஏற்கனவே பதிவாகிவிட்டது, என்னால் மாற்ற முடியாது. உங்கள் கோரிக்கையை எங்கள் குழுவினரிடம் தெரிவித்துள்ளேன், அவர்கள் இந்த சாட்டில் பதிலளிப்பார்கள்.'),
    notAllowed: () => p(
      'I cannot do that for this order. A colleague will reply here.', 'Is order ke liye main yeh nahi kar sakta. Colleague yahin jawab denge.', 'इस ऑर्डर के लिए मैं यह नहीं कर सकता। सहकर्मी यहीं जवाब देंगे।', 'இந்த ஆர்டருக்கு என்னால் அதைச் செய்ய முடியாது. எங்கள் குழுவினர் இங்கே பதிலளிப்பார்கள்.'),
    reminder: () => `${p('A quick reminder about your delivery.', 'Aapki delivery ke baare mein ek reminder.', 'आपकी डिलीवरी के बारे में एक रिमाइंडर।', 'உங்கள் டெலிவரி பற்றிய நினைவூட்டல்.')}`,
    stop,
  };
  return t;
}
export type Say = ReturnType<typeof say>;
