"use client";

import Link from "next/link";
import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Stethoscope, LogOut } from "lucide-react";
import { ONBOARDING_STEPS } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FullPageSpinner } from "@/components/full-page-spinner";
import { ClinicForm } from "@/components/clinic-form";
import { DoctorForm } from "@/components/doctor-form";
import { ClinicHoursCard } from "@/components/clinic-hours-card";
import { AppointmentSettingsCard } from "@/components/appointment-settings-card";
import { WhatsAppConnectCard } from "@/components/whatsapp-connect";
import { KnowledgeManager } from "@/components/knowledge-manager";
import { SandboxChat } from "@/components/sandbox-chat";
import { GoLiveCard } from "@/components/go-live-card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { APP_NAME } from "@/lib/config";
import { formatINR } from "@/lib/format";
import type { Clinic, Doctor } from "@/lib/types";


function Stepper({ current }: { current: number }) {
  return (
    <ol className="space-y-1">
      {ONBOARDING_STEPS.map((s) => {
        const done = s.step < current;
        const active = s.step === current;
        return (
          <li key={s.step} className={`flex items-center gap-3 rounded-md px-2 py-1.5 text-sm ${active ? "bg-muted font-medium" : ""}`}>
            <span
              className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-xs ${done ? "border-primary bg-primary text-primary-foreground" : ""}`}
            >
              {done ? <Check className="size-3.5" /> : s.step}
            </span>
            <span className={done || active ? "" : "text-muted-foreground"}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function DoctorsStep({ onNext }: { onNext: () => Promise<void> }) {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["doctors", tenant?.id], queryFn: () => api<Doctor[]>("/doctors") });
  const count = q.data?.length ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Add your doctors</CardTitle>
        <CardDescription>Add everyone patients can book with. You can set each doctor&apos;s weekly hours from the Doctors page.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {count > 0 ? (
          <ul className="divide-y rounded-lg border">
            {q.data!.map((d) => (
              <li key={d.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="font-medium">{d.name}</span>
                <span className="text-muted-foreground">
                  {d.specialisations.join(", ")} · {formatINR(d.consultationFeeMinor)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <DoctorForm
          key={count}
          submitLabel={count ? "Add another doctor" : "Add doctor"}
          onSubmit={async (v) => {
            const d = await api<Doctor>("/doctors", { method: "POST", body: v });
            await qc.invalidateQueries({ queryKey: ["doctors"] });
            toast.success(`${d.name} added`);
          }}
        />
        <div className="flex justify-end border-t pt-4">
          <Button disabled={count === 0} onClick={onNext}>
            Continue to hours
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Doctors added in the wizard start with the clinic's hours, so patients can book straight away. */
async function giveDoctorsClinicHours() {
  try {
    const [doctors, hours] = await Promise.all([api<Doctor[]>("/doctors"), api<{ weekday: number; startTime: string; endTime: string }[]>("/tenants/current/hours")]);
    const without = doctors.filter((d) => !d.availability.length);
    for (const d of without) await api(`/doctors/${d.id}/availability`, { method: "PUT", body: { availability: hours } });
    if (without.length) toast.info(`${without.length === 1 ? without[0]!.name : `${without.length} doctors`} will see patients during clinic hours. You can change this on the Doctors page.`);
  } catch {
    // Not critical: hours can be set per doctor later.
  }
}

function Wizard() {
  const { status, user, tenant, reloadUser, selectTenant, logout } = useAuth();
  const router = useRouter();
  const creatingNew = useSearchParams().get("new") === "1";

  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
  }, [status, router]);
  if (status !== "authenticated" || !user) return <FullPageSpinner />;

  const step = !tenant || creatingNew ? 2 : tenant.onboardingStep;

  const advance = async (to: number) => {
    await api("/tenants/current/onboarding", { method: "PATCH", body: { step: to } });
    await reloadUser();
  };

  return (
    <div className="min-h-svh bg-muted/40">
      <header className="flex h-14 items-center gap-2 border-b bg-background px-6">
        <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Stethoscope className="size-4" />
        </span>
        <span className="font-semibold">{APP_NAME}</span>
        <span className="ml-2 text-sm text-muted-foreground">Clinic setup</span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          onClick={async () => {
            await logout();
            router.replace("/login");
          }}
        >
          <LogOut /> Log out
        </Button>
      </header>
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 md:grid-cols-[220px_1fr]">
        <aside>
          <Stepper current={step} />
        </aside>
        <main>
          {step === 2 ? (
            <Card>
              <CardHeader>
                <CardTitle>Tell us about your clinic</CardTitle>
                <CardDescription>Patients see this information when they message you on WhatsApp.</CardDescription>
              </CardHeader>
              <CardContent>
                <ClinicForm
                  submitLabel="Create clinic"
                  onSubmit={async (v) => {
                    const c = await api<Clinic>("/tenants", { method: "POST", body: v, tenant: false });
                    const me = await reloadUser();
                    if (me) selectTenant(c.id);
                    router.replace("/onboarding");
                  }}
                />
              </CardContent>
            </Card>
          ) : null}
          {step === 3 ? <DoctorsStep onNext={() => advance(4)} /> : null}
          {step === 4 ? (
            <ClinicHoursCard
              saveLabel="Save and continue"
              onSaved={() =>
                void (async () => {
                  await giveDoctorsClinicHours();
                  await advance(5);
                })()
              }
            />
          ) : null}
          {step === 5 ? (
            <div className="space-y-3">
              <WhatsAppConnectCard onConnected={() => void reloadUser()} />
              <Button variant="ghost" onClick={() => void advance(6)}>
                Skip for now — connect later
              </Button>
            </div>
          ) : null}
          {step === 6 ? <AppointmentSettingsCard saveLabel="Save and continue" onSaved={() => void advance(7)} /> : null}
          {step === 7 ? (
            <Card>
              <CardHeader>
                <CardTitle>Teach the assistant about your clinic</CardTitle>
                <CardDescription>
                  It already knows your doctors, fees, hours and free times. Add answers to other questions patients ask — services, payment, parking. You can
                  add more later.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <KnowledgeManager compact />
                <div className="flex justify-end border-t pt-4">
                  <Button onClick={() => void advance(8)}>Continue</Button>
                </div>
              </CardContent>
            </Card>
          ) : null}
          {step === 8 ? (
            <Card>
              <CardHeader>
                <CardTitle>Test the assistant</CardTitle>
                <CardDescription>Chat as a patient would. Try booking an appointment and asking a question. Nothing is booked or sent in test mode.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <SandboxChat />
                <div className="flex justify-end">
                  <Button onClick={() => void advance(9)}>Looks good — continue</Button>
                </div>
              </CardContent>
            </Card>
          ) : null}
          {step >= 9 && tenant?.status !== "ACTIVE" ? (
            <div className="space-y-3">
              <GoLiveCard
                onLive={() => {
                  void reloadUser().then(() => router.replace("/overview"));
                }}
              />
              <Button variant="ghost" nativeButton={false} render={<Link href="/overview" />}>
                Not yet — go to the dashboard
              </Button>
            </div>
          ) : null}
          {step >= 9 && tenant?.status === "ACTIVE" ? (
            <Card>
              <CardHeader>
                <CardTitle>You’re live</CardTitle>
                <CardDescription>The assistant is answering patients on WhatsApp. Watch conversations as they come in and take over whenever you like.</CardDescription>
              </CardHeader>
              <CardContent>
                <Button nativeButton={false} render={<Link href="/overview" />}>
                  Go to dashboard
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </main>
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Wizard />
    </Suspense>
  );
}
