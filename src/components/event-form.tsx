"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FilterSelect } from "@/components/filter-select";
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
import { t } from "@/i18n/translate";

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
  // Registration options: +1 guests, a deadline, and team sign-up (teams replace seats).
  const [allowGuests, setAllowGuests] = useState(false);
  const [branch, setBranch] = useState("");
  const [closesStr, setClosesStr] = useState("");
  const [teamsOn, setTeamsOn] = useState(false);
  const [team, setTeam] = useState({ min: "3", max: "6", maxTeams: "12" });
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
      setAllowGuests(e.allowGuests === true);
      setClosesStr(e.registrationClosesAt ? toLocalInput(e.registrationClosesAt.toMillis()) : "");
      setTeamsOn(!!e.team);
      if (e.team) setTeam({ min: String(e.team.min), max: String(e.team.max), maxTeams: String(e.team.maxTeams) });
      setTags(e.tags || []);
      setCountry(e.country || "");
      setCity(e.city || "");
      setBranch(e.branch || "");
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
      toast.error(t("eventForm.signIn"));
      return;
    }
    if (!category) {
      toast.error(t("eventForm.chooseCategory"));
      document.getElementById("event-category")?.focus();
      return;
    }
    if (locationType === "physical" && (!country || !city.trim())) {
      toast.error(t("eventForm.addPlace"));
      return;
    }
    if (!toPlainText(description)) {
      toast.error(t("eventForm.addDescription"));
      return;
    }

    setLoading(true);
    try {
      if (!hostProjectId) {
        toast.error(t("eventForm.pickProject"));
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
        branch: locationType === "physical" ? branch : "",
        description,
        capacity: capacity && !teamsOn ? parseInt(capacity) : null,
        tags,
        allowGuests: allowGuests && !teamsOn,
        registrationClosesAt: closesStr ? new Date(closesStr).getTime() : null,
        team: teamsOn ? { min: parseInt(team.min), max: parseInt(team.max), maxTeams: parseInt(team.maxTeams) } : null,
      };
      if (editEventId) {
        const res = await httpsCallable<object, { result: string }>(functions, "editEvent")({ eventId: editEventId, ...fields });
        toast.success({
          resubmitted: t("eventForm.resubmitted"),
          pendingReview: t("eventForm.pendingReview"),
        }[res.data.result] || t("eventForm.saved"));
        router.push(`/events/${editEventId}`);
        return;
      }
      // submitEvent verifies the caller leads the host project and forces approvalStatus to Pending
      await httpsCallable(functions, "submitEvent")({ projectId: hostProjectId, ...fields });
      toast.success(t("eventForm.submitted"));
      router.push("/events");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      console.error(err);
      toast.error(errorText(err, t("eventForm.failed")));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={editEventId ? `/events/${editEventId}` : "/events"} label={editEventId ? t("eventForm.backToEvent") : t("nav.events")} />
      <PageHeader
        title={editEventId ? t("eventForm.editTitle") : t("eventForm.createTitle")}
        description={editing?.approvalStatus === "Approved"
          ? t("eventForm.editLiveHint")
          : editEventId ? t("eventForm.editPendingHint") : t("eventForm.createHint")}
      />

      <form onSubmit={handleSubmit} className="space-y-8">
        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">{t("eventForm.basics")}</h2>
          
          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.title")} *</label>
              <Input required value={title} onChange={e => setTitle(e.target.value)} placeholder={t("eventForm.titlePlaceholder")} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {editEventId ? (
              <div>
                <label className="mb-2 block text-sm font-semibold">{t("eventForm.hostProject")}</label>
                <p className="flex h-10 items-center rounded-xl bg-secondary px-3.5 text-sm font-medium">{editing?.organizerName}</p>
              </div>
              ) : (
              <div>
                <label className="mb-2 block text-sm font-semibold">{t("eventForm.hostProject")} *</label>
                <Select required value={hostProjectId} onValueChange={val => setHostProjectId(val || "")}>
                  <SelectTrigger>
                    <SelectValue placeholder={t("eventForm.pickProjectPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {myProjects.map(p => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                    {myProjects.length === 0 && <SelectItem value="personal">{t("eventForm.personal")}</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              )}
              <div>
                <label htmlFor="event-category" className="mb-2 block text-sm font-semibold">{t("eventForm.category")} *</label>
                {/* Project Categories list; an older (retired) value on an edited event stays selected */}
                <SearchSelect id="event-category" value={category} onChange={setCategory}
                  options={settings.projectCategories} placeholder={t("eventForm.categoryPlaceholder")} />
              </div>
            </div>
            
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.cover")}</label>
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
          <h2 className="text-lg font-bold tracking-tight">{t("eventForm.whenWhere")}</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.starts")} *</label>
              <Input required type="datetime-local" value={dateStr} onChange={e => setDateStr(e.target.value)} />
            </div>
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.ends")} *</label>
              <Input required type="datetime-local" value={endDateStr} onChange={e => setEndDateStr(e.target.value)} />
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.locationType")}</label>
              <div className="inline-flex rounded-xl bg-secondary p-1">
                <button 
                  type="button"
                  onClick={() => setLocationType("physical")}
                  className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${locationType === "physical" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {t("eventPage.inPerson")}
                </button>
                <button 
                  type="button"
                  onClick={() => setLocationType("virtual")}
                  className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${locationType === "virtual" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {t("events.online")}
                </button>
              </div>
            </div>

            {locationType === "physical" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="event-country" className="text-sm font-bold mb-2 block">{t("place.country")} *</label>
                  <SearchSelect id="event-country" value={country ? countryName(country) : ""} placeholder={t("place.countryPlaceholder")}
                    onChange={name => setCountry(countries.find(c => c.name === name)?.code || "")} options={countries.map(c => c.name)} />
                </div>
                <div>
                  <label htmlFor="event-city" className="text-sm font-bold mb-2 block">{t("place.city")} *</label>
                  <Input id="event-city" required maxLength={80} list="event-cities" value={city} onChange={e => setCity(e.target.value)} placeholder={t("place.cityPlaceholder")} />
                  <datalist id="event-cities">
                    {knownCities.map(c => <option key={c} value={c} />)}
                  </datalist>
                </div>
                <div className="md:col-span-2">
                  <FilterSelect label={t("branch.eventBranch")} value={branch} onChange={setBranch} className="sm:w-full"
                    options={[{ value: "", label: t("branch.none") }, ...settings.branches.map((b) => ({ value: b, label: b }))]} />
                  <p className="mt-1.5 text-xs text-muted-foreground">{t("branch.eventBranchHint")}</p>
                </div>
              </div>
            )}

            <div>
              <label className="mb-2 block text-sm font-semibold">
                {locationType === "physical" ? t("eventForm.address") : t("eventForm.meetingLink")} *
              </label>
              <Input 
                required 
                value={location}
                onChange={e => setLocation(e.target.value)}
                placeholder={locationType === "physical" ? t("eventForm.addressPlaceholder") : "https://zoom.us/j/..."} 
              />
            </div>
          </div>
        </section>

        <section className="space-y-5 border-t border-border pt-8 first:border-t-0 first:pt-0">
          <h2 className="text-lg font-bold tracking-tight">{t("eventForm.details")}</h2>
          
          <div>
            <label className="mb-2 block text-sm font-semibold">{t("eventForm.description")} *</label>
            <RichTextEditor value={description} onChange={setDescription} placeholder={t("eventForm.descriptionPlaceholder")} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.capacity")}</label>
              <Input value={teamsOn ? "" : capacity} onChange={e => setCapacity(e.target.value)} type="number" placeholder={teamsOn ? t("eventForm.capacityTeams") : t("eventForm.capacityPlaceholder")} min={1} disabled={teamsOn} />
            </div>
            <div>
              <label className="mb-2 block text-sm font-semibold">{t("eventForm.tags")}</label>
              {/* Event Tags list (System Settings); up to 10 */}
              <div className="flex flex-wrap gap-2">
                {[...settings.eventTags, ...tags.filter(t => !settings.eventTags.includes(t))].map(tag => {
                  const on = tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setTags(prev => on ? prev.filter(t => t !== tag) : prev.length < 10 ? [...prev, tag] : prev)}
                      className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-5 border-t border-border pt-8">
          <h2 className="text-lg font-bold tracking-tight">{t("eventForm.registration")}</h2>
          <div className="max-w-sm">
            <label htmlFor="event-closes" className="mb-2 block text-sm font-semibold">{t("eventForm.closes")}</label>
            <Input id="event-closes" type="datetime-local" value={closesStr} onChange={e => setClosesStr(e.target.value)} max={dateStr || undefined} />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("eventForm.closesHint")}</p>
          </div>
          <div className="divide-y divide-border">
            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <p className="text-sm font-semibold">{t("eventForm.allowGuests")}</p>
                <p className="text-sm text-muted-foreground">{t("eventForm.allowGuestsHint")}</p>
              </div>
              <Switch checked={allowGuests && !teamsOn} disabled={teamsOn} onCheckedChange={(v) => setAllowGuests(!!v)} />
            </div>
            <div className="space-y-4 py-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold">{t("eventForm.teams")}</p>
                  <p className="text-sm text-muted-foreground">{t("eventForm.teamsHint")}</p>
                </div>
                <Switch checked={teamsOn} onCheckedChange={(v) => setTeamsOn(!!v)} />
              </div>
              {teamsOn && (
                <div className="grid max-w-lg grid-cols-3 gap-3">
                  {(["min", "max", "maxTeams"] as const).map((k) => (
                    <div key={k}>
                      <label htmlFor={`team-${k}`} className="mb-1.5 block text-xs font-semibold">{t(`eventForm.team_${k}`)}</label>
                      <Input id={`team-${k}`} type="number" min={2} max={k === "maxTeams" ? 500 : 30} required value={team[k]}
                        onChange={e => setTeam((x) => ({ ...x, [k]: e.target.value }))} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        <div className="sticky bottom-20 z-20 flex justify-end gap-2 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur-sm md:bottom-4">
          <Link href={editEventId ? `/events/${editEventId}` : "/events"} className={buttonVariants({ variant: "ghost" })}>{t("common.cancel")}</Link>
          <Button disabled={loading} loading={loading} type="submit">
            {loading ? t("common.saving") : !editEventId ? t("eventForm.submit") : editing?.approvalStatus === "Rejected" ? t("eventForm.resubmit") : t("eventForm.save")}
          </Button>
        </div>
      </form>
    </div>
  );
}
