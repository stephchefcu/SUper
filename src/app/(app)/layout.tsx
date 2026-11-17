"use client";

import Link from "next/link";
import { Home, CalendarDays, Folder, Users, User, ShieldAlert, LogOut, Menu, X, Search, Clock, RotateCcw, Mail, MessageSquare, ChevronDown, FileText, UserSearch, BookOpen, Sun, Moon, Monitor, Settings as SettingsIcon } from "lucide-react";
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
import { Wordmark } from "@/components/auth-shell";
import { TOP_TAB_CLASS, TOP_TAB_OFF, TOP_TAB_ON } from "@/components/top-tab";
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
  // The top bar's tabs (laptop). Phones get Home, Events, Community, People and Projects in the
  // bottom bar, the rest under More.
  const MAIN = [
    { href: "/dashboard", icon: Home, label: t("nav.home") },
    { href: "/people", icon: UserSearch, label: t("nav.people") },
    { href: "/events", icon: CalendarDays, label: t("nav.events") },
    { href: "/clubs", icon: Folder, label: t("nav.projects") },
    { href: "/community", icon: Users, label: t("nav.community") },
  ];
  const ACCOUNT_PATHS = ["/profile", "/admin"];
  const accountActive = ACCOUNT_PATHS.some((p) => pathname.startsWith(p));

  // You: profile, admin, appearance, language, feedback, legal and log out, in the
  // account menu (laptop) and the More sheet (phones).
  const accountMenu = (close: () => void) => (
    <>
      <AccountMenuItem href="/profile" icon={<User />} onClick={close}>{t("nav.myProfile")}</AccountMenuItem>
      <AccountMenuItem href="/settings" icon={<SettingsIcon />} onClick={close}>{t("nav.settings")}</AccountMenuItem>
      {role === "SuperAdmin" && <AccountMenuItem href="/admin" icon={<ShieldAlert />} onClick={close}>{t("nav.adminPortal")}</AccountMenuItem>}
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

  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-background print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Top bar (design: SUper "Top bar"): logo, search, tabs, notifications and you */}
      <header className="z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-card px-4 lg:gap-4 lg:px-7 print:hidden">
        <Link href="/dashboard" aria-label={t("nav.homeAria")} className="shrink-0">
          <Wordmark className="text-[26px] lg:text-[30px]" />
        </Link>
        <button type="button" onClick={openSearch}
          className="hidden h-10 w-full max-w-[280px] min-w-0 items-center gap-2 rounded-[10px] bg-background px-3 text-sm text-muted-foreground transition-colors hover:text-foreground lg:flex">
          <Search className="size-4 shrink-0" strokeWidth={2.2} />
          <span className="truncate">{t("nav.search")}</span>
        </button>

        <nav aria-label={t("nav.main")} className="ml-auto hidden h-16 items-stretch lg:flex">
          {MAIN.map(({ href, icon: Icon, label }) => (
            <Link key={href} href={href} title={label} aria-label={label} aria-current={isActive(href) ? "page" : undefined}
              className={`${TOP_TAB_CLASS} ${isActive(href) ? TOP_TAB_ON : TOP_TAB_OFF}`}>
              <Icon className="size-6" strokeWidth={2} />
              <span aria-hidden className="hidden xl:block">{label}</span>
            </Link>
          ))}
          <NotificationsDropdown asTab />
          <CreateMenu />
          <Popover open={accountOpen} onOpenChange={setAccountOpen}>
            <PopoverTrigger render={
              <button type="button" aria-label={t("nav.accountMenu")} className={`${TOP_TAB_CLASS} ${accountActive || accountOpen ? TOP_TAB_ON : TOP_TAB_OFF}`}>
                <PersonAvatar name={user.displayName || user.username} src={user.photoURL} size={24} />
                <span className="hidden items-center gap-0.5 xl:flex">{t("nav.account")}<ChevronDown className="size-3" strokeWidth={3} /></span>
              </button>
            } />
            <PopoverContent side="bottom" align="end" className="w-64 p-1">
              <Link href="/profile" onClick={() => setAccountOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted">
                <PersonAvatar name={user.displayName || user.username} src={user.photoURL} size={40} />
                <span className="min-w-0 leading-tight">
                  <span className="block truncate font-semibold text-heading">{user.displayName || user.username}</span>
                  <span className="block truncate text-xs text-muted-foreground">@{user.username}</span>
                </span>
              </Link>
              <div className="my-1 h-px bg-border" />
              {accountMenu(() => setAccountOpen(false))}
            </PopoverContent>
          </Popover>
        </nav>

        {/* Phones and tablets: search and notifications; everything else is in the bottom bar */}
        <div className="ml-auto flex items-center gap-1 lg:hidden">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground" aria-label={t("nav.searchAria")} onClick={openSearch}>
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
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 pb-24 md:p-8 lg:pb-8 print:p-0">
          {children}
        </main>
      </div>
      <GlobalSearchModal />
      {feedbackOpen && <FeedbackModal open={feedbackOpen} onOpenChange={setFeedbackOpen} />}

      {/* Phones: the More sheet, for the pages that don't fit in the bottom bar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative max-h-[85vh] w-full space-y-1 overflow-y-auto rounded-t-3xl bg-card p-4 pb-8 animate-in slide-in-from-bottom">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="font-brand text-2xl font-semibold text-heading">{t("nav.more")}</p>
              <Button variant="ghost" size="icon" onClick={() => setMobileMenuOpen(false)} aria-label={t("common.close")}>
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            </div>
            {accountMenu(() => setMobileMenuOpen(false))}
          </div>
        </div>
      )}

      {/* Phones: bottom bar */}
      <nav aria-label={t("nav.mainMobile")} className="print:hidden fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around gap-0.5 border-t border-border bg-card px-1.5 pt-1.5 pb-safe shadow-[0_-4px_16px_rgba(1,33,105,0.08)] lg:hidden">
        <MobileNavItem href="/dashboard" icon={<Home size={24} />} label={t("nav.homeShort")} active={isActive("/dashboard")} />
        <MobileNavItem href="/events" icon={<CalendarDays size={24} />} label={t("nav.events")} active={isActive("/events")} />
        <MobileNavItem href="/community" icon={<Users size={24} />} label={t("nav.communityShort")} active={isActive("/community")} />
        <MobileNavItem href="/people" icon={<UserSearch size={24} />} label={t("nav.people")} active={isActive("/people")} />
        <MobileNavItem href="/clubs" icon={<Folder size={24} />} label={t("nav.projects")} active={isActive("/clubs")} />
        <button type="button" onClick={() => setMobileMenuOpen(true)}
          className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] leading-none btn-spring ${ACCOUNT_PATHS.some((p) => pathname.startsWith(p)) ? "font-bold text-heading" : "font-semibold text-muted-foreground"}`}>
          <Menu size={24} />
          {t("nav.more")}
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
      className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] leading-none btn-spring ${active ? "font-bold text-heading" : "font-semibold text-muted-foreground hover:text-heading"}`}>
      {icon}
      <span className="max-w-full truncate">{label}</span>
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
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${theme === value ? "bg-card text-heading shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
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
