"use client";

import { PageHeader } from "@/components/page";
import { useQuery } from "@tanstack/react-query";
import { WhatsAppConnectCard } from "@/components/whatsapp-connect";
import { TemplatesCard } from "@/components/templates-card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { WhatsAppInfo } from "@/lib/types";

export default function WhatsAppPage() {
  const { tenant } = useAuth();
  const account = useQuery({ queryKey: ["whatsapp", tenant?.id], queryFn: () => api<WhatsAppInfo>("/whatsapp/account") });
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="WhatsApp Integration" description="The WhatsApp Business number your patients message." />
      <WhatsAppConnectCard />
      {account.data?.account?.status === "CONNECTED" ? <TemplatesCard /> : null}
    </div>
  );
}
