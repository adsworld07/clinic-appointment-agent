/**
 * Doctors' specialities are free text ("Paediatrics", "Child Specialist") and patients use everyday words
 * ("paediatrician", "kids doctor"). Both are turned into the same canonical speciality here, by a fixed table.
 *
 * Matching is exact: "general physician" never matches a paediatrician, and "cardiologist" never matches a
 * "Paediatric Cardiology" entry, which is a speciality of its own. Nothing here widens a search.
 */
const TERMS: Record<string, string[]> = {
  general: ['general physician', 'general physicians', 'general practice', 'general practitioner', 'general medicine', 'internal medicine', 'family medicine', 'family physician', 'family doctor', 'family practice', 'consultant physician', 'physician', 'gp', 'internist'],
  paediatrics: ['paediatrics', 'paediatric', 'paediatrician', 'peadiatrician', 'child', 'children', 'childrens', 'child health', 'childcare', 'kid', 'kids', 'baby', 'babies', 'infant', 'bachcha', 'bachche', 'bachchon', 'bachcho', 'bacche', 'baccho', 'बच्चा', 'बच्चे', 'बच्चों'],
  dentistry: ['dentistry', 'dentist', 'dental', 'dental surgeon', 'dental surgery', 'dental care', 'teeth', 'tooth', 'toothache', 'dant', 'daant', 'दांत', 'दाँत'],
  dermatology: ['dermatology', 'dermatologist', 'skin', 'hair', 'skin and hair', 'trichology', 'trichologist', 'त्वचा'],
  orthopaedics: ['orthopaedics', 'orthopaedic', 'orthopaedician', 'orthopaedist', 'orthopaedic surgeon', 'orthopaedic surgery', 'ortho', 'bone', 'bones', 'joint', 'joints', 'bone and joint', 'knee', 'haddi', 'हड्डी'],
  gynaecology: ['gynaecology', 'gynaecologist', 'gynae', 'gyne', 'gynac', 'obstetrics', 'obstetrician', 'obstetrics and gynaecology', 'obs and gynae', 'obgyn', 'ob gyn', 'women', 'womens', 'womens health', 'pregnancy', 'maternity'],
  cardiology: ['cardiology', 'cardiologist', 'cardiac', 'heart'],
  ophthalmology: ['ophthalmology', 'ophthalmologist', 'eye', 'eyes', 'eye surgeon', 'eye care', 'aankh', 'आंख', 'आँख'],
  ent: ['ent', 'ent surgeon', 'ear nose throat', 'ear nose and throat', 'otolaryngology', 'otolaryngologist', 'otorhinolaryngology', 'otorhinolaryngologist', 'ear', 'nose', 'throat'],
  neurology: ['neurology', 'neurologist'],
  psychiatry: ['psychiatry', 'psychiatrist'],
  psychology: ['psychology', 'psychologist', 'clinical psychology', 'clinical psychologist'],
  gastroenterology: ['gastroenterology', 'gastroenterologist', 'gastro'],
  pulmonology: ['pulmonology', 'pulmonologist', 'pulmonary medicine', 'respiratory medicine', 'chest physician', 'lung', 'lungs'],
  nephrology: ['nephrology', 'nephrologist', 'kidney'],
  urology: ['urology', 'urologist'],
  endocrinology: ['endocrinology', 'endocrinologist'],
  diabetology: ['diabetology', 'diabetologist', 'diabetes'],
  oncology: ['oncology', 'oncologist', 'cancer'],
  rheumatology: ['rheumatology', 'rheumatologist'],
  neonatology: ['neonatology', 'neonatologist'],
  radiology: ['radiology', 'radiologist'],
  physiotherapy: ['physiotherapy', 'physiotherapist', 'physio'],
  surgery: ['general surgery', 'general surgeon'],
  'paediatric surgery': ['paediatric surgery', 'paediatric surgeon', 'child surgeon'],
  'heart surgery': ['cardiac surgery', 'cardiac surgeon', 'heart surgery', 'heart surgeon', 'cardiothoracic surgery', 'cardiothoracic surgeon'],
  neurosurgery: ['neurosurgery', 'neurosurgeon', 'brain surgeon'],
  'plastic surgery': ['plastic surgery', 'plastic surgeon', 'cosmetic surgery', 'cosmetic surgeon'],
  ayurveda: ['ayurveda', 'ayurvedic', 'ayurvedic medicine'],
  homeopathy: ['homeopathy', 'homeopath', 'homeopathic', 'homeopathic medicine'],
};

/** Words that say "a doctor" without saying which kind. */
const GENERIC = new Set('a an the any all some for of and with doctor doctors dr clinic specialist specialists specialty speciality consultant consultants care health ke ka ki ko wala wale wali'.split(' '));

/** Lower case, no punctuation, one spelling for British and American forms (paediatric = pediatric). */
const words = (text: string) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => w.replace(/ae|oe/g, 'e'));

const PHRASES = new Map(Object.entries(TERMS).flatMap(([id, terms]) => terms.map((t) => [words(t).join(' '), id] as const)));
const LONGEST = Math.max(...[...PHRASES.keys()].map((p) => p.split(' ').length));

/** Splits a text into known specialities (longest phrase first) and the words left over. */
function read(text: string): { known: string[]; rest: string[] } {
  const w = words(text);
  const known = new Set<string>();
  const rest: string[] = [];
  for (let i = 0; i < w.length; ) {
    let n = Math.min(LONGEST, w.length - i);
    while (n > 0 && !PHRASES.has(w.slice(i, i + n).join(' '))) n--;
    if (n) known.add(PHRASES.get(w.slice(i, i + n).join(' '))!);
    else if (!GENERIC.has(w[i]!)) rest.push(w[i]!);
    i += n || 1;
  }
  return { known: [...known].sort(), rest };
}

export interface SpecialtyQuery {
  /** any: no kind of doctor was named. known: in the table. other: a word the table does not have. */
  kind: 'any' | 'known' | 'other';
  key: string;
}

export function readSpecialty(text: string): SpecialtyQuery {
  const { known, rest } = read(text);
  if (known.length) return { kind: 'known', key: known.join('+') };
  return rest.length ? { kind: 'other', key: rest.join(' ') } : { kind: 'any', key: '' };
}

/** The specialities one entry of a doctor's profile stands for: "Paediatrics and Neonatology" is two, "Paediatric Cardiology" is one. */
function entryKeys(entry: string): Set<string> {
  const parts = [entry, ...entry.split(/[,;/&+()|]|\band\b/i)];
  return new Set(parts.map(readSpecialty).filter((q) => q.kind !== 'any').map((q) => q.key));
}

/**
 * The doctors of the kind asked for; none when the clinic has none. A word that is not a known speciality
 * matches a doctor whose profile uses the same words, or whose name it is ("Mehta").
 */
export function doctorsFor<T extends { name: string; specialisations: string[] }>(doctors: T[], text: string): T[] {
  const q = readSpecialty(text);
  if (q.kind === 'any') return doctors;
  return doctors.filter((d) => {
    if (d.specialisations.some((s) => entryKeys(s).has(q.key))) return true;
    if (q.kind === 'known') return false;
    const wanted = q.key.split(' ');
    const has = (t: string) => wanted.every((w) => words(t).includes(w));
    return has(d.name) || d.specialisations.some(has);
  });
}

/** True when one of the texts names this doctor, or a kind of doctor they are. */
export function namesDoctor(texts: string[], d: { name: string; specialisations: string[] }): boolean {
  const own = new Set(d.specialisations.flatMap((s) => [...entryKeys(s)]));
  const name = words(d.name).filter((w) => w.length > 2 && !GENERIC.has(w));
  return texts.some((t) => read(t).known.some((k) => own.has(k)) || words(t).some((w) => name.includes(w)));
}
