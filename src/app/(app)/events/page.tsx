"use client";

import Link from "next/link";
import Image from "next/image";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Plus, Calendar as CalendarIcon, MapPin, QrCode } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useState, useEffect } from "react";
import { collection, query, orderBy, onSnapshot, limit, where, collectionGroup, getDocs, getDoc, doc, Timestamp } from "firebase/firestore";
import { getWaitlistPositions } from "@/lib/events";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { EmptyState } from "@/components/empty-state";
import { useRouter } from "next/navigation";
import { useSettings } from "@/lib/useSettings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface EventDoc { id: string; [key: string]: any }

export default function EventsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [events, setEvents] = useState<EventDoc[]>([]);
  // eventId -> attendee status (Registered / Waitlisted / CheckedIn)
  const [myEventIds, setMyEventIds] = useState<Map<string, string>>(new Map());
  const [waitlistPositions, setWaitlistPositions] = useState<Record<string, number>>({});
  const [category, setCategory] = useState("");
  const [dateFilter, setDateFilter] = useState("all");
  const { settings } = useSettings();

  useEffect(() => {
    // Approved events that haven't ended yet, soonest first (cancelled ones are dropped below).
    const q = query(
      collection(db, "events"),
      where("approvalStatus", "==", "Approved"),
      where("endDateTime", ">=", Timestamp.now()),
      orderBy("endDateTime", "asc"),
      limit(50)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any[] = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter((e: any) => e.status !== "Cancelled");
      data.sort((a, b) => {
        const da = a.startDateTime?.toDate ? a.startDateTime.toDate() : new Date();
        const dbTime = b.startDateTime?.toDate ? b.startDateTime.toDate() : new Date();
        return da.getTime() - dbTime.getTime();
      });
      setEvents(data);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    async function fetchMyTickets() {
      if (!user?.uid) return;
      const q = query(collectionGroup(db, 'attendees'), where('userId', '==', user.uid));
      const snap = await getDocs(q);
      const eventStatusMap = new Map<string, string>();
      snap.docs.forEach(doc => {
        const eventId = doc.ref.parent.parent?.id;
        if (eventId) {
          eventStatusMap.set(eventId, doc.data().status);
        }
      });
      setMyEventIds(eventStatusMap);
      const waitlisted = [...eventStatusMap].filter(([, status]) => status === "Waitlisted").map(([id]) => id);
      setWaitlistPositions(await getWaitlistPositions(waitlisted).catch(() => ({})));
    }
    fetchMyTickets();
  }, [user]);

  // Only Leaders of an approved project can host (memberships are derived from /members).
  const handleCreateEventClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!user) return;
    const memberships = await getDocs(query(collectionGroup(db, "members"), where("userId", "==", user.uid)));
    const led = memberships.docs.filter(m => m.data().role === "Leader").map(m => m.data().projectId as string);
    const projects = await Promise.all(led.map(id => getDoc(doc(db, "projects", id))));
    if (projects.some(p => p.data()?.approvalStatus === "Approved")) {
      router.push("/events/create");
    } else {
      toast.info("You must lead an approved project to host an event.");
      router.push("/projects");
    }
  };

  const filteredEvents = events.filter(e => {
    if (category !== "" && e.category !== category) return false;
    
    if (dateFilter !== "all") {
      const d = e.startDateTime?.toDate ? e.startDateTime.toDate() : new Date();
      if (dateFilter === "this_week") {
        const nextWeek = new Date();
        nextWeek.setDate(nextWeek.getDate() + 7);
        if (d > nextWeek) return false;
      } else if (dateFilter === "this_month") {
        const nextMonth = new Date();
        nextMonth.setMonth(nextMonth.getMonth() + 1);
        if (d > nextMonth) return false;
      }
    }
    return true;
  });
  
  const registeredEvents = filteredEvents.filter(event => 
    myEventIds.has(event.id)
  );

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Page Header & Actions */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-4xl font-black tracking-tight">Events</h1>
          <p className="text-muted-foreground mt-1">Discover what&apos;s happening on campus.</p>
        </div>
        <Button onClick={handleCreateEventClick} className="btn-spring rounded-2xl font-bold bg-primary text-primary-foreground hover:bg-primary/90">
          <Plus className="mr-2 h-5 w-5" />
          Create Event
        </Button>
      </div>

      <Tabs defaultValue="all" className="w-full">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <TabsList className="bg-white border border-border h-12 rounded-2xl p-1">
            <TabsTrigger value="all" className="rounded-2xl px-6 font-bold data-[state=active]:bg-foreground data-[state=active]:text-background">
              All Events
            </TabsTrigger>
            <TabsTrigger value="my-events" className="rounded-2xl px-6 font-bold data-[state=active]:bg-foreground data-[state=active]:text-background">
              My Events
            </TabsTrigger>
          </TabsList>

          {/* Controls */}
          <div className="flex w-full sm:w-auto gap-3">
            <select value={dateFilter} onChange={e=>setDateFilter(e.target.value)} className="h-12 w-full sm:w-40 rounded-2xl border border-border px-4 bg-white text-sm font-medium outline-none focus:ring-2 focus:ring-primary/50">
              <option value="all">Any Time</option>
              <option value="this_week">This Week</option>
              <option value="this_month">This Month</option>
            </select>
            <select value={category} onChange={e=>setCategory(e.target.value)} className="h-12 w-full sm:w-40 rounded-2xl border border-border px-4 bg-white text-sm font-medium outline-none focus:ring-2 focus:ring-primary/50">
              <option value="">Any Category</option>
              {settings.projectCategories.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        <TabsContent value="all" className="mt-0 outline-none">
          {filteredEvents.length === 0 ? (
            <EmptyState 
              title="No upcoming events"
              description="Check back later for new workshops, meetups, and activities."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredEvents.map((event) => (
                <EventCard 
                  key={event.id} 
                  event={event} 
                  ticketStatus={myEventIds.get(event.id)} 
                  waitlistPosition={waitlistPositions[event.id]}
                />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="my-events" className="mt-0 outline-none">
          {registeredEvents.length === 0 ? (
            <EmptyState 
              title="No tickets yet"
              description="You haven't claimed any tickets yet. Browse all events to find something interesting!"
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {registeredEvents.map((event) => (
                <EventCard 
                  key={event.id} 
                  event={event} 
                  ticketStatus={myEventIds.get(event.id)} 
                  waitlistPosition={waitlistPositions[event.id]}
                />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function EventCard({ event, ticketStatus, waitlistPosition }: { event: any, ticketStatus?: string, waitlistPosition?: number }) {
  const dateObj = event.startDateTime?.toDate ? event.startDateTime.toDate() : new Date();
  const dateStr = dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const timeStr = dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <Link href={`/events/${event.id}`}>
      <div className="bg-white border border-border rounded-3xl p-5 hover:border-primary transition-all btn-spring group flex flex-col h-full cursor-pointer relative">
        <div className="w-full h-40 bg-secondary rounded-2xl mb-4 overflow-hidden relative">
          {event.coverImageUrl ? (
            <Image src={event.coverImageUrl} alt={event.title} fill className="object-cover group-hover:scale-105 transition-transform duration-500" />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">No Cover</div>
          )}
          
          <div className="absolute top-3 right-3 bg-white/90 backdrop-blur-sm text-foreground text-xs font-bold px-3 py-1.5 rounded-full shadow-sm">
            {event.category}
          </div>
        </div>

        <div className="flex-1 space-y-2">
          <div className="flex items-center gap-2 text-primary font-bold text-sm">
            <CalendarIcon className="w-4 h-4" />
            {dateStr} • {timeStr}
          </div>
          <h3 className="font-bold text-xl leading-tight group-hover:text-primary transition-colors">
            {event.title}
          </h3>
          <div className="flex items-center gap-1.5 text-muted-foreground text-sm font-medium">
            <MapPin className="w-4 h-4 shrink-0" />
            <span className="truncate">{event.locationType === "Virtual" ? "Online event" : event.location}</span>
          </div>
        </div>

        {ticketStatus && (
          <div className="mt-4 pt-4 border-t border-border flex justify-between items-center">
             {ticketStatus === 'Waitlisted' ? (
               <Badge className="bg-muted text-muted-foreground hover:bg-muted rounded-2xl font-bold px-3">
                 {waitlistPosition ? `Waitlist #${waitlistPosition}` : "Waitlisted"}
               </Badge>
             ) : (
               <Badge className="bg-foreground text-background hover:bg-foreground/90 rounded-2xl font-bold px-3">
                 <QrCode className="w-3 h-3 mr-1"/> Ticket Ready
               </Badge>
             )}
          </div>
        )}
      </div>
    </Link>
  );
}
