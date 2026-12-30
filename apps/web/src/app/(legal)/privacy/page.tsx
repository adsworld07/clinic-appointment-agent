import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = { title: `Privacy policy · ${APP_NAME}` };

// Keep in step with docs/SECURITY.md.
export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p className="text-muted-foreground">Last updated: 12 December 2026</p>
      <p>
        {APP_NAME} is software that clinics use to answer patients on WhatsApp and manage appointments. This page explains what information is processed, why, who it is
        shared with, how long it is kept, and how to exercise your rights.
      </p>

      <h2>Who is responsible</h2>
      <ul>
        <li>
          <strong>Patients:</strong> the clinic you message decides why and how your information is used, and is responsible for it. {APP_NAME} processes it on the
          clinic’s behalf and only on its instructions.
        </li>
        <li>
          <strong>Clinic staff using the dashboard:</strong> {APP_NAME} is responsible for your account information.
        </li>
      </ul>

      <h2>Information about patients</h2>
      <ul>
        <li>Your WhatsApp phone number and profile name, and the name you give.</li>
        <li>The messages you exchange with the clinic on WhatsApp. Photos, documents and recordings are not stored, only a note that one was sent. If the clinic’s assistant uses an AI model, voice notes are turned into text and that text is stored.</li>
        <li>Your appointments with the clinic, and any short reason for the visit you choose to give.</li>
        <li>Whether you have asked to stop reminders.</li>
      </ul>
      <p>
        This is used to answer your questions, book and manage your appointments, send you reminders, and let clinic staff help you. The automated assistant does not
        give medical advice and does not ask about symptoms.
      </p>

      <h2>Information about clinic staff</h2>
      <ul>
        <li>Name, email address, and a securely hashed password (we cannot read your password).</li>
        <li>Records of sign-ins and of changes made in the dashboard, kept for security.</li>
      </ul>

      <h2>Who it is shared with</h2>
      <ul>
        <li><strong>Meta (WhatsApp):</strong> to send and receive WhatsApp messages.</li>
        <li><strong>Our hosting provider:</strong> where the service and its database run.</li>
        <li><strong>Our email provider:</strong> for sign-up, password reset and staff invitation emails (clinic staff only).</li>
        <li>
          <strong>An AI model provider (Google or OpenAI), only if the clinic’s assistant uses one:</strong> recent messages of the conversation are sent so the assistant
          can reply. Voice notes are sent to be turned into text. Whether the provider may use this data for training depends on the clinic’s agreement with it.
        </li>
      </ul>
      <p>We do not sell personal information or use it for advertising. Some of these providers may process information outside India.</p>

      <h2>How long it is kept</h2>
      <ul>
        <li>Message text: for the period the clinic chooses (between 30 days and 10 years); after that the text is deleted automatically.</li>
        <li>Raw technical records of incoming WhatsApp messages: 30 days.</li>
        <li>Appointments: while the clinic uses the service, as the clinic’s record.</li>
        <li>Security and audit records (who signed in and what was changed): kept for security and accountability.</li>
      </ul>

      <h2>Your choices and rights</h2>
      <ul>
        <li>Reply <strong>STOP</strong> on WhatsApp to stop appointment reminders; reply <strong>START</strong> to receive them again.</li>
        <li>Reply <strong>STAFF</strong> at any time to talk to a person at the clinic.</li>
        <li>
          To see a copy of your information, correct it, or have it erased, ask the clinic. Clinics can export and erase a patient’s information from the dashboard.
          Erasure removes your name, phone number and message text; anonymous counts remain.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        Each clinic’s information is kept separate from every other clinic’s, including at the database level. Connections are encrypted, WhatsApp access keys are
        stored encrypted, and staff access depends on their role at the clinic.
      </p>
    </>
  );
}
