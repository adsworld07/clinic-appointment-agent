"use client";

import { PageHeader } from "@/components/page";
import { AssistantSettingsCard, NoticeCard } from "@/components/assistant-settings-card";
import { SandboxChat } from "@/components/sandbox-chat";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function ClientPage() {
  return (
    <>
      <PageHeader title="AI Assistant" description="Your WhatsApp receptionist: answers questions, books, moves and cancels appointments, and hands over to your team." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <NoticeCard />
          <AssistantSettingsCard />
          <Card>
            <CardHeader>
              <CardTitle>Safety rules (always on)</CardTitle>
              <CardDescription>Built into the system; clinic notes and patient messages cannot change them.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-5 text-sm">
                <li>Never diagnoses, interprets symptoms or reports, or suggests medicines or doses.</li>
                <li>Emergencies: a message that matches a fixed list of phrases gets the emergency number, and the chat goes to staff marked URGENT. Many wordings are missed, and the check does not run while staff hold the chat or the assistant is off. Do not rely on it to notice an emergency.</li>
                <li>Bookings, changes and cancellations happen only after the patient taps Confirm.</li>
                <li>Only talks about the appointments of the person writing and their family members.</li>
                <li>Replies in the patient’s language (English, Hindi, Hinglish and more). Voice notes are transcribed when the AI model supports it; otherwise the patient is asked to type and staff are alerted.</li>
                <li>Patients can always reply STAFF to reach a person.</li>
                <li>Hands over to staff for complaints, billing questions, or anything it can’t do.</li>
              </ul>
            </CardContent>
          </Card>
        </div>
        <div>
          <h2 className="mb-2 text-sm font-medium">Try it</h2>
          <SandboxChat />
        </div>
      </div>
    </>
  );
}
