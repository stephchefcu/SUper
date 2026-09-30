"use client";

import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useState, useEffect } from "react";
import { query, where, doc, getDoc, getDocs, collectionGroup } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings } from "@/lib/useSettings";

export default function CreateEventPage() {
  const { user } = useAuth();
  const router = useRouter();

  const [locationType, setLocationType] = useState("physical");
  const [title, setTitle] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [hostProjectId, setHostProjectId] = useState("");
  const [category, setCategory] = useState("");
  const [dateStr, setDateStr] = useState("");
  const [endDateStr, setEndDateStr] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [capacity, setCapacity] = useState("");
  const [tagsStr, setTagsStr] = useState("");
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error("Must be logged in.");
      return;
    }
    
    setLoading(true);
    try {
      if (!hostProjectId) {
        toast.error("Pick the host project.");
        return;
      }
      // submitEvent verifies the caller leads the host project and forces approvalStatus to Pending
      await httpsCallable(functions, "submitEvent")({
        projectId: hostProjectId,
        title,
        coverImageUrl,
        category,
        startDateTime: new Date(dateStr).getTime(),
        endDateTime: new Date(endDateStr).getTime(),
        locationType: locationType === "virtual" ? "Virtual" : "Physical",
        location,
        description,
        capacity: capacity ? parseInt(capacity) : null,
        tags: tagsStr.split(",").map(t => t.trim()).filter(Boolean),
      });
      toast.success("Event submitted for approval!");
      router.push("/events");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || "Failed to create event.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto pb-24">
      <div className="mb-8">
        <Link href="/events">
          <Button variant="ghost" className="mb-4 -ml-4 text-muted-foreground btn-spring">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Events
          </Button>
        </Link>
        <h1 className="text-4xl font-black tracking-tight">Create a New Event</h1>
        <p className="text-muted-foreground mt-2">
          Host a workshop, meetup, or online session for your project.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-12">
        <section className="bg-white p-8 rounded-3xl border border-border space-y-6">
          <h2 className="text-xl font-bold border-b border-border pb-4">Basic Information</h2>
          
          <div className="space-y-4">
            <div>
              <label className="text-sm font-bold mb-2 block">Event Title *</label>
              <Input required value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Intro to Algorithms" className="rounded-2xl h-12 px-6 bg-background" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-bold mb-2 block">Host Project *</label>
                <Select required value={hostProjectId} onValueChange={val => setHostProjectId(val || "")}>
                  <SelectTrigger className="rounded-2xl h-12 px-6 bg-background">
                    <SelectValue placeholder="Select project" />
                  </SelectTrigger>
                  <SelectContent>
                    {myProjects.map(p => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                    {myProjects.length === 0 && <SelectItem value="personal">Personal Event</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-bold mb-2 block">Category *</label>
                <Select required value={category} onValueChange={val => setCategory(val || "")}>
                  <SelectTrigger className="rounded-2xl h-12 px-6 bg-background">
                    <SelectValue placeholder="Select a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {settings.eventTags.map(tag => (
                      <SelectItem key={tag} value={tag.toLowerCase()}>{tag}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            
            <div>
              <label className="text-sm font-bold mb-2 block">Cover Image</label>
              <ImageUpload 
                value={coverImageUrl} 
                onChange={setCoverImageUrl} 
                aspectRatio="16:9"
                maxSizeMB={5}
              />
              <p className="text-xs text-muted-foreground mt-2 px-2">
                Upload a cover image for your event (Max 5MB).
              </p>
            </div>
          </div>
        </section>

        <section className="bg-white p-8 rounded-3xl border border-border space-y-6">
          <h2 className="text-xl font-bold border-b border-border pb-4">When & Where</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-bold mb-2 block">Start Date & Time *</label>
              <Input required type="datetime-local" value={dateStr} onChange={e => setDateStr(e.target.value)} className="rounded-2xl h-12 px-6 bg-background" />
            </div>
            <div>
              <label className="text-sm font-bold mb-2 block">End Date & Time *</label>
              <Input required type="datetime-local" value={endDateStr} onChange={e => setEndDateStr(e.target.value)} className="rounded-2xl h-12 px-6 bg-background" />
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-border">
            <div>
              <label className="text-sm font-bold mb-2 block">Location Type</label>
              <div className="flex bg-secondary p-1 rounded-full w-fit">
                <button 
                  type="button"
                  onClick={() => setLocationType("physical")}
                  className={`px-6 py-2 rounded-full font-bold text-sm transition-colors ${locationType === "physical" ? "bg-white text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  Physical Location
                </button>
                <button 
                  type="button"
                  onClick={() => setLocationType("virtual")}
                  className={`px-6 py-2 rounded-full font-bold text-sm transition-colors ${locationType === "virtual" ? "bg-white text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  Virtual / Online
                </button>
              </div>
            </div>

            <div>
              <label className="text-sm font-bold mb-2 block">
                {locationType === "physical" ? "Address / Room Number *" : "Meeting Link (Zoom, Meet, etc.) *"}
              </label>
              <Input 
                required 
                value={location}
                onChange={e => setLocation(e.target.value)}
                placeholder={locationType === "physical" ? "e.g. Room 204, Main Building" : "https://zoom.us/j/..."} 
                className="rounded-full h-12 px-6 bg-background" 
              />
            </div>
          </div>
        </section>

        <section className="bg-white p-8 rounded-3xl border border-border space-y-6">
          <h2 className="text-xl font-bold border-b border-border pb-4">Details & Capacity</h2>
          
          <div>
            <label className="text-sm font-bold mb-2 block">Event Description *</label>
            <RichTextEditor value={description} onChange={setDescription} placeholder="What is this event about?" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-bold mb-2 block">Max Capacity (Optional)</label>
              <Input value={capacity} onChange={e => setCapacity(e.target.value)} type="number" placeholder="Leave empty for unlimited" min={1} className="rounded-2xl h-12 px-6 bg-background" />
            </div>
            <div>
              <label className="text-sm font-bold mb-2 block">Tags (Comma Separated)</label>
              <Input value={tagsStr} onChange={e => setTagsStr(e.target.value)} placeholder="e.g. tech, workshop, social" className="rounded-2xl h-12 px-6 bg-background" />
            </div>
          </div>
        </section>

        <div className="fixed bottom-0 left-0 md:left-64 right-0 p-4 bg-white border-t border-border flex justify-end gap-4 z-10">
          <Link href="/events">
            <Button type="button" variant="outline" className="rounded-2xl h-12 px-8 font-bold btn-spring">
              Cancel
            </Button>
          </Link>
          <Button disabled={loading} type="submit" className="rounded-2xl h-12 px-8 font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
            {loading ? "Creating..." : "Create Event"}
          </Button>
        </div>
      </form>
    </div>
  );
}
