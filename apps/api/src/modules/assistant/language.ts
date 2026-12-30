/**
 * Language support for the fixed messages the assistant sends itself (notice, hand-over,
 * emergency, confirmations). Free-form replies come from the AI model, which answers in the
 * patient's own language. Indian patients mostly write English, Hindi in Devanagari, or Hindi
 * in Latin letters ("Hinglish"), so those three are covered here.
 */

export type Lang = 'en' | 'hi' | 'hinglish';

const DEVANAGARI = /[ऀ-ॿ]/;

/** Common Hindi words written in Latin letters. Two or more (or one strong one) means Hinglish. */
const HINGLISH_WORDS = new Set([
  'hai', 'hain', 'kya', 'kab', 'kitna', 'kitne', 'kitni', 'mujhe', 'muje', 'mera', 'meri', 'mere', 'hum', 'humko', 'aap', 'aapka', 'aapke', 'karna', 'karni', 'karo',
  'karein', 'kariye', 'kar', 'chahiye', 'chaiye', 'nahi', 'nahin', 'nai', 'haan', 'han', 'ji', 'kal', 'aaj', 'parso', 'subah', 'shaam', 'sham', 'raat', 'dopahar',
  'baje', 'kaise', 'kahan', 'kaha', 'kyun', 'kyu', 'wala', 'wali', 'dikhana', 'dikhane', 'milna', 'milega', 'milegi', 'sakta', 'sakti', 'sakte', 'hoga', 'hogi',
  'bhai', 'bata', 'batao', 'bataye', 'bataiye', 'thik', 'theek', 'acha', 'accha', 'achha', 'bhi', 'abhi', 'baat', 'beta', 'beti', 'bacche', 'bachche', 'bachcha',
  'mummy', 'papa', 'dard', 'bukhar', 'khansi', 'aana', 'aaunga', 'aaungi', 'paunga', 'paungi', 'paayenge', 'band', 'khula', 'khulta', 'kripya', 'dhanyavad',
  'shukriya', 'namaste', 'namaskar', 'doctor sahab', 'sahab', 'madam', 'koi', 'kuch', 'liye', 'ke', 'ka', 'ki', 'ko', 'se', 'mein', 'me', 'par', 'aur', 'ya',
]);
const STRONG_HINGLISH = /\b(chahiye|chaiye|kitne baje|kab tak|kab se|nahi|nahin|mujhe|karna hai|karni hai|hai kya|kya hai|dikhana|batao|bataiye|kripya|kal|aaj)\b/;

/** Which of our three languages the patient's message is in. */
export function detectLang(text: string): Lang {
  if (DEVANAGARI.test(text)) return 'hi';
  const t = text.toLowerCase();
  const words = t.match(/[a-z]+/g) ?? [];
  const hits = words.filter((w) => HINGLISH_WORDS.has(w)).length;
  // Short English words overlap ("me", "ko"), so ask for a clear signal.
  if (STRONG_HINGLISH.test(t) && hits >= 1) return 'hinglish';
  if (hits >= 3 || (words.length > 0 && hits / words.length >= 0.4 && hits >= 2)) return 'hinglish';
  return 'en';
}

const TAP = /^\[button: [^\]]+\]\s*/;

/** What the patient typed or said, without button taps: those labels are the clinic's words, not the patient's. */
export const typedTexts = (patientTexts: string[]) => patientTexts.filter((t) => !TAP.test(t));

/**
 * The language of the most recent patient messages (newest first) that give a clear signal. Taps never change
 * it: an option such as "Today 11:15 AM" is English whatever the patient speaks.
 */
export function langOf(recentPatientTexts: string[]): Lang {
  const typed = typedTexts(recentPatientTexts);
  // Nothing typed at all: a Hindi or Hinglish button still says which language the patient was offered.
  if (!typed.length) return recentPatientTexts.map((t) => detectLang(t.replace(TAP, ''))).find((l) => l !== 'en') ?? 'en';
  for (const t of typed.slice(0, 4)) {
    const clean = t.replace(/^\[Voice message\]\s*/, '').trim();
    if (!clean || /^\[(Photo|Document|Video|Sticker|Location)/.test(clean)) continue;
    const l = detectLang(clean);
    if (l !== 'en') return l;
    if (clean.split(/\s+/).length >= 3) return 'en'; // a real English sentence
  }
  return 'en';
}

type Messages = {
  notice: (opening: string) => string;
  opening: (assistant: string, clinic: string) => string;
  handoff: string;
  emergency: (n: string) => string;
  medical: string;
  confirmPrompt: (summary: string, verb: 'book' | 'move' | 'cancel') => string;
  confirmBtn: string;
  changeBtn: string;
  optedOut: string;
  optedIn: string;
  voiceUnsupported: string;
  mediaReceived: string;
  expired: string;
  notActive: string;
  bookBtn: string;
  mineBtn: string;
};

export const MESSAGES: Record<Lang, Messages> = {
  en: {
    opening: (assistant, clinic) => `Hello! You’re chatting with ${assistant}, the automated WhatsApp assistant for ${clinic}.`,
    notice: (opening) =>
      `${opening}\n\nI can help with appointments and questions about the clinic. I can’t give medical advice. Reply *STAFF* at any time to talk to a person, or *STOP* to stop appointment reminders.`,
    handoff: 'I’ve passed this to our clinic team. Someone will reply here as soon as possible during clinic hours.',
    emergency: (n) => `This sounds like it could be an emergency. Please call ${n} or go to the nearest emergency department right away. I have alerted our clinic team.`,
    medical: 'I’m the clinic’s assistant, so I can’t give medical advice. A doctor can help you with this. Would you like to book an appointment?',
    confirmPrompt: (summary, verb) => `${summary}\n\nTap *Confirm* to ${verb === 'book' ? 'book it' : verb === 'move' ? 'move it' : 'cancel it'}.`,
    confirmBtn: 'Confirm',
    changeBtn: 'Change',
    optedOut: 'You will no longer receive appointment reminders from us on WhatsApp. Reply START to receive them again. You can still message us at any time.',
    optedIn: 'Thank you. You will receive appointment reminders from us on WhatsApp again.',
    voiceUnsupported: 'Sorry, I can’t listen to voice messages. Please type your message here. I’ve also let our clinic team know.',
    mediaReceived: 'Thank you, I’ve received your file and passed it to our clinic team. They will look at it and reply here.',
    expired: 'That request expired. Let’s start again.',
    notActive: 'That request is no longer active. What would you like to do?',
    bookBtn: 'Book appointment',
    mineBtn: 'My appointments',
  },
  hi: {
    opening: (assistant, clinic) => `नमस्ते! आप ${clinic} के स्वचालित WhatsApp सहायक ${assistant} से बात कर रहे हैं।`,
    notice: (opening) =>
      `${opening}\n\nमैं अपॉइंटमेंट और क्लिनिक से जुड़े सवालों में मदद कर सकता हूँ। मैं चिकित्सा सलाह नहीं दे सकता। किसी व्यक्ति से बात करने के लिए कभी भी *STAFF* लिखें, या रिमाइंडर बंद करने के लिए *STOP* लिखें।`,
    handoff: 'मैंने यह बात हमारी क्लिनिक टीम तक पहुँचा दी है। क्लिनिक के समय में जल्द ही कोई यहाँ जवाब देगा।',
    emergency: (n) => `यह आपातकाल हो सकता है। कृपया तुरंत ${n} पर कॉल करें या नज़दीकी इमरजेंसी विभाग जाएँ। मैंने हमारी क्लिनिक टीम को सूचित कर दिया है।`,
    medical: 'मैं क्लिनिक का सहायक हूँ, इसलिए चिकित्सा सलाह नहीं दे सकता। डॉक्टर इसमें आपकी मदद कर सकते हैं। क्या आप अपॉइंटमेंट बुक करना चाहेंगे?',
    confirmPrompt: (summary, verb) => `${summary}\n\n${verb === 'book' ? 'बुक करने' : verb === 'move' ? 'समय बदलने' : 'रद्द करने'} के लिए *पक्का करें* दबाएँ।`,
    confirmBtn: 'पक्का करें',
    changeBtn: 'बदलें',
    optedOut: 'अब आपको WhatsApp पर अपॉइंटमेंट रिमाइंडर नहीं भेजे जाएँगे। दोबारा पाने के लिए START लिखें। आप हमें कभी भी संदेश भेज सकते हैं।',
    optedIn: 'धन्यवाद। आपको WhatsApp पर अपॉइंटमेंट रिमाइंडर फिर से मिलेंगे।',
    voiceUnsupported: 'माफ़ कीजिए, मैं वॉइस मैसेज नहीं सुन सकता। कृपया अपना संदेश लिखकर भेजें। मैंने क्लिनिक टीम को भी बता दिया है।',
    mediaReceived: 'धन्यवाद, आपकी फ़ाइल मिल गई है और क्लिनिक टीम को भेज दी गई है। वे देखकर यहाँ जवाब देंगे।',
    expired: 'यह अनुरोध समाप्त हो गया। चलिए फिर से शुरू करते हैं।',
    notActive: 'यह अनुरोध अब सक्रिय नहीं है। आप क्या करना चाहेंगे?',
    bookBtn: 'अपॉइंटमेंट बुक करें',
    mineBtn: 'मेरे अपॉइंटमेंट',
  },
  hinglish: {
    opening: (assistant, clinic) => `Namaste! Aap ${clinic} ke automated WhatsApp assistant ${assistant} se baat kar rahe hain.`,
    notice: (opening) =>
      `${opening}\n\nMain appointment aur clinic ke sawalon mein madad kar sakta hoon. Main medical salah nahi de sakta. Kisi insaan se baat karne ke liye kabhi bhi *STAFF* likhein, ya reminders band karne ke liye *STOP* likhein.`,
    handoff: 'Maine yeh baat hamari clinic team tak pahuncha di hai. Clinic ke samay mein jaldi hi koi yahan jawab dega.',
    emergency: (n) => `Yeh emergency ho sakti hai. Kripya turant ${n} par call karein ya nazdeeki emergency department jaayein. Maine clinic team ko bata diya hai.`,
    medical: 'Main clinic ka assistant hoon, isliye medical salah nahi de sakta. Doctor isme aapki madad kar sakte hain. Kya aap appointment book karna chahenge?',
    confirmPrompt: (summary, verb) => `${summary}\n\n${verb === 'book' ? 'Book karne' : verb === 'move' ? 'Time badalne' : 'Cancel karne'} ke liye *Confirm* dabayein.`,
    confirmBtn: 'Confirm',
    changeBtn: 'Badlein',
    optedOut: 'Ab aapko WhatsApp par appointment reminders nahi bheje jayenge. Dobara paane ke liye START likhein. Aap hume kabhi bhi message kar sakte hain.',
    optedIn: 'Dhanyavaad. Aapko WhatsApp par appointment reminders phir se milenge.',
    voiceUnsupported: 'Maaf kijiye, main voice message nahi sun sakta. Kripya apna message likh kar bhejein. Maine clinic team ko bhi bata diya hai.',
    mediaReceived: 'Dhanyavaad, aapki file mil gayi hai aur clinic team ko bhej di gayi hai. Woh dekh kar yahan jawab denge.',
    expired: 'Yeh request expire ho gayi. Chaliye phir se shuru karte hain.',
    notActive: 'Yeh request ab active nahi hai. Aap kya karna chahenge?',
    bookBtn: 'Appointment book karein',
    mineBtn: 'Mere appointments',
  },
};

export const msg = (lang: Lang) => MESSAGES[lang];

// ── Keywords handled in code, whatever the AI model does ──

const normalise = (t: string) =>
  t
    .trim()
    .toLowerCase()
    .replace(/[.!?,।*"'’]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Words that confirm a proposed booking change (only when the last message asked for confirmation). */
const YES = new Set([
  'yes', 'yes please', 'yeah', 'yep', 'yup', 'y', 'ok', 'okay', 'ok done', 'confirm', 'confirmed', 'sure', 'done', 'correct', 'go ahead', 'please confirm', 'book it',
  'haan', 'haa', 'han', 'ha', 'haan ji', 'ha ji', 'han ji', 'ji', 'ji haan', 'ji han', 'theek hai', 'thik hai', 'thik h', 'theek h', 'ok ji', 'kar do', 'kardo',
  'confirm karo', 'confirm kar do', 'book karo', 'book kar do', 'pakka', 'bilkul',
  'हाँ', 'हां', 'हा', 'जी', 'जी हाँ', 'जी हां', 'ठीक है', 'हाँ जी', 'हां जी', 'पक्का', 'बिल्कुल', 'कर दो', 'कन्फर्म',
]);

export function isYes(text: string): boolean {
  return YES.has(normalise(text));
}

/** The patient asks for a person. Exact keywords plus clear phrases, in English and Hindi. */
const STAFF_EXACT = new Set(['staff', 'human', 'agent', 'receptionist', 'person', 'operator', 'स्टाफ', 'स्टाफ़', 'insaan', 'insan']);
const STAFF_PHRASE = [
  /\b(talk|speak|chat) (to|with) (a |an |the )?(human|person|real person|staff|someone|somebody|receptionist|manager|doctor'?s? (staff|assistant))\b/,
  /\b(connect|transfer) me (to|with)\b/,
  /\b(want|need) (a |an |to talk to a )?(human|real person|staff member)\b/,
  /\bcall me( back)?\b/,
  /\b(staff|insaan|kisi|receptionist) se baat\b/,
  /\bbaat (karni|karna|karwao|karwa do) (hai )?(staff|insaan|kisi)/,
  /(स्टाफ|किसी व्यक्ति|किसी इंसान|रिसेप्शन) से बात/,
];

export function isStaffRequest(text: string): boolean {
  const t = normalise(text);
  if (STAFF_EXACT.has(t)) return true;
  return STAFF_PHRASE.some((r) => r.test(t));
}

/** Reminder opt-out / opt-in words (exact message, any case). */
export const OPT_OUT_WORDS = new Set(['stop', 'unsubscribe', 'stop all', 'opt out', 'optout', 'band karo', 'reminder band karo', 'बंद करो', 'बंद', 'रोकें']);
export const OPT_IN_WORDS = new Set(['start', 'subscribe', 'unstop', 'shuru karo', 'चालू करो', 'शुरू करो']);

export function optWord(text: string): 'out' | 'in' | null {
  const t = normalise(text);
  return OPT_OUT_WORDS.has(t) ? 'out' : OPT_IN_WORDS.has(t) ? 'in' : null;
}
