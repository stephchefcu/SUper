"use client";

import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ArrowLeft, Calendar as CalendarIcon, MapPin, Users, Scan, QrCode, XCircle } from "lucide-react";
import Link from "next/link";
import { useState, useEffect, useRef, useCallback } from "react";
import { doc, onSnapshot, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { RichText } from "@/components/rich-text";
import { joinEvent, leaveEvent, checkInTicket, getWaitlistPositions } from "@/lib/events";
import { QRCodeSVG } from "qrcode.react";
import { confirmAction } from "@/components/app-dialogs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function EventDetailsPage({ params }: { params: { id: string } }) {
  const { user } = useAuth();
  const [event, setEvent] = useState<GenericDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [ticketStatus, setTicketStatus] = useState<string | null>(null);
  const [checkingTicket, setCheckingTicket] = useState(true);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [waitlistStatus, setWaitlistStatus] = useState<boolean>(false);
  const [showMomentModal, setShowMomentModal] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanResult, setScanResult] = useState<{ success: boolean; message: string } | null>(null);
  const [isOrganizer, setIsOrganizer] = useState(false);
  const [hasPendingEdit, setHasPendingEdit] = useState(false);
  const [waitlistPosition, setWaitlistPosition] = useState<number | null>(null);

  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, "events", params.id), (docSnapshot) => {
      if (docSnapshot.exists()) {
        setEvent({ id: docSnapshot.id, ...docSnapshot.data() });
      } else {
        setEvent(null);
      }
    });
    return () => unsubscribe();
  }, [params.id]);

  useEffect(() => {
    if (user && event) {
      // Listen to ticket status real-time
      const ticketRef = doc(db, `events/${event.id}/attendees`, user.uid);
      const unsubTicket = onSnapshot(ticketRef, (snap) => { setCheckingTicket(false);
        if (snap.exists()) {
          const s = snap.data().status;
          if (s === 'Waitlisted') {
            setWaitlistStatus(true);
            setTicketStatus(null);
            setTicketId(null);
          } else {
            setWaitlistStatus(false);
            setTicketStatus(s);
            setTicketId(snap.data().ticketId || null);
            if (s === 'CheckedIn') {
              setShowMomentModal(true);
            }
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
  useEffect(() => {
    if (!user || !hostProjectId) {
      setIsOrganizer(false);
      return;
    }
    getDoc(doc(db, `projects/${hostProjectId}/members`, user.uid))
      .then((snap) => setIsOrganizer(snap.exists() && snap.data().role === "Leader"))
      .catch(() => setIsOrganizer(false));
  }, [user, hostProjectId]);

  // "You're #N on the waitlist" (the server counts; other attendee docs are private)
  useEffect(() => {
    if (!waitlistStatus) {
      setWaitlistPosition(null);
      return;
    }
    getWaitlistPositions([params.id])
      .then((positions) => setWaitlistPosition(positions[params.id] ?? null))
      .catch(() => setWaitlistPosition(null));
  }, [waitlistStatus, params.id, event?.waitlistCount]);

  // Organizers see a "Changes pending review" banner while an edit waits for an admin.
  useEffect(() => {
    if (!isOrganizer) return;
    getDoc(doc(db, "events", params.id, "private", "pendingEdit"))
      .then((snap) => setHasPendingEdit(snap.exists()))
      .catch(() => setHasPendingEdit(false));
  }, [isOrganizer, params.id]);

  if (!event) return <div className="text-center p-24 font-bold text-muted-foreground">Loading event...</div>;

  const registeredAttendees = event.registeredCount || 0;
  // Public "Who's Coming" stack, trigger-maintained; the attendee list itself is private
  const attendeePreview: { userId: string; avatarUrl: string }[] = event.attendeePreview || [];
  const capacity = event.capacity || 0; // null / 0 = unlimited
  const spotsLeft = capacity > 0 ? capacity - registeredAttendees : null;
  const isSoldOut = spotsLeft !== null && spotsLeft <= 0;

  // Determine context
  let userContext = "standard";
  if (isOrganizer) {
    userContext = "organizer";
  } else if (ticketStatus !== null || waitlistStatus) {
    userContext = "attendee";
  }

  const handleRegister = async () => {
    if (!user) {
      toast.error("Please log in first.");
      return;
    }
    setLoading(true);
    try {
      const res = await joinEvent(user.uid, event.id);
      if (res.status === 'waitlisted') {
        toast.success("Event is full. You've been added to the waitlist!");
      } else {
        toast.success("Registered successfully!");
      }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error("Registration failed: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLeaveEvent = async () => {
    if (!user) return;
    const ok = await confirmAction(waitlistStatus
      ? { title: "Leave the waitlist?", description: "You will lose your place in line.", confirmLabel: "Leave waitlist", cancelLabel: "Stay on waitlist", destructive: true }
      : { title: "Cancel your registration?", description: "Your ticket stops working and your spot goes to the next person waiting.", confirmLabel: "Cancel registration", cancelLabel: "Keep my spot", destructive: true });
    if (!ok) return;
    setLoading(true);
    try {
      await leaveEvent(user.uid, event.id);
      toast.success(waitlistStatus ? "Left waitlist." : "Registration cancelled successfully!");
    } catch (e: any) {
      toast.error("Cancellation failed: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelEvent = async () => {
    if (!await confirmAction({ title: "Cancel this event?", description: "Everyone registered gets a notification. This cannot be undone.", confirmLabel: "Cancel event", cancelLabel: "Keep event", destructive: true })) return;
    try {
      // cancelEvent sets status Cancelled (permanent) and notifies every Registered + Waitlisted attendee
      await httpsCallable(functions, "cancelEvent")({ eventId: event.id });
      toast.success("Event cancelled and notifications sent.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error("Error: " + e.message);
    }
  };

  // Only Upcoming events that have not started can be edited (checked from the timestamps).
  const canEdit = isOrganizer && event.status === "Upcoming"
    && (event.startDateTime?.toMillis?.() ?? 0) > Date.now()
    && ["Pending", "Approved", "Rejected"].includes(event.approvalStatus);

  // QR code payload for the attendee ticket: the random ticketId only, never the user ID
  const qrPayload = ticketId || "";

  const dateObj = event.startDateTime?.toDate ? event.startDateTime.toDate() : new Date();
  const dateStr = dateObj.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const timeStr = dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-24 relative">
      <Link href="/events">
        <Button variant="ghost" className="mb-2 -ml-4 text-muted-foreground btn-spring">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Events
        </Button>
      </Link>

      {isOrganizer && event.approvalStatus === "Rejected" && (
        <div className="bg-destructive/10 border border-destructive/20 text-destructive p-4 rounded-3xl font-medium">
          <span className="font-bold">This event was not approved.</span> {event.rejectionReason ? `Reason: ${event.rejectionReason}` : ""} Edit it and resubmit.
        </div>
      )}
      {isOrganizer && event.approvalStatus === "Pending" && event.changesRequested?.note && (
        <div className="bg-primary/10 border border-primary/20 text-primary p-4 rounded-3xl font-medium">
          <span className="font-bold">Changes requested:</span> {event.changesRequested.note}
        </div>
      )}
      {isOrganizer && hasPendingEdit && (
        <div className="bg-secondary border border-border p-4 rounded-3xl font-medium text-muted-foreground">
          <span className="font-bold text-foreground">Changes pending review.</span> The live event stays as it is until an admin approves your edit.
        </div>
      )}

      {/* 1. Hero Section (Split Row) */}
      <div className="flex flex-col-reverse md:flex-row gap-8 bg-white p-8 rounded-[40px] border border-border">
        {/* Left Side: Info */}
        <div className="flex-1 space-y-4 flex flex-col justify-center">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <Badge variant="secondary" className="bg-secondary text-muted-foreground font-bold uppercase tracking-wider">
                {event.category || "Event"}
              </Badge>
              {event.status === "Cancelled" && <Badge variant="destructive" className="font-bold">Cancelled</Badge>}
            </div>
            <h1 className="text-4xl md:text-5xl font-black tracking-tight leading-tight">{event.title}</h1>
          </div>
          <p className="text-muted-foreground font-medium flex items-center gap-2">
            Hosted by <Link href={`/projects/${event.projectId}`} className="text-primary hover:underline font-bold">{event.organizerName}</Link>
          </p>
        </div>

        {/* Right Side: Banner */}
        <div className="w-full md:w-1/2 aspect-video bg-secondary rounded-[24px] border border-border flex items-center justify-center relative overflow-hidden">
           {event.coverImageUrl ? (
             // eslint-disable-next-line @next/next/no-img-element
             <img src={event.coverImageUrl} alt={event.title} className="w-full h-full object-cover" />
           ) : (
             <div className="text-muted-foreground/50 font-bold text-xl">No Cover Image</div>
           )}
        </div>
      </div>

      {/* 2. Quick Info Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-border p-6 rounded-3xl flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-secondary flex items-center justify-center shrink-0 text-muted-foreground">
            <CalendarIcon className="w-5 h-5" />
          </div>
          <div>
            <p className="font-bold">{dateStr}</p>
            <p className="text-sm text-muted-foreground">{timeStr}</p>
          </div>
        </div>
        
        <div className="bg-white border border-border p-6 rounded-3xl flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-secondary flex items-center justify-center shrink-0 text-muted-foreground">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <p className="font-bold line-clamp-1">{event.location}</p>
            <p className="text-sm text-muted-foreground capitalize">{event.locationType || "Physical"} Event</p>
          </div>
        </div>

        <div className="bg-white border border-border p-6 rounded-3xl flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-secondary flex items-center justify-center shrink-0 text-muted-foreground">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="font-bold">{spotsLeft !== null ? `${spotsLeft} spots left` : 'Unlimited capacity'}</p>
            <p className="text-sm text-muted-foreground">{registeredAttendees} {capacity > 0 ? `/ ${capacity}` : ''} registered</p>
          </div>
        </div>
      </div>

      {/* 3. Content Area */}
      <div className="bg-white p-8 rounded-3xl border border-border space-y-8">
        <section>
          <h2 className="text-2xl font-bold mb-4">About this Event</h2>
          <RichText html={event.description} className="text-muted-foreground" />
        </section>

        <section className="pt-8 border-t border-border">
          <h2 className="text-2xl font-bold mb-4">Who&apos;s Coming</h2>
          <div className="flex items-center gap-4">
            <div className="flex -space-x-3">
              {attendeePreview.map((a) => (
                <div key={a.userId} className="w-12 h-12 rounded-full bg-secondary border-4 border-white overflow-hidden flex items-center justify-center font-bold text-muted-foreground text-xs">
                  {a.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.avatarUrl} alt="Attendee" className="w-full h-full object-cover" />
                  ) : (
                    "U"
                  )}
                </div>
              ))}
            </div>
            <p className="text-muted-foreground font-medium">+ {Math.max(0, registeredAttendees - attendeePreview.length)} others are going</p>
          </div>
        </section>
      </div>

      {/* 4. Primary Action (Sticky) */}
      <div className="fixed bottom-0 left-0 md:left-64 right-0 p-4 bg-white border-t border-border flex justify-center z-20 gap-4">
        
        {user && checkingTicket ? (
          <div className="w-full max-w-sm rounded-full h-14 bg-secondary animate-pulse" />
        ) : userContext === "standard" && event.status !== "Cancelled" && (
          <Button 
            disabled={isSoldOut || loading}
            onClick={handleRegister}
            className="w-full max-w-sm rounded-2xl h-14 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring disabled:opacity-50"
          >
            {loading ? "Processing..." : isSoldOut ? "Event Full / Sold Out" : "Register Now"}
          </Button>
        )}

        {userContext === "attendee" && event.status !== "Cancelled" && (
          <div className="flex flex-col items-center gap-2 w-full max-w-md">
          {waitlistStatus && (
            <p className="font-bold text-sm">{waitlistPosition ? `You're #${waitlistPosition} on the waitlist` : "You're on the waitlist"}</p>
          )}
          <div className="flex gap-2 w-full">
            <Button disabled={loading} variant="outline" className="flex-1 rounded-2xl h-14 text-lg font-bold btn-spring border-destructive text-destructive hover:bg-destructive/10" onClick={handleLeaveEvent}>
              {waitlistStatus ? "Leave Waitlist" : "Cancel Reg"}
            </Button>
            {!waitlistStatus && (
              <Dialog>
              <DialogTrigger render={<Button className="w-full max-w-sm rounded-2xl h-14 text-lg font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring">
                  <QrCode className="mr-2 h-5 w-5" /> View My QR Ticket
                </Button>} />
              <DialogContent className="sm:max-w-md rounded-3xl border-border text-center">
                <DialogHeader>
                  <DialogTitle className="text-center text-xl font-bold">Your Ticket: {event.title}</DialogTitle>
                </DialogHeader>
                <div className="flex flex-col items-center justify-center p-8 space-y-6">
                  <div className="bg-white p-4 rounded-xl border-4 border-foreground">
                    <QRCodeSVG
                      value={qrPayload}
                      size={224}
                      level="H"
                      includeMargin={false}
                      bgColor="#FFFFFF"
                      fgColor="#000000"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="font-bold text-lg">{user?.displayName}</p>
                    <p className="text-muted-foreground font-medium">{dateStr} -- {event.location}</p>
                  </div>
                  {ticketStatus === "CheckedIn" ? (
                    <p className="text-sm text-green-600 font-bold bg-green-100 px-4 py-2 rounded-full">Checked In</p>
                  ) : (
                    <>
                      <p className="text-sm text-primary font-bold bg-primary/10 px-4 py-2 rounded-full">Show this code at the door.</p>
                      <p className="text-xs text-muted-foreground font-mono break-all">Code: {ticketId}</p>
                    </>
                  )}
                </div>
              </DialogContent>
            </Dialog>
            )}
          </div>
          </div>
        )}

        {userContext === "organizer" && (
          <>
            <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
              <DialogTrigger render={<Button className="w-full max-w-sm rounded-2xl h-14 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
                  <Scan className="mr-2 h-5 w-5" /> Open Check-In Scanner
                </Button>} />
              <DialogContent className="sm:max-w-md rounded-3xl border-border overflow-hidden">
                <DialogHeader>
                  <DialogTitle className="text-center text-xl font-bold">Scanning...</DialogTitle>
                </DialogHeader>
                {scannerOpen && (
                  <QrScannerView
                    eventId={event.id}
                    onResult={(result) => setScanResult(result)}
                  />
                )}
                {scanResult && (
                  <div className={`p-4 rounded-2xl text-center font-bold text-sm ${scanResult.success ? "bg-green-100 text-green-700" : "bg-red-100 text-destructive"}`}>
                    {scanResult.message}
                  </div>
                )}
              </DialogContent>
            </Dialog>

            {canEdit && (
              <Link href={`/events/${event.id}/edit`} className="w-full max-w-sm">
                <Button variant="outline" className="w-full rounded-2xl h-14 text-lg font-bold btn-spring bg-white">
                  {event.approvalStatus === "Rejected" ? "Edit & Resubmit" : "Edit Event"}
                </Button>
              </Link>
            )}

            {event.status !== "Cancelled" && (
              <Button onClick={handleCancelEvent} variant="outline" className="w-full max-w-sm rounded-2xl h-14 text-lg font-bold border-destructive text-destructive hover:bg-destructive/10 btn-spring bg-white">
                <XCircle className="mr-2 h-5 w-5" /> Cancel Event
              </Button>
            )}
          </>
        )}
      </div>

      {/* Moment trigger modal on checkin */}
      <Dialog open={showMomentModal} onOpenChange={setShowMomentModal}>
        <DialogContent className="sm:max-w-md rounded-3xl text-center p-8">
           <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
             <span className="text-4xl">&#x2713;</span>
           </div>
           <DialogTitle className="text-2xl font-black mb-2">You&apos;re Checked In!</DialogTitle>
           <p className="text-muted-foreground mb-6">Share a moment with the community about this event.</p>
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
  // The parent passes a new callback on every render; keeping it in a ref stops the camera from
  // restarting each time the event updates (e.g. right after a check-in).
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const report = (r: { success: boolean; message: string }) => onResultRef.current(r);

  const handleScanSuccess = useCallback(async (decodedText: string) => {
    if (processingRef.current) return;
    processingRef.current = true;

    try {
      const ticketId = decodedText.trim();
      if (!ticketId) {
        report({ success: false, message: "Invalid QR code for this event." });
        processingRef.current = false;
        return;
      }

      // The scanner never touches the database; the server verifies everything
      const response = await checkInTicket(eventId, ticketId);

      if (response.result === "checkedIn") {
        report({ success: true, message: `${response.name} checked in successfully!` });
      } else if (response.result === "duplicate") {
        const time = response.checkedInAt
          ? new Date(response.checkedInAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "";
        report({ success: false, message: `${response.name} is already checked in${time ? ` at ${time}` : ""}.` });
      } else {
        report({ success: false, message: response.message || "Invalid ticket for this event." });
      }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      report({ success: false, message: e?.message || "Check-in failed." });
    }

    // Allow next scan after a brief delay
    setTimeout(() => {
      processingRef.current = false;
    }, 2000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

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
          handleScanSuccess,
          () => {} // ignore scan failures (no QR detected yet)
        );
      } catch (err) {
        console.error("Camera access failed:", err);
        report({ success: false, message: "Camera unavailable. Enter the ticket code below instead." });
      }
    };

    startScanner();

    return () => {
      if (scanner) {
        scanner.stop().catch(() => {});
      }
    };
  }, [handleScanSuccess]);

  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div id="qr-scanner-viewport" ref={scannerRef} className="w-full" />
      <p className="text-center text-sm text-muted-foreground mt-3 font-medium">
        Point the camera at an attendee&apos;s QR code
      </p>
      {/* Fallback when the camera is denied or fails: the code printed under the attendee's QR */}
      <form
        onSubmit={(e) => { e.preventDefault(); if (manualCode.trim()) { handleScanSuccess(manualCode.trim()); setManualCode(""); } }}
        className="flex gap-2 mt-4"
      >
        <input
          value={manualCode}
          onChange={(e) => setManualCode(e.target.value)}
          placeholder="Enter code manually"
          className="flex-1 h-11 rounded-xl border border-border px-3 font-mono text-sm"
        />
        <Button type="submit" disabled={!manualCode.trim()} className="h-11 rounded-xl font-bold">Check in</Button>
      </form>
    </div>
  );
}

// ---- Check-in Moment Form Component ----
function CheckInMomentForm({ eventTitle, eventId, onDone }: { eventTitle: string, eventId: string, onDone: () => void }) {
  const { user } = useAuth();
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);

  const handlePost = async () => {
    if (!user) return toast.error('Please login first.');
    if (!content.trim()) return toast.error('Please write something!');
    
    setLoading(true);
    try {
      await httpsCallable(functions, 'createPost')({
        postType: 'Moment',
        content: `${content}\n\n📍 At: ${eventTitle}`,
        tags: ['CheckIn', eventId],
        media: [],
      });
      toast.success('Moment shared with the community!');
      onDone();
    } catch(e: any) {
      toast.error('Failed to post: ' + e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <textarea 
        className="w-full p-4 border border-border rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-primary h-32"
        placeholder={`Had a great time at ${eventTitle}! Share your thoughts...`}
        value={content}
        onChange={(e) => setContent(e.target.value)}
      />
      <div className="flex gap-3">
        <Button onClick={onDone} variant="outline" className="flex-1 rounded-2xl font-bold btn-spring" disabled={loading}>
          Skip
        </Button>
        <Button onClick={handlePost} className="flex-1 rounded-2xl font-bold btn-spring" disabled={loading}>
          {loading ? 'Posting...' : 'Post Moment'}
        </Button>
      </div>
    </div>
  );
}
