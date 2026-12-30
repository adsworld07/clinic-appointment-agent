import ClientPage from "./client";

// Auth-gated page rendered after login in the browser; see (app)/layout.tsx.
export const instant = false;

export default function Page() {
  return <ClientPage />;
}
