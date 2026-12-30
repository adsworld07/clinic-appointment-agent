"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { homeFor } from "@/lib/routes";
import { FullPageSpinner } from "@/components/full-page-spinner";

export default function Home() {
  const { status, user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
    if (status === "authenticated" && user) router.replace(homeFor(user));
  }, [status, user, router]);
  return <FullPageSpinner />;
}
