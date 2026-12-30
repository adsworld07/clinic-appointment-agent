import { randomUUID } from 'node:crypto';
import { looksLikeMedicalQuestion } from '../safety.js';
import { langOf, type Lang } from '../language.js';
import type { ChatItem, LlmProvider, LlmRequest, LlmResult, ToolCall } from './types.js';

/**
 * The built-in assistant: no AI model, no per-message cost. It follows fixed rules and uses
 * the same tools, confirmation step and safety checks as the AI models, driving the conversation
 * with tappable menus. Good for launch, demos and tests; switch to Gemini/OpenAI for free-text
 * understanding.
 */

const has = (t: string, words: RegExp) => words.test(t);
// English, Hinglish (Hindi in Latin letters) and Hindi (Devanagari) keywords.
const BOOK = /\b(book|booking|appointment|appoint|apointment|consult|consultation|see (a|the) doctor|visit|slot|available|dikhana|dikhane|milna hai|doctor se milna)\b|अपॉइंटमेंट|बुक|दिखाना|मिलना है/;
const MINE = /\b(my appointments?|when is my|upcoming|do i have|mera appointment|meri appointment|appointment kab hai)\b|मेरा अपॉइंटमेंट/;
const CANCEL = /\b(cancel|call off|can'?t come|cannot come|nahi aa (paunga|paungi|payenge|sakta|sakti)|radd)\b|रद्द|कैंसल|नहीं आ (पाऊंगा|पाऊंगी|सकता|सकती)/;
const RESCHEDULE = /\b(reschedule|change (my|the) (appointment|time|date)|move my|another time|postpone|prepone|time badal|date badal|time change|date change)\b|समय बदल|तारीख बदल/;
const HUMAN = /\b(human|person|staff|receptionist|talk to (someone|somebody)|call me|speak to|complain|complaint|manager|shikayat)\b|शिकायत/;
const INFO = /\b(time|timing|timings|hours|open|close|closed|address|where|location|direction|reach|fee|fees|cost|charge|price|parking|insurance|contact|phone|email|services?|holiday|sunday|lab|test|upi|payment|pay|card|cash|report|reports|kitne baje|kab khulta|kab band|kahan|kitna|kitni fees|pata)\b|समय|पता|फीस|कितने बजे|कहाँ/;
/** Booking for someone else: the built-in engine can't ask who the visit is for, so staff take these. */
const FAMILY =
  /\b(for my|my)\s+(son|daughter|child|children|kid|kids|baby|mother|mom|mum|father|dad|wife|husband|parents?|grand(mother|father|ma|pa)|brother|sister|in-law)\b|\b(bete|beti|bachche|bachchi|bacche|maa|mummy|papa|pita ?ji|mata ?ji|patni|pati|dadi|dada|nani|nana)\s+(ke|ki|ka)\s+liye\b|(बेटे|बेटी|बच्चे|बच्ची|माँ|मां|पिता|पिताजी|पत्नी|पति|दादी|दादा|नानी|नाना)\s+(के|की|का)\s+लिए/;
/** "my name is Kavita Rao" / "mera naam Kavita hai" → the writer's own name. */
const OWN_NAME = /\b(?:my name is|mera naam|my name'?s)\s+([a-z][a-z.' ]{1,40}?)(?:\s+(?:hai|h|and|aur)\b|[,.!?\n]|$)/i;
const GREETING = /^(hi+|hello|hey|hii+|good (morning|afternoon|evening)|namaste|namaskar|hola|ram ram|jai shree krishna)\b|^(नमस्ते|नमस्कार|हेलो)/;

const T: Record<Lang, Record<string, string>> = {
  en: {
    hello: 'Hello! I’m the clinic’s assistant. How can I help you today?',
    which: 'Which doctor would you like to see?',
    times: 'Here are the next free times with {d}. Which suits you?',
    none: 'You have no upcoming appointments with us.',
    medical: 'I’m the clinic’s assistant, so I can’t give medical advice. A doctor can help you with this. Would you like to book an appointment?',
    fallback: 'I can help you book, change or cancel an appointment, or answer questions about the clinic. What would you like to do?',
    book: 'Book appointment', mine: 'My appointments', info: 'Clinic info', staff: 'Talk to staff',
  },
  hi: {
    hello: 'नमस्ते! मैं क्लिनिक का सहायक हूँ। आज मैं आपकी क्या मदद कर सकता हूँ?',
    which: 'आप किस डॉक्टर को दिखाना चाहेंगे?',
    times: '{d} के साथ अगले खाली समय ये हैं। कौन-सा समय ठीक रहेगा?',
    none: 'आपका कोई आने वाला अपॉइंटमेंट नहीं है।',
    medical: 'मैं क्लिनिक का सहायक हूँ, इसलिए चिकित्सा सलाह नहीं दे सकता। डॉक्टर इसमें आपकी मदद कर सकते हैं। क्या आप अपॉइंटमेंट बुक करना चाहेंगे?',
    fallback: 'मैं अपॉइंटमेंट बुक करने, बदलने या रद्द करने, और क्लिनिक से जुड़े सवालों में मदद कर सकता हूँ। आप क्या करना चाहेंगे?',
    book: 'अपॉइंटमेंट बुक करें', mine: 'मेरे अपॉइंटमेंट', info: 'क्लिनिक जानकारी', staff: 'स्टाफ से बात',
  },
  hinglish: {
    hello: 'Namaste! Main clinic ka assistant hoon. Aaj main aapki kya madad kar sakta hoon?',
    which: 'Aap kis doctor ko dikhana chahenge?',
    times: '{d} ke saath agle khaali time yeh hain. Kaun sa time theek rahega?',
    none: 'Aapka koi upcoming appointment nahi hai.',
    medical: 'Main clinic ka assistant hoon, isliye medical salah nahi de sakta. Doctor isme aapki madad kar sakte hain. Kya aap appointment book karna chahenge?',
    fallback: 'Main appointment book, change ya cancel karne mein, aur clinic ke sawalon mein madad kar sakta hoon. Aap kya karna chahenge?',
    book: 'Appointment book', mine: 'Mere appointments', info: 'Clinic info', staff: 'Staff se baat',
  },
};

interface DoctorInfo {
  doctor_id: string;
  name: string;
  specialisations: string[];
  fee: string;
}
interface SlotsInfo {
  doctor_id: string;
  doctor: string;
  slots: { id: string; starts_at: string; label: string }[];
  error?: string;
}
interface Mine {
  appointments: { appointment_id: string; doctor_id: string; doctor: string; label: string; status: string }[];
}
interface Clinic {
  name: string;
  phone: string | null;
  address: string | null;
  opening_hours: string[];
  closures: string[];
}
interface Kb {
  results: { title: string; content: string }[];
}


export class RulesProvider implements LlmProvider {
  readonly name = 'rules';
  readonly paid = false;

  complete(req: LlmRequest): Promise<LlmResult> {
    return Promise.resolve(this.decide(req.items));
  }

  private decide(items: ChatItem[]): LlmResult {
    const lastUser = items.map((x, i) => ({ x, i })).filter((e) => e.x.role === 'user').at(-1);
    const raw = lastUser?.x.role === 'user' ? lastUser.x.text : '';
    const button = /^\[button: ([^\]]+)\]/.exec(raw)?.[1] ?? '';
    const text = raw.replace(/^\[button: [^\]]+\]\s*/, '').toLowerCase();
    const lang = langOf(items.filter((i) => i.role === 'user').map((i) => (i.role === 'user' ? i.text : '')).reverse());
    const tr = T[lang];
    const MENU = [
      { id: 'menu:book', title: tr.book! },
      { id: 'menu:mine', title: tr.mine! },
      { id: 'menu:info', title: tr.info! },
    ];
    const STAFF_CHOICE = { id: 'menu:human', title: tr.staff! };
    const results = new Map<string, unknown>();
    for (const it of items.slice((lastUser?.i ?? -1) + 1)) if (it.role === 'tool') results.set(it.name, it.result);
    const done = (n: string) => results.has(n);
    const got = <T>(n: string) => results.get(n) as T;

    const call = (name: string, args: Record<string, unknown> = {}): LlmResult => ({ toolCalls: [{ id: randomUUID(), name, args } satisfies ToolCall], usage: { input: 0, output: 0 }, model: 'rules' });
    const say = (t: string): LlmResult => ({ text: t, toolCalls: [], usage: { input: 0, output: 0 }, model: 'rules' });
    const offer = (t: string, choices: { id: string; title: string; description?: string }[]) => call('offer_choices', { text: t, choices });

    const offerSlots = (s: SlotsInfo, idPrefix: (iso: string) => string, intro: string) => {
      if (s.error) return say(s.error);
      if (!s.slots.length) return offer(`Sorry, ${s.doctor} has no free times in the coming days. Would you like a staff member to help?`, [{ id: 'menu:human', title: 'Talk to staff' }, { id: 'menu:book', title: 'Another doctor' }]);
      return offer(intro, [...s.slots.slice(0, 9).map((x) => ({ id: idPrefix(x.starts_at), title: x.label.slice(0, 24) })), { id: 'menu:human', title: 'None of these suit me' }]);
    };

    // ── Button replies ──
    if (button.startsWith('slot:')) {
      // "slot:<doctor uuid>:<ISO time>"
      const doctorId = button.slice(5, 41);
      const iso = button.slice(42);
      if (!done('book_appointment')) return call('book_appointment', { doctor_id: doctorId, starts_at: iso });
      return say((got<{ error?: string }>('book_appointment')?.error ?? 'Sorry, something went wrong.') + ' Tap “Book appointment” to see the current free times.');
    }
    if (button.startsWith('doctor:') || (button === 'menu:book' && done('list_doctors') && got<{ doctors: DoctorInfo[] }>('list_doctors').doctors.length === 1)) {
      const id = button.startsWith('doctor:') ? button.slice(7) : got<{ doctors: DoctorInfo[] }>('list_doctors').doctors[0]!.doctor_id;
      if (!done('find_available_slots')) return call('find_available_slots', { doctor_id: id });
      const s = got<SlotsInfo>('find_available_slots');
      return offerSlots(s, (iso) => `slot:${s.doctor_id}:${iso}`, tr.times!.replace('{d}', s.doctor));
    }
    if (button.startsWith('newtime:')) {
      const rest = button.slice(8);
      const apptId = rest.slice(0, 36);
      const iso = rest.slice(37);
      if (!done('reschedule_appointment')) return call('reschedule_appointment', { appointment_id: apptId, new_starts_at: iso });
      return say(got<{ error?: string }>('reschedule_appointment')?.error ?? 'Sorry, that did not work.');
    }
    if (button.startsWith('cancel:')) {
      if (!done('cancel_appointment')) return call('cancel_appointment', { appointment_id: button.slice(7) });
      return say(got<{ error?: string }>('cancel_appointment')?.error ?? 'Sorry, that did not work.');
    }
    if (button.startsWith('resched:')) return this.rescheduleFlow(button.slice(8), done, got, call, say, offerSlots);
    if (button === 'menu:human') return call('escalate_to_staff', { reason: 'Patient asked to talk to staff' });

    // ── Typed messages ──
    if (button === 'menu:human' || has(text, HUMAN)) return call('escalate_to_staff', { reason: 'Patient asked to talk to staff' });
    if (!button && has(text, FAMILY)) return call('escalate_to_staff', { reason: 'Patient wants an appointment for a family member (the built-in assistant books only for the person writing)' });
    const own = !button ? OWN_NAME.exec(raw)?.[1]?.trim() : undefined;
    if (own && own.split(/\s+/).length <= 4 && !done('save_patient_name')) {
      return call('save_patient_name', { name: own.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) });
    }
    if (button === 'menu:mine' || (has(text, MINE) && !has(text, CANCEL) && !has(text, RESCHEDULE))) {
      if (!done('get_my_appointments')) return call('get_my_appointments');
      const m = got<Mine>('get_my_appointments').appointments;
      if (!m.length) return offer(tr.none!, [MENU[0]!]);
      return offer(
        `Your upcoming appointment${m.length > 1 ? 's' : ''}:\n${m.map((a) => `• ${a.label} with ${a.doctor} (${a.status})`).join('\n')}`,
        [{ id: `resched:${m[0]!.appointment_id}`, title: 'Reschedule' }, { id: `cancel:${m[0]!.appointment_id}`, title: 'Cancel' }],
      );
    }
    if (has(text, CANCEL)) {
      if (!done('get_my_appointments')) return call('get_my_appointments');
      const m = got<Mine>('get_my_appointments').appointments;
      if (!m.length) return say('You have no upcoming appointments to cancel.');
      if (m.length === 1) return call('cancel_appointment', { appointment_id: m[0]!.appointment_id });
      return offer('Which appointment would you like to cancel?', m.map((a) => ({ id: `cancel:${a.appointment_id}`, title: a.label.slice(0, 24), description: a.doctor })));
    }
    if (has(text, RESCHEDULE)) {
      if (!done('get_my_appointments')) return call('get_my_appointments');
      const m = got<Mine>('get_my_appointments').appointments;
      if (!m.length) return offer('You have no upcoming appointments to change. Would you like to book one?', [MENU[0]!]);
      if (m.length > 1) return offer('Which appointment would you like to move?', m.map((a) => ({ id: `resched:${a.appointment_id}`, title: a.label.slice(0, 24), description: a.doctor })));
      return this.rescheduleFlow(m[0]!.appointment_id, done, got, call, say, offerSlots);
    }
    if (looksLikeMedicalQuestion(text) && !has(text, BOOK)) {
      return offer(tr.medical!, [MENU[0]!, STAFF_CHOICE]);
    }
    if (button === 'menu:book' || has(text, BOOK)) {
      if (!done('list_doctors')) return call('list_doctors');
      const docs = got<{ doctors: DoctorInfo[] }>('list_doctors').doctors;
      if (!docs.length) return call('escalate_to_staff', { reason: 'Patient wants to book but no doctors are accepting online bookings' });
      if (docs.length === 1) {
        if (!done('find_available_slots')) return call('find_available_slots', { doctor_id: docs[0]!.doctor_id });
        const s = got<SlotsInfo>('find_available_slots');
        return offerSlots(s, (iso) => `slot:${s.doctor_id}:${iso}`, tr.times!.replace('{d}', s.doctor));
      }
      return offer(tr.which!, docs.slice(0, 10).map((d) => ({ id: `doctor:${d.doctor_id}`, title: d.name.slice(0, 24), description: `${d.specialisations.join(', ')} · ${d.fee}`.slice(0, 72) })));
    }
    if (button === 'menu:info' || has(text, INFO)) {
      if (button !== 'menu:info' && !done('search_knowledge_base')) return call('search_knowledge_base', { query: text });
      const kb = got<Kb | undefined>('search_knowledge_base');
      if (kb?.results.length) return say(kb.results[0]!.content.slice(0, 900));
      if (!done('get_clinic_info')) return call('get_clinic_info');
      const c = got<Clinic>('get_clinic_info');
      const parts = [`*${c.name}*`, c.address ? `Address: ${c.address}` : null, c.phone ? `Phone: ${c.phone}` : null, `Opening hours:\n${c.opening_hours.join('\n')}`, c.closures.length ? `Upcoming closures: ${c.closures.join('; ')}` : null];
      const notice = (c as Clinic & { notice_today?: string | null }).notice_today;
      return offer([...parts, notice ? `Today: ${notice}` : null].filter(Boolean).join('\n'), [MENU[0]!, STAFF_CHOICE]);
    }
    if (has(text, GREETING) || button.startsWith('menu')) {
      return offer(tr.hello!, MENU);
    }
    // Anything else: try the clinic's own information, then offer the menu.
    if (!done('search_knowledge_base')) return call('search_knowledge_base', { query: text });
    const kb = got<Kb>('search_knowledge_base');
    if (kb.results.length) return say(kb.results[0]!.content.slice(0, 900));
    return offer(tr.fallback!, [...MENU.slice(0, 2), STAFF_CHOICE]);
  }

  private rescheduleFlow(
    apptId: string,
    done: (n: string) => boolean,
    got: <T>(n: string) => T,
    call: (name: string, args?: Record<string, unknown>) => LlmResult,
    say: (t: string) => LlmResult,
    offerSlots: (s: SlotsInfo, id: (iso: string) => string, intro: string) => LlmResult,
  ): LlmResult {
    if (!done('get_my_appointments')) return call('get_my_appointments');
    const appt = got<Mine>('get_my_appointments').appointments.find((a) => a.appointment_id === apptId);
    if (!appt) return say('I couldn’t find that appointment. It may already have been changed.');
    if (!done('find_available_slots')) return call('find_available_slots', { doctor_id: appt.doctor_id });
    return offerSlots(got<SlotsInfo>('find_available_slots'), (iso) => `newtime:${apptId}:${iso}`, `Your appointment is on ${appt.label}. Which new time would you like?`);
  }
}
