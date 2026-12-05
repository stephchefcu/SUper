"use client";

import Link from "next/link";
import { LayoutDashboard, Calendar, Folder, Users, User, ShieldAlert, LogOut, Menu, X, Search, Clock, RotateCcw, Mail, MessageSquare, ChevronsUpDown, FileText, UserSearch, BookOpen, Sun, Moon, Monitor, PanelLeftClose, Settings as SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationsDropdown } from "@/components/notifications-dropdown";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PersonAvatar } from "@/components/person-avatar";
import { SystemAnnouncements } from "@/components/system-announcements";
import { EmailVerificationBanner } from "@/components/email-verification-banner";
import { useAuth } from "@/components/auth-provider";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { toast } from "sonner";
import { errorText } from "@/lib/errors";
import { Wordmark, WORDMARK_CLASS } from "@/components/auth-shell";
import { useTheme } from "@/lib/theme";
import { useTranslations } from "next-intl";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useUsageTracking } from "@/lib/usage";
import { CreateMenu } from "@/components/create-menu";
import dynamic from "next/dynamic";

// Loaded separately, not with every page: the search dialog (ready right after the page shows), the
// feedback form (when opened) and the signed-out event page (only for visitors without an account).
const GlobalSearchModal = dynamic(() => import("@/components/global-search-modal").then((m) => m.GlobalSearchModal), { ssr: false });
const FeedbackModal = dynamic(() => import("@/components/feedback-modal").then((m) => m.FeedbackModal), { ssr: false });
const PublicEventView = dynamic(() => import("@/components/public-event").then((m) => m.PublicEventView), { ssr: false });

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, gateState, logOut, reloadUser } = useAuth();
  const t = useTranslations();
  const [restoring, setRestoring] = useState(false);

  const [acceptingTerms, setAcceptingTerms] = useState(false);
  const acceptTerms = async () => {
    setAcceptingTerms(true);
    try {
      await httpsCallable(functions, "acceptTerms")();
      await reloadUser();
    } catch (e) {
      toast.error(errorText(e, t("gate.termsSaveFailed")));
    } finally {
      setAcceptingTerms(false);
    }
  };

  const restoreAccount = async () => {
    setRestoring(true);
    try {
      await httpsCallable(functions, "restoreAccount")();
      await reloadUser();
      toast.success(t("gate.restored"));
    } catch (e) {
      toast.error(errorText(e, t("gate.restoreFailed")));
    } finally {
      setRestoring(false);
    }
  };
  const router = useRouter();
  const pathname = usePathname();
  // Admin > Usage: page types this student opens (admins aren't counted).
  useUsageTracking(!!user?.username && !user.isSuspended && user.role !== "SuperAdmin");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  // Laptop: the sidebar can be folded to icons (remembered on this device). Tablets (768-1023px)
  // always get the icon-only sidebar.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isTablet, setIsTablet] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("sidebarCollapsed") === "true") setSidebarCollapsed(true); // eslint-disable-line react-hooks/set-state-in-effect -- read once from this device
    } catch { /* storage unavailable */ }
    const mq = window.matchMedia("(min-width: 768px) and (max-width: 1023px)");
    const update = () => setIsTablet(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      try { localStorage.setItem("sidebarCollapsed", String(!prev)); } catch { /* storage unavailable */ }
      return !prev;
    });
  };

  // Anyone with an event's link sees its public page signed out (poster, time, place, description).
  const eventPath = /^\/events\/([A-Za-z0-9_-]+)$/.exec(pathname)?.[1];
  const publicEventId = gateState === "unauthenticated" && eventPath && eventPath !== "create" ? eventPath : undefined;

  useEffect(() => {
    if (!loading) {
      if (gateState === "unauthenticated" && !publicEventId) {
        // Back here after signing in (e.g. a scanned door QR or a shared link).
        const here = pathname + window.location.search;
        router.push(here && here !== "/" ? `/?next=${encodeURIComponent(here)}` : "/");
      } else if (gateState === "needs_username") {
        router.push("/claim");
      }
    }
  }, [gateState, loading, router, pathname, publicEventId]);

  // Close mobile menu on route change
  const [menuPath, setMenuPath] = useState(pathname);
  if (pathname !== menuPath) {
    setMenuPath(pathname);
    setMobileMenuOpen(false);
  }

  // Loading state
  if (loading || gateState === "loading") {
    return <FullScreenLoader />;
  }
  if (publicEventId) return <PublicEventView id={publicEventId} />;

  // V2 Auth Routing Gate - Step 1: Suspended
  if (gateState === "suspended") {
    const suspensionReason = user?.userData?.suspensionReason;
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-background p-4 text-center">
        <ShieldAlert className="w-16 h-16 text-destructive mb-4" />
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">{t("gate.suspendedTitle")}</h1>
        {suspensionReason && (
          <p className="text-foreground font-medium max-w-md mb-2">
            {t("gate.suspendedReason", { reason: suspensionReason })}
          </p>
        )}
        <p className="text-muted-foreground max-w-md">
          {t("gate.suspendedHelp")}
        </p>
        <div className="flex gap-3 mt-8">
          <Button
      variant="outline"

      onClick={() => {
       const email = user?.email || "";
       window.location.href = `mailto:support@satashkent.uz?subject=Account%20Suspension%20Appeal&body=Account%20email:%20${encodeURIComponent(email)}`;
      }}
     >
            <Mail className="w-4 h-4 mr-2" /> {t("gate.contactSupport")}
          </Button>
          <Button onClick={logOut} variant="ghost" className="text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> {t("common.logOut")}
          </Button>
        </div>
      </div>
    );
  }

  // V2 Auth Routing Gate - Step 2: Pending Deletion
  if (gateState === "pending_deletion") {
    const deletionDate = user?.deletionScheduledFor;
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-background p-4 text-center">
        <Clock className="w-16 h-16 text-warning mb-4" />
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">{t("gate.deletionTitle")}</h1>
        <p className="text-muted-foreground max-w-md">
          {deletionDate ? t("gate.deletionOn", { date: deletionDate }) : t("gate.deletionSoon")}
        </p>
        <div className="flex gap-3 mt-8">
          <Button onClick={restoreAccount} disabled={restoring}>
            <RotateCcw className="w-4 h-4 mr-2" /> {restoring ? t("gate.restoring") : t("gate.restore")}
          </Button>
          <Button onClick={logOut} variant="ghost" className="text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> {t("common.logOut")}
          </Button>
        </div>
      </div>
    );
  }

  // V2 Auth Routing Gate - Step 3: Needs Username
  if (gateState === "needs_username" || !user?.username) {
    return <FullScreenLoader />;
  }

  // Auth Routing Gate - Step 4: Outdated (or never accepted) Terms
  if (gateState === "needs_terms") {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-background p-4 text-center">
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">{t("gate.termsTitle")}</h1>
        <p className="text-muted-foreground max-w-md">
          {t.rich("gate.termsBody", {
            terms: (chunks) => <Link href="/terms" target="_blank" className="text-primary font-bold underline">{chunks}</Link>,
            privacy: (chunks) => <Link href="/privacy" target="_blank" className="text-primary font-bold underline">{chunks}</Link>,
          })}
        </p>
        <div className="flex gap-3 mt-8">
          <Button onClick={acceptTerms} disabled={acceptingTerms}>
            {acceptingTerms ? t("common.saving") : t("common.accept")}
          </Button>
          <Button onClick={logOut} variant="ghost" className="text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> {t("common.logOut")}
          </Button>
        </div>
      </div>
    );
  }

  // V2 Auth Routing Gate - Step 5: Unauthenticated
  if (gateState === "unauthenticated" || !user) {
    return <FullScreenLoader />;
  }

  const role = user.role || "Student";
  const isActive = (href: string) => pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
  // The sidebar (laptops and tablets). Phones get Home, Events, Community, Network and Clubs in the
  // bottom bar, the rest under More.
  const MAIN = [
    { href: "/dashboard", icon: LayoutDashboard, label: t("nav.home") },
    { href: "/events", icon: Calendar, label: t("nav.events") },
    { href: "/clubs", icon: Folder, label: t("nav.projects") },
    { href: "/community", icon: Users, label: t("nav.community") },
    { href: "/people", icon: UserSearch, label: t("nav.people") },
  ];
  const ACCOUNT_PATHS = ["/profile", "/admin", "/settings"];

  // You: profile, settings, appearance, language, feedback, legal and log out, in the sidebar's
  // account menu and the More sheet (phones, which also lists Admin).
  const accountMenu = (close: () => void, withAdmin: boolean) => (
    <>
      <AccountMenuItem href="/profile" icon={<User />} onClick={close}>{t("nav.myProfile")}</AccountMenuItem>
      <AccountMenuItem href="/settings" icon={<SettingsIcon />} onClick={close}>{t("nav.settings")}</AccountMenuItem>
      {withAdmin && role === "SuperAdmin" && <AccountMenuItem href="/admin" icon={<ShieldAlert />} onClick={close}>{t("nav.adminPortal")}</AccountMenuItem>}
      <div className="my-1 h-px bg-border" />
      <AppearancePicker />
      <div className="my-1 h-px bg-border" />
      <LanguageSwitcher onPicked={close} />
      <div className="my-1 h-px bg-border" />
      <AccountMenuItem href="/guide" icon={<BookOpen />} onClick={close}>{t("nav.guide")}</AccountMenuItem>
      <AccountMenuItem icon={<MessageSquare />} onClick={() => { close(); setFeedbackOpen(true); }}>{t("nav.sendFeedback")}</AccountMenuItem>
      <AccountMenuItem href="/terms" icon={<FileText />} onClick={close}>{t("nav.termsAndPrivacy")}</AccountMenuItem>
      <div className="my-1 h-px bg-border" />
      <AccountMenuItem icon={<LogOut />} onClick={() => { close(); logOut(); }} destructive>{t("common.logOut")}</AccountMenuItem>
    </>
  );
  // The dialog loads right after the page; a click before that opens the search page instead.
  const openSearch = () => {
    if (document.documentElement.dataset.searchReady) document.dispatchEvent(new CustomEvent("open-search"));
    else router.push("/search");
  };

  // Collapsing only animates the width: every row keeps its icon in the same place and the labels
  // fade, so nothing jumps. The toggle is pinned to the right edge, so it slides with the panel and
  // ends up where the logo was. Called as a function (not <Sidebar />): a component defined inside
  // this render would be remounted on every render, which cancels the transitions.
  const collapsed = sidebarCollapsed || isTablet;
  const fade = collapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200";
  const renderSidebar = (canToggle: boolean) => (
    <>
      <div className="relative flex h-16 shrink-0 items-center border-b border-border px-3">
        <Link href="/dashboard" aria-label={t("nav.homeAria")}
          className={`px-2.5 text-xl ${WORDMARK_CLASS} whitespace-nowrap transition-opacity ${collapsed && canToggle ? "pointer-events-none opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>
          <span className="text-primary">SU</span><span className={`transition-opacity ${fade}`}>per</span>
        </Link>
        {canToggle && (
          <Button variant="ghost" size="icon" onClick={toggleSidebar} aria-label={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
            className="absolute inset-y-0 right-4 my-auto text-muted-foreground hover:text-foreground">
            <PanelLeftClose className={`size-5 transition-transform duration-300 ${collapsed ? "rotate-180" : ""}`} />
          </Button>
        )}
      </div>

      <nav aria-label={t("nav.main")} className="flex-1 space-y-1 overflow-x-hidden overflow-y-auto px-3 py-4">
        {MAIN.map(({ href, icon: Icon, label }) => (
          <NavItem key={href} href={href} icon={<Icon size={20} />} label={label} active={isActive(href)} collapsed={collapsed} />
        ))}
        <div className="pt-3">
          <CreateMenu collapsed={collapsed} />
        </div>
      </nav>

      <div className="shrink-0 space-y-1 overflow-hidden border-t border-border px-3 py-3">
        {role === "SuperAdmin" && (
          <NavItem href="/admin" icon={<ShieldAlert size={20} />} label={t("nav.admin")} active={isActive("/admin")} collapsed={collapsed} />
        )}
        {/* You: profile, settings, feedback, legal and log out live in one account menu. */}
        <Popover open={accountOpen} onOpenChange={setAccountOpen}>
          <PopoverTrigger render={
            <button type="button" title={collapsed ? t("nav.account") : undefined} aria-label={t("nav.accountMenu")}
              className={`flex w-full items-center gap-3 rounded-xl py-2 text-left transition-colors hover:bg-muted ${collapsed ? "px-[7px]" : "px-2"} ${pathname.startsWith("/profile") || pathname.startsWith("/settings") ? "bg-muted" : ""}`}>
              <PersonAvatar name={user.displayName || user.username} src={user.photoURL} size={34} />
              <span className={`min-w-0 flex-1 leading-tight transition-opacity ${fade}`}>
                <span className="block truncate text-sm font-semibold">{user.displayName || user.username}</span>
                <span className="block truncate text-xs text-muted-foreground">@{user.username}</span>
              </span>
              <ChevronsUpDown className={`size-4 shrink-0 text-muted-foreground transition-opacity ${collapsed ? "opacity-0" : "opacity-100"}`} />
            </button>
          } />
          <PopoverContent side="top" align="start" className="w-60 p-1">
            {accountMenu(() => setAccountOpen(false), false)}
          </PopoverContent>
        </Popover>
      </div>
    </>
  );

  return (
    <div className="relative flex h-screen overflow-hidden bg-background print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Laptops and tablets: the sidebar */}
      <aside className={`${collapsed ? "w-[72px]" : "w-64"} hidden shrink-0 flex-col overflow-hidden border-r border-border bg-background transition-[width] duration-300 ease-out md:flex print:hidden`}>
        {renderSidebar(!isTablet)}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden print:block print:overflow-visible">
        {/* Top header: search and notifications (the wordmark too, on phones) */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border bg-background px-4 md:px-8 print:hidden">
          <Link href="/dashboard" aria-label={t("nav.homeAria")} className="md:hidden">
            <Wordmark className="text-lg" />
          </Link>
          <button type="button" onClick={openSearch}
            className="hidden h-10 w-full max-w-md items-center gap-2.5 rounded-xl bg-secondary px-3.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:flex">
            <Search className="size-4" />
            <span className="truncate">{t("nav.search")}</span>
          </button>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" className="text-foreground hover:bg-secondary md:hidden" aria-label={t("nav.searchAria")} onClick={openSearch}>
              <Search className="size-5" />
            </Button>
            <NotificationsDropdown />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto print:block print:overflow-visible">
          <div className="print:hidden">
            <EmailVerificationBanner />
            <SystemAnnouncements />
          </div>
          <main className="mx-auto w-full max-w-7xl flex-1 p-4 pb-24 md:p-8 md:pb-8 print:p-0">
            {children}
          </main>
        </div>
      </div>
      <GlobalSearchModal />
      {feedbackOpen && <FeedbackModal open={feedbackOpen} onOpenChange={setFeedbackOpen} />}

      {/* Phones: the More sheet, for the pages that don't fit in the bottom bar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative max-h-[85vh] w-full space-y-1 overflow-y-auto rounded-t-3xl bg-card p-4 pb-8 animate-in slide-in-from-bottom">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="text-lg font-bold">{t("nav.more")}</p>
              <Button variant="ghost" size="icon" onClick={() => setMobileMenuOpen(false)} aria-label={t("common.close")}>
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            </div>
            {accountMenu(() => setMobileMenuOpen(false), true)}
          </div>
        </div>
      )}

      {/* Phones: bottom bar */}
      <nav aria-label={t("nav.mainMobile")} className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around gap-0.5 border-t border-border bg-background px-1.5 pt-2 pb-safe shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.1)] md:hidden print:hidden">
        <MobileNavItem href="/dashboard" icon={<LayoutDashboard size={24} />} label={t("nav.homeShort")} active={isActive("/dashboard")} />
        <MobileNavItem href="/events" icon={<Calendar size={24} />} label={t("nav.events")} active={isActive("/events")} />
        <MobileNavItem href="/community" icon={<Users size={24} />} label={t("nav.communityShort")} active={isActive("/community")} />
        <MobileNavItem href="/people" icon={<UserSearch size={24} />} label={t("nav.people")} active={isActive("/people")} />
        <MobileNavItem href="/clubs" icon={<Folder size={24} />} label={t("nav.projects")} active={isActive("/clubs")} />
        <button type="button" onClick={() => setMobileMenuOpen(true)}
          className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl transition-all btn-spring ${ACCOUNT_PATHS.some((p) => pathname.startsWith(p)) ? "text-primary" : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"}`}>
          <div className="mb-1"><Menu size={24} /></div>
          <span className="text-[10px] leading-none font-bold">{t("nav.more")}</span>
        </button>
      </nav>
    </div>
  );
}

// First load (auth and account): the wordmark, gently pulsing.
function FullScreenLoader() {
  const t = useTranslations("common");
  return (
    <div className="flex h-screen items-center justify-center bg-background" aria-busy="true" aria-label={t("loading")}>
      <Wordmark className="animate-pulse text-3xl" />
    </div>
  );
}

function MobileNavItem({ href, icon, label, active }: { href: string; icon: React.ReactNode; label: string; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl transition-all btn-spring ${active ? "text-primary" : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"}`}>
      <div className={`mb-1 transition-transform ${active ? "scale-110" : ""}`}>{icon}</div>
      <span className="max-w-full truncate text-[10px] leading-none font-bold">{label}</span>
    </Link>
  );
}

function NavItem({ href, icon, label, active, collapsed }: { href: string; icon: React.ReactNode; label: string; active: boolean; collapsed: boolean }) {
  return (
    <Link href={href} title={collapsed ? label : undefined} aria-current={active ? "page" : undefined}
      className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${active ? "bg-primary text-primary-foreground shadow-sm shadow-primary/20" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
      <span className="shrink-0">{icon}</span>
      <span className={`transition-opacity ${collapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>{label}</span>
    </Link>
  );
}

// Light, Dark or Auto (match the device), saved on this device.
function AppearancePicker() {
  const t = useTranslations("nav");
  const [theme, setTheme] = useTheme();
  const options = [
    { value: "light", icon: Sun, label: t("themeLight") },
    { value: "dark", icon: Moon, label: t("themeDark") },
    { value: "auto", icon: Monitor, label: t("themeAuto") },
  ] as const;
  return (
    <div className="px-3 py-1.5">
      <p className="pb-1.5 text-xs font-semibold text-muted-foreground">{t("appearance")}</p>
      <div role="radiogroup" aria-label={t("appearance")} className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
        {options.map(({ value, icon: Icon, label }) => (
          <button key={value} type="button" role="radio" aria-checked={theme === value} onClick={() => setTheme(value)}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${theme === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function AccountMenuItem({ href, icon, children, onClick, destructive = false }: {
  href?: string; icon: React.ReactNode; children: React.ReactNode; onClick?: () => void; destructive?: boolean;
}) {
  const className = `flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors [&_svg]:size-4 ${destructive ? "text-destructive hover:bg-destructive/10" : "text-foreground hover:bg-muted"}`;
  return href ? (
    <Link href={href} onClick={onClick} className={className}>{icon}{children}</Link>
  ) : (
    <button type="button" onClick={onClick} className={className}>{icon}{children}</button>
  );
}
