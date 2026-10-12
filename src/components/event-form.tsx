"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchSelect } from "@/components/search-select";
import Link from "next/link";
import { useState, useEffect, useMemo } from "react";
import { query, where, doc, getDoc, getDocs, collection, collectionGroup, limit } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings } from "@/lib/useSettings";
import { BackLink, PageHeader } from "@/components/page-header";
import { toPlainText } from "@/components/rich-text";
import { errorText } from "@/lib/errors";
import { countryName, countryOptions } from "@/lib/countries";

// View: Create Event Form. With editEventId it becomes the Edit Event form (Flow: Edit Event &
// Re-approval): the host project is fixed and saving calls editEvent, which decides per field what
// goes live now and what waits for admin review.
const toLocalInput = (ms: number) => new Date(ms - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function EventForm({ editEventId }: { editEventId?: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const [editing, setEditing] = useState<{ approvalStatus: string; organizerName: string } | null>(null);

  const [locationType, setLocationType] = useState("physical");
  const [title, setTitle] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [hostProjectId, setHostProjectId] = useState("");
  const [category, setCategory] = useState("");
  const [dateStr, setDateStr] = useState("");
  const [endDateStr, setEndDateStr] = useState("");
  const [location, setLocation] = useState("");
  // A new event starts in the host's own country and city (from their profile); they can change it.
  const [country, setCountry] = useState<string>(editEventId ? "" : user?.userData?.country || "");
  const [city, setCity] = useState<string>(editEventId ? "" : user?.userData?.city || "");
  const myCountry: string = user?.userData?.country || "";
  const myCity: string = user?.userData?.city || "";
  useEffect(() => {
    if (editEventId || !myCountry) return;
    setCountry((c) => c || myCountry);
    setCity((c) => c || myCity);
  }, [editEventId, myCountry, myCity]);
  // Cities other events in the chosen country already use, offered while typing so one city
  // doesn't end up spelled three ways.
  const [knownCities, setKnownCities] = useState<string[]>([]);
  const countries = useMemo(countryOptions, []);
  const [description, setDescription] = useState("");
  const [capacity, setCapacity] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const { settings } = useSettings();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [myProjects, setMyProjects] = useState<any[]>([]);

  useEffect(() => {
    // Host Project dropdown: only Approved projects the user leads (memberships derived from /members)
    if (!user) return;
    async function loadLedProjects() {
      const memberships = await getDocs(query(collectionGroup(db, "members"), where("userId", "==", user!.uid)));
      const ledIds = memberships.docs.filter(m => m.data().role === "Leader").map(m => m.data().projectId);
      const projects = await Promise.all(ledIds.map(id => getDoc(doc(db, "projects", id))));
      setMyProjects(projects
        .filter(p => p.exists() && p.data().approvalStatus === "Approved")
        .map(p => ({ id: p.id, ...p.data() })));
    }
    loadLedProjects().catch(console.error);
  }, [user]);

  useEffect(() => {
    if (!editEventId) return;
    getDoc(doc(db, "events", editEventId)).then(snap => {
      const e = snap.data();
      if (!e) return;
      setEditing({ approvalStatus: e.approvalStatus, organizerName: e.organizerName || "" });
      setTitle(e.title || "");
      setCoverImageUrl(e.coverImageUrl || "");
      setHostProjectId(e.projectId);
      setCategory(e.category || "");
      setDateStr(e.startDateTime ? toLocalInput(e.startDateTime.toMillis()) : "");
      setEndDateStr(e.endDateTime ? toLocalInput(e.endDateTime.toMillis()) : "");
      setLocationType(e.locationType === "Virtual" ? "virtual" : "physical");
      setLocation(e.location || "");
      setDescription(e.description || "");
      setCapacity(e.capacity ? String(e.capacity) : "");
      setTags(e.tags || []);
      setCountry(e.country || "");
      setCity(e.city || "");
    }).catch(console.error);
  }, [editEventId]);

  useEffect(() => {
    setKnownCities([]);
    if (!country) return;
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), where("country", "==", country), limit(200)))
      .then(snap => setKnownCities([...new Set(snap.docs.map(d => d.data().city as string).filter(Boolean))].sort()))
      .catch(() => {});
  }, [country]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error("Sign in first.");
      return;
    }
    if (!category) {
      toast.error("Choose a category.");
      document.getElementById("event-category")?.focus();
      return;
    }
    if (locationType === "physical" && (!country || !city.trim())) {
      toast.error("Add the country and city, so students nearby can find it.");
      return;
    }
    if (!toPlainText(description)) {
      toast.error("Add a description: what happens at the event and who it's for.");
      return;
    }

    setLoading(true);
    try {
      if (!hostProjectId) {
        toast.error("Pick the host project.");
        return;
      }
      const fields = {
        title,
        coverImageUrl,
        category,
        startDateTime: new Date(dateStr).getTime(),
        endDateTime: new Date(endDateStr).getTime(),
        locationType: locationType === "virtual" ? "Virtual" : "Physical",
        location,
        country: locationType === "physical" ? country : "",
        city: locationType === "physical" ? city : "",
        description,
        capacity: capacity ? parseInt(capacity) : null,
        tags,
      };
      if (editEventId) {
        const res = await httpsCallable<object, { result: string }>(functions, "editEvent")({ eventId: editEventId, ...fields });
        toast.success({
          resubmitted: "Resubmitted for approval.",
          pendingReview: "Saved. Time, place, capacity and tags are live; the other changes go live after admin review.",
        }[res.data.result] || "Changes saved.");
        router.push(`/events/${editEventId}`);
        return;
      }
      // submitEvent verifies the caller leads the host project and forces approvalStatus to Pending
      await httpsCallable(functions, "submitEvent")({ projectId: hostProjectId, ...fields });
      toast.success("Event submitted for approval!");
      router.push("/events");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      console.error(err);
      toast.error(errorText(err, "Failed to create event."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={editEventId ? `/events/${editEventId}` : "/events"} label={editEventId ? "Back to event" : "Events"} />
      <PageHeader
        title={editEventId ? "Edit event" : "Create an event"}
        description={editing?.approvalStatus === "Approved"
          ? "Time, place, capacity and tags change right away and attendees are told. New title, description, cover or meeting link go live after admin review."
          : editEventId ? "Update your event before it is reviewed." : "Host a workshop, meetup, or online session for your project."}
      />

      <form onSubmit={handleSubmit} className="space-y-8">
        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">Basic information</h2>
          
          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">Title *</label>
              <Input required value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Intro to Algorithms" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {editEventId ? (
              <div>
                <label className="mb-2 block text-sm font-semibold">Host project</label>
                <p className="flex h-10 items-center rounded-xl bg-secondary px-3.5 text-sm font-medium">{editing?.organizerName}</p>
              </div>
              ) : (
              <div>
                <label className="mb-2 block text-sm font-semibold">Host project *</label>
                <Select required value={hostProjectId} onValueChange={val => setHostProjectId(val || "")}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select project" />
                  </SelectTrigger>
                  <SelectContent>
                    {myProjects.map(p => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                    {myProjects.length === 0 && <SelectItem value="personal">Personal event</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              )}
              <div>
                <label htmlFor="event-category" className="mb-2 block text-sm font-semibold">Category *</label>
                {/* Project Categories list; an older (retired) value on an edited event stays selected */}
                <SearchSelect id="event-category" value={category} onChange={setCategory}
                  options={settings.projectCategories} placeholder="Type to search categories" />
              </div>
            </div>
            
            <div>
              <label className="mb-2 block text-sm font-semibold">Cover image</label>
              <ImageUpload 
                value={coverImageUrl} 
                onChange={setCoverImageUrl} 
                aspectRatio="16:9"
                maxSizeMB={5}
              />
            </div>
          </div>
        </section>

        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">When & where</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">Starts *</label>
              <Input required type="datetime-local" value={dateStr} onChange={e => setDateStr(e.target.value)} />
            </div>
            <div>
              <label className="mb-2 block text-sm font-semibold">Ends *</label>
              <Input required type="datetime-local" value={endDateStr} onChange={e => setEndDateStr(e.target.value)} />
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">Location type</label>
              <div className="inline-flex rounded-xl bg-secondary p-1">
                <button 
                  type="button"
                  onClick={() => setLocationType("physical")}
                  className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${locationType === "physical" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  In person
                </button>
                <button 
                  type="button"
                  onClick={() => setLocationType("virtual")}
                  className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${locationType === "virtual" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  Online
                </button>
              </div>
            </div>

            {locationType === "physical" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="event-country" className="text-sm font-bold mb-2 block">Country *</label>
                  <SearchSelect id="event-country" value={country ? countryName(country) : ""} placeholder="Type a country"
                    onChange={name => setCountry(countries.find(c => c.name === name)?.code || "")} options={countries.map(c => c.name)} />
                </div>
                <div>
                  <label htmlFor="event-city" className="text-sm font-bold mb-2 block">City *</label>
                  <Input id="event-city" required maxLength={80} list="event-cities" value={city} onChange={e => setCity(e.target.value)} placeholder="e.g. Tashkent" />
                  <datalist id="event-cities">
                    {knownCities.map(c => <option key={c} value={c} />)}
                  </datalist>
                </div>
              </div>
            )}

            <div>
              <label className="mb-2 block text-sm font-semibold">
                {locationType === "physical" ? "Address or room *" : "Meeting link (Zoom, Meet…) *"}
              </label>
              <Input 
                required 
                value={location}
                onChange={e => setLocation(e.target.value)}
                placeholder={locationType === "physical" ? "e.g. Room 204, Main Building" : "https://zoom.us/j/..."} 
              />
            </div>
          </div>
        </section>

        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">Details & capacity</h2>
          
          <div>
            <label className="mb-2 block text-sm font-semibold">Description *</label>
            <RichTextEditor value={description} onChange={setDescription} placeholder="What is this event about?" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">Capacity (optional)</label>
              <Input value={capacity} onChange={e => setCapacity(e.target.value)} type="number" placeholder="Leave empty for unlimited" min={1} />
            </div>
            <div>
              <label className="mb-2 block text-sm font-semibold">Tags</label>
              {/* Event Tags list (System Settings); up to 10 */}
              <div className="flex flex-wrap gap-2">
                {[...settings.eventTags, ...tags.filter(t => !settings.eventTags.includes(t))].map(tag => {
                  const on = tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setTags(prev => on ? prev.filter(t => t !== tag) : prev.length < 10 ? [...prev, tag] : prev)}
                      className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground"}`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <div className="sticky bottom-20 z-20 flex justify-end gap-2 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur-sm md:bottom-4">
          <Link href={editEventId ? `/events/${editEventId}` : "/events"} className={buttonVariants({ variant: "ghost" })}>Cancel</Link>
          <Button disabled={loading} loading={loading} type="submit">
            {loading ? "Saving…" : !editEventId ? "Submit for review" : editing?.approvalStatus === "Rejected" ? "Resubmit for review" : "Save changes"}
          </Button>
        </div>
      </form>
    </div>
  );
}
