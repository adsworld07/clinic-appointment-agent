// Shared validation schemas and constants used by both the API and the web app.
// One definition = the browser and the server always agree on what is valid.
import { z } from 'zod';

export * from './time.js';

// ───────────── Primitives ─────────────

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address').max(254));

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters');

export const timeHHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');

export const weekdaySchema = z.number().int().min(0).max(6); // 0 = Sunday

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z.string().refine(isValidTimeZone, 'Unknown time zone');

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number');

/**
 * A patient's mobile number, normalised to the form WhatsApp uses: country code + number,
 * digits only, no '+' (e.g. 919876543210). A bare 10-digit Indian mobile gets 91 added.
 */
export function normalisePhone(raw: string, defaultCountryCode = '91'): string | null {
  let digits = raw.replace(/[^0-9+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = defaultCountryCode + digits.slice(1);
  else if (digits.length === 10) digits = defaultCountryCode + digits;
  if (digits.includes('+') || !/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  return digits;
}

export const patientPhoneSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalisePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid mobile number with country code' });
      return z.NEVER;
    }
    return n;
  });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish() // forms send null or '' for an empty field
    .transform((v) => (v === '' || v === null ? undefined : v));

// ───────────── Auth ─────────────

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(120),
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(128),
  /** Authenticator code or recovery code, when two-step login is on. */
  code: z.string().trim().max(20).optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const twoFactorCodeSchema = z.object({ code: z.string().trim().min(6, 'Enter the 6-digit code').max(20) });
export const twoFactorDisableSchema = z.object({ password: z.string().min(1, 'Enter your password').max(128), code: z.string().trim().min(6).max(20) });

export const emailOnlySchema = z.object({ email: emailSchema });

export const tokenSchema = z.object({ token: z.string().min(20).max(200) });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});

// ───────────── Time ranges (hours & availability) ─────────────

export const timeRangeSchema = z
  .object({ weekday: weekdaySchema, startTime: timeHHMM, endTime: timeHHMM })
  .refine((r) => r.startTime < r.endTime, { message: 'Start must be before end', path: ['endTime'] });
export type TimeRange = z.infer<typeof timeRangeSchema>;

/** A weekly schedule: no two ranges on the same weekday may overlap. */
export const weeklyScheduleSchema = z
  .array(timeRangeSchema)
  .max(70)
  .superRefine((ranges, ctx) => {
    const byDay = new Map<number, TimeRange[]>();
    for (const r of ranges) byDay.set(r.weekday, [...(byDay.get(r.weekday) ?? []), r]);
    for (const [day, list] of byDay) {
      const sorted = [...list].sort((a, b) => a.startTime.localeCompare(b.startTime));
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i]!.startTime < sorted[i - 1]!.endTime) {
          ctx.addIssue({ code: 'custom', message: `Overlapping times on ${WEEKDAYS[day]}` });
        }
      }
    }
  });

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

// ───────────── Clinic (tenant) ─────────────

export const createTenantSchema = z.object({
  name: z.string().trim().min(2, 'Enter the clinic name').max(150),
  timezone: timezoneSchema.default('Asia/Kolkata'),
  phone: phoneSchema.optional(),
  email: emailSchema.optional(),
  addressLine: optionalText(250),
  city: optionalText(100),
  state: optionalText(100),
  postalCode: optionalText(20),
  description: optionalText(2000),
});
export type CreateTenantInput = z.infer<typeof createTenantSchema>;

export const updateTenantSchema = createTenantSchema.partial();
export type UpdateTenantInput = z.infer<typeof updateTenantSchema>;

export const clinicHoursSchema = z.object({ hours: weeklyScheduleSchema });

export const onboardingStepSchema = z.object({ step: z.number().int().min(1).max(9) });

/** Onboarding wizard steps (step 1 = account creation, done before a clinic exists). */
export const ONBOARDING_STEPS = [
  { step: 1, key: 'account', label: 'Create account' },
  { step: 2, key: 'clinic', label: 'Clinic details' },
  { step: 3, key: 'doctors', label: 'Add doctors' },
  { step: 4, key: 'hours', label: 'Operating hours' },
  { step: 5, key: 'whatsapp', label: 'Connect WhatsApp' },
  { step: 6, key: 'appointments', label: 'Appointment settings' },
  { step: 7, key: 'knowledge', label: 'AI knowledge' },
  { step: 8, key: 'test', label: 'Test the assistant' },
  { step: 9, key: 'activate', label: 'Activate' },
] as const;

export const TENANT_ROLES = ['OWNER', 'ADMIN', 'DOCTOR', 'STAFF'] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

// ───────────── Doctors ─────────────

export const doctorCreateSchema = z.object({
  name: z.string().trim().min(2, 'Enter the doctor’s name').max(150),
  specialisations: z.array(z.string().trim().min(2).max(80)).min(1, 'Add at least one specialisation').max(10),
  qualifications: optionalText(300),
  bio: optionalText(2000),
  /** Fee in rupees as entered by the user; stored as paise. */
  consultationFee: z.number().min(0).max(1_000_000),
  slotDurationMin: z.number().int().min(5).max(240).default(15),
  bufferMin: z.number().int().min(0).max(120).default(0),
  isBookable: z.boolean().default(true),
});
export type DoctorCreateInput = z.infer<typeof doctorCreateSchema>;

export const doctorUpdateSchema = doctorCreateSchema.partial();
export type DoctorUpdateInput = z.infer<typeof doctorUpdateSchema>;

export const doctorAvailabilitySchema = z.object({ availability: weeklyScheduleSchema });

export const doctorTimeOffSchema = z
  .object({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    reason: optionalText(200),
  })
  .refine((v) => new Date(v.startsAt) < new Date(v.endsAt), { message: 'Start must be before end', path: ['endsAt'] });

export const adminTenantStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
  reason: optionalText(500),
});

// ───────────── Team ─────────────

/** Roles that can be given through an invitation (ownership is never handed out by link). */
export const INVITABLE_ROLES = ['ADMIN', 'DOCTOR', 'STAFF'] as const;

export const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum(INVITABLE_ROLES),
});
export type InviteInput = z.infer<typeof inviteSchema>;

export const memberRoleSchema = z.object({ role: z.enum(INVITABLE_ROLES) });

// ───────────── Appointment settings ─────────────

export const BOOKING_MODES = ['AUTO_CONFIRM', 'STAFF_APPROVAL'] as const;

export const appointmentSettingsSchema = z.object({
  bookingMode: z.enum(BOOKING_MODES),
  bookingHorizonDays: z.number().int().min(1).max(365),
  minNoticeMinutes: z.number().int().min(0).max(10080),
  reminder24h: z.boolean().optional(),
  reminder2h: z.boolean().optional(),
  notifyOnChanges: z.boolean().optional(),
  noShowMessage: z.boolean().optional(),
  followUpMessage: z.boolean().optional(),
  feedbackMessage: z.boolean().optional(),
  feedbackLink: z.preprocess((v) => (v === '' ? null : v), z.url().max(500).nullable().optional()),
});
export type AppointmentSettingsInput = z.infer<typeof appointmentSettingsSchema>;

export const holidaySchema = z.object({
  date: z.iso.date(),
  name: z.string().trim().min(2).max(100),
});

// ───────────── Patients ─────────────

export const patientCreateSchema = z.object({
  phone: patientPhoneSchema,
  name: z.string().trim().min(1, 'Enter the patient’s name').max(150),
  email: emailSchema.optional().or(z.literal('').transform(() => undefined)),
  dateOfBirth: z.iso.date().optional().or(z.literal('').transform(() => undefined)),
  notes: optionalText(2000),
});
export type PatientCreateInput = z.infer<typeof patientCreateSchema>;

export const patientUpdateSchema = patientCreateSchema.partial();
export type PatientUpdateInput = z.infer<typeof patientUpdateSchema>;

// ───────────── Appointments ─────────────

export const APPOINTMENT_STATUSES = ['PENDING', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const ACTIVE_STATUSES: readonly AppointmentStatus[] = ['PENDING', 'CONFIRMED'];

export const slotsQuerySchema = z.object({
  doctorId: z.uuid(),
  date: z.iso.date(),
});

export const appointmentCreateSchema = z
  .object({
    doctorId: z.uuid(),
    startsAt: z.iso.datetime({ offset: true }),
    /** Either an existing patient… */
    patientId: z.uuid().optional(),
    /** …or a new/returning one identified by phone. */
    patient: z.object({ phone: patientPhoneSchema, name: z.string().trim().min(1).max(150) }).optional(),
    reason: optionalText(500),
  })
  .refine((v) => !!v.patientId !== !!v.patient, { message: 'Choose a patient', path: ['patientId'] });
export type AppointmentCreateInput = z.infer<typeof appointmentCreateSchema>;

export const appointmentRescheduleSchema = z.object({
  startsAt: z.iso.datetime({ offset: true }),
  doctorId: z.uuid().optional(),
});

export const appointmentCancelSchema = z.object({ reason: optionalText(500) });

export const appointmentStatusUpdateSchema = z.object({
  status: z.enum(['CONFIRMED', 'COMPLETED', 'NO_SHOW']),
});

export const appointmentListQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  doctorId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  status: z.enum(APPOINTMENT_STATUSES).optional(),
});

// ───────────── AI assistant ─────────────

export const aiSettingsSchema = z.object({
  enabled: z.boolean(),
  assistantName: z.string().trim().min(2).max(60),
  greeting: optionalText(500),
  extraInstructions: optionalText(2000),
  emergencyNumber: z.string().trim().regex(/^[0-9+ ]{3,20}$/, 'Enter a phone number'),
  /** Minutes without staff activity before a handed-over chat returns to the assistant (0 = never). */
  autoHandbackMinutes: z.number().int().min(0).max(10080).optional(),
});

/** Today's notice for patients (e.g. "Dr. Rao is running 30 minutes late"). Cleared with null. */
export const assistantNoticeSchema = z.object({
  notice: z.string().trim().max(500).nullable(),
  /** Hours until the notice disappears (default: end of today in the clinic's time zone). */
  hours: z.number().int().min(1).max(24 * 14).optional(),
});
export type AssistantNoticeInput = z.infer<typeof assistantNoticeSchema>;
export type AiSettingsInput = z.infer<typeof aiSettingsSchema>;

export const KNOWLEDGE_CATEGORIES = ['FAQ', 'SERVICES', 'POLICY', 'INSURANCE', 'DIRECTIONS', 'OTHER'] as const;

export const knowledgeItemSchema = z.object({
  category: z.enum(KNOWLEDGE_CATEGORIES).default('FAQ'),
  title: z.string().trim().min(3, 'Add a short title').max(200),
  content: z.string().trim().min(5, 'Add the answer').max(8000),
  isPublished: z.boolean().default(true),
});
export type KnowledgeItemInput = z.infer<typeof knowledgeItemSchema>;
export const knowledgeItemUpdateSchema = z
  .object({
    category: z.enum(KNOWLEDGE_CATEGORIES),
    title: z.string().trim().min(3, 'Add a short title').max(200),
    content: z.string().trim().min(5, 'Add the answer').max(8000),
    isPublished: z.boolean(),
  })
  .partial();
export type KnowledgeItemUpdateInput = z.infer<typeof knowledgeItemUpdateSchema>;

export const sandboxSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['patient', 'assistant']), text: z.string().max(4000) }))
    .min(1)
    .max(40),
  pending: z.unknown().optional(),
});

/** Platform price list entry (admin). unitPrice: per message for WhatsApp, per 1M tokens for AI. */
export const rateCardSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^(whatsapp:[a-z_]+:[A-Z]{2}|ai:[A-Za-z0-9._\-/]+:(input|output))$/, 'Use whatsapp:<category>:<country> or ai:<model>:input|output'),
  label: z.string().trim().min(2).max(100),
  unitPrice: z.number().min(0).max(1_000_000),
  currency: z.string().trim().length(3).toUpperCase().default('INR'),
});
export type RateCardInput = z.infer<typeof rateCardSchema>;

/** Subscription plan (platform admin). Leave a limit empty for unlimited. */
export const planSchema = z.object({
  code: z.string().trim().regex(/^[a-z0-9-]{2,40}$/, 'Lowercase letters, numbers and dashes'),
  name: z.string().trim().min(2).max(60),
  priceMonthly: z.number().min(0).max(10_000_000),
  currency: z.string().trim().length(3).toUpperCase().default('INR'),
  maxDoctors: z.number().int().min(1).max(10_000).nullable().default(null),
  maxTeamMembers: z.number().int().min(1).max(10_000).nullable().default(null),
  maxConversationsPerMonth: z.number().int().min(1).max(10_000_000).nullable().default(null),
  isActive: z.boolean().default(true),
});
export type PlanInput = z.infer<typeof planSchema>;

export const assignPlanSchema = z.object({ planId: z.uuid().nullable() });

/** Clinic data settings. */
export const retentionSchema = z.object({ messageRetentionDays: z.number().int().min(30).max(3650).nullable() });
