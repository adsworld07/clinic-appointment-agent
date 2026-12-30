import { Suspense } from "react";
import ClientPage from "./client";
import { LoadingRows } from "@/components/page";

// Auth-gated page rendered after login in the browser; see (app)/layout.tsx.
export const instant = false;

export default function Page() {
  return (
    <Suspense fallback={<LoadingRows />}>
      <ClientPage />
    </Suspense>
  );
}
