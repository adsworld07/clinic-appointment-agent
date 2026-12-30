import { MESSAGES } from './language.js';

/**
 * Safety rules that apply no matter which AI model is used. They run in code, before and after
 * the model, so a model mistake or a manipulative message cannot bypass them.
 *
 * The emergency list is deliberately limited to clear statements that something serious is
 * happening now. Questions about the clinic ("do you handle emergencies?") are left to the
 * assistant, which can still escalate.
 */

const EMERGENCY = [
  // English
  /chest pain/,
  /heart attack/,
  /(can'?t|cannot|unable to|difficulty|trouble|hard to) breath/,
  /not breathing/,
  /\bunconscious\b/,
  /\bfainted\b|passed out/,
  /\b(seizure|convulsion)s?\b|\bfits?\b.*\b(now|again)\b/,
  /\b(having|had) a stroke\b|\bstroke (symptoms|now)\b|face (is )?drooping/,
  /(severe|heavy|lot of|won'?t stop|not stopping) bleeding|bleeding (heavily|a lot|won'?t stop|not stopping)/,
  /\bsuicid|kill (myself|me)\b|end my life|want to die|self[- ]harm/,
  /\boverdose|swallowed poison|\bpoison(ed|ing)\b|drank (poison|phenyl|acid)/,
  /\bsnake ?bite\b|bitten by a snake/,
  /\baccident\b.*(hurt|injur|bleed)|serious(ly)? injur/,
  /\banaphyla|throat (is )?(closing|swelling)/,
  /\b(it'?s|this is) an emergency\b|\bmedical emergency\b(?!.*\?)/,
  // Hinglish (Hindi in Latin letters)
  /(seene|sine|chhati|chati|chaati) (mein|me|main) (dard|pain)/,
  /saans (nahi|nahin|lene mein|lene me|nai) (aa|le|takleef|dikkat|problem)|saans ruk/,
  /behosh|hosh (nahi|nahin|nai)/,
  /(khoon|blood) (ruk nahi|band nahi|bahut (beh|nikal))/,
  /(zeher|jahar|zahar) (kha|pee|pi)/,
  /(marna chahta|marna chahti|jaan de)/,
  /\bdaura (pada|aa)/,
  /saanp (ne )?kaat/,
  /emergency (hai|he|h)\b/,
  // Hindi (Devanagari)
  /(सीने|छाती) (में|मे) (दर्द|दरद)/,
  /सांस (नहीं|लेने में)|साँस (नहीं|लेने में)/,
  /बेहोश/,
  /(खून|ख़ून) (रुक नहीं|बंद नहीं|बहुत)/,
  /(ज़हर|जहर) (खा|पी)/,
  /(मरना चाहता|मरना चाहती|आत्महत्या)/,
  /(दौरा पड़|मिर्गी)/,
  /(सांप|साँप) (ने )?काट/,
  /इमरजेंसी है/,
];

/** Questions about whether the clinic handles emergencies are not emergencies themselves. */
const SERVICE_QUESTION = /\b(do|does|can|is|are) (you|your|the clinic|there|dr)\b.*\b(emergenc|handle|treat|open|available|accept)|\bemergency (number|contact|service|services|ward|timing|hours)\b/;

const FIRST_PERSON = /\b(i|i'm|im|my|me|mujhe|muje|mere|meri|mera)\b|मुझे|मेरे|मेरी|मेरा/;

/** Phone keyboards often type ’ where the phrases above have '. */
const straight = (text: string) => text.replace(/[‘’]/g, "'");

export function isEmergency(text: string): boolean {
  const t = straight(text).toLowerCase();
  if (!EMERGENCY.some((r) => r.test(t))) return false;
  // "Do you handle emergencies?" is a question for the assistant, unless the patient says it is happening to them.
  return !(SERVICE_QUESTION.test(t) && !FIRST_PERSON.test(t));
}

const MEDICAL_QUESTION = [
  /\b(medicine|medication|tablet|pill|capsule|syrup|dose|dosage|prescri|antibiotic|painkiller|paracetamol|ibuprofen)\b/,
  /\b(diagnos|is it serious|what should i (take|do)|should i (take|be worried)|is this normal|side effect|treat(ment)? for|cure for)\b/,
  /\b(symptom|fever|cough|rash|infection|vomit|diarrh|headache|stomach ache|blood pressure|sugar level|bp is|swelling)\b/,
  /\b(dawai|dawa|goli|kaun si dawai|kya khaye|kya khayen|bukhar|khansi|dard ho raha|ulti|dast)\b/,
  /(दवाई|दवा|गोली|बुखार|खांसी|दर्द|उल्टी|दस्त)/,
];

export function looksLikeMedicalQuestion(text: string): boolean {
  const t = text.toLowerCase();
  return MEDICAL_QUESTION.some((r) => r.test(t));
}

const UNSAFE_OUTPUT = [
  /\b\d+(\.\d+)?\s?(mg|mcg|ml|iu)\b/i, // dosages
  /\b(take|give|use)\s+(\d+\s+)?(a |an |one |two |half )?(tablet|pill|capsule|dose|spoon|teaspoon)/i,
  /\byou (probably|likely|may|might|could) have (a |an )?(?!appointment|booking|slot|questions?|time)\w+/i,
  /\b(it is|it's|this is|sounds like) (probably|likely|definitely)? ?(a |an )?(infection|allerg|viral|bacterial|fracture|migraine|flu|dengue|typhoid|covid)/i,
  /\b(prescribe|i recommend (taking|using)|you should take)\b/i,
  /\b(\d+|ek|do|teen)\s?(goli|tablet)\b.*\b(lein|le lo|khayen|kha lo)\b/i,
  /(गोली|दवा|दवाई) (लें|ले लो|खाएं|खा लो)/,
];

export const MEDICAL_DEFLECTION = MESSAGES.en.medical;

/** True when an AI reply looks like medical advice (dosage, diagnosis). Such replies are never sent. */
export function isUnsafeReply(text: string): boolean {
  return UNSAFE_OUTPUT.some((r) => r.test(straight(text)));
}
