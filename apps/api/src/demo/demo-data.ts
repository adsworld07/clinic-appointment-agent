/**
 * Synthetic content for the demo clinic. Every person, clinic and message here is invented.
 * Phone numbers use +1 202 555 01xx, a range reserved for fiction, so none can belong to anyone.
 */

export const DEMO_OWNER = { name: 'Priya Nair', email: 'demo@clinicdesk.example', password: 'demo-clinic-2026' };
export const DEMO_STAFF = { name: 'Arun Das', email: 'frontdesk@clinicdesk.example', password: 'demo-clinic-2026' };

export const DEMO_CLINIC = {
  name: 'Riverside Family Clinic',
  slug: 'riverside-demo',
  timezone: 'Asia/Kolkata',
  phone: '+1 202 555 0100',
  email: 'hello@riverside-clinic.example',
  addressLine: '12 Lakeview Road',
  city: 'Bengaluru',
  state: 'Karnataka',
  postalCode: '560000',
  description: 'A fictional neighbourhood clinic used for the ClinicDesk demo.',
};

type Hours = [weekdays: number[], start: string, end: string];
const WEEK = [1, 2, 3, 4, 5, 6];

export const CLINIC_HOURS: Hours[] = [
  [WEEK, '09:00', '20:00'],
  [[0], '10:00', '14:00'],
];

export interface DemoDoctor {
  name: string;
  specialisations: string[];
  qualifications: string;
  feeRupees: number;
  slotMin: number;
  hours: Hours[];
  /** Share of past slots that were booked. */
  load: number;
  reasons: string[];
}

export const DOCTORS: DemoDoctor[] = [
  {
    name: 'Dr. Anil Mehta',
    specialisations: ['General Physician'],
    qualifications: 'MBBS, MD (General Medicine)',
    feeRupees: 500,
    slotMin: 20,
    hours: [[WEEK, '09:30', '13:00'], [WEEK, '17:00', '19:40'], [[0], '10:00', '13:00']],
    load: 0.16,
    reasons: ['Follow-up', 'General consultation', 'Annual check-up', 'New consultation'],
  },
  {
    name: 'Dr. Neha Shah',
    specialisations: ['Paediatrician'],
    qualifications: 'MBBS, DCH',
    feeRupees: 600,
    slotMin: 20,
    hours: [[[1, 2, 3, 4, 5], '10:00', '13:00'], [[1, 3, 5], '16:00', '18:00']],
    load: 0.16,
    reasons: ['Vaccination visit', 'Growth check', 'New consultation', 'Follow-up'],
  },
  {
    name: 'Dr. Kavya Iyer',
    specialisations: ['Dentist'],
    qualifications: 'BDS, MDS',
    feeRupees: 700,
    slotMin: 30,
    hours: [[[1, 2, 4, 5, 6], '11:00', '16:00']],
    load: 0.17,
    reasons: ['Cleaning', 'Dental check-up', 'Follow-up'],
  },
  {
    name: 'Dr. Rahul Menon',
    specialisations: ['Dermatologist'],
    qualifications: 'MBBS, MD (Dermatology)',
    feeRupees: 800,
    slotMin: 20,
    hours: [[[2, 4, 6], '15:00', '19:00']],
    load: 0.14,
    reasons: ['Skin consultation', 'Follow-up'],
  },
];

export const KNOWLEDGE: { category: 'FAQ' | 'SERVICES' | 'POLICY' | 'INSURANCE' | 'DIRECTIONS'; title: string; content: string }[] = [
  { category: 'DIRECTIONS', title: 'How to reach us and parking', content: 'We are at 12 Lakeview Road, opposite the public library. Free parking is available in the basement for patients; use the side entrance.' },
  { category: 'FAQ', title: 'Payment methods', content: 'We accept UPI, cash, and all major debit and credit cards. Please pay at the front desk after your visit.' },
  { category: 'INSURANCE', title: 'Insurance', content: 'We do not offer cashless insurance. We give you an itemised bill that you can submit to your insurer for reimbursement.' },
  { category: 'POLICY', title: 'Cancellations and late arrivals', content: 'There is no charge for cancelling. If you are more than 15 minutes late, we may need to move you to the next free time that day.' },
  { category: 'FAQ', title: 'Walk-ins', content: 'Walk-ins are welcome, but patients with an appointment are seen first. Booking on WhatsApp avoids the wait.' },
  { category: 'FAQ', title: 'Collecting reports', content: 'Lab reports are ready in 24 to 48 hours. Collect them at the front desk with your receipt, or ask us to email them to you.' },
  { category: 'SERVICES', title: 'Services', content: 'General medicine, paediatrics, dentistry and dermatology, plus vaccinations and a sample-collection point for lab tests (7:30 to 11:00 am).' },
  { category: 'SERVICES', title: 'Home visits', content: 'We do not offer home visits at the moment.' },
  { category: 'FAQ', title: 'What to bring to your first visit', content: 'Please bring a photo ID, any previous prescriptions or reports, and arrive 10 minutes early to fill in a short form.' },
];

export const PATIENT_NAMES = [
  'Meera Kulkarni', 'Rohan Desai', 'Sana Qureshi', 'Vikram Rao', 'Lakshmi Pillai', 'Arjun Bhat', 'Fatima Sheikh', 'Nikhil Joshi',
  'Pooja Hegde', 'Joseph Mathew', 'Divya Reddy', 'Karan Malhotra', 'Anita Fernandes', 'Suresh Babu', 'Tara Bose', 'Imran Ali',
  'Gauri Patil', 'Dev Kapoor', 'Ritu Saxena', 'Manoj Verma', 'Leela Thomas', 'Harish Gowda', 'Zoya Khan', 'Ashok Pai',
];

/** +1 202 555 01xx: reserved for fictional use. 0100 is the clinic, 0150+ is left free for the simulator. */
export const phoneFor = (i: number) => `1202555${String(101 + i).padStart(4, '0')}`;
