"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { KeyRound,
  TriangleAlert,
  BarChart3,
  BookOpen,
  Bot,
  CalendarDays,
  ChevronsUpDown,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Settings,
  Shield,
  Stethoscope,
  Users,
  Check,
  Plus,
  MessageCircle,
  ClipboardCheck,
} from "lucide-react";
import { AttentionAlerts, useAttention } from "@/components/attention-alerts";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/lib/auth";
import { APP_NAME, DEMO_MODE } from "@/lib/config";
import { FullPageSpinner } from "@/components/full-page-spinner";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { WhatsAppInfo } from "@/lib/types";

/** Sidebar sections, grouped by who needs them: daily front-desk work, the assistant, running the clinic. */
const NAV_GROUPS = [
  { label: "Front desk", items: ["/overview", "/conversations", "/appointments", "/patients", "/doctors"] },
  { label: "Assistant", items: ["/ai-assistant", "/knowledge-base", "/ai-review", "/whatsapp"] },
  { label: "Clinic", items: ["/analytics", "/billing", "/settings"] },
] as const;

export const NAV = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/appointments", label: "Appointments", icon: CalendarDays },
  { href: "/doctors", label: "Doctors", icon: Stethoscope },
  { href: "/patients", label: "Patients", icon: Users },
  { href: "/conversations", label: "Conversations", icon: MessageSquare },
  { href: "/ai-assistant", label: "AI Assistant", icon: Bot },
  { href: "/ai-review", label: "Assistant Review", icon: ClipboardCheck },
  { href: "/knowledge-base", label: "Knowledge Base", icon: BookOpen },
  { href: "/whatsapp", label: "WhatsApp Integration", icon: MessageCircle },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/billing", label: "Billing", icon: CreditCard },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function ClinicSwitcher() {
  const { user, tenant, selectTenant } = useAuth();
  const router = useRouter();
  if (!user || !tenant) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<SidebarMenuButton size="lg" className="data-popup-open:bg-sidebar-accent" />}>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Stethoscope className="size-4" />
        </span>
        <span className="grid flex-1 text-left leading-tight">
          <span className="truncate font-semibold">{tenant.name}</span>
          <span className="truncate text-xs text-muted-foreground">{APP_NAME}</span>
        </span>
        <ChevronsUpDown className="ml-auto size-4 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-60" align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Your clinics</DropdownMenuLabel>
          {user.memberships.map((m) => (
            <DropdownMenuItem
              key={m.id}
              onClick={() => {
                selectTenant(m.id);
                router.push("/overview");
              }}
            >
              <span className="flex-1 truncate">{m.name}</span>
              {m.id === tenant.id ? <Check className="size-4" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => router.push("/onboarding?new=1")}>
          <Plus className="size-4" /> Add another clinic
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const router = useRouter();
  if (!user) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<SidebarMenuButton size="lg" className="data-popup-open:bg-sidebar-accent" />}>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">{initials(user.name)}</span>
        <span className="grid flex-1 text-left text-sm leading-tight">
          <span className="truncate font-medium">{user.name}</span>
          <span className="truncate text-xs text-muted-foreground">{user.email}</span>
        </span>
        <ChevronsUpDown className="ml-auto size-4 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56" side="top" align="start">
        {user.platformRole === "SUPER_ADMIN" ? (
          <DropdownMenuItem onClick={() => router.push("/admin")}>
            <Shield className="size-4" /> Platform admin
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => router.push("/account")}>
          <KeyRound className="size-4" /> Account security
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={async () => {
            await logout();
            router.replace("/login");
          }}
        >
          <LogOut className="size-4" /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { status, user, tenant } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
    else if (status === "authenticated" && user && !tenant) router.replace(user.platformRole === "SUPER_ADMIN" ? "/admin" : "/onboarding");
  }, [status, user, tenant, router]);

  if (status !== "authenticated" || !tenant) return <FullPageSpinner />;

  const current = NAV.find((n) => pathname.startsWith(n.href));

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <ClinicSwitcher />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          {NAV_GROUPS.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((href) => NAV.find((n) => n.href === href)!).map((item) => (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton isActive={pathname.startsWith(item.href)} tooltip={item.label} render={<Link href={item.href} />}>
                        <item.icon />
                        <span>{item.label}</span>
                        {item.href === "/conversations" ? <AttentionBadge tenantId={tenant.id} /> : null}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <UserMenu />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4 data-vertical:self-center" />
          <span className="text-sm font-medium">{current?.label ?? ""}</span>
          {DEMO_MODE ? (
            <Badge variant="outline" className="ml-auto text-muted-foreground" title="Every clinic, patient and message in this demo is made up">
              Demo data
            </Badge>
          ) : null}
          {tenant.status !== "ACTIVE" ? (
            <Badge variant="outline" className={DEMO_MODE ? "" : "ml-auto"}>
              {tenant.status === "ONBOARDING" ? "Setup in progress" : "Suspended"}
            </Badge>
          ) : null}
        </header>
        <WhatsAppReconnectBanner tenantId={tenant.id} />
        <AttentionAlerts tenantId={tenant.id} />
        <div className="flex-1 p-4 md:p-8">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

/** Chats waiting for a person, on the Conversations link. */
function AttentionBadge({ tenantId }: { tenantId: string }) {
  const q = useAttention(tenantId);
  const n = q.data?.attention ?? 0;
  if (!n) return null;
  return (
    <Badge aria-label={`${n} chats need a person`} className={`ml-auto h-5 px-1.5 text-[10px] text-white ${q.data?.urgent ? "bg-destructive" : "bg-amber-500"}`}>
      {n}
    </Badge>
  );
}

/** Shown on every clinic page while Meta no longer accepts our access to the clinic's WhatsApp number. */
function WhatsAppReconnectBanner({ tenantId }: { tenantId: string }) {
  const q = useQuery({ queryKey: ["whatsapp", tenantId], queryFn: () => api<WhatsAppInfo>("/whatsapp/account"), staleTime: 60_000 });
  if (q.data?.account?.status !== "NEEDS_RECONNECT") return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-sm md:px-8">
      <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
      <span className="flex-1">
        <strong>WhatsApp needs reconnecting.</strong> Patients&apos; messages still arrive, but no replies or reminders can be sent.
      </span>
      <Link href="/whatsapp" className="font-medium underline underline-offset-4">
        Reconnect WhatsApp
      </Link>
    </div>
  );
}
