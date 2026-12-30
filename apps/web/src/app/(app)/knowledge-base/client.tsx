"use client";

import { PageHeader } from "@/components/page";
import { KnowledgeManager } from "@/components/knowledge-manager";

export default function ClientPage() {
  return (
    <>
      <PageHeader
        title="Knowledge Base"
        description="Answers the assistant can give patients. It already knows your doctors, fees, opening hours, holidays and free appointment times."
      />
      <div className="max-w-3xl">
        <KnowledgeManager />
      </div>
    </>
  );
}
