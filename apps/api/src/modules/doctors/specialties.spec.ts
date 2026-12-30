import { doctorsFor, namesDoctor, readSpecialty } from './specialties.js';

const gp = { name: 'Dr. Ravi Iyer', specialisations: ['General Physician'] };
const kids = { name: 'Dr. Neha Kulkarni', specialisations: ['Paediatrics'] };
const teeth = { name: 'Dr. Arjun Mehta', specialisations: ['Dentistry'] };
const heart = { name: 'Dr. Sara Khan', specialisations: ['Cardiology'] };
const kidsHeart = { name: 'Dr. Omar Das', specialisations: ['Paediatric Cardiology'] };
const clinic = [gp, kids, teeth];
const find = (text: string, doctors = clinic) => doctorsFor(doctors, text).map((d) => d.name);

describe('specialties', () => {
  it.each([
    ['paediatrics', ['Paediatrics', 'Paediatrician', 'pediatrician', 'PEDIATRIC', 'Peadiatrician', 'child', 'child specialist', 'Children’s doctor', "kid's doctor", 'kids', 'baby doctor', 'bachche ka doctor', 'bachchon ke doctor', 'बच्चों का डॉक्टर']],
    ['dentistry', ['Dentist', 'dental', 'Dental Surgeon', 'teeth', 'tooth', 'dant ka doctor']],
    ['dermatology', ['Dermatologist', 'skin', 'skin specialist', 'Skin & Hair']],
    ['orthopaedics', ['Orthopedic', 'Orthopaedic Surgeon', 'orthopaedician', 'bone doctor', 'Bone and Joint']],
    ['gynaecology', ['Gynecologist', 'gynaecologist', 'Obstetrics & Gynaecology', 'OB-GYN', "women's health"]],
    ['cardiology', ['Cardiologist', 'heart specialist', 'cardiac']],
    ['ophthalmology', ['eye doctor', 'ophthalmologist']],
    ['ent', ['ENT', 'E.N.T.', 'ear nose throat', 'Ear, Nose and Throat']],
    ['general', ['General Physician', 'GP', 'family doctor', 'physician', 'Internal Medicine']],
    ['surgery', ['General Surgeon']],
  ])('reads every word for %s as the same specialty', (key, terms) => {
    for (const t of terms) expect([t, readSpecialty(t)]).toEqual([t, { kind: 'known', key }]);
  });

  it('treats a search that names no kind of doctor as no filter', () => {
    for (const t of ['', 'doctor', 'any doctor', 'all', 'specialist']) expect(find(t)).toHaveLength(3);
  });

  it('finds the matching doctor and no other', () => {
    for (const t of ['Paediatrician', 'pediatrics', 'child', 'kids doctor']) expect(find(t)).toEqual([kids.name]);
    expect(find('dentist')).toEqual([teeth.name]);
    expect(find('GP')).toEqual([gp.name]);
  });

  it('finds nobody when the clinic has no such doctor', () => {
    for (const t of ['cardiologist', 'skin', 'gynaecologist', 'eye doctor']) expect(find(t)).toEqual([]);
    expect(find('paediatrician', [gp, teeth])).toEqual([]);
    expect(find('general physician', [kids, teeth])).toEqual([]);
    expect(find('podiatrist')).toEqual([]);
  });

  it('keeps a combined specialty apart from its parts', () => {
    const all = [kids, heart, kidsHeart];
    expect(find('paediatrician', all)).toEqual([kids.name]);
    expect(find('cardiologist', all)).toEqual([heart.name]);
    expect(find('paediatric cardiologist', all)).toEqual([kidsHeart.name]);
    expect(find('surgeon', [teeth, gp])).toEqual([]);
    const kidsSurgeon = { name: 'Dr. Uma Rao', specialisations: ['Paediatric Surgeon'] };
    expect(find('paediatrician', [kidsSurgeon])).toEqual([]);
    expect(find('paediatric surgeon', [kids, kidsSurgeon])).toEqual([kidsSurgeon.name]);
  });

  it('reads each specialty of an entry that lists several', () => {
    const both = { name: 'Dr. Two', specialisations: ['General Physician, Paediatrics & Neonatology'] };
    for (const t of ['child', 'gp', 'neonatologist']) expect(find(t, [both])).toEqual(['Dr. Two']);
    expect(find('dentist', [both])).toEqual([]);
  });

  it('matches a word outside the table only against the clinic’s own words, and matches names', () => {
    const lactation = { name: 'Dr. Lee', specialisations: ['Lactation Consultant'] };
    expect(find('lactation', [gp, lactation])).toEqual(['Dr. Lee']);
    expect(find('Dr. Mehta')).toEqual([teeth.name]);
    expect(find('fever')).toEqual([]);
  });

  it('knows whether the patient named a doctor or their specialty', () => {
    expect(namesDoctor(['My son needs a paediatrician'], gp)).toBe(false);
    expect(namesDoctor(['My son needs a paediatrician'], kids)).toBe(true);
    expect(namesDoctor(['ok, is Dr Iyer free?'], gp)).toBe(true);
    expect(namesDoctor(['a general physician is fine'], gp)).toBe(true);
  });
});
