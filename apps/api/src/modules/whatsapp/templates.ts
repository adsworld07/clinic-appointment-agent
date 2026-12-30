/**
 * The WhatsApp message templates every clinic needs. They are created in the clinic's own
 * WhatsApp Business Account and reviewed by Meta. Utility category: appointment updates only,
 * nothing promotional. Variables: {{1}} patient name, {{2}} doctor, {{3}} clinic, {{4}} date and time.
 */
export const TEMPLATE_LANGUAGE = 'en';

export type TemplateKey =
  | 'appointment_reminder'
  | 'appointment_confirmed'
  | 'appointment_rescheduled'
  | 'appointment_cancelled'
  | 'follow_up_reminder'
  | 'missed_appointment'
  | 'doctor_unavailable'
  | 'visit_feedback';

/** Meta's template category. Feedback requests count as marketing under Meta's rules. */
export type TemplateCategory = 'UTILITY' | 'MARKETING';

export const TEMPLATE_DEFS: Record<TemplateKey, { body: string; example: [string, string, string, string]; category?: TemplateCategory }> = {
  appointment_reminder: {
    body: 'Hello {{1}}, this is a reminder of your appointment with {{2}} at {{3}} on {{4}}. Reply to this message if you need to reschedule or cancel.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 14 Dec at 10:30 AM'],
  },
  appointment_confirmed: {
    body: 'Hello {{1}}, your appointment with {{2}} at {{3}} is confirmed for {{4}}. Reply to this message if you need to make a change.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 14 Dec at 10:30 AM'],
  },
  appointment_rescheduled: {
    body: 'Hello {{1}}, your appointment with {{2}} at {{3}} has been moved to {{4}}. Reply to this message if this time does not work for you.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Tue, 15 Dec at 11:00 AM'],
  },
  appointment_cancelled: {
    body: 'Hello {{1}}, your appointment with {{2}} at {{3}} on {{4}} has been cancelled. Reply to this message to book a new time.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 14 Dec at 10:30 AM'],
  },
  follow_up_reminder: {
    body: 'Hello {{1}}, {{2}} at {{3}} asked to see you again for a follow-up visit around {{4}}. Reply to this message to book a convenient time.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 21 Dec'],
  },
  missed_appointment: {
    body: 'Hello {{1}}, we missed you at your appointment with {{2}} at {{3}} on {{4}}. Reply to this message if you would like to book a new time.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 14 Dec at 10:30 AM'],
  },
  doctor_unavailable: {
    body: 'Hello {{1}}, we are sorry: {{2}} at {{3}} is unavailable for your appointment on {{4}}. Reply to this message and we will help you choose a new time.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 14 Dec at 10:30 AM'],
  },
  visit_feedback: {
    body: 'Hello {{1}}, thank you for visiting {{2}} at {{3}} on {{4}}. How was your visit? Reply to this message to share your feedback.',
    example: ['Asha', 'Dr. Priya Sharma', 'Sunrise Clinic', 'Mon, 14 Dec'],
    category: 'MARKETING',
  },
};

export const templateCategory = (key: TemplateKey): TemplateCategory => TEMPLATE_DEFS[key].category ?? 'UTILITY';

export const TEMPLATE_KEYS = Object.keys(TEMPLATE_DEFS) as TemplateKey[];

/** The template text with its variables filled in (also used as a free-form message inside the 24-hour window). */
export function renderTemplate(key: TemplateKey, params: string[]): string {
  return TEMPLATE_DEFS[key].body.replace(/\{\{(\d)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? '');
}
