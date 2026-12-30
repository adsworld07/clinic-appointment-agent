"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Loader2, ShieldX } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/field";
import { api, downloadJson } from "@/lib/api";

/** Patient's data rights: a copy of their data, or permanent erasure. Owners and admins only. */
export function PatientPrivacyCard({ patientId }: { patientId: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState<"download" | "erase" | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Patient data</CardTitle>
        <CardDescription>For a patient who asks for a copy of their data or for it to be deleted.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Button
          variant="outline"
          disabled={busy !== null}
          onClick={async () => {
            setBusy("download");
            try {
              await downloadJson(`/patients/${patientId}/export`, `patient-data-${new Date().toISOString().slice(0, 10)}.json`);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not download");
            } finally {
              setBusy(null);
            }
          }}
        >
          {busy === "download" ? <Loader2 className="animate-spin" /> : <Download />} Download their data
        </Button>
        <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
          <ShieldX /> Erase permanently
        </Button>
      </CardContent>
      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Erase this patient permanently?</DialogTitle>
            <DialogDescription>
              Their name, phone number, notes and all WhatsApp message text are deleted and upcoming appointments are cancelled. Appointment times stay in your records
              without their details. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <FieldLabel htmlFor={inputId}>Type ERASE to confirm</FieldLabel>
            <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={typed !== "ERASE" || busy !== null}
              onClick={async () => {
                setBusy("erase");
                try {
                  await api(`/patients/${patientId}/erase`, { method: "POST", body: { confirm: "ERASE" } });
                  toast.success("Patient erased");
                  // Drop every cached copy of their data in this browser.
                  qc.removeQueries({ queryKey: ["patient", patientId] });
                  await qc.invalidateQueries({ queryKey: ["patients"] });
                  await qc.invalidateQueries({ queryKey: ["conversations"] });
                  router.replace("/patients");
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Could not erase");
                  setBusy(null);
                }
              }}
            >
              {busy === "erase" ? <Loader2 className="animate-spin" /> : null} Erase patient
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
