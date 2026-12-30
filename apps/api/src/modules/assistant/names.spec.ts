import { isRelativesName, nameFromPatient, sameName, startsName } from './names.js';

describe('nameFromPatient', () => {
  it.each([
    // The surname came from the parent, not from the patient's words.
    ['Aarav Kulkarni', ['I want to book for my son Aarav with the child specialist'], 'Aarav'],
    ['Aarav Shah', ['my son Aarav needs to see Dr. Shah'], 'Aarav'],
    ['Aarav Kulkarni', ['I am Priya Kulkarni', 'book for Aarav please'], 'Aarav'],
    ['Mrs. Sunita Joshi', ['Her name is Sunita Joshi, she is my mother.'], 'Sunita Joshi'],
    // Given in full, whatever the capitals and punctuation.
    ['Sunita Joshi', ['her name is sunita JOSHI.'], 'Sunita Joshi'],
    ['Ishaan Verma', ["Please cancel Ishaan Verma's appointment"], 'Ishaan Verma'],
    ['Anne-Marie D’Souza', ["it's for Anne-Marie D'Souza"], 'Anne-Marie D’Souza'],
    ['K. Rao', ['name: K.Rao'], 'K. Rao'],
    ['आरव', ['मेरे बेटे आरव के लिए'], 'आरव'],
    // A surname sent separately.
    ['Aarav Mehta', ['for my son Aarav', 'Mehta'], 'Aarav Mehta'],
    ['Aarav Mehta', ['for my son Aarav', 'his surname is Mehta'], 'Aarav Mehta'],
  ])('%s from %j is %s', (name, said, expected) => expect(nameFromPatient(name, said)).toBe(expected));

  it.each([
    ['Rahul Verma', ['I want to book for my son']],
    ['Son', ['I want to book for my son']],
    ['Arav', ['for my son Aarav']], // changed spelling
    ['Aarav', ['मेरे बेटे आरव के लिए']], // changed script
    ['Aarav', []],
    ['', ['hello']],
  ])('%s from %j is refused', (name, said) => expect(nameFromPatient(name, said)).toBeNull());
});

describe('names on file', () => {
  it('compares whole names and beginnings', () => {
    expect(sameName('Rohan  Patil', 'rohan patil')).toBe(true);
    expect(sameName(null, 'Rohan')).toBe(false);
    expect(startsName('Aarav Shah', 'aarav')).toBe(true);
    expect(startsName('Aarav Shah', 'Shah')).toBe(false);
    expect(startsName('Aarav', 'Aarav Shah')).toBe(false);
  });

  it('knows a relative’s name from the writer’s own', () => {
    expect(isRelativesName('Aarav', ['book for my son Aarav'])).toBe(true);
    expect(isRelativesName('Kavita Rao', ['my name is Kavita Rao'])).toBe(false);
    expect(isRelativesName('Kavita Rao', ['For me, Kavita Rao'])).toBe(false);
  });
});
