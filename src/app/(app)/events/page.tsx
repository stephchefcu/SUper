"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useState, useEffect } from "react";
import { collection, query, orderBy, onSnapshot, limit, where, collectionGroup, getDocs, getDoc, doc, Timestamp } from "firebase/firestore";
import { getWaitlistPositions } from "@/lib/events";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { EmptyState } from "@/components/empty-state";
import { useRouter } from "next/navigation";
import { useSettings } from "@/lib/useSettings";
import { PageHeader } from "@/components/page-header";
import { EventCard } from "@/components/event-card";
import { FilterSelect } from "@/components/filter-select";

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

  const dateOptions = [
    { value: "all", label: "Any time" },
    { value: "this_week", label: "This week" },
    { value: "this_month", label: "This month" },
  ];
  const categoryOptions = [{ value: "", label: "All categories" }, ...settings.projectCategories.map(c => ({ value: c, label: c }))];

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="Events"
        description="Workshops, meetups and competitions from student projects."
        actions={<Button onClick={handleCreateEventClick}><Plus data-icon="inline-start" />Create event</Button>}
      />

      <Tabs defaultValue="all" className="w-full gap-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="all">All events</TabsTrigger>
            <TabsTrigger value="my-events">My events</TabsTrigger>
          </TabsList>
          <div className="flex w-full gap-3 sm:w-auto">
            <FilterSelect label="When" value={dateFilter} onChange={v => setDateFilter(v || "all")} options={dateOptions} />
            <FilterSelect label="Category" value={category} onChange={setCategory} options={categoryOptions} />
          </div>
        </div>

        <TabsContent value="all">
          {filteredEvents.length === 0 ? (
            <EmptyState
              title="No upcoming events"
              description="Check back later for new workshops, meetups, and activities."
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredEvents.map((event) => (
                <EventCard key={event.id} event={event} ticketStatus={myEventIds.get(event.id)} waitlistPosition={waitlistPositions[event.id]} />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="my-events">
          {registeredEvents.length === 0 ? (
            <EmptyState
              title="No tickets yet"
              description="Events you register for show up here, with your QR ticket."
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {registeredEvents.map((event) => (
                <EventCard key={event.id} event={event} ticketStatus={myEventIds.get(event.id)} waitlistPosition={waitlistPositions[event.id]} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
