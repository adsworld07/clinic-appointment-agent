import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = { title: `Terms of service · ${APP_NAME}` };

export default function TermsPage() {
  return (
    <>
      <h1>Terms of service</h1>
      <p className="text-muted-foreground">Last updated: 29 December 2026</p>
      <p>These terms apply to clinics and their staff using {APP_NAME}.</p>

      <h2>The service</h2>
      <ul>
        <li>{APP_NAME} answers patients on the clinic’s WhatsApp number, manages appointments and sends reminders. Clinic staff can take over any conversation.</li>
        <li>
          The automated assistant handles administrative tasks only. It does not diagnose, prescribe or give medical advice, and it is not an emergency service. It
          recognises only some emergency messages, so nobody should rely on it to notice one. In an emergency, call the local emergency number.
        </li>
        <li>The clinic remains responsible for its medical services, its staff, and the information it gives the assistant (hours, fees, policies).</li>
      </ul>

      <h2>The clinic’s responsibilities</h2>
      <ul>
        <li>Keep sign-in details secure and give access only to people who need it.</li>
        <li>Follow WhatsApp’s Business and Commerce policies, and message patients only for their care and appointments.</li>
        <li>Respond to patients’ requests to see, correct or erase their information (the dashboard provides export and erasure).</li>
        <li>Check the receptionist’s settings and knowledge base are accurate, and watch for conversations flagged for staff.</li>
      </ul>

      <h2>Plans and limits</h2>
      <p>
        Each clinic’s plan sets limits such as the number of doctors, team members and conversations per month. WhatsApp message charges are included in the plan.
        When a limit is reached, the assistant pauses for new conversations and staff can still reply.
      </p>

      <h2>Availability</h2>
      <p>
        We work to keep the service available and secure, but it depends on third parties such as Meta (WhatsApp). The service is provided without a guarantee of
        uninterrupted operation.
      </p>

      <h2>Ending the service</h2>
      <p>
        A clinic may stop using the service at any time and can export its data from the dashboard first. We may suspend accounts that break these terms or
        WhatsApp’s policies.
      </p>
    </>
  );
}
