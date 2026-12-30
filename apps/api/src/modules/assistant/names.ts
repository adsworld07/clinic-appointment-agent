/**
 * Patient names come from the patient, never from the AI model. A model may tidy a name or guess the rest of
 * it ("Aarav" → "Aarav Kulkarni", after the parent), and that guess would land on a medical record. So every
 * name a model sends is checked here against what the patient actually wrote.
 */

/** Words for a relative, which are not names: "book for my son" must not create a patient called "Son". */
const RELATIVES = new Set(
  (
    'son daughter child children kid kids baby boy girl mother mom mum mummy mama father dad daddy papa wife husband spouse partner parent parents brother sister friend uncle aunt aunty cousin ' +
    'grandmother grandfather grandma grandpa grandson granddaughter family member patient myself self me ' +
    'beta bete beti bachcha bachche bacche bachchi maa pita pitaji mata mataji patni pati bhai behen dada dadi nana nani ' +
    'बेटा बेटे बेटी बच्चा बच्चे बच्ची माँ मां मम्मी पापा पिता पिताजी माता माताजी पत्नी पति भाई बहन दादा दादी नाना नानी'
  ).split(' '),
);
const SURNAME_CUES = new Set(['surname', 'lastname', 'last', 'sirname', 'उपनाम', 'सरनेम']);

/** Words of a text, for comparing: lower case, without punctuation or a final ’s. */
function words(text: string): string[] {
  return text
    .normalize('NFC')
    .split(/[^\p{L}\p{M}'’-]+/u)
    .map((w) => w.toLowerCase().replace(/['’]s$/, '').replace(/['’-]/g, ''))
    .filter(Boolean);
}

/** The original spelling of each word that `words` returns, in the same order. */
const spelled = (name: string) => name.normalize('NFC').split(/[^\p{L}\p{M}'’-]+/u).filter((w) => words(w).length > 0);

/** Where `part` appears in `all` as neighbouring words, or -1. */
const indexOfRun = (all: string[], part: string[]) => all.findIndex((_, i) => part.every((w, k) => all[i + k] === w));

export const sameName = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && words(a).join(' ') === words(b).join(' ');

/** True when `part` is the start of `full` ("Aarav" of "Aarav Shah"), or the same name. */
export function startsName(full: string | null | undefined, part: string): boolean {
  const p = words(part);
  return !!full && p.length > 0 && indexOfRun(words(full).slice(0, p.length), p) === 0;
}

/**
 * The part of `name` that the patient wrote, or null when they wrote none of it. The words must stand next to
 * each other in one message, so "my son Aarav, with Dr. Shah" supports "Aarav" but not "Aarav Shah". A surname
 * sent separately counts when it is a message of its own or follows a word like "surname".
 */
export function nameFromPatient(name: string, said: string[]): string | null {
  const wanted = words(name);
  const shown = spelled(name);
  const messages = said.flatMap((t) => t.split('\n')).map(words).filter((m) => m.length > 0);
  let from = 0;
  let to = 0;
  for (let i = 0; i < wanted.length; i++) {
    for (let j = wanted.length; j > i + (to - from); j--) {
      if (messages.some((m) => indexOfRun(m, wanted.slice(i, j)) >= 0)) {
        [from, to] = [i, j];
        break;
      }
    }
  }
  if (to === from) return null;
  const rest = wanted.slice(to);
  if (rest.length) {
    const givenSeparately = messages.some((m) => {
      const at = indexOfRun(m, rest);
      return at >= 0 && (m.length === rest.length || m.slice(Math.max(0, at - 3), at).some((w) => SURNAME_CUES.has(w)));
    });
    if (givenSeparately) to = wanted.length;
  }
  if (wanted.slice(from, to).every((w) => RELATIVES.has(w))) return null;
  return from === 0 && to === wanted.length ? name.trim() : shown.slice(from, to).join(' ');
}

/** True when the patient introduced this name as a relative’s ("my son Aarav", "mere bete Kabir"). */
export function isRelativesName(name: string, said: string[]): boolean {
  const wanted = words(name);
  return said
    .flatMap((t) => t.split('\n'))
    .map(words)
    .some((m) => {
      const at = indexOfRun(m, wanted);
      return at > 0 && m.slice(Math.max(0, at - 3), at).some((w) => RELATIVES.has(w) && !['me', 'myself', 'self', 'patient'].includes(w));
    });
}
