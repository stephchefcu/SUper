"use client";

import Link from "next/link";
import { Bell, MessageSquare, LayoutDashboard, Calendar, Folder, Users, Gamepad2, Sparkles, User, ShieldAlert, LogOut, Menu, X, Search, ChevronLeft, ChevronRight, Clock, RotateCcw, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationsDropdown } from "@/components/notifications-dropdown";
import { FeedbackButton } from "@/components/feedback-button";
import { GlobalSearchModal } from "@/components/global-search-modal";
import { SystemAnnouncements } from "@/components/system-announcements";
import { EmailVerificationBanner } from "@/components/email-verification-banner";
import { useAuth } from "@/components/auth-provider";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { toast } from "sonner";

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
      toast.error((e as Error).message || "Could not save your answer. Please try again.");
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
      toast.error((e as Error).message || "Could not restore your account.");
    } finally {
      setRestoring(false);
    }
  };
  const router = useRouter();
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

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
    return <div className="flex h-screen items-center justify-center bg-background text-muted-foreground font-bold">Loading...</div>;
  }

  // V2 Auth Routing Gate - Step 1: Suspended
  if (gateState === "suspended") {
    const suspensionReason = user?.userData?.suspensionReason;
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-background p-4 text-center">
        <ShieldAlert className="w-16 h-16 text-destructive mb-4" />
        <h1 className="text-3xl font-black tracking-tight mb-2">Your account has been suspended</h1>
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
            className="rounded-2xl btn-spring"
            onClick={() => {
              const email = user?.email || "";
              window.location.href = `mailto:support@satashkent.uz?subject=Account%20Suspension%20Appeal&body=Account%20email:%20${encodeURIComponent(email)}`;
            }}
          >
            <Mail className="w-4 h-4 mr-2" /> Contact Support
          </Button>
          <Button onClick={logOut} variant="ghost" className="rounded-2xl btn-spring text-destructive hover:text-destructive hover:bg-destructive/10">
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
        <Clock className="w-16 h-16 text-amber-500 mb-4" />
        <h1 className="text-3xl font-black tracking-tight mb-2">Account Pending Deletion</h1>
        <p className="text-muted-foreground max-w-md">
          Your account is scheduled for permanent deletion
          {deletionDate ? ` on ${deletionDate.toLocaleDateString()}` : " within 14 days"}.
          You can restore your account before then. Event registrations you had were cancelled and are not restored.
        </p>
        <div className="flex gap-3 mt-8">
          <Button onClick={restoreAccount} disabled={restoring} className="rounded-2xl btn-spring bg-primary text-primary-foreground hover:bg-primary/90">
            <RotateCcw className="w-4 h-4 mr-2" /> {restoring ? "Restoring..." : "Restore My Account"}
          </Button>
          <Button onClick={logOut} variant="ghost" className="rounded-2xl btn-spring text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> Log Out
          </Button>
        </div>
      </div>
    );
  }

  // V2 Auth Routing Gate - Step 3: Needs Username
  if (gateState === "needs_username" || !user?.username) {
    return <div className="flex h-screen items-center justify-center bg-background text-muted-foreground font-bold">Loading...</div>;
  }

  // Auth Routing Gate - Step 4: Outdated (or never accepted) Terms
  if (gateState === "needs_terms") {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-background p-4 text-center">
        <h1 className="text-3xl font-black tracking-tight mb-2">We&apos;ve updated our Terms</h1>
        <p className="text-muted-foreground max-w-md">
          Please read the updated{" "}
          <Link href="/terms" target="_blank" className="text-primary font-bold underline">Terms of Service</Link> and{" "}
          <Link href="/privacy" target="_blank" className="text-primary font-bold underline">Privacy Policy</Link>{" "}
          and accept them to keep using SUper.
        </p>
        <div className="flex gap-3 mt-8">
          <Button onClick={acceptTerms} disabled={acceptingTerms} className="rounded-2xl btn-spring bg-primary text-primary-foreground hover:bg-primary/90">
            {acceptingTerms ? "Saving..." : "Accept"}
          </Button>
          <Button onClick={logOut} variant="ghost" className="rounded-2xl btn-spring text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="w-4 h-4 mr-2" /> Log Out
          </Button>
        </div>
      </div>
    );
  }

  // V2 Auth Routing Gate - Step 5: Unauthenticated
  if (gateState === "unauthenticated" || !user) {
    return <div className="flex h-screen items-center justify-center bg-background text-muted-foreground font-bold">Loading...</div>;
  }

  const role = user.role || "Student";

  const SidebarContent = ({ isCollapsed = false }: { isCollapsed?: boolean }) => (
    <>
      <div className={`h-16 flex items-center ${isCollapsed ? 'justify-center' : 'px-6 justify-between'} border-b border-border shrink-0`}>
        <Link href="/dashboard" className="text-2xl font-black tracking-tight flex items-center gap-1">
          <span className="text-primary">SU</span>{!isCollapsed && "per"}
        </Link>
        {!isCollapsed && (
          <Button variant="ghost" size="icon" onClick={toggleSidebar} className="hidden lg:flex text-muted-foreground hover:text-foreground">
            <ChevronLeft className="h-5 w-5" />
          </Button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
        <NavItem isCollapsed={isCollapsed} href="/dashboard" icon={<LayoutDashboard size={20} />} label="Dashboard" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/events" icon={<Calendar size={20} />} label="Events" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/projects" icon={<Folder size={20} />} label="SU Projects" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/community" icon={<Users size={20} />} label="Community" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/minigames" icon={<Gamepad2 size={20} />} label="Mini Games" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/mindspark" icon={<Sparkles size={20} />} label="MindSpark" pathname={pathname} />
        <NavItem isCollapsed={isCollapsed} href="/profile" icon={<User size={20} />} label="Profile" pathname={pathname} />
      </nav>

      <div className="p-4 border-t border-border space-y-2 shrink-0 flex flex-col items-center">
        {role === "SuperAdmin" && (
          <Link href="/admin" className="w-full">
            <Button variant="ghost" className={`w-full ${isCollapsed ? 'justify-center px-0' : 'justify-start'} ${pathname.startsWith("/admin") ? "text-foreground bg-secondary" : "text-muted-foreground hover:text-foreground"}`}>
              <ShieldAlert className={`${isCollapsed ? '' : 'mr-2'} h-5 w-5`} />
              {!isCollapsed && "Admin Portal"}
            </Button>
          </Link>
        )}
        <Button onClick={logOut} variant="ghost" className={`w-full ${isCollapsed ? 'justify-center px-0' : 'justify-start'} text-destructive hover:text-destructive hover:bg-destructive/10`}>
          <LogOut className={`${isCollapsed ? '' : 'mr-2'} h-5 w-5`} />
          {!isCollapsed && "Log Out"}
        </Button>
        {!isCollapsed && (
          <div className="flex gap-3 pt-1 text-xs text-muted-foreground">
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
          </div>
        )}
        {isCollapsed && (
          <Button variant="ghost" size="icon" onClick={toggleSidebar} className="hidden lg:flex mt-2 text-muted-foreground hover:text-foreground">
            <ChevronRight className="h-5 w-5" />
          </Button>
        )}
      </div>
    </>
  );

  return (
    <div className="flex h-screen bg-background overflow-hidden relative">
      {/* Desktop Sidebar */}
      <aside className={`${sidebarCollapsed || isTablet ? 'w-20' : 'w-64'} transition-all duration-300 border-r border-border bg-white flex-col hidden md:flex`}>
        <SidebarContent isCollapsed={sidebarCollapsed || isTablet} />
      </aside>

      {/* Mobile [ More ] sheet: the pages that don't fit in the bottom tab bar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-full bg-white rounded-t-3xl p-4 pb-8 space-y-1 animate-in slide-in-from-bottom">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="font-black text-lg">More</p>
              <Button variant="ghost" size="icon" className="rounded-2xl" onClick={() => setMobileMenuOpen(false)} aria-label="Close">
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            </div>
            <NavItem href="/minigames" icon={<Gamepad2 size={20} />} label="Mini Games" pathname={pathname} />
            <NavItem href="/mindspark" icon={<Sparkles size={20} />} label="MindSpark" pathname={pathname} />
            <NavItem href="/profile" icon={<User size={20} />} label="Profile" pathname={pathname} />
            {(user.role || "Student") === "SuperAdmin" && (
              <NavItem href="/admin" icon={<ShieldAlert size={20} />} label="Admin Portal" pathname={pathname} />
            )}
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

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top Header */}
        <header className="h-16 border-b border-border bg-white flex items-center justify-between md:justify-end px-4 md:px-6 gap-4">
          <Link href="/dashboard" className="md:hidden text-xl font-black tracking-tight">
            <span className="text-primary">SU</span>per
          </Link>
          <div className="flex items-center gap-4">
            <Button 
              variant="outline" 
              className="hidden md:flex items-center gap-2 text-muted-foreground rounded-2xl w-64 justify-start px-4 btn-spring"
              onClick={() => document.dispatchEvent(new CustomEvent("open-search"))}
            >
              <Search className="w-4 h-4" />
              <span>Search...</span>
              <kbd className="ml-auto pointer-events-none inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground opacity-100">
                <span className="text-xs">⌘</span>K
              </kbd>
            </Button>
            {/* Mobile Search Icon */}
            <Button 
              variant="ghost" 
              size="icon" 
              className="md:hidden rounded-2xl text-foreground hover:bg-secondary btn-spring"
              onClick={() => document.dispatchEvent(new CustomEvent("open-search"))}
            >
              <Search className="h-5 w-5" />
            </Button>

            <FeedbackButton />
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

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-border flex items-center justify-around pb-safe pt-2 px-2 z-40 shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.1)]">
        <MobileNavItem href="/dashboard" icon={<LayoutDashboard size={24} />} label="Dashboard" pathname={pathname} />
        <MobileNavItem href="/events" icon={<Calendar size={24} />} label="Events" pathname={pathname} />
        <MobileNavItem href="/community" icon={<Users size={24} />} label="Community" pathname={pathname} />
        <MobileNavItem href="/projects" icon={<Folder size={24} />} label="Projects" pathname={pathname} />
        <button
          onClick={() => setMobileMenuOpen(true)}
          className={`flex flex-col items-center justify-center w-16 h-14 rounded-2xl transition-all btn-spring ${["/minigames", "/mindspark", "/profile", "/admin"].some(p => pathname.startsWith(p)) ? "text-primary" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"}`}
        >
          <div className="mb-1"><Menu size={24} /></div>
          <span className="text-[10px] font-bold leading-none">More</span>
        </button>
      </nav>
    </div>
  );
}

function MobileNavItem({ href, icon, label, pathname }: { href: string; icon: React.ReactNode; label: string; pathname: string }) {
  const isActive = pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
  return (
    <Link href={href} className={`flex flex-col items-center justify-center w-16 h-14 rounded-2xl transition-all btn-spring ${isActive ? "text-primary" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"}`}>
      <div className={`mb-1 transition-transform ${isActive ? "scale-110" : ""}`}>{icon}</div>
      <span className="text-[10px] font-bold leading-none">{label}</span>
    </Link>
  );
}

function NavItem({ href, icon, label, pathname, isCollapsed }: { href: string; icon: React.ReactNode; label: string; pathname: string; isCollapsed?: boolean }) {
  const isActive = pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
  return (
    <Link href={href} title={isCollapsed ? label : undefined}>
      <span className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'} px-3 py-2.5 rounded-2xl text-sm font-semibold transition-colors btn-spring ${isActive ? "text-foreground bg-secondary shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"}`}>
        {icon}
        {!isCollapsed && label}
      </span>
    </Link>
  );
}
