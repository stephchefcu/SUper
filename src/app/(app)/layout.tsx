"use client";

import Link from "next/link";
import { LayoutDashboard, Calendar, Folder, User, ShieldAlert, LogOut, Menu, X, Search, Clock, RotateCcw, Mail, MessageSquare, ChevronDown, FileText, UserSearch, BookOpen, Settings as SettingsIcon } from "lucide-react";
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
import { TITLE_FONT } from "@/components/page-header";
import { useTranslations } from "next-intl";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LANGUAGES_SHOWN } from "@/i18n/locales";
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
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-4 text-center">
        <ShieldAlert className="w-16 h-16 text-destructive mb-4" />
        <h1 className={`mb-2 text-3xl md:text-4xl ${TITLE_FONT}`}>{t("gate.suspendedTitle")}</h1>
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
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-4 text-center">
        <Clock className="w-16 h-16 text-warning mb-4" />
        <h1 className={`mb-2 text-3xl md:text-4xl ${TITLE_FONT}`}>{t("gate.deletionTitle")}</h1>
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
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-4 text-center">
        <h1 className={`mb-2 text-3xl md:text-4xl ${TITLE_FONT}`}>{t("gate.termsTitle")}</h1>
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
  // The top bar's tabs (laptops and tablets). Phones get the same four in the bottom bar, the rest
  // under More.
  const MAIN = [
    { href: "/dashboard", icon: LayoutDashboard, label: t("nav.home") },
    { href: "/events", icon: Calendar, label: t("nav.events") },
    { href: "/clubs", icon: Folder, label: t("nav.projects") },
    { href: "/people", icon: UserSearch, label: t("nav.people") },
  ];
  const ACCOUNT_PATHS = ["/profile", "/admin", "/settings"];
  // Phones: pages you fill in or work at (create or edit an event, start a club, the door scanner)
  // take the whole screen, without the bottom tab bar. Each has its own Cancel or back link.
  const focused = FOCUSED_PAGES.test(pathname);

  // You: profile, settings, language, feedback, legal and log out, in the top bar's
  // account menu and the More sheet (phones, which also lists Admin).
  const accountMenu = (close: () => void, withAdmin: boolean) => (
    <>
      <AccountMenuItem href="/profile" icon={<User />} onClick={close}>{t("nav.myProfile")}</AccountMenuItem>
      <AccountMenuItem href="/settings" icon={<SettingsIcon />} onClick={close}>{t("nav.settings")}</AccountMenuItem>
      {withAdmin && role === "SuperAdmin" && <AccountMenuItem href="/admin" icon={<ShieldAlert />} onClick={close}>{t("nav.adminPortal")}</AccountMenuItem>}
      <div className="my-1 h-px bg-border" />
      {LANGUAGES_SHOWN && <><LanguageSwitcher onPicked={close} /><div className="my-1 h-px bg-border" /></>}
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
    <div data-focused={focused || undefined} className="relative flex h-dvh overflow-hidden bg-background print:block print:h-auto print:overflow-visible print:bg-white">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden print:block print:overflow-visible">
        {/* Top bar. Laptops and tablets: wordmark, search, the four tabs, the bell, your account and
            Create, across the page (no sidebar, so pages get the full width). Phones: wordmark,
            search and the bell; the tabs are in the bottom bar. */}
        <header className="shrink-0 border-b border-border bg-background print:hidden">
          <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-4 md:px-8">
            <Link href="/dashboard" aria-label={t("nav.homeAria")} className="shrink-0">
              <Wordmark className="text-lg md:text-xl" />
            </Link>
            <button type="button" onClick={openSearch}
              className="hidden h-10 w-full max-w-xs items-center gap-2.5 rounded-xl bg-secondary px-3.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:flex">
              <Search className="size-4" />
              <span className="truncate">{t("nav.search")}</span>
            </button>
            <div className="flex-1" />
            <Button variant="ghost" size="icon" className="text-foreground hover:bg-secondary lg:hidden" aria-label={t("nav.searchAria")} onClick={openSearch}>
              <Search className="size-5" />
            </Button>
            <nav aria-label={t("nav.main")} className="hidden h-16 items-stretch md:flex">
              {MAIN.map(({ href, icon: Icon, label }) => (
                <TopNavItem key={href} href={href} icon={<Icon size={20} />} label={label} active={isActive(href)} />
              ))}
              {role === "SuperAdmin" && (
                <TopNavItem href="/admin" icon={<ShieldAlert size={20} />} label={t("nav.admin")} active={isActive("/admin")} />
              )}
            </nav>
            <NotificationsDropdown />
            {/* You: profile, settings, feedback, legal and log out live in one account menu. */}
            <Popover open={accountOpen} onOpenChange={setAccountOpen}>
              <PopoverTrigger render={
                <button type="button" aria-label={t("nav.accountMenu")}
                  className={`hidden items-center gap-1 rounded-full p-1 pr-1.5 transition-colors hover:bg-muted md:flex ${pathname.startsWith("/profile") || pathname.startsWith("/settings") ? "bg-muted" : ""}`}>
                  <span aria-hidden className="shrink-0"><PersonAvatar name={user.displayName || user.username} src={user.photoURL} size={32} /></span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                </button>
              } />
              <PopoverContent side="bottom" align="end" className="w-64 p-1">
                <Link href="/profile" onClick={() => setAccountOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-muted">
                  <PersonAvatar name={user.displayName || user.username} src={user.photoURL} size={40} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-sm font-semibold">{user.displayName || user.username}</span>
                    <span className="block truncate text-xs text-muted-foreground">@{user.username}</span>
                  </span>
                </Link>
                <div className="my-1 h-px bg-border" />
                {accountMenu(() => setAccountOpen(false), false)}
              </PopoverContent>
            </Popover>
            <div className="hidden md:block"><CreateMenu /></div>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto print:block print:overflow-visible">
          <div className="print:hidden">
            <EmailVerificationBanner />
            <SystemAnnouncements />
          </div>
          <main className="mx-auto w-full max-w-7xl flex-1 p-4 pb-below-nav md:p-8 md:pb-8 print:p-0">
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
          <div className="relative max-h-[85dvh] w-full space-y-1 overflow-y-auto overscroll-contain rounded-t-3xl bg-card p-4 pb-[calc(2rem+env(safe-area-inset-bottom))] animate-in slide-in-from-bottom">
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

      {/* Phones: bottom bar (not on the full-screen pages) */}
      {!focused && <nav data-tab-bar aria-label={t("nav.mainMobile")} className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around gap-0.5 border-t border-border bg-background pt-2 pr-[max(0.375rem,env(safe-area-inset-right))] pb-safe pl-[max(0.375rem,env(safe-area-inset-left))] shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.1)] md:hidden print:hidden">
        <MobileNavItem href="/dashboard" icon={<LayoutDashboard size={24} />} label={t("nav.homeShort")} active={isActive("/dashboard")} />
        <MobileNavItem href="/events" icon={<Calendar size={24} />} label={t("nav.events")} active={isActive("/events")} />
        <MobileNavItem href="/clubs" icon={<Folder size={24} />} label={t("nav.projects")} active={isActive("/clubs")} />
        <MobileNavItem href="/people" icon={<UserSearch size={24} />} label={t("nav.people")} active={isActive("/people")} />
        <button type="button" onClick={() => setMobileMenuOpen(true)}
          className={`flex h-14 min-w-0 flex-auto flex-col items-center justify-center rounded-2xl transition-all btn-spring ${ACCOUNT_PATHS.some((p) => pathname.startsWith(p)) ? "text-primary" : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"}`}>
          <div className="mb-1"><Menu size={24} /></div>
          <span className="text-[10px] leading-none font-bold">{t("nav.more")}</span>
        </button>
      </nav>}
    </div>
  );
}

const FOCUSED_PAGES = /^\/(events\/create|clubs\/create|events\/[^/]+\/(edit|door))\/?$/;

// First load (auth and account): the wordmark, gently pulsing.
function FullScreenLoader() {
  const t = useTranslations("common");
  return (
    <div className="flex h-dvh items-center justify-center bg-background" aria-busy="true" aria-label={t("loading")}>
      <Wordmark className="animate-pulse text-3xl" />
    </div>
  );
}

function MobileNavItem({ href, icon, label, active }: { href: string; icon: React.ReactNode; label: string; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={`flex h-14 min-w-0 flex-auto flex-col items-center justify-center rounded-2xl transition-all btn-spring ${active ? "text-primary" : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"}`}>
      <div className={`mb-1 transition-transform ${active ? "scale-110" : ""}`}>{icon}</div>
      <span className="max-w-full truncate text-[10px] leading-none font-bold">{label}</span>
    </Link>
  );
}

// A top bar tab: icon over its name, underlined when it's the page you're on.
function TopNavItem({ href, icon, label, active }: { href: string; icon: React.ReactNode; label: string; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={`flex w-[72px] flex-col items-center justify-center gap-1 border-b-2 text-xs font-semibold transition-colors lg:w-20 ${active ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
      <span className="shrink-0">{icon}</span>
      <span className="max-w-full truncate leading-none">{label}</span>
    </Link>
  );
}

function AccountMenuItem({ href, icon, children, onClick, destructive = false }: {
  href?: string; icon: React.ReactNode; children: React.ReactNode; onClick?: () => void; destructive?: boolean;
}) {
  const className = `flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium max-md:py-3 max-md:text-base transition-colors [&_svg]:size-4 ${destructive ? "text-destructive hover:bg-destructive/10" : "text-foreground hover:bg-muted"}`;
  return href ? (
    <Link href={href} onClick={onClick} className={className}>{icon}{children}</Link>
  ) : (
    <button type="button" onClick={onClick} className={className}>{icon}{children}</button>
  );
}
