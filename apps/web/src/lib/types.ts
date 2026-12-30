// Response shapes returned by the API (kept small and explicit).

export type TenantRole = "OWNER" | "ADMIN" | "DOCTOR" | "STAFF";
export type TenantStatus = "ONBOARDING" | "ACTIVE" | "SUSPENDED";

export interface Membership {
  id: string;
  name: string;
  role: TenantRole;
  status: TenantStatus;
  onboardingStep: number;
  timezone: string;
}

export interface Me {
  id: string;
  name: string;
  email: string;
  platformRole: "NONE" | "SUPER_ADMIN";
  twoFactor: { enabled: boolean; recoveryCodesLeft: number };
  memberships: Membership[];
}

export interface Clinic {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  country: string;
  phone: string | null;
  email: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  description: string | null;
  status: TenantStatus;
  onboardingStep: number;
  bookingMode: "AUTO_CONFIRM" | "STAFF_APPROVAL";
  bookingHorizonDays: number;
  minNoticeMinutes: number;
  reminder24h: boolean;
  reminder2h: boolean;
  notifyOnChanges: boolean;
  noShowMessage: boolean;
  followUpMessage: boolean;
  feedbackMessage: boolean;
  feedbackLink: string | null;
  messageRetentionDays: number | null;
  plan: { name: string } | null;
  createdAt: string;
}

export interface TimeRange {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface Doctor {
  id: string;
  name: string;
  specialisations: string[];
  qualifications: string | null;
  bio: string | null;
  consultationFeeMinor: number;
  currency: string;
  slotDurationMin: number;
  bufferMin: number;
  isBookable: boolean;
  availability: TimeRange[];
  timeOff?: { id: string; startsAt: string; endsAt: string; reason: string | null }[];
}

export interface Member {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: TenantRole;
  joinedAt: string;
}

export interface Overview {
  clinic: { name: string; status: TenantStatus; onboardingStep: number; timezone: string };
  doctors: { total: number; bookable: number; withSchedule: number };
  setup: { hoursConfigured: boolean; whatsappConnected: boolean; knowledgeItems: number; assistantEnabled: boolean };
  appointments: AppointmentStats;
  conversations: { open: number; attention: number; inboundToday: number };
  usage: { conversations: number; remindersSent: number; assistantMessages: number };
}

export interface AdminTenant {
  id: string;
  name: string;
  slug: string;
  city: string | null;
  status: TenantStatus;
  onboardingStep: number;
  createdAt: string;
  suspendedAt: string | null;
  doctorCount: number;
  memberCount: number;
  owner: { name: string; email: string } | null;
  plan: { id: string; name: string } | null;
  whatsapp: { status: "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED" | "ERROR"; provider: "MOCK" | "CLOUD" } | null;
}

export interface DaySeries {
  date: string;
  booked: number;
  completed: number;
  cancelled: number;
  noShow: number;
  viaWhatsApp: number;
}

export interface AppointmentStats {
  today: number;
  leftToday: number;
  next7Days: number;
  pendingApproval: number;
  noShowRate: number | null;
  series: DaySeries[];
}

export type AppointmentStatus = "PENDING" | "CONFIRMED" | "RESCHEDULED" | "CANCELLED" | "COMPLETED" | "NO_SHOW";

export interface Appointment {
  id: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  source: "WHATSAPP_AI" | "STAFF";
  reason: string | null;
  cancelledReason: string | null;
  rescheduledFromId: string | null;
  followUpOn: string | null;
  createdAt: string;
  doctor: { id: string; name: string };
  patient: { id: string; name: string | null; phone: string };
}

export interface AppointmentEvent {
  id: string;
  type: string;
  fromStatus: AppointmentStatus | null;
  toStatus: AppointmentStatus | null;
  actorType: "PATIENT" | "AI" | "STAFF" | "SYSTEM";
  payload: Record<string, unknown> | null;
  createdAt: string;
}

export interface AppointmentDetail extends Appointment {
  rescheduledTo: { id: string; startsAt: string } | null;
  events: AppointmentEvent[];
  notifications: AppointmentNotificationInfo[];
}

export interface Slot {
  startsAt: string;
  endsAt: string;
}

export interface Patient {
  id: string;
  phone: string;
  name: string | null;
  email: string | null;
  dateOfBirth: string | null;
  notes: string | null;
  consentStatus: "UNKNOWN" | "GRANTED" | "WITHDRAWN";
  optedOutAt: string | null;
  /** Set for a family member booked through someone else's WhatsApp. */
  contactId: string | null;
  relation: string | null;
  contact: { id: string; name: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientListItem extends Patient {
  nextAppointmentAt: string | null;
  appointmentCount: number;
}

export interface PatientList {
  total: number;
  page: number;
  pageSize: number;
  items: PatientListItem[];
}

export interface PatientDetail extends Patient {
  appointments: Appointment[];
  family: { id: string; name: string | null; relation: string | null }[];
}

export interface Invitation {
  id: string;
  email: string;
  role: TenantRole;
  expiresAt: string;
  createdAt: string;
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
}

export interface WhatsAppAccount {
  id: string;
  provider: "MOCK" | "CLOUD";
  status: "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED" | "ERROR";
  wabaId: string | null;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
  qualityRating: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  lastError: string | null;
  developerConnection: boolean;
}

export interface WhatsAppInfo {
  account: WhatsAppAccount | null;
  embeddedSignup: { appId: string; configId: string; graphVersion: string } | null;
  testNumberAllowed: boolean;
  developerConnect: boolean;
  webhookUrl: string;
}

export interface ServiceWindow {
  open: boolean;
  closesAt: string | null;
}

export interface ConversationItem {
  id: string;
  status: "OPEN" | "CLOSED";
  mode: "AI" | "HUMAN";
  needsAttention: boolean;
  attentionReason: string | null;
  unreadCount: number;
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastMessagePreview: string | null;
  assignedUserId: string | null;
  patient: { id: string; name: string | null; phone: string; optedOutAt: string | null };
  window: ServiceWindow;
}

export interface ChatMessage {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  type: string;
  body: string | null;
  payload: Record<string, unknown> | null;
  status: "RECEIVED" | "QUEUED" | "SENT" | "DELIVERED" | "READ" | "FAILED";
  senderType: "PATIENT" | "AI" | "STAFF" | "SYSTEM";
  senderUserId: string | null;
  errorMessage: string | null;
  reviewVerdict: "GOOD" | "WRONG" | null;
  reviewNote: string | null;
  createdAt: string;
}

/** A patient's photo, document or voice note kept by WhatsApp (see ChatMessage.payload.media). */
export interface MediaRef {
  id: string;
  mimeType: string;
  filename?: string;
  transcript?: string;
  transcriptError?: string;
}

export interface ConversationDetail extends ConversationItem {
  messages: ChatMessage[];
  hasMore: boolean;
  account: { provider: "MOCK" | "CLOUD"; status: string } | null;
  upcoming: { id: string; startsAt: string; status: string; doctor: { name: string }; patient: { id: string; name: string | null } }[];
}

export interface AttentionSummary {
  attention: number;
  urgent: number;
  latest: { id: string; updatedAt: string; attentionReason: string | null; patient: { name: string | null } } | null;
}

export interface AssistantReview {
  date: string;
  conversations: number;
  handledWithoutStaff: number;
  bookings: { assistant: number; staff: number };
  handovers: {
    total: number;
    byKind: Record<string, number>;
    recent: { id: string; kind: string; reason: string; urgent: boolean; createdAt: string; conversationId: string; conversation: { patient: { name: string | null; phone: string } } }[];
  };
  sample: { id: string; mode: "AI" | "HUMAN"; lastMessagePreview: string | null; lastMessageAt: string; patient: { name: string | null; phone: string }; reviewed: boolean; aiMessages: number; handedOver: boolean }[];
  flagged: { id: string; body: string | null; reviewNote: string | null; reviewedAt: string; conversationId: string }[];
}

export interface AiSettings {
  enabled: boolean;
  assistantName: string;
  greeting: string | null;
  extraInstructions: string | null;
  emergencyNumber: string;
  autoHandbackMinutes: number;
  notice: string | null;
  noticeUntil: string | null;
  engine: { provider: "rules" | "gemini" | "openai" | string; model: string; paid: boolean };
}

export type KnowledgeCategory = "FAQ" | "SERVICES" | "POLICY" | "INSURANCE" | "DIRECTIONS" | "OTHER";

export interface KnowledgeItem {
  id: string;
  category: KnowledgeCategory;
  title: string;
  content: string;
  isPublished: boolean;
  updatedAt: string;
}

export type OutgoingContent =
  | { type: "text"; text: string }
  | { type: "buttons"; text: string; buttons: { id: string; title: string }[] }
  | { type: "list"; text: string; buttonLabel: string; rows: { id: string; title: string; description?: string }[] }
  | { type: "template"; name: string; language: string; bodyParams: string[] };

/** The tappable options of an outgoing message, if it has any. */
export const choicesOf = (c: OutgoingContent): { id: string; title: string; description?: string }[] => (c.type === "buttons" ? c.buttons : c.type === "list" ? c.rows : []);

/** What was sent, when the message kept its structure (buttons and lists); otherwise null. */
export function structuredContent(m: ChatMessage): Extract<OutgoingContent, { type: "buttons" | "list" }> | null {
  const p = m.payload as OutgoingContent | null;
  return m.direction === "OUTBOUND" && (p?.type === "buttons" || p?.type === "list") ? p : null;
}

export interface SandboxReply {
  messages: OutgoingContent[];
  pending?: Record<string, unknown> | null;
  escalate?: { reason: string; urgent: boolean; kind?: string };
  trace: { tool: string; args: unknown; result: unknown }[];
}

export interface Analytics {
  days: number;
  timezone: string;
  totals: { booked: number; bookedByAssistant: number; conversations: number; handledByAssistant: number; staffInvolved: number; unanswered: number };
  visits: { completed: number; noShow: number; cancelled: number; confirmedNotRecorded: number };
  notifications: { sent: number; skipped: number; failed: number };
  series: { date: string; byAssistant: number; byStaff: number; patientMessages: number }[];
  busiestHours: { hour: number; messages: number }[];
}

export interface Usage {
  month: string;
  conversations: number;
  messages: { inbound: number; outbound: number; byAssistant: number; byStaff: number; automated: number; templates: number };
  whatsapp: { category: string; messages: number }[];
  ai: { provider: string; model: string; calls: number }[];
}

export interface WaTemplateInfo {
  name: string;
  language: string;
  category: string;
  body: string;
  status: string;
  reason: string | null;
  updatedAt: string | null;
}

export interface AppointmentNotificationInfo {
  kind: "REMINDER_24H" | "REMINDER_2H" | "CONFIRMED" | "RESCHEDULED" | "CANCELLED" | "FOLLOW_UP" | "NO_SHOW" | "FEEDBACK" | "DOCTOR_UNAVAILABLE";
  status: "SENT" | "SKIPPED" | "FAILED";
  detail: string | null;
  createdAt: string;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  priceMonthly: number;
  currency: string;
  maxDoctors: number | null;
  maxTeamMembers: number | null;
  maxConversationsPerMonth: number | null;
  isActive: boolean;
  clinics?: number;
}

export interface Billing {
  plan: Plan | null;
  usage: { doctors: number; teamMembers: number; conversationsThisMonth: number };
}
