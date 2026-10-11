"use client";

import Link from "next/link";
import { LayoutDashboard, Calendar, Folder, Users, Gamepad2, Sparkles, User, ShieldAlert, LogOut, Menu, X, Search, PanelLeftClose, Clock, RotateCcw, Mail, MessageSquare, ChevronsUpDown, FileText, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationsDropdown } from "@/components/notifications-dropdown";
import { FeedbackModal } from "@/components/feedback-modal";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PersonAvatar } from "@/components/person-avatar";
import { GlobalSearchModal } from "@/components/global-search-modal";
import { SystemAnnouncements } from "@/components/system-announcements";
import { EmailVerificationBanner } from "@/components/email-verification-banner";
import { useAuth } from "@/components/auth-provider";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { COMMUNITY_SECTIONS } from "@/lib/post-types";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { toast } from "sonner";
import { errorText } from "@/lib/errors";
import { Wordmark, WORDMARK_CLASS } from "@/components/auth-shell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, gateState, logOut, reloadUser } = useAuth();
  const [restoring, setRestoring] = useState(false);

  const [acceptingTerms, setAcceptingTerms] = useState(false);
  const acceptTerms = async () => {
    setAcceptingTerms(true);
    try {
      await httpsCallable(functions, "acceptTerms")();
      await reloadUser();
    } catch (e) {
      toast.error(errorText(e, "Could not save your answer. Please try again."));
    } finally {
      setAcceptingTerms(false);
    }
  };

  const restoreAccount = async () => {
    setRestoring(true);
    try {
      await httpsCallable(functions, "restoreAccount")();
      await reloadUser();
      toast.success("Welcome back! Your account has been restored.");
    } catch (e) {
      toast.error(errorText(e, "Could not restore your account."));
    } finally {
      setRestoring(false);
    }
  };
  const router = useRouter();
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Phones: tapping Community opens its sections to pick from
  const [communityMenuOpen, setCommunityMenuOpen] = useState(false);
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
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">Your account has been suspended</h1>
        {suspensionReason && (
          <p className="text-foreground font-medium max-w-md mb-2">
            Reason: {suspensionReason}
          </p>
        )}
        <p className="text-muted-foreground max-w-md">
          If you think this is a mistake, contact support.
        </p>
        <div className="flex gap-3 mt-8">
          <Button
      variant="outline"

      onClick={() => {
       const email = user?.email || "";
       window.location.href = `mailto:support@satashkent.uz?subject=Account%20Suspension%20Appeal&body=Account%20email:%20${encodeURIComponent(email)}`;
      }}
     >
            <Mail className="w-4 h-4 mr-2" /> Contact Support
          </Button>
          <Button onClick={logOut} variant="ghost" className="text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> Log Out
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
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">Account pending deletion</h1>
        <p className="text-muted-foreground max-w-md">
          Your account is scheduled for permanent deletion
          {deletionDate ? ` on ${deletionDate.toLocaleDateString([], { dateStyle: "medium" })}` : " within 14 days"}.
          You can restore your account before then. Event registrations you had were cancelled and are not restored.
        </p>
        <div className="flex gap-3 mt-8">
          <Button onClick={restoreAccount} disabled={restoring}>
            <RotateCcw className="w-4 h-4 mr-2" /> {restoring ? "Restoring…" : "Restore my account"}
          </Button>
          <Button onClick={logOut} variant="ghost" className="text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> Log Out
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
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">We&apos;ve updated our Terms</h1>
        <p className="text-muted-foreground max-w-md">
          Please read the updated{" "}
          <Link href="/terms" target="_blank" className="text-primary font-bold underline">Terms of Service</Link> and{" "}
          <Link href="/privacy" target="_blank" className="text-primary font-bold underline">Privacy Policy</Link>{" "}
          and accept them to keep using SUper.
        </p>
        <div className="flex gap-3 mt-8">
          <Button onClick={acceptTerms} disabled={acceptingTerms}>
            {acceptingTerms ? "Saving…" : "Accept"}
          </Button>
          <Button onClick={logOut} variant="ghost" className="text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> Log Out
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
        <Link href="/dashboard" aria-label="SUper home"
          className={`px-2.5 text-xl ${WORDMARK_CLASS} whitespace-nowrap transition-opacity ${isCollapsed && canToggle ? "pointer-events-none opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>
          <span className="text-primary">SU</span><span className={`transition-opacity ${isCollapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>per</span>
        </Link>
        {canToggle && (
          <Button variant="ghost" size="icon" onClick={toggleSidebar} aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="absolute inset-y-0 right-4 my-auto text-muted-foreground hover:text-foreground">
            <PanelLeftClose className={`size-5 transition-transform duration-300 ${isCollapsed ? "rotate-180" : ""}`} />
          </Button>
        )}
      </div>

      <nav aria-label="Main" className="flex-1 space-y-1 overflow-x-hidden overflow-y-auto px-3 py-4">
        <NavItem isCollapsed={isCollapsed} href="/dashboard" icon={<LayoutDashboard size={20} />} label="Dashboard" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/events" icon={<Calendar size={20} />} label="Events" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/projects" icon={<Folder size={20} />} label="Projects" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/community" icon={<Users size={20} />} label="Community" pathname={pathname} />
        {/* Community's sections, listed under it while you're there */}
        {!isCollapsed && pathname.startsWith("/community") && (
          <Suspense><CommunitySections indent /></Suspense>
        )}
        <NavItem isCollapsed={isCollapsed} href="/sugram" icon={<MessagesSquare size={20} />} label="SUgram" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/minigames" icon={<Gamepad2 size={20} />} label="Games" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/mindspark" icon={<Sparkles size={20} />} label="MindSpark" pathname={pathname} />
      </nav>

      <div className="shrink-0 space-y-1 overflow-hidden border-t border-border px-3 py-3">
        {role === "SuperAdmin" && (
          <NavItem isCollapsed={isCollapsed} href="/admin" icon={<ShieldAlert size={20} />} label="Admin" pathname={pathname} />
        )}
        {/* You: profile, feedback, legal and log out live in one account menu. */}
        <Popover open={accountOpen} onOpenChange={setAccountOpen}>
          <PopoverTrigger render={
            <button type="button" title={isCollapsed ? "Account" : undefined} aria-label="Account menu"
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
            <AccountMenuItem href="/profile" icon={<User />} onClick={() => setAccountOpen(false)}>My profile</AccountMenuItem>
            <AccountMenuItem icon={<MessageSquare />} onClick={() => { setAccountOpen(false); setFeedbackOpen(true); }}>Send feedback</AccountMenuItem>
            <AccountMenuItem href="/terms" icon={<FileText />} onClick={() => setAccountOpen(false)}>Terms and privacy</AccountMenuItem>
            <div className="my-1 h-px bg-border" />
            <AccountMenuItem icon={<LogOut />} onClick={() => { setAccountOpen(false); logOut(); }} destructive>Log out</AccountMenuItem>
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
              <p className="font-bold text-lg">More</p>
              <Button variant="ghost" size="icon" onClick={() => setMobileMenuOpen(false)} aria-label="Close">
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            </div>
            <NavItem href="/minigames" icon={<Gamepad2 size={20} />} label="Games" pathname={pathname} />
            <NavItem href="/mindspark" icon={<Sparkles size={20} />} label="MindSpark" pathname={pathname} />
            <NavItem href="/profile" icon={<User size={20} />} label="My profile" pathname={pathname} />
            {(user.role || "Student") === "SuperAdmin" && (
              <NavItem href="/admin" icon={<ShieldAlert size={20} />} label="Admin portal" pathname={pathname} />
            )}
            <button onClick={() => { setMobileMenuOpen(false); setFeedbackOpen(true); }} className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
              <MessageSquare size={20} /> Send feedback
            </button>
            <div className="flex gap-4 px-3 py-2.5 text-sm font-semibold text-muted-foreground">
              <Link href="/terms" className="hover:text-foreground">Terms</Link>
              <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            </div>
            <button onClick={logOut} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm font-semibold text-destructive hover:bg-destructive/10">
              <LogOut size={20} /> Log Out
            </button>
          </div>
        </div>
      )}

      {/* Mobile Community sheet: pick a section */}
      {communityMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setCommunityMenuOpen(false)} />
          <div className="relative w-full space-y-1 rounded-t-3xl bg-white p-4 pb-8 animate-in slide-in-from-bottom">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="text-lg font-bold">Community</p>
              <Button variant="ghost" size="icon" onClick={() => setCommunityMenuOpen(false)} aria-label="Close">
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            </div>
            <Suspense><CommunitySections onPick={() => setCommunityMenuOpen(false)} withHints /></Suspense>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top Header */}
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-4 md:px-8">
          <Link href="/dashboard" aria-label="SUper home" className="md:hidden">
            <Wordmark className="text-lg" />
          </Link>
          <button
            type="button"
            className="hidden h-10 w-full max-w-md items-center gap-2.5 rounded-xl bg-secondary px-3.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:flex"
            onClick={() => document.dispatchEvent(new CustomEvent("open-search"))}
          >
            <Search className="size-4" />
            <span>Search people, projects, events</span>
          </button>
          <div className="flex items-center gap-2">
            {/* Mobile Search Icon */}
            <Button 
              variant="ghost" 
              size="icon" 
              className="md:hidden text-foreground hover:bg-secondary"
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
      <nav aria-label="Main (mobile)" className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-border flex items-center justify-around gap-0.5 pb-safe pt-2 px-1.5 z-40 shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.1)]">
        <MobileNavItem href="/dashboard" icon={<LayoutDashboard size={24} />} label="Home" pathname={pathname} />
        <MobileNavItem href="/events" icon={<Calendar size={24} />} label="Events" pathname={pathname} />
        <button type="button" onClick={() => setCommunityMenuOpen(true)} aria-haspopup="dialog"
          className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl transition-all btn-spring ${pathname.startsWith("/community") ? "text-primary" : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"}`}>
          <div className={`mb-1 transition-transform ${pathname.startsWith("/community") ? "scale-110" : ""}`}><Users size={24} /></div>
          <span className="text-[10px] font-bold leading-none">Community</span>
        </button>
        <MobileNavItem href="/sugram" icon={<MessagesSquare size={24} />} label="SUgram" pathname={pathname} />
        <MobileNavItem href="/projects" icon={<Folder size={24} />} label="Projects" pathname={pathname} />
        <button
          onClick={() => setMobileMenuOpen(true)}
          className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl transition-all btn-spring ${["/minigames", "/mindspark", "/profile", "/admin"].some(p => pathname.startsWith(p)) ? "text-primary" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"}`}
        >
          <div className="mb-1"><Menu size={24} /></div>
          <span className="text-[10px] font-bold leading-none">More</span>
        </button>
      </nav>
    </div>
  );
}

// First load (auth and account): the wordmark, gently pulsing.
function FullScreenLoader() {
  return (
    <div className="flex h-screen items-center justify-center bg-background" aria-busy="true" aria-label="Loading">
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

// Community's sections (For you, Everything, Posts, Looking for). Its own component: reading the
// address (?section=) needs a Suspense boundary, which the whole layout shouldn't wait on.
function CommunitySections({ indent = false, withHints = false, onPick }: { indent?: boolean; withHints?: boolean; onPick?: () => void }) {
  const pathname = usePathname();
  const current = useSearchParams().get("section") || "all";
  return (
    <div className={indent ? "ml-6 space-y-0.5 border-l border-border pl-2" : "space-y-1"}>
      {COMMUNITY_SECTIONS.map((s) => {
        const active = pathname.startsWith("/community") && current === s.slug;
        return (
          <Link key={s.slug} href={`/community?section=${s.slug}`} onClick={onPick} aria-current={active ? "page" : undefined}
            className={`block rounded-lg transition-colors ${indent ? "px-3 py-1.5 text-sm" : "px-3.5 py-2.5"} ${active ? "font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
            <span className={withHints ? "block font-semibold text-foreground" : ""}>{s.label}</span>
            {withHints && <span className="block text-sm text-muted-foreground">{s.hint}</span>}
          </Link>
        );
      })}
    </div>
  );
}
