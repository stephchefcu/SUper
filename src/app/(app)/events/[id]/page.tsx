"use client";

import dynamic from "next/dynamic";
import { Button, buttonVariants } from "@/components/ui/button";
import { BackLink, MissingPage, TITLE_CLASS } from "@/components/page-header";
import { DetailSkeleton } from "@/components/skeletons";
import { CategoryTag, CoverArt, eventCityCountry, eventPlace, formatTime } from "@/components/event-card";
import { toast } from "sonner";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Calendar as CalendarIcon, MapPin, Users, Scan, QrCode, XCircle, Video, CheckCircle2, User as UserIcon, BarChart3, MoreHorizontal, NotebookPen, X, DoorOpen, ListChecks, Share2, Wallet, Hourglass, Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import Link from "next/link";
import { use, useState, useEffect, useEffectEvent, useRef, type ReactElement } from "react";
import { doc, onSnapshot, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { RichText } from "@/components/rich-text";
import { joinEvent, leaveEvent, checkInTicket, getWaitlistPositions, addEventPhoto } from "@/lib/events";
import { QRCodeSVG } from "qrcode.react";
import { confirmAction } from "@/components/app-dialogs";
import { StorageImage } from "@/components/storage-image";
import { errorText } from "@/lib/errors";
import { Input } from "@/components/ui/input";
import { RateEventCard } from "@/components/rate-event";
import { MediaCarousel } from "@/components/media-carousel";
import { GoingFriends, GuestRow, RegisterDialog, SaveEventButton, TeamSection } from "@/components/event-extras";
import { AlsoThisWeek, NextSteps } from "@/components/registered-screen";
import { AddToCalendar, CertificateLink, EventAlbum } from "@/components/event-perks";
import type { Guest } from "@/lib/events";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";
import { serverText } from "@/lib/server-text";
import { ImageUpload } from "@/components/image-upload";
import { InviteContactsButton } from "@/components/event-invite";
import { CoHostInviteBanner, EventFaq, HostCard, MapLinks, PerksAndAudience, SeriesStrip, ShareButtons, SimilarEvents } from "@/components/event-more";

import { formatUzs } from "@/lib/money";
import { useLoad } from "@/lib/use-load";
import { isEventFormat } from "@/lib/event-formats";
import { useNow } from "@/lib/use-now";
import { checkInNote } from "@/lib/check-in";
import { externalHref } from "@/lib/links";

// Loaded when used: the share kit (organizers, on Share) and the after-event checklist (ended events).
const ShareKit = dynamic(() => import("@/components/share-kit").then((m) => m.ShareKit), { ssr: false });
const AfterEventCard = dynamic(() => import("@/components/after-event").then((m) => m.AfterEventCard), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

// A row in the event's "…" menu.
const MENU_ROW = "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-muted";

export default function EventDetailsPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { user } = useAuth();
  const [event, setEvent] = useState<GenericDoc | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ticketStatus, setTicketStatus] = useState<string | null>(null);
  const lastTicketStatus = useRef<string | undefined>(undefined);
  const [checkingTicket, setCheckingTicket] = useState(true);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [waitlistStatus, setWaitlistStatus] = useState<boolean>(false);
  const [showMomentModal, setShowMomentModal] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [scanResult, setScanResult] = useState<{ success: boolean; message: string; at: number } | null>(null);
  const [hasPendingEdit, setHasPendingEdit] = useState(false);
  const now = useNow();
  // Your ticket's +1 and team (attendee doc), and the register sheet for events that allow a +1.
  const [myGuest, setMyGuest] = useState<Guest | null>(null);
  const [myTeamId, setMyTeamId] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  // "You're in!" right after registering: the ticket, the calendar and sharing in one place.
  const [justRegistered, setJustRegistered] = useState(false);

  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, "events", params.id), (docSnapshot) => {
      if (docSnapshot.exists()) {
        setEvent({ id: docSnapshot.id, ...docSnapshot.data() });
      } else {
        setEvent(null);
        setMissing(true);
      }
    }, () => {
      // Not readable: an event in review or rejected is visible only to the host Leaders.
      setEvent(null);
      setMissing(true);
    });
    return () => unsubscribe();
  }, [params.id]);

  useEffect(() => {
    if (user && event) {
      // Listen to ticket status real-time
      const ticketRef = doc(db, `events/${event.id}/attendees`, user.uid);
      const unsubTicket = onSnapshot(ticketRef, (snap) => { setCheckingTicket(false);
        setMyGuest(snap.data()?.guest || null);
        setMyTeamId(snap.data()?.teamId || null);
        if (snap.exists()) {
          const s = snap.data().status;
          if (s === 'Applied') {
            setWaitlistStatus(false);
            setTicketStatus('Applied');
            setTicketId(null);
          } else if (s === 'Waitlisted') {
            setWaitlistStatus(true);
            setTicketStatus(null);
            setTicketId(null);
          } else {
            setWaitlistStatus(false);
            setTicketStatus(s);
            setTicketId(snap.data().ticketId || null);
            // "Share a moment" only right after being scanned in: on the change to CheckedIn while
            // the page is open, or a check-in from the last 2 minutes when it was just opened.
            const prev = lastTicketStatus.current;
            const checkedInMs = snap.data().checkedInAt?.toMillis?.() ?? 0;
            if (s === 'CheckedIn' && prev !== 'CheckedIn'
              && (prev !== undefined || Date.now() - checkedInMs < 2 * 60 * 1000)) {
              setShowMomentModal(true);
            }
            lastTicketStatus.current = s;
          }
        } else {
          setWaitlistStatus(false);
          setTicketStatus(null);
          setTicketId(null);
        }
      });

      return () => { unsubTicket(); setCheckingTicket(false); };
    }
  }, [user, event]);

  // Organizer = Leader of the host project (derived from /members, not stored on the user)
  const hostProjectId = event?.projectId;
  const isOrganizer = useLoad(user && hostProjectId ? `${user.uid}/${hostProjectId}` : null, async () => {
    const snap = await getDoc(doc(db, `projects/${hostProjectId}/members`, user!.uid));
    return snap.exists() && snap.data().role === "Leader";
  }) ?? false;
  // An officer of a co-host club: sees registrations and checks people in, but doesn't edit or cancel.
  const coHostKey = ((event?.coHostIds as string[] | undefined) || []).join(",");
  const isCoHost = useLoad(user && coHostKey ? `${user.uid}/${coHostKey}` : null, async () => {
    const snaps = await Promise.all(coHostKey.split(",").map((id) => getDoc(doc(db, `projects/${id}/members`, user!.uid))));
    return snaps.some((m) => m.exists() && m.data().role === "Leader");
  }) ?? false;

  // "You're #N on the waitlist" (the server counts; other attendee docs are private)
  const waitlistPosition = useLoad(waitlistStatus ? `${params.id}/${event?.waitlistCount ?? 0}` : null,
    async () => (await getWaitlistPositions([params.id]))[params.id] ?? null) ?? null;

  // Organizers see a "Changes pending review" banner while an edit waits for an admin.
  useEffect(() => {
    if (!isOrganizer) return;
    getDoc(doc(db, "events", params.id, "private", "pendingEdit"))
      .then((snap) => setHasPendingEdit(snap.exists()))
      .catch(() => setHasPendingEdit(false));
  }, [isOrganizer, params.id]);

  if (missing) return <MissingPage title={t("eventPage.missing")} href="/events" label={t("eventPage.seeAll")} />;
  if (!event) return <DetailSkeleton />;

  const registeredAttendees = event.registeredCount || 0;
  // Public "Who's Coming" stack, trigger-maintained; the attendee list itself is private
  const attendeePreview: { userId: string; avatarUrl: string }[] = event.attendeePreview || [];
  const capacity = event.capacity || 0; // null / 0 = unlimited
  const spotsLeft = capacity > 0 ? capacity - registeredAttendees : null;
  const isSoldOut = spotsLeft !== null && spotsLeft <= 0;

  // Determine context
  let userContext = "standard";
  const canOrganize = isOrganizer || isCoHost;
  const registrationType: string = event.registrationType || "rsvp";
  const questions: string[] = event.questions || [];
  const price: { amount: number; note: string } | null = event.price || null;
  if (canOrganize) {
    userContext = "organizer";
  } else if (ticketStatus !== null || waitlistStatus) {
    userContext = "attendee";
  }

  const handleRegister = async () => {
    if (!user) {
      toast.error(t("eventPage.logInFirst"));
      return;
    }
    // Events with a +1, questions or apply-to-join open the register sheet; the rest register in one tap.
    if ((event.allowGuests && !isSoldOut) || questions.length > 0 || registrationType === "apply") {
      setRegisterOpen(true);
      return;
    }
    setLoading(true);
    try {
      const res = await joinEvent(user.uid, event.id);
      if (res.status === 'applied') {
        toast.success(t("eventPage.appliedToast"));
      } else if (res.status === 'waitlisted') {
        toast.success(t("eventPage.waitlistedToast"));
      } else {
        setJustRegistered(true);
      }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error(errorText(e, t("eventPage.registerFailed")));
    } finally {
      setLoading(false);
    }
  };

  const handleLeaveEvent = async () => {
    if (!user) return;
    const ok = await confirmAction(ticketStatus === "Applied"
      ? { title: t("eventPage.withdrawTitle"), description: t("eventPage.withdrawBody"), confirmLabel: t("eventPage.withdrawRequest"), cancelLabel: t("eventPage.keepRequest"), destructive: true }
      : waitlistStatus
      ? { title: t("eventPage.leaveWaitlistTitle"), description: t("eventPage.leaveWaitlistBody"), confirmLabel: t("eventPage.leaveWaitlist"), cancelLabel: t("eventPage.stayWaitlist"), destructive: true }
      : { title: t("eventPage.cancelRegTitle"), description: t("eventPage.cancelRegBody"), confirmLabel: t("eventPage.cancelReg"), cancelLabel: t("eventPage.keepSpot"), destructive: true });
    if (!ok) return;
    setLoading(true);
    try {
      await leaveEvent(user.uid, event.id);
      toast.success(ticketStatus === "Applied" ? t("eventPage.requestWithdrawn") : waitlistStatus ? t("eventPage.leftWaitlist") : t("eventPage.regCancelled"));
    } catch (e) {
      toast.error(errorText(e, t("eventPage.cancelRegFailed")));
    } finally {
      setLoading(false);
    }
  };

  const handleCancelEvent = async () => {
    if (!await confirmAction({ title: t("eventPage.cancelEventTitle"), description: t("eventPage.cancelEventBody"), confirmLabel: t("eventPage.cancelEvent"), cancelLabel: t("eventPage.keepEvent"), destructive: true })) return;
    try {
      // cancelEvent sets status Cancelled (permanent) and notifies every Registered + Waitlisted attendee
      await httpsCallable(functions, "cancelEvent")({ eventId: event.id });
      toast.success(t("eventPage.eventCancelled"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error(errorText(e, t("eventPage.cancelEventFailed")));
    }
  };

  // Only Upcoming events that have not started can be edited (checked from the timestamps).
  const canEdit = isOrganizer && event.status === "Upcoming"
    && (event.startDateTime?.toMillis?.() ?? 0) > now
    && ["Pending", "Approved", "Rejected"].includes(event.approvalStatus);

  // Event report: open to the host's Leaders any time after a held event ends.
  const ended = (event.endDateTime?.toMillis?.() ?? Infinity) < now;
  const canShareKit = canOrganize && event.approvalStatus === "Approved" && event.status !== "Cancelled";
  const canCancelHere = isOrganizer && event.status !== "Cancelled";
  const canReport = isOrganizer && ended && event.approvalStatus === "Approved" && event.status !== "Cancelled";

  // QR code payload for the attendee ticket: the random ticketId only, never the user ID
  const qrPayload = ticketId || "";

  const dateObj = event.startDateTime?.toDate ? event.startDateTime.toDate() : new Date();
  const endObj: Date | null = event.endDateTime?.toDate ? event.endDateTime.toDate() : null;
  const dateStr = formatDate(dateObj, { weekday: 'long', month: 'long', day: 'numeric' });
  const shortDate = formatDate(dateObj, { weekday: 'short', day: 'numeric', month: 'short' });
  const timeStr = formatTime(dateObj);
  const showActions = userContext !== "organizer" && event.status !== "Cancelled";
  // Inviting contacts: a live event that hasn't ended (the server checks the same).
  const canInvite = event.approvalStatus === "Approved" && event.status !== "Cancelled" && !ended;
  // Registering and cancelling close when the event starts (the server enforces the same);
  // registering can also close earlier, at the host's deadline.
  const started = (event.startDateTime?.toMillis?.() ?? 0) <= now;
  const closesMs: number | null = event.registrationClosesAt?.toMillis?.() ?? null;
  const deadlinePassed = closesMs !== null && closesMs <= now;
  const registrationClosed = started || deadlinePassed;
  const closesLabel = closesMs && !deadlinePassed
    ? formatDate(new Date(closesMs), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;
  // Organizer check-in (scanning and the door QR) works from 2 hours before the start until the end.
  const checkInClosedNote = checkInNote(dateObj.getTime(), endObj?.getTime() ?? null, now);
  const teamSettings = event.team as { min: number; max: number; maxTeams: number } | null | undefined;
  const teamCount: number = event.teamCount || 0;
  // Perks: calendar details, the album (after the start) and the certificate (after the end).
  const calendarEvent = {
    id: event.id, title: event.title || "", startMs: dateObj.getTime(), endMs: endObj ? endObj.getTime() : dateObj.getTime() + 2 * 3600e3,
    place: event.locationType === "Virtual" ? t("events.online") : eventPlace(event),
  };
  const canAddPhotos = started && event.approvalStatus === "Approved" && event.status !== "Cancelled" && (ticketStatus === "CheckedIn" || isOrganizer);
  const canCertificate = ended && event.status !== "Cancelled" && event.approvalStatus === "Approved" && (ticketStatus === "CheckedIn" || isOrganizer);

  // The ticket, opened from the panel or the phone bar: full screen on a phone, like a real
  // ticket at the door. Ruby top with what and when, the QR code on white below the tear line.
  const virtual = event.locationType === "Virtual";
  // Web links only (the server checks new ones; this covers links saved before it did).
  const meetingHref = virtual && event.location ? externalHref(String(event.location)) : null;
  const checkedIn = ticketStatus === "CheckedIn";
  const ticketDialog = (trigger: ReactElement) => (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent showCloseButton={false}
        className="gap-0 overflow-hidden bg-primary p-0 ring-0 max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none sm:max-w-sm sm:rounded-3xl">
        <div className="flex h-full flex-col">
          <div className="relative isolate overflow-hidden px-6 pt-6 pb-7 text-primary-foreground">
            <span aria-hidden className="absolute -right-[0.08em] -bottom-[0.3em] -z-10 font-brand text-[11rem] leading-none font-bold tracking-[-0.06em] text-white/[0.08] select-none">SU</span>
            <div className="flex items-center justify-between">
              <span className="font-brand text-lg font-bold tracking-[-0.045em]">SUper</span>
              <DialogClose render={<Button variant="ghost" size="icon-sm" className="-mr-2 text-white hover:bg-white/15 hover:text-white" aria-label={t("common.close")} />}>
                <X />
              </DialogClose>
            </div>
            <p className="mt-6 text-xs font-bold tracking-wider text-white/85 uppercase">{checkedIn ? t("eventPage.ticketCheckedIn") : t("eventPage.ticket")}</p>
            <DialogTitle className="mt-1 font-brand text-2xl leading-tight font-bold tracking-tight text-white">{event.title}</DialogTitle>
            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div><dt className="text-xs text-white/70">{t("eventPage.date")}</dt><dd className="font-semibold">{shortDate}</dd></div>
              <div><dt className="text-xs text-white/70">{t("eventPage.time")}</dt><dd className="font-semibold">{timeStr}{endObj ? ` – ${formatTime(endObj)}` : ""}</dd></div>
              <div className="col-span-2 min-w-0">
                <dt className="text-xs text-white/70">{virtual ? t("events.online") : t("eventPage.place")}</dt>
                <dd className="truncate font-semibold">
                  {virtual && meetingHref
                    ? <a href={meetingHref} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{t("eventPage.joinMeeting")}</a>
                    : eventPlace(event)}
                </dd>
              </div>
              <div className="col-span-2"><dt className="text-xs text-white/70">{t("eventPage.name")}</dt><dd className="font-semibold">{user?.displayName || user?.username}</dd></div>
            </dl>
          </div>
          {/* The tear line */}
          <div aria-hidden className="relative h-0 border-t-2 border-dashed border-white/40" />
          <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-white px-6 py-8 text-center text-[#0A0A0A]">
            <div className="relative">
              <QRCodeSVG value={qrPayload} size={232} level="H" includeMargin={false} bgColor="#FFFFFF" fgColor="#000000" className={checkedIn ? "opacity-25" : ""} title={t("eventPage.ticketQr")} />
              {checkedIn && (
                <span className="absolute inset-0 m-auto flex h-fit w-fit -rotate-6 items-center gap-2 rounded-2xl border-4 border-[#1D7A46] bg-white px-4 py-2 font-brand text-lg font-bold text-[#1D7A46]">
                  <CheckCircle2 className="size-5" /> {t("events.checkedIn")}
                </span>
              )}
            </div>
            {checkedIn ? (
              <p className="text-sm text-muted-foreground">{t("eventPage.youreIn")}</p>
            ) : (
              <>
                <p className="font-semibold">{t("eventPage.showCode")}</p>
                <p className="font-mono text-xs break-all text-muted-foreground">{ticketId}</p>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );

  // Register, or (with a ticket) view it and cancel. `compact` is the phone bar.
  const renderActions = (compact: boolean) => {
    if (user && checkingTicket) return <div className={`animate-pulse rounded-xl bg-secondary ${compact ? "h-10 w-32" : "h-12 w-full"}`} />;
    if (userContext === "standard" && teamSettings) {
      return (
        <a href="#teams" className={buttonVariants({ size: "lg", className: compact ? "shrink-0 px-6" : "w-full" })}>
          {registrationClosed ? t("eventPage.closed") : t("eventExtras.signUpTeam")}
        </a>
      );
    }
    if (userContext === "standard" && registrationType === "dropin") {
      return (
        <p className={`flex items-center gap-2 rounded-xl bg-secondary text-sm font-semibold ${compact ? "shrink-0 px-3 py-2" : "w-full p-3"}`}>
          <DoorOpen className="size-4 shrink-0" /> {compact ? t("eventPage.dropInShort") : t("eventPage.dropIn")}
        </p>
      );
    }
    if (userContext === "standard") {
      return (
        <Button size="lg" disabled={loading || registrationClosed} onClick={handleRegister} className={compact ? "shrink-0 px-6" : "w-full"}>
          {loading ? t("eventPage.registering") : registrationClosed ? t("eventPage.closed") : registrationType === "apply" ? t("eventPage.askToJoin") : isSoldOut ? t("eventPage.joinWaitlist") : t("eventPage.register")}
        </Button>
      );
    }
    if (ticketStatus === "Applied") {
      return (
        <div className={compact ? "flex shrink-0 items-center gap-2" : "space-y-2"}>
          {!compact && <p className="flex items-center justify-center gap-2 text-center text-sm font-semibold"><Hourglass className="size-4" /> {t("eventPage.requestSent")}</p>}
          {!started && (
            <Button size={compact ? "lg" : "default"} disabled={loading} variant={compact ? "outline" : "ghost"} onClick={handleLeaveEvent}
              className={compact ? "text-destructive" : "w-full text-destructive hover:bg-destructive/10 hover:text-destructive"}>
              {t("eventPage.withdrawRequest")}
            </Button>
          )}
        </div>
      );
    }
    return (
      <div className={compact ? "flex shrink-0 gap-2" : "space-y-2"}>
        {!compact && waitlistStatus && (
          <p className="text-center text-sm font-semibold">{waitlistPosition ? t("eventPage.youreOnWaitlistN", { n: waitlistPosition }) : t("eventPage.youreOnWaitlist")}</p>
        )}
        {!compact && ticketStatus === "CheckedIn" && (
          <p className="flex items-center justify-center gap-2 text-sm font-semibold text-success"><CheckCircle2 className="size-4" /> {t("eventPage.youreCheckedIn")}</p>
        )}
        {!waitlistStatus && ticketId && ticketDialog(
          <Button size="lg" className={compact ? "" : "w-full"}><QrCode data-icon="inline-start" /> {t("eventPage.viewTicket")}</Button>
        )}
        {!compact && !waitlistStatus && ticketStatus === "Registered" && event.allowGuests && !started && (
          <GuestRow eventId={event.id} guest={myGuest} canAdd={!deadlinePassed && (spotsLeft === null || spotsLeft > 0)} />
        )}
        {!compact && myGuest && (started || !event.allowGuests) && (
          <p className="text-center text-sm text-muted-foreground">{t("eventExtras.withGuest", { name: myGuest.name })}</p>
        )}
        {/* Once checked in (from 2 hours before the start) the registration stays. */}
        {!started && !myTeamId && ticketStatus !== "CheckedIn" && (
          <Button size={compact ? "lg" : "default"} disabled={loading} variant={compact ? "outline" : "ghost"} onClick={handleLeaveEvent}
            className={compact ? "text-destructive" : "w-full text-destructive hover:bg-destructive/10 hover:text-destructive"}>
            {waitlistStatus ? t("eventPage.leaveWaitlist") : compact ? t("common.cancel") : t("eventPage.cancelReg")}
          </Button>
        )}
      </div>
    );
  };

  return (
    <div className="relative space-y-6">
      <BackLink href="/events" label={t("nav.events")} />

      {isOrganizer && event.approvalStatus === "Rejected" && (
        <div className="rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive">
          <span className="font-semibold">{t("eventPage.notApproved")}</span> {event.rejectionReason ? t("eventPage.reason", { reason: event.rejectionReason }) : ""} {t("eventPage.editResubmitHint")}
        </div>
      )}
      {isOrganizer && event.approvalStatus === "Pending" && event.changesRequested?.note && (
        <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm text-primary">
          <span className="font-semibold">{t("eventPage.changesRequested")}</span> {event.changesRequested.note}
        </div>
      )}
      {(event.coHostInvites?.length ?? 0) > 0 && event.status !== "Cancelled" && (
        <CoHostInviteBanner eventId={params.id} hostName={event.organizerName || ""} invites={event.coHostInvites} />
      )}
      {isOrganizer && hasPendingEdit && (
        <div className="rounded-2xl border border-border bg-secondary p-4 text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{t("eventPage.pendingReview")}</span> {t("eventPage.pendingReviewHint")}
        </div>
      )}

      {/* Organizers, once it's over: report, photos, insights, expenses and standing in one place */}
      {canReport && <AfterEventCard event={event} />}

      {/* 1. The cover beside the title on laptops (above it on phones), as in the design */}
      <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-10">
      <div className="relative aspect-[16/9] w-full overflow-hidden rounded-3xl bg-secondary lg:aspect-[16/10]">
        {event.coverImageUrl ? (
          <StorageImage src={event.coverImageUrl} alt="" sizes="(max-width: 1024px) 100vw, 1024px" priority />
        ) : (
          <CoverArt category={event.category} />
        )}
        {event.status === "Cancelled" && (
          <span className="absolute top-4 left-4 rounded-full bg-destructive px-3 py-1 text-sm font-semibold text-white">{t("eventPage.cancelled")}</span>
        )}
      </div>
        <div className="min-w-0 space-y-3">
          {(event.category || isEventFormat(event.format)) && (
            <div className="flex flex-wrap items-center gap-2">
              {event.category && <CategoryTag category={event.category} />}
              {isEventFormat(event.format) && <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold text-muted-foreground">{t(`eventFormats.${event.format}`)}</span>}
            </div>
          )}
          <h1 className={`text-3xl leading-tight md:text-4xl lg:text-5xl ${TITLE_CLASS}`}>{event.title}</h1>
          {/* Laptops have the host card beside this, so "Hosted by" is said once there */}
          <p className="text-muted-foreground lg:hidden">
            {t("eventPage.hostedBy")} <Link href={`/clubs/${event.projectId}`} className="font-semibold text-primary hover:underline">{event.organizerName}</Link>
          </p>
        </div>
      </div>

      {/* Two columns on laptops: the details, and on the right registering and the host */}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
        <div className="min-w-0 space-y-9">
          <div className="space-y-3">
            {/* Phones: Save sits under the title (the side panel has it on wide screens) */}
            {showActions && (
              <div className="flex flex-wrap gap-2 lg:hidden">
                <SaveEventButton eventId={event.id} compact />
                {!ended && <AddToCalendar event={calendarEvent} compact />}
                {event.approvalStatus === "Approved" && <ShareButtons eventId={event.id} title={event.title} compact />}
                {canInvite && <InviteContactsButton eventId={event.id} compact />}
              </div>
            )}
            {/* Organizer tools: check-in first, then edit and insights; cancelling sits in the menu. */}
            {(canOrganize || user?.role === "SuperAdmin") && (
              <div className="flex flex-wrap items-center gap-2">
                {canOrganize && event.status !== "Cancelled" && checkInClosedNote && (
                  <Button size="sm" disabled>
                    <Scan data-icon="inline-start" /> {t("eventPage.checkInGuests")}
                  </Button>
                )}
                {canOrganize && event.status !== "Cancelled" && !checkInClosedNote && (
                  <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
                    <DialogTrigger render={<Button size="sm">
                        <Scan data-icon="inline-start" /> {t("eventPage.checkInGuests")}
                      </Button>} />
                    <DialogContent className="overflow-hidden p-6 sm:max-w-md">
                      <DialogHeader>
                        <DialogTitle className="text-center text-lg font-bold">{t("eventPage.scanTicket")}</DialogTitle>
                      </DialogHeader>
                      {scannerOpen && (
                        <QrScannerView
                          eventId={event.id}
                          onResult={(result) => {
                          setScanResult({ ...result, at: Date.now() });
                          // A short buzz for a good scan, a double one for a problem (phones that support it).
                          try { navigator.vibrate?.(result.success ? 80 : [60, 60, 60]); } catch { /* not supported */ }
                        }}
                        />
                      )}
                      <p className="-mt-2 text-center text-sm text-muted-foreground">
                        {t("eventPage.checkedInOf", { n: event.checkedInCount || 0, total: registeredAttendees })}
                      </p>
                      {scanResult && (
                        <div role="status" key={scanResult.at} className={`flex animate-in items-center gap-3 rounded-2xl p-4 text-white duration-200 zoom-in-95 fade-in ${scanResult.success ? "bg-success" : "bg-destructive"}`}>
                          {scanResult.success ? <CheckCircle2 className="size-8 shrink-0" /> : <XCircle className="size-8 shrink-0" />}
                          <p className="text-base leading-snug font-semibold">{scanResult.message}</p>
                        </div>
                      )}
                    </DialogContent>
                  </Dialog>
                )}
                {canOrganize && event.status !== "Cancelled" && event.doorCheckIn?.enabled && event.approvalStatus === "Approved" && (
                  <Link href={`/events/${event.id}/door`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <DoorOpen data-icon="inline-start" /> {t("eventPage.doorQr")}
                  </Link>
                )}
                {canOrganize && event.status !== "Cancelled" && checkInClosedNote && (
                  <p className="order-last basis-full text-sm text-muted-foreground">{checkInClosedNote}</p>
                )}
                {(canOrganize || user?.role === "SuperAdmin") && (
                  <Link href={`/events/${event.id}/attendees`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <ListChecks data-icon="inline-start" /> {t("eventPage.attendees")}
                    {(event.appliedCount || 0) > 0 && <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{event.appliedCount}</span>}
                  </Link>
                )}
                {canShareKit && (
                  <Dialog open={shareOpen} onOpenChange={setShareOpen}>
                    <DialogTrigger render={<Button variant="outline" size="sm" className="max-sm:hidden"><Share2 data-icon="inline-start" /> {t("eventPage.share")}</Button>} />
                    <DialogContent className="sm:max-w-2xl">
                      <DialogHeader><DialogTitle>{t("wizard.shareKit")}</DialogTitle></DialogHeader>
                      <ShareKit eventId={event.id} title={event.title} startMs={dateObj.getTime()} endMs={endObj?.getTime() ?? null}
                        place={calendarEvent.place} price={price?.amount ?? null} />
                    </DialogContent>
                  </Dialog>
                )}
                {/* Hosts invite their contacts too (attendees have the same button in the side panel) */}
                {canOrganize && canInvite && !showActions && <InviteContactsButton eventId={event.id} small />}
                {isOrganizer && canEdit && (
                  <Link href={`/events/${event.id}/edit`} className={buttonVariants({ variant: "outline", size: "sm", className: "max-sm:hidden" })}>
                    {event.approvalStatus === "Rejected" ? t("eventPage.editResubmit") : t("eventPage.edit")}
                  </Link>
                )}
                {canReport && event.report && (
                  <Link href={`/events/${event.id}/report`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <NotebookPen data-icon="inline-start" /> {t("eventPage.editReport")}
                  </Link>
                )}
                {event.approvalStatus === "Approved" && (
                  <Link href={`/events/${event.id}/insights`} className={buttonVariants({ variant: "outline", size: "sm", className: "max-sm:hidden" })}>
                    <BarChart3 data-icon="inline-start" /> {t("eventPage.insights")}
                  </Link>
                )}
                {/* Phones: Share, Edit and Insights move into this menu so the row stays short. */}
                {(canCancelHere || canShareKit || (isOrganizer && canEdit) || event.approvalStatus === "Approved") && (
                  <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                    <PopoverTrigger render={<Button variant="outline" size="icon-sm" className={`size-9 ${canCancelHere ? "" : "sm:hidden"}`} aria-label={t("eventPage.moreActions")}>
                        <MoreHorizontal />
                      </Button>} />
                    <PopoverContent align="end" className="w-52 p-1">
                      {canShareKit && (
                        <button type="button" onClick={() => { setMenuOpen(false); setShareOpen(true); }} className={`${MENU_ROW} sm:hidden`}>
                          <Share2 className="size-4" /> {t("eventPage.share")}
                        </button>
                      )}
                      {isOrganizer && canEdit && (
                        <Link href={`/events/${event.id}/edit`} onClick={() => setMenuOpen(false)} className={`${MENU_ROW} sm:hidden`}>
                          <Pencil className="size-4" /> {event.approvalStatus === "Rejected" ? t("eventPage.editResubmit") : t("eventPage.edit")}
                        </Link>
                      )}
                      {event.approvalStatus === "Approved" && (
                        <Link href={`/events/${event.id}/insights`} onClick={() => setMenuOpen(false)} className={`${MENU_ROW} sm:hidden`}>
                          <BarChart3 className="size-4" /> {t("eventPage.insights")}
                        </Link>
                      )}
                      {canCancelHere && <button
                        type="button"
                        onClick={() => { setMenuOpen(false); handleCancelEvent(); }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
                      >
                        <XCircle className="size-4" /> {t("eventPage.cancelEvent")}
                      </button>}
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            )}
          </div>

          {/* 2. Quick facts, as small cards side by side */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Fact icon={<CalendarIcon />} title={dateStr} detail={endObj ? `${timeStr} – ${formatTime(endObj)}` : timeStr} />
            <Fact
              icon={event.locationType === "Virtual" ? <Video /> : <MapPin />}
              title={event.locationType === "Virtual" ? t("events.online") : event.location || t("events.locationTba")}
              detail={event.locationType === "Virtual" ? t("eventPage.linkOnTicket") : [event.branch ? t("eventPage.branchName", { branch: event.branch }) : "", eventCityCountry(event)].filter(Boolean).join(" · ") || t("eventPage.inPerson")}
            >
              {event.locationType !== "Virtual" && event.location && <MapLinks address={event.location} city={event.city} />}
            </Fact>
            <Fact
              icon={<Users />}
              title={spotsLeft !== null ? (spotsLeft > 0 ? t("eventPage.spotsLeft", { count: spotsLeft }) : t("eventPage.full")) : registeredAttendees > 0 ? t(ended ? "events.went" : "events.going", { count: registeredAttendees }) : t("eventPage.openToAll")}
              detail={capacity > 0 ? t("eventPage.registeredOf", { n: registeredAttendees, total: capacity }) : registeredAttendees > 0 ? t("eventPage.openToAll") : t(ended ? "eventPage.nobodyWent" : isOrganizer ? "eventPage.nobodyRegistered" : "eventPage.beFirst")}
            />

            {price && <Fact icon={<Wallet />} title={formatUzs(price.amount)} detail={[price.note, t("eventPage.feeInPerson")].filter(Boolean).join(" · ")} />}
            {/* Free: said here when there's no registering card that says it (the host's own view) */}
            {!price && !showActions && <Fact icon={<Wallet />} title={t("eventPage.free")} detail={t("eventPage.freeHint")} />}
            {event.membersOnly && <Fact icon={<Users />} title={t("eventPage.membersOnly")} detail={t("eventPage.membersOnlyHint")} />}
          </div>

          <PerksAndAudience event={event} />

          {canCertificate && <div className="max-w-xs"><CertificateLink eventId={event.id} /></div>}

          {ticketStatus === "CheckedIn" && user && event.endDateTime?.toMillis && (
            <RateEventCard eventId={event.id} uid={user.uid} endMs={event.endDateTime.toMillis()} />
          )}

          {event.report && (
            <section>
              <h2 className="mb-3 text-lg font-bold tracking-tight">{t("eventPage.howItWent")}</h2>
              {event.report.media?.length > 0 && (
                <div className="mb-4 max-w-xl overflow-hidden rounded-2xl">
                  <MediaCarousel media={event.report.media} sizes="(max-width: 640px) 100vw, 576px" />
                </div>
              )}
              <p className="max-w-prose whitespace-pre-wrap text-foreground/80 [overflow-wrap:anywhere]">{event.report.text}</p>
              <p className="mt-2 text-xs text-muted-foreground">{t("eventPage.reportBy", { name: event.organizerName || "" })}</p>
            </section>
          )}

          <section>
            <h2 className="mb-3 text-lg font-bold tracking-tight">{t("eventPage.about")}</h2>
            <RichText html={event.description} className="max-w-prose text-foreground/80" />
          </section>

          <EventFaq faq={event.faq} />

          <section>
            <h2 className="mb-4 text-lg font-bold tracking-tight">{t(ended ? "eventPage.whoWent" : "eventPage.whosComing")}</h2>
            <div className="flex items-center gap-4">
              {attendeePreview.length > 0 && (
                <div className="flex -space-x-2.5">
                  {attendeePreview.map((a) => (
                    <div key={a.userId} className="flex size-10 items-center justify-center overflow-hidden rounded-full border-2 border-background bg-secondary text-muted-foreground">
                      {a.avatarUrl ? <StorageImage src={a.avatarUrl} alt="" size={40} /> : <UserIcon className="size-4" />}
                    </div>
                  ))}
                </div>
              )}
              <p className="text-sm text-muted-foreground">
                {registeredAttendees === 0 ? t(ended ? "eventPage.nobodyWent" : isOrganizer ? "eventPage.nobodyRegistered" : "eventPage.nobodyYet") : t(ended ? "events.went" : "events.going", { count: registeredAttendees })}
              </p>
            </div>
            {event.approvalStatus === "Approved" && <div className="mt-4"><GoingFriends eventId={event.id} list /></div>}
          </section>

          {event.approvalStatus === "Approved" && <SeriesStrip event={event} />}

          {started && event.approvalStatus === "Approved" && (
            <div id="album" className="scroll-mt-24"><EventAlbum eventId={event.id} canAdd={canAddPhotos} canModerate={isOrganizer || user?.role === "SuperAdmin"} /></div>
          )}

          {teamSettings && event.approvalStatus === "Approved" && (
            <TeamSection eventId={event.id} settings={teamSettings} teamCount={teamCount}
              open={!started && event.status !== "Cancelled"} signUpOpen={!deadlinePassed} />
          )}

          {event.approvalStatus === "Approved" && <SimilarEvents event={event} />}
        </div>

        {/* 3. Right column: registering (laptops; phones have the bar below) and the host. On phones
            the host card follows the details. */}
        <aside className="min-w-0">
          <div className="space-y-4 lg:sticky lg:top-8">
          {showActions && (
            <div className="hidden space-y-4 rounded-2xl border border-border bg-card p-6 shadow-xl shadow-black/5 lg:block">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-brand text-2xl font-bold tracking-tight text-primary">{price ? formatUzs(price.amount) : t("eventPage.free")}</span>
                <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                  {registeredAttendees > 0 ? t(ended ? "events.went" : "events.going", { count: registeredAttendees }) : t("eventPage.open")}
                </span>
              </div>
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><CalendarIcon className="size-4" />{shortDate} · {timeStr}</p>
              {teamSettings && <p className="text-sm font-semibold">{t("eventExtras.teamsCount", { n: teamCount, total: teamSettings.maxTeams })}</p>}
              {event.approvalStatus === "Approved" && <GoingFriends eventId={event.id} />}
              {renderActions(false)}
              {/* One main action; saving, calendar and sharing share a quieter row under it */}
              <div className="flex gap-2">
                <SaveEventButton eventId={event.id} compact className="flex-1" />
                {!ended && <AddToCalendar event={calendarEvent} compact />}
                {event.approvalStatus === "Approved" && <ShareButtons eventId={event.id} title={event.title} compact />}
              </div>
              {canInvite && <InviteContactsButton eventId={event.id} block />}
              {userContext === "standard" && !teamSettings && (!isSoldOut || (registrationType === "rsvp" && !registrationClosed)) && (
                <p className="text-center text-xs text-muted-foreground">{isSoldOut ? t("eventPage.waitlistHint") : t("eventPage.qrHint")}</p>
              )}
              {closesLabel && <p className="text-center text-xs font-semibold text-muted-foreground">{t("eventExtras.closesAt", { when: closesLabel })}</p>}
            </div>
          )}
          <HostCard projectId={event.projectId} coHostIds={event.coHostIds || []} />
          </div>
        </aside>
      </div>

      {/* On phones and tablets the same actions sit in a bar above the tab bar */}
      {showActions && (
        <div className="sticky bottom-above-nav z-20 flex items-center gap-3 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur-sm md:bottom-4 lg:hidden">
          <div className="min-w-0 flex-1 leading-tight">
            {/* Date on its own line and the time below, so neither is cut off next to a long button */}
            <p className="truncate text-sm font-semibold">{shortDate}</p>
            <p className="truncate text-xs text-muted-foreground">
              {timeStr} · {waitlistStatus ? (waitlistPosition ? t("eventPage.waitlistN", { n: waitlistPosition }) : t("eventPage.onWaitlist")) : registeredAttendees > 0 ? `${price ? formatUzs(price.amount) : t("eventPage.free")} · ${t(ended ? "events.went" : "events.going", { count: registeredAttendees })}` : price ? formatUzs(price.amount) : t("eventPage.free")}
            </p>
          </div>
          {renderActions(true)}
        </div>
      )}

      {(event.allowGuests || questions.length > 0 || registrationType === "apply") && (
        <RegisterDialog open={registerOpen} onOpenChange={setRegisterOpen} eventId={event.id} title={event.title}
          when={`${shortDate} · ${timeStr}`} spotsLeft={spotsLeft} allowGuests={!!event.allowGuests}
          questions={questions} apply={registrationType === "apply"} price={price}
          onDone={(status) => { if (status === "registered") setJustRegistered(true); }} />
      )}

      <Dialog open={justRegistered} onOpenChange={setJustRegistered}>
        <DialogContent className="max-h-[90dvh] space-y-4 overflow-y-auto p-6 text-center sm:max-w-md sm:p-8">
          <div className="space-y-1">
            <div className="mx-auto mb-2 flex size-16 items-center justify-center rounded-full bg-success/10 text-success">
              <CheckCircle2 className="size-8" />
            </div>
            <DialogTitle className="font-brand text-2xl font-bold tracking-tight">{t("eventMore.youreIn")}</DialogTitle>
            <p className="text-muted-foreground">{t("eventMore.youreInBody", { title: event.title, when: `${shortDate} · ${timeStr}` })}</p>
          </div>
          {price && <p className="rounded-2xl bg-secondary p-3 text-sm">{t("eventPage.feeToPay", { amount: formatUzs(price.amount) })}</p>}
          <div className="flex flex-col gap-2">
            {ticketId && ticketDialog(<Button size="lg" className="w-full"><QrCode data-icon="inline-start" /> {t("eventPage.viewTicket")}</Button>)}
            <AddToCalendar event={calendarEvent} className="w-full" />
          </div>
          <NextSteps online={event.locationType === "Virtual"} />
          <div className="flex justify-center empty:hidden"><GoingFriends eventId={event.id} /></div>
          <div className="space-y-2 text-left">
            <h3 className="text-base font-bold tracking-tight">{t("eventMore.inviteFriends")}</h3>
            <InviteContactsButton eventId={event.id} block />
            <ShareButtons eventId={event.id} title={event.title} block />
          </div>
          <AlsoThisWeek eventId={event.id} />
        </DialogContent>
      </Dialog>

      {/* Moment trigger modal on checkin */}
      <Dialog open={showMomentModal} onOpenChange={setShowMomentModal}>
        <DialogContent className="p-8 text-center sm:max-w-md">
           <div className="mx-auto mb-2 flex size-16 items-center justify-center rounded-full bg-success/10 text-success">
             <CheckCircle2 className="size-8" />
           </div>
           <DialogTitle className="text-xl font-bold">{t("eventPage.checkedInTitle")}</DialogTitle>
           <p className="mb-4 text-muted-foreground">{t("eventPage.sharePrompt")}</p>
           <CheckInMomentForm
             eventTitle={event.title}
             eventId={event.id}
             onDone={() => setShowMomentModal(false)}
           />
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---- QR Scanner Component (Camera-based) ----
function QrScannerView({
  eventId,
  onResult,
}: {
  eventId: string;
  onResult: (result: { success: boolean; message: string }) => void;
}) {
  const scannerRef = useRef<HTMLDivElement>(null);
  const processingRef = useRef(false);
  const [manualCode, setManualCode] = useState("");
  const [manualBusy, setManualBusy] = useState(false);
  const report = onResult;

  const handleScanSuccess = async (decodedText: string) => {
    if (processingRef.current) return;
    processingRef.current = true;

    try {
      const ticketId = decodedText.trim();
      if (!ticketId) {
        report({ success: false, message: t("eventPage.invalidQr") });
        processingRef.current = false;
        return;
      }

      // The scanner never touches the database; the server verifies everything
      const response = await checkInTicket(eventId, ticketId);

      if (response.result === "checkedIn") {
        report({ success: true, message: t("eventPage.scanOk", { name: response.name || "" }) });
      } else if (response.result === "duplicate") {
        const time = response.checkedInAt
          ? formatTime(new Date(response.checkedInAt))
          : "";
        report({ success: false, message: time ? t("eventPage.alreadyAt", { name: response.name || "", time }) : t("eventPage.already", { name: response.name || "" }) });
      } else {
        report({ success: false, message: serverText("errors", response) || t("eventPage.invalidTicket") });
      }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      report({ success: false, message: errorText(e, t("eventPage.checkInFailed")) });
    }

    // Allow next scan after a brief delay
    setTimeout(() => {
      processingRef.current = false;
    }, 2000);
  };
  // The parent passes a new callback on every render; effect events always use the latest one, so the
  // camera starts once and doesn't restart each time the event updates (e.g. right after a check-in).
  const onScan = useEffectEvent((text: string) => { handleScanSuccess(text); });
  const onNoCamera = useEffectEvent(() => report({ success: false, message: t("eventPage.noCamera") }));

  useEffect(() => {
    let scanner: import("html5-qrcode").Html5Qrcode | null = null;

    const startScanner = async () => {
      if (!scannerRef.current) return;

      const { Html5Qrcode } = await import("html5-qrcode");
      scanner = new Html5Qrcode("qr-scanner-viewport");

      try {
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 10,
            qrbox: { width: 250, height: 250 },
            aspectRatio: 1,
          },
          (text) => onScan(text),
          () => {} // ignore scan failures (no QR detected yet)
        );
      } catch (err) {
        console.error("Camera access failed:", err);
        onNoCamera();
      }
    };

    startScanner();

    return () => {
      if (scanner) {
        scanner.stop().catch(() => {});
      }
    };
  }, []);

  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div id="qr-scanner-viewport" ref={scannerRef} className="w-full" />
      <p className="text-center text-sm text-muted-foreground mt-3 font-medium">
        {t("eventPage.pointCamera")}
      </p>
      {/* Fallback when the camera is denied or fails: the code printed under the attendee's QR */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!manualCode.trim() || manualBusy) return;
          setManualBusy(true);
          await handleScanSuccess(manualCode.trim());
          setManualCode("");
          setManualBusy(false);
        }}
        className="flex gap-2 mt-4"
      >
        <Input
          value={manualCode}
          onChange={(e) => setManualCode(e.target.value)}
          placeholder={t("eventPage.enterCode")}
          aria-label={t("eventPage.ticketCode")}
          className="flex-1 font-mono"
        />
        <Button type="submit" disabled={!manualCode.trim()} loading={manualBusy}>{t("eventPage.checkIn")}</Button>
      </form>
    </div>
  );
}

// ---- Check-in Moment Form Component ----
// Right after check-in: add a photo to the event's album (what the album is for), and optionally share
// it in Community too, with the event attached.
function CheckInMomentForm({ eventTitle, eventId, onDone }: { eventTitle: string, eventId: string, onDone: () => void }) {
  const { user } = useAuth();
  const [photo, setPhoto] = useState("");
  const [caption, setCaption] = useState("");
  const [share, setShare] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSave = async () => {
    if (!user) return toast.error(t("eventPage.logInFirst"));
    if (!photo && !(share && caption.trim())) return toast.error(t("eventPage.addPhotoFirst"));
    setLoading(true);
    try {
      if (photo) await addEventPhoto(eventId, photo);
      if (share) {
        await httpsCallable(functions, 'createPost')({
          postType: 'Moment',
          content: caption.trim() || t("eventPage.at", { title: eventTitle }),
          tags: ['CheckIn'],
          media: photo ? [{ url: photo, aspectRatio: "4:5" }] : [],
          eventId,
        });
      }
      toast.success(photo ? (share ? t("eventPage.addedAndShared") : t("eventPage.addedToAlbum")) : t("eventPage.shared"));
      onDone();
    } catch (e) {
      toast.error(errorText(e, t("eventPage.postFailed")));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4 text-left">
      <ImageUpload value={photo} onChange={setPhoto} aspectRatio="4:5" maxSizeMB={5} />
      <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
        <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} className="size-4 accent-primary" />
        {t("eventPage.alsoShare")}
      </label>
      {share && (
        <textarea
          className="h-24 w-full resize-none rounded-xl border border-border p-3 focus:ring-2 focus:ring-primary focus:outline-hidden"
          placeholder={t("eventPage.sharePlaceholder", { title: eventTitle })}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          maxLength={2000}
        />
      )}
      <div className="flex gap-3">
        <Button onClick={onDone} variant="outline" className="flex-1" disabled={loading}>{t("eventPage.skip")}</Button>
        <Button onClick={handleSave} className="flex-1" loading={loading}>
          {share && !photo ? t("eventPage.shareInCommunity") : t("eventPage.addToAlbum")}
        </Button>
      </div>
    </div>
  );
}

function Fact({ icon, title, detail, children }: { icon: React.ReactNode; title: string; detail: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3.5 rounded-2xl border border-border bg-card p-4">
      <span className="mt-0.5 shrink-0 text-primary [&_svg]:size-5">{icon}</span>
      <div className="min-w-0 space-y-1">
        <p className="line-clamp-2 font-semibold" title={title}>{title}</p>
        <p className="text-sm text-muted-foreground">{detail}</p>
        {children}
      </div>
    </div>
  );
}
