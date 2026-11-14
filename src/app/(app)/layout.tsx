"use client";

import Link from "next/link";
import { LayoutDashboard, Calendar, Folder, Users, Gamepad2, Sparkles, User, ShieldAlert, LogOut, Menu, X, Search, PanelLeftClose, Clock, RotateCcw, Mail, MessageSquare, ChevronsUpDown, FileText, MessagesSquare, UserSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationsDropdown } from "@/components/notifications-dropdown";
import { FeedbackModal } from "@/components/feedback-modal";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PersonAvatar } from "@/components/person-avatar";
import { GlobalSearchModal } from "@/components/global-search-modal";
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
import { useTranslations } from "next-intl";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useUsageTracking } from "@/lib/usage";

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
  // Phones: tapping Community opens its sections to pick from
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem("sidebarCollapsed") === "true") setSidebarCollapsed(true);
    } catch { /* storage unavailable */ }
  }, []);

  // Tablet (768-1023px): the sidebar is always icon-only (UI/UX: Responsive Breakpoints).
  const [isTablet, setIsTablet] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px) and (max-width: 1023px)");
    const update = () => setIsTablet(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem("sidebarCollapsed", next.toString()); } catch { /* storage unavailable */ }
      return next;
    });
  };

  useEffect(() => {
    if (!loading) {
      if (gateState === "unauthenticated") {
        router.push("/");
      } else if (gateState === "needs_username") {
        router.push("/claim");
      }
    }
  }, [gateState, loading, router]);

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Loading state
  if (loading || gateState === "loading") {
    return <FullScreenLoader />;
  }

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

  // Collapsing only animates the width: every row keeps its icon in the same place and the labels
  // fade, so nothing jumps. The toggle is pinned to the right edge, so it slides with the panel and
  // ends up where the logo was. Called as a function (not <Sidebar />): a component defined inside
  // this render would be remounted on every render, which cancels the transitions.
  const renderSidebar = (isCollapsed: boolean, canToggle: boolean) => (
    <>
      <div className="relative flex h-16 shrink-0 items-center border-b border-border px-3">
        <Link href="/dashboard" aria-label={t("nav.homeAria")}
          className={`px-2.5 text-xl ${WORDMARK_CLASS} whitespace-nowrap transition-opacity ${isCollapsed && canToggle ? "pointer-events-none opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>
          <span className="text-primary">SU</span><span className={`transition-opacity ${isCollapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>per</span>
        </Link>
        {canToggle && (
          <Button variant="ghost" size="icon" onClick={toggleSidebar} aria-label={isCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
            className="absolute inset-y-0 right-4 my-auto text-muted-foreground hover:text-foreground">
            <PanelLeftClose className={`size-5 transition-transform duration-300 ${isCollapsed ? "rotate-180" : ""}`} />
          </Button>
        )}
      </div>

      <nav aria-label={t("nav.main")} className="flex-1 space-y-1 overflow-x-hidden overflow-y-auto px-3 py-4">
        <NavItem isCollapsed={isCollapsed} href="/dashboard" icon={<LayoutDashboard size={20} />} label={t("nav.dashboard")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/events" icon={<Calendar size={20} />} label={t("nav.events")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/projects" icon={<Folder size={20} />} label={t("nav.projects")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/community" icon={<Users size={20} />} label={t("nav.community")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/sugram" icon={<MessagesSquare size={20} />} label={t("nav.sugram")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/people" icon={<UserSearch size={20} />} label={t("nav.people")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/minigames" icon={<Gamepad2 size={20} />} label={t("nav.games")} pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/mindspark" icon={<Sparkles size={20} />} label={t("nav.mindspark")} pathname={pathname} />
      </nav>

      <div className="shrink-0 space-y-1 overflow-hidden border-t border-border px-3 py-3">
        {role === "SuperAdmin" && (
          <NavItem isCollapsed={isCollapsed} href="/admin" icon={<ShieldAlert size={20} />} label={t("nav.admin")} pathname={pathname} />
        )}
        {/* You: profile, feedback, legal and log out live in one account menu. */}
        <Popover open={accountOpen} onOpenChange={setAccountOpen}>
          <PopoverTrigger render={
            <button type="button" title={isCollapsed ? t("nav.account") : undefined} aria-label={t("nav.accountMenu")}
              className={`flex w-full items-center gap-3 rounded-xl py-2 text-left transition-colors hover:bg-muted ${isCollapsed ? "px-[7px]" : "px-2"} ${pathname.startsWith("/profile") ? "bg-muted" : ""}`}>
              <PersonAvatar name={user.displayName || user.username} src={user.photoURL} size={34} />
              <span className={`min-w-0 flex-1 leading-tight transition-opacity ${isCollapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>
                <span className="block truncate text-sm font-semibold">{user.displayName || user.username}</span>
                <span className="block truncate text-xs text-muted-foreground">@{user.username}</span>
              </span>
              <ChevronsUpDown className={`size-4 shrink-0 text-muted-foreground transition-opacity ${isCollapsed ? "opacity-0" : "opacity-100"}`} />
            </button>
          } />
          <PopoverContent side="top" align="start" className="w-56 p-1">
            <AccountMenuItem href="/profile" icon={<User />} onClick={() => setAccountOpen(false)}>{t("nav.myProfile")}</AccountMenuItem>
            <AccountMenuItem icon={<MessageSquare />} onClick={() => { setAccountOpen(false); setFeedbackOpen(true); }}>{t("nav.sendFeedback")}</AccountMenuItem>
            <AccountMenuItem href="/terms" icon={<FileText />} onClick={() => setAccountOpen(false)}>{t("nav.termsAndPrivacy")}</AccountMenuItem>
            <div className="my-1 h-px bg-border" />
            <LanguageSwitcher onPicked={() => setAccountOpen(false)} />
            <div className="my-1 h-px bg-border" />
            <AccountMenuItem icon={<LogOut />} onClick={() => { setAccountOpen(false); logOut(); }} destructive>{t("common.logOut")}</AccountMenuItem>
          </PopoverContent>
        </Popover>
      </div>
    </>
  );

  return (
    <div className="flex h-screen bg-background overflow-hidden relative">
      {/* Desktop Sidebar */}
      <aside className={`${sidebarCollapsed || isTablet ? "w-[72px]" : "w-64"} hidden shrink-0 flex-col overflow-hidden border-r border-border bg-background transition-[width] duration-300 ease-out md:flex`}>
        {renderSidebar(sidebarCollapsed || isTablet, !isTablet)}
      </aside>

      {/* Mobile [ More ] sheet: the pages that don't fit in the bottom tab bar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-full bg-white rounded-t-3xl p-4 pb-8 space-y-1 animate-in slide-in-from-bottom">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="font-bold text-lg">{t("nav.more")}</p>
              <Button variant="ghost" size="icon" onClick={() => setMobileMenuOpen(false)} aria-label={t("common.close")}>
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            </div>
            <NavItem href="/people" icon={<UserSearch size={20} />} label={t("nav.people")} pathname={pathname} />
            <NavItem href="/minigames" icon={<Gamepad2 size={20} />} label={t("nav.games")} pathname={pathname} />
            <NavItem href="/mindspark" icon={<Sparkles size={20} />} label={t("nav.mindspark")} pathname={pathname} />
            <NavItem href="/profile" icon={<User size={20} />} label={t("nav.myProfile")} pathname={pathname} />
            {(user.role || "Student") === "SuperAdmin" && (
              <NavItem href="/admin" icon={<ShieldAlert size={20} />} label={t("nav.adminPortal")} pathname={pathname} />
            )}
            <button onClick={() => { setMobileMenuOpen(false); setFeedbackOpen(true); }} className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
              <MessageSquare size={20} /> {t("nav.sendFeedback")}
            </button>
            <div className="flex gap-4 px-3 py-2.5 text-sm font-semibold text-muted-foreground">
              <Link href="/terms" className="hover:text-foreground">{t("nav.terms")}</Link>
              <Link href="/privacy" className="hover:text-foreground">{t("nav.privacy")}</Link>
            </div>
            <div className="border-t border-border pt-1">
              <LanguageSwitcher onPicked={() => setMobileMenuOpen(false)} />
            </div>
            <button onClick={logOut} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm font-semibold text-destructive hover:bg-destructive/10">
              <LogOut size={20} /> {t("common.logOut")}
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top Header */}
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-4 md:px-8">
          <Link href="/dashboard" aria-label={t("nav.homeAria")} className="md:hidden">
            <Wordmark className="text-lg" />
          </Link>
          <button
            type="button"
            className="hidden h-10 w-full max-w-md items-center gap-2.5 rounded-xl bg-secondary px-3.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:flex"
            onClick={() => document.dispatchEvent(new CustomEvent("open-search"))}
          >
            <Search className="size-4" />
            <span>{t("nav.search")}</span>
          </button>
          <div className="flex items-center gap-2">
            {/* Mobile Search Icon */}
            <Button 
              variant="ghost" 
              size="icon" 
              className="md:hidden text-foreground hover:bg-secondary"
              aria-label={t("nav.searchAria")}
              onClick={() => document.dispatchEvent(new CustomEvent("open-search"))}
            >
              <Search className="h-5 w-5" />
            </Button>

            <NotificationsDropdown />
          </div>
        </header>

        <div className="flex-1 overflow-y-auto bg-background flex flex-col min-h-0">
          <EmailVerificationBanner />
          <SystemAnnouncements />
          <main className="flex-1 p-4 md:p-8 pb-24 md:pb-8">
            {children}
          </main>
        </div>
      </div>
      <GlobalSearchModal />
      <FeedbackModal open={feedbackOpen} onOpenChange={setFeedbackOpen} />

      {/* Mobile Bottom Navigation */}
      <nav aria-label={t("nav.mainMobile")} className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-border flex items-center justify-around gap-0.5 pb-safe pt-2 px-1.5 z-40 shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.1)]">
        <MobileNavItem href="/dashboard" icon={<LayoutDashboard size={24} />} label={t("nav.home")} pathname={pathname} />
        <MobileNavItem href="/events" icon={<Calendar size={24} />} label={t("nav.events")} pathname={pathname} />
        <MobileNavItem href="/community" icon={<Users size={24} />} label={t("nav.community")} pathname={pathname} />
        <MobileNavItem href="/sugram" icon={<MessagesSquare size={24} />} label={t("nav.sugram")} pathname={pathname} />
        <MobileNavItem href="/projects" icon={<Folder size={24} />} label={t("nav.projects")} pathname={pathname} />
        <button
          onClick={() => setMobileMenuOpen(true)}
          className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl transition-all btn-spring ${["/minigames", "/mindspark", "/profile", "/admin"].some(p => pathname.startsWith(p)) ? "text-primary" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"}`}
        >
          <div className="mb-1"><Menu size={24} /></div>
          <span className="text-[10px] font-bold leading-none">{t("nav.more")}</span>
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

function MobileNavItem({ href, icon, label, pathname }: { href: string; icon: React.ReactNode; label: string; pathname: string }) {
  const isActive = pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
  return (
    <Link href={href} className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl transition-all btn-spring ${isActive ? "text-primary" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"}`}>
      <div className={`mb-1 transition-transform ${isActive ? "scale-110" : ""}`}>{icon}</div>
      <span className="text-[10px] font-bold leading-none">{label}</span>
    </Link>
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

function NavItem({ href, icon, label, pathname, isCollapsed }: { href: string; icon: React.ReactNode; label: string; pathname: string; isCollapsed?: boolean }) {
  const isActive = pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
  return (
    <Link href={href} title={isCollapsed ? label : undefined} aria-current={isActive ? "page" : undefined}
      className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${isActive ? "bg-primary text-primary-foreground shadow-sm shadow-primary/20" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
      <span className="shrink-0">{icon}</span>
      <span className={`transition-opacity ${isCollapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>{label}</span>
    </Link>
  );
}
