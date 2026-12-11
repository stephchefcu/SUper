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
import { useState, useEffect, useMemo, useRef } from "react";
import { query, where, doc, getDoc, getDocs, collection, collectionGroup, limit } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ArrowLeft, ArrowRight, CircleAlert, X } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings, STUDENT_GRADES } from "@/lib/useSettings";
import { BackLink, PageHeader } from "@/components/page-header";
import { EventRail } from "@/components/event-rail";
import { toPlainText } from "@/components/rich-text";
import { errorText } from "@/lib/errors";
import { countryName, countryOptions } from "@/lib/countries";
import { citySuggestions } from "@/lib/cities";
import { gradeLabel } from "@/components/branch-grade";
import {
  ChipGroup, ClashWarning, EventPreview, FaqEditor, ListEditor, MoreOptions, StepBar, WIZARD_STEPS, useClashes, whenLine,
  type RegistrationChoice,
} from "@/components/event-form-parts";
import { t } from "@/i18n/translate";
import { formatUzs } from "@/lib/money";
import dynamic from "next/dynamic";
import { useNow } from "@/lib/use-now";
import { useLoad } from "@/lib/use-load";
import { EVENT_FORMATS, FORMAT_DEFAULTS, defaultLength, isEventFormat, type EventFormat } from "@/lib/event-formats";

const NO_CITIES: string[] = [];

// The share kit (QR code, Telegram post) appears only after publishing: loaded then.
const ShareKit = dynamic(() => import("@/components/share-kit").then((m) => m.ShareKit), { ssr: false });

// Create Event wizard: basics → when & where → details → registration → publish, with a live
// preview beside it and a share kit once it's out. With editEventId it edits an upcoming event (the
// host club is fixed; every step can be opened directly), and saving calls editEvent, which decides per
// field what goes live now and what waits for admin review (student groups only).
const toLocalInput = (ms: number) => new Date(ms - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const REGISTRATION_CHOICES: RegistrationChoice[] = ["rsvp", "team", "apply", "dropin"];
const LANGUAGES = ["uz", "ru", "en"] as const;

interface Club { id: string; name: string; clubType?: string }

export function EventForm({ editEventId }: { editEventId?: string }) {
  const now = useNow();
  const { user } = useAuth();
  const router = useRouter();
  const [editing, setEditing] = useState<{ approvalStatus: string; organizerName: string; seriesIndex?: number } | null>(null);
  const [step, setStep] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const [published, setPublished] = useState<{ eventId: string; live: boolean; count: number } | null>(null);

  // Basics
  const [title, setTitle] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [hostProjectId, setHostProjectId] = useState("");
  // The clubs the host wants as co-hosts; the server invites any that haven't accepted yet.
  const [coHostIds, setCoHostIds] = useState<string[]>([]);
  const [coHostsAccepted, setCoHostsAccepted] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [format, setFormat] = useState<EventFormat | "">("");
  // When & where
  const [weeks, setWeeks] = useState(1);
  const [dateStr, setDateStr] = useState("");
  const [endDateStr, setEndDateStr] = useState("");
  const [locationType, setLocationType] = useState("physical");
  const [location, setLocation] = useState("");
  // In person, with the exact address or room not known yet: the event says "to be announced" and
  // ticket holders hear when it's added.
  const [locationTba, setLocationTba] = useState(false);
  // A new event starts in the host's own country and city (from their profile); they can change it.
  const [country, setCountry] = useState<string>(editEventId ? "" : user?.userData?.country || "");
  const [city, setCity] = useState<string>(editEventId ? "" : user?.userData?.city || "");
  const [branch, setBranch] = useState<string>(editEventId ? "" : user?.userData?.branch || "");
  // An event made in the SU bot has a branch but no country or city; editing it here doesn't ask for them.
  const [fromBot, setFromBot] = useState(false);
  // Details
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [perks, setPerks] = useState<string[]>([]);
  const [faq, setFaq] = useState<{ q: string; a: string }[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [audience, setAudience] = useState<string[]>([]);
  // Registration
  const [registration, setRegistration] = useState<RegistrationChoice>("rsvp");
  const [capacity, setCapacity] = useState("");
  const [allowGuests, setAllowGuests] = useState(false);
  const [closesStr, setClosesStr] = useState("");
  const [team, setTeam] = useState({ min: "3", max: "6", maxTeams: "12" });
  const [questions, setQuestions] = useState<string[]>([]);
  const [priceOn, setPriceOn] = useState(false);
  const [price, setPrice] = useState("");
  const [priceNote, setPriceNote] = useState("");
  const [membersOnly, setMembersOnly] = useState(false);
  const [doorOn, setDoorOn] = useState(false);
  const [doorFans, setDoorFans] = useState(false);
  const [registrationLocked, setRegistrationLocked] = useState(false);

  const [loading, setLoading] = useState(false);
  const { settings } = useSettings();
  const [myClubs, setMyClubs] = useState<Club[]>([]);
  const [allClubs, setAllClubs] = useState<Club[]>([]);
  const countries = useMemo(() => countryOptions(), []);


  useEffect(() => {
    // Host club: live clubs the user is an officer of (memberships from /members).
    if (!user) return;
    (async () => {
      const memberships = await getDocs(query(collectionGroup(db, "members"), where("userId", "==", user.uid)));
      const ledIds = memberships.docs.filter(m => m.data().role === "Leader").map(m => m.data().projectId);
      const projects = await Promise.all(ledIds.map(id => getDoc(doc(db, "projects", id))));
      const mine = projects.filter(p => p.exists() && p.data().approvalStatus === "Approved")
        .map(p => ({ id: p.id, name: p.data()!.name, clubType: p.data()!.clubType }));
      setMyClubs(mine);
      if (!editEventId && mine.length === 1) setHostProjectId((h) => h || mine[0].id);
    })().catch(console.error);
    // Co-hosts: any live club.
    getDocs(query(collection(db, "projects"), where("approvalStatus", "==", "Approved"), limit(300)))
      .then((snap) => setAllClubs(snap.docs.map((d) => ({ id: d.id, name: d.data().name, clubType: d.data().clubType }))))
      .catch(() => {});
  }, [user, editEventId]);

  useEffect(() => {
    if (!editEventId) return;
    getDoc(doc(db, "events", editEventId)).then(snap => {
      const e = snap.data();
      if (!e) return;
      setEditing({ approvalStatus: e.approvalStatus, organizerName: e.organizerName || "", seriesIndex: e.seriesIndex });
      setTitle(e.title || "");
      setCoverImageUrl(e.coverImageUrl || "");
      setHostProjectId(e.projectId);
      setCoHostIds([...(e.coHostIds || []), ...(e.coHostInvites || [])]);
      setCoHostsAccepted(e.coHostIds || []);
      setCategory(e.category || "");
      setFormat(isEventFormat(e.format) ? e.format : "");
      setDateStr(e.startDateTime ? toLocalInput(e.startDateTime.toMillis()) : "");
      setEndDateStr(e.endDateTime ? toLocalInput(e.endDateTime.toMillis()) : "");
      setLocationType(e.locationType === "Virtual" ? "virtual" : "physical");
      setLocation(e.location || "");
      setLocationTba(e.locationType !== "Virtual" && !e.location);
      setCountry(e.country || "");
      setCity(e.city || "");
      setBranch(e.branch || "");
      setFromBot(e.su === true);
      setDescription(e.description || "");
      setTags(e.tags || []);
      setPerks(e.perks || []);
      setFaq(e.faq || []);
      setLanguages(e.languages || []);
      setAudience(e.audience || []);
      setRegistration(e.team ? "team" : (e.registrationType || "rsvp"));
      setRegistrationLocked((e.registeredCount || 0) + (e.waitlistCount || 0) + (e.appliedCount || 0) > 0);
      setCapacity(e.capacity ? String(e.capacity) : "");
      setAllowGuests(e.allowGuests === true);
      setClosesStr(e.registrationClosesAt ? toLocalInput(e.registrationClosesAt.toMillis()) : "");
      if (e.team) setTeam({ min: String(e.team.min), max: String(e.team.max), maxTeams: String(e.team.maxTeams) });
      setQuestions(e.questions || []);
      setPriceOn(!!e.price);
      setPrice(e.price ? String(e.price.amount) : "");
      setPriceNote(e.price?.note || "");
      setMembersOnly(e.membersOnly === true);
      setDoorOn(e.doorCheckIn?.enabled === true);
      setDoorFans(e.doorCheckIn?.fans === true);
    }).catch(console.error);
  }, [editEventId]);

  // The country's main cities and the cities other events there used, offered as suggestions.
  const knownCities = useLoad(country || null, () =>
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), where("country", "==", country), limit(200)))
      .then(snap => citySuggestions(country, snap.docs.map(d => d.data().city)))) ?? NO_CITIES;

  const startMs = dateStr ? new Date(dateStr).getTime() : null;
  const endMs = endDateStr ? new Date(endDateStr).getTime() : null;
  const clashes = useClashes(startMs, endMs, locationType === "physical" ? branch : "", editEventId);
  const hostClub = myClubs.find((c) => c.id === hostProjectId);
  const hostName = editing?.organizerName || hostClub?.name || "";
  const goesLive = editEventId ? editing?.approvalStatus === "Approved" : hostClub?.clubType !== "group";
  const physicalTba = locationType === "physical" && locationTba;
  const place = locationType === "virtual" ? t("events.online")
    : [physicalTba ? t("events.locationTba") : location, city].filter(Boolean).join(" · ");
  const priceAmount = priceOn && Number(price) > 0 ? Math.round(Number(price)) : null;
  const isTeam = registration === "team";
  const isDropIn = registration === "dropin";

  // Picking a start time moves the end with it: the same length as before, or the kind's usual
  // length (an hour when no kind is picked).
  const changeStart = (value: string) => {
    setDateStr(value);
    const start = value ? new Date(value).getTime() : NaN;
    if (Number.isNaN(start)) return;
    const length = startMs && endMs && endMs > startMs ? endMs - startMs : defaultLength(format);
    setEndDateStr(toLocalInput(start + length));
  };

  // Picking a kind of event fills in what such events usually need (lib/event-formats); the host can
  // change any of it. An event that's already out keeps its settings.
  const suggestedFaq = (f: EventFormat | "") =>
    f ? Array.from({ length: FORMAT_DEFAULTS[f].faq }, (_, i) => t(`eventFormatFaq.${f}.q${i + 1}`)) : [];
  const chooseFormat = (f: EventFormat) => {
    setFormat(f);
    if (editEventId || f === format) return;
    const d = FORMAT_DEFAULTS[f];
    if (!registrationLocked) setRegistration(d.registration);
    // The end follows the new kind's usual length, unless the host set their own.
    if (startMs && (!endMs || endMs - startMs === defaultLength(format))) setEndDateStr(toLocalInput(startMs + defaultLength(f)));
    // The previous kind's questions go if nobody answered them; this kind's are added.
    const old = suggestedFaq(format);
    setFaq((cur) => {
      const kept = cur.filter((x) => x.a.trim() || !old.includes(x.q));
      const add = suggestedFaq(f).filter((q) => !kept.some((x) => x.q === q)).map((q) => ({ q, a: "" }));
      return [...kept, ...add].slice(0, 6);
    });
  };

  // Everything still missing on a step, each under its own field, in the order the fields appear.
  const problems = (i: number): { field: FieldKey; message: string }[] => {
    const s = WIZARD_STEPS[i];
    const out: { field: FieldKey; message: string }[] = [];
    const add = (field: FieldKey, message: string) => out.push({ field, message });
    if (s === "basics") {
      if (!title.trim()) add("title", t("wizard.needTitle"));
      if (!hostProjectId) add("host", t("eventForm.pickProject"));
      if (!category) add("category", t("eventForm.chooseCategory"));
    }
    if (s === "when") {
      if (!startMs) add("start", t("wizard.needStart"));
      else if (!editEventId && startMs <= now) add("start", t("wizard.startInFuture"));
      if (!endMs) add("end", t("wizard.needEnd"));
      else if (startMs && endMs <= startMs) add("end", t("wizard.endAfterStart"));
      if (locationType === "physical" && !fromBot && !country) add("country", t("wizard.needCountry"));
      if (locationType === "physical" && !fromBot && !city.trim()) add("city", t("wizard.needCity"));
      if (!location.trim() && !physicalTba) add("location", locationType === "physical" ? t("wizard.needAddress") : t("wizard.needLink"));
    }
    if (s === "details" && !toPlainText(description)) add("description", t("eventForm.addDescription"));
    if (s === "registration") {
      if (isTeam && !(Number(team.min) >= 2 && Number(team.max) >= Number(team.min) && Number(team.maxTeams) >= 2)) add("team", t("wizard.teamNumbers"));
      if (closesStr && startMs && new Date(closesStr).getTime() > startMs) add("closes", t("wizard.closesBeforeStart"));
      if (priceOn && !(Number(price) > 0)) add("price", t("wizard.needPrice"));
    }
    return out;
  };
  const firstProblemStep = WIZARD_STEPS.findIndex((_, i) => problems(i).length > 0);
  const canJump = (i: number) => !!editEventId || i <= step || firstProblemStep === -1 || i <= firstProblemStep;

  // A step's messages show once its Next (or Publish) was pressed, and each goes away as it's fixed.
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const shownProblems = checkedSteps.includes(step) ? problems(step) : [];
  const errorOf = (f: FieldKey) => shownProblems.find((p) => p.field === f)?.message;
  // Props that mark a field as wrong for screen readers and the red outline.
  const invalid = (f: FieldKey) => errorOf(f) ? { "aria-invalid": true as const, "aria-describedby": `${FIELD_IDS[f]}-error` } : {};
  const fieldError = (f: FieldKey) => <FieldError id={FIELD_IDS[f]} message={errorOf(f)} />;
  // Point at the step's first problem: show the messages, then (once that step is on screen, a frame
  // later) scroll to its field and put the cursor there.
  const showProblems = (i: number) => {
    setCheckedSteps((c) => (c.includes(i) ? c : [...c, i]));
    setStep(i);
    const first = problems(i)[0]?.field;
    if (!first) return;
    requestAnimationFrame(() => {
      const box = document.getElementById(FIELD_IDS[first]);
      box?.scrollIntoView({ behavior: "smooth", block: "center" });
      // The field itself, or the first thing to type in inside it (the description editor, the team numbers).
      const target = box?.matches("input, button, textarea, [contenteditable]") ? box : box?.querySelector<HTMLElement>("input, button, [contenteditable]");
      target?.focus({ preventScroll: true });
    });
  };

  const next = () => {
    if (problems(step).length) { showProblems(step); return; }
    setStep((s) => Math.min(s + 1, WIZARD_STEPS.length - 1));
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const submit = async () => {
    if (!user) { toast.error(t("eventForm.signIn")); return; }
    if (firstProblemStep !== -1) {
      showProblems(firstProblemStep);
      return;
    }
    setLoading(true);
    try {
      const fields = {
        title, coverImageUrl, category, format,
        startDateTime: startMs, endDateTime: endMs,
        locationType: locationType === "virtual" ? "Virtual" : "Physical",
        location: physicalTba ? "" : location,
        country: locationType === "physical" ? country : "",
        city: locationType === "physical" ? city : "",
        branch: locationType === "physical" ? branch : "",
        description, tags,
        perks: perks.map((p) => p.trim()).filter(Boolean),
        faq: faq.map((x) => ({ q: x.q.trim(), a: x.a.trim() })).filter((x) => x.q && x.a),
        languages, audience,
        registrationType: isTeam ? "rsvp" : registration,
        capacity: capacity && !isTeam && !isDropIn ? parseInt(capacity) : null,
        allowGuests: allowGuests && !isTeam && !isDropIn,
        registrationClosesAt: closesStr && !isDropIn ? new Date(closesStr).getTime() : null,
        team: isTeam ? { min: parseInt(team.min), max: parseInt(team.max), maxTeams: parseInt(team.maxTeams) } : null,
        questions: isDropIn ? [] : questions.map((q) => q.trim()).filter(Boolean),
        price: priceAmount ? { amount: priceAmount, note: priceNote.trim() } : null,
        membersOnly: membersOnly && !isDropIn,
        coHostIds,
        doorCheckIn: { enabled: isDropIn || doorOn, fans: isDropIn || (doorOn && doorFans) },
      };
      if (editEventId) {
        const res = await httpsCallable<object, { result: string }>(functions, "editEvent")({ eventId: editEventId, ...fields });
        toast.success({ resubmitted: t("eventForm.resubmitted"), pendingReview: t("eventForm.pendingReview") }[res.data.result] || t("eventForm.saved"));
        router.push(`/events/${editEventId}`);
        return;
      }
      const res = await httpsCallable<object, { eventId: string; eventIds: string[]; live: boolean }>(functions, "submitEvent")({
        projectId: hostProjectId, ...fields, repeatWeeks: weeks,
      });
      setPublished({ eventId: res.data.eventId, live: res.data.live, count: res.data.eventIds?.length || 1 });
      window.scrollTo({ top: 0 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      console.error(err);
      toast.error(errorText(err, t("eventForm.failed")));
    } finally {
      setLoading(false);
    }
  };

  if (published) {
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader title={published.live ? t("wizard.liveTitle") : t("wizard.sentTitle")}
          description={[published.live ? t("wizard.liveBody") : t("wizard.sentBody"), published.count > 1 ? t("wizard.seriesCreated", { n: published.count }) : ""].filter(Boolean).join(" ")} />
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <h2 className="mb-4 text-lg font-bold tracking-tight">{t("wizard.shareKit")}</h2>
          <ShareKit eventId={published.eventId} title={title} startMs={startMs} endMs={endMs} place={place} price={priceAmount} />
        </section>
        <div className="flex flex-wrap gap-2">
          <Link href={`/events/${published.eventId}`} className={buttonVariants()}>{t("wizard.openEvent")}</Link>
          <Link href="/events" className={buttonVariants({ variant: "ghost" })}>{t("nav.events")}</Link>
        </div>
      </div>
    );
  }

  const field = "mb-2 block text-sm font-semibold";
  const current = WIZARD_STEPS[step];
  const coHostOptions = allClubs.filter((c) => c.id !== hostProjectId && !coHostIds.includes(c.id)).map((c) => c.name);

  return (
    <div className="space-y-6">
      <BackLink href={editEventId ? `/events/${editEventId}` : "/events"} label={editEventId ? t("eventForm.backToEvent") : t("nav.events")} />
      <PageHeader
        title={editEventId ? t("eventForm.editTitle") : t("eventForm.createTitle")}
        description={editing?.approvalStatus === "Approved"
          ? t("eventForm.editLiveHint")
          : editEventId ? t("eventForm.editPendingHint") : t("eventForm.createHint")}
      />

      {/* Laptops: the steps as a rail on the left (wide screens), the form, the preview on the right */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[12rem_minmax(0,1fr)_18rem]">
        <aside className="hidden xl:block">
          <EventRail eventId={editEventId || undefined} title={editEventId ? title : undefined} wizard={{ step, onStep: setStep, canJump }} />
        </aside>
        <form ref={formRef} className="min-w-0 scroll-mt-24 space-y-8" onSubmit={(e) => { e.preventDefault(); if (step === WIZARD_STEPS.length - 1 || editEventId) submit(); else next(); }}>
          <div className="scroll-mt-24 xl:hidden"><StepBar step={step} onStep={setStep} canJump={canJump} /></div>

          {current === "basics" && (
            <section className="space-y-5">
              <h2 className="text-lg font-bold tracking-tight">{t("eventForm.basics")}</h2>
              <div>
                <label htmlFor="event-title" className={field}>{t("eventForm.title")} *</label>
                <Input id="event-title" value={title} maxLength={150} onChange={e => setTitle(e.target.value)} placeholder={t("eventForm.titlePlaceholder")} {...invalid("title")} />
                {fieldError("title")}
              </div>
              <div>
                <p id="event-format" className={field}>{t("eventFormats.label")}</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="event-format">
                  {EVENT_FORMATS.map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => chooseFormat(f)}
                      className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${format === f ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
                      {t(`eventFormats.${f}`)}
                    </button>
                  ))}
                </div>
                {!editEventId && <p className="mt-1.5 text-xs text-muted-foreground">{t("eventFormats.hint")}</p>}
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {editEventId ? (
                  <div>
                    <p className={field}>{t("eventForm.hostProject")}</p>
                    <p className="flex h-10 items-center rounded-xl bg-secondary px-3.5 text-sm font-medium">{editing?.organizerName}</p>
                  </div>
                ) : (
                  <div>
                    <label className={field}>{t("eventForm.hostProject")} *</label>
                    <Select value={hostProjectId} items={Object.fromEntries(myClubs.map((c) => [c.id, c.name]))}
                      onValueChange={val => { setHostProjectId(String(val || "")); setCoHostIds((c) => c.filter((x) => x !== val)); }}>
                      <SelectTrigger id="event-host" aria-label={t("eventForm.hostProject")} {...invalid("host")}><SelectValue placeholder={t("eventForm.pickProjectPlaceholder")} /></SelectTrigger>
                      <SelectContent>
                        {myClubs.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {fieldError("host")}
                    {myClubs.length === 0 && <p className="mt-1.5 text-xs text-muted-foreground">{t("wizard.noClubs")} <Link href="/clubs/create" className="font-semibold text-primary hover:underline">{t("wizard.startClub")}</Link></p>}
                  </div>
                )}
                <div>
                  <label htmlFor="event-category" className={field}>{t("eventForm.category")} *</label>
                  <SearchSelect id="event-category" value={category} onChange={setCategory} options={settings.projectCategories} placeholder={t("eventForm.categoryPlaceholder")} invalid={!!errorOf("category")} />
                  {fieldError("category")}
                </div>
              </div>
              <div>
                <label className={field}>{t("eventForm.cover")}</label>
                <ImageUpload value={coverImageUrl} onChange={setCoverImageUrl} aspectRatio="16:9" maxSizeMB={5} />
              </div>
              <MoreOptions summary={t("wizard.coHosts")} used={coHostIds.length > 0}>
              <div>
                <label htmlFor="event-cohost" className={field}>{t("wizard.coHosts")}</label>
                {coHostIds.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-2">
                    {coHostIds.map((id) => (
                      <span key={id} className="inline-flex items-center gap-1 rounded-full bg-secondary py-1 pr-1 pl-3 text-sm font-medium">
                        {allClubs.find((c) => c.id === id)?.name || id}
                        {!coHostsAccepted.includes(id) && <span className="text-xs text-muted-foreground">· {t("wizard.coHostInvited")}</span>}
                        <button type="button" aria-label={t("wizard.remove")} onClick={() => setCoHostIds((c) => c.filter((x) => x !== id))} className="rounded-full p-0.5 hover:bg-muted"><X className="size-3.5" /></button>
                      </span>
                    ))}
                  </div>
                )}
                {coHostIds.length < 2 && (
                  <SearchSelect id="event-cohost" value="" placeholder={t("wizard.coHostPlaceholder")} options={coHostOptions}
                    onChange={(name) => { const c = allClubs.find((x) => x.name === name); if (c) setCoHostIds((ids) => [...ids, c.id]); }} />
                )}
                <p className="mt-1.5 text-xs text-muted-foreground">{t("wizard.coHostsHint")}</p>
              </div>
              </MoreOptions>
            </section>
          )}

          {current === "when" && (
            <section className="space-y-5">
              <h2 className="text-lg font-bold tracking-tight">{t("eventForm.whenWhere")}</h2>
              {!editEventId && (
                <div className="space-y-3">
                  <div className="inline-flex rounded-xl bg-secondary p-1" role="radiogroup" aria-label={t("wizard.repeat")}>
                    {[false, true].map((weekly) => (
                      <button key={String(weekly)} type="button" role="radio" aria-checked={(weeks > 1) === weekly} onClick={() => setWeeks(weekly ? 4 : 1)}
                        className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${(weeks > 1) === weekly ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                        {weekly ? t("wizard.weekly") : t("wizard.oneTime")}
                      </button>
                    ))}
                  </div>
                  {weeks > 1 && (
                    <div className="flex flex-wrap items-center gap-3">
                      <label htmlFor="event-weeks" className="text-sm font-semibold">{t("wizard.howManyWeeks")}</label>
                      <Input id="event-weeks" type="number" min={2} max={12} value={weeks} className="w-24"
                        onChange={(e) => setWeeks(Math.max(2, Math.min(12, Number(e.target.value) || 2)))} />
                      <p className="w-full text-xs text-muted-foreground">{t("wizard.weeklyHint")}</p>
                    </div>
                  )}
                </div>
              )}
              {editEventId && editing?.seriesIndex && <p className="text-sm text-muted-foreground">{t("wizard.editOneOfSeries")}</p>}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="event-start" className={field}>{weeks > 1 ? t("wizard.firstStarts") : t("eventForm.starts")} *</label>
                  <Input id="event-start" type="datetime-local" value={dateStr} onChange={e => changeStart(e.target.value)} {...invalid("start")} />
                  {fieldError("start")}
                </div>
                <div>
                  <label htmlFor="event-end" className={field}>{t("eventForm.ends")} *</label>
                  <Input id="event-end" type="datetime-local" value={endDateStr} min={dateStr || undefined} onChange={e => setEndDateStr(e.target.value)} {...invalid("end")} />
                  {fieldError("end")}
                </div>
              </div>
              <div>
                <p className={field}>{t("eventForm.locationType")}</p>
                <div className="inline-flex rounded-xl bg-secondary p-1">
                  {(["physical", "virtual"] as const).map((lt) => (
                    <button key={lt} type="button" onClick={() => setLocationType(lt)} aria-pressed={locationType === lt}
                      className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${locationType === lt ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                      {lt === "physical" ? t("eventPage.inPerson") : t("events.online")}
                    </button>
                  ))}
                </div>
              </div>
              {locationType === "physical" && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="event-country" className={field}>{t("place.country")} *</label>
                    <SearchSelect id="event-country" value={country ? countryName(country) : ""} placeholder={t("place.countryPlaceholder")}
                      onChange={name => setCountry(countries.find(c => c.name === name)?.code || "")} options={countries.map(c => c.name)}
                      searchText={name => countries.find(c => c.name === name)?.searchText || ""} invalid={!!errorOf("country")} />
                    {fieldError("country")}
                  </div>
                  <div>
                    <label htmlFor="event-city" className={field}>{t("place.city")} *</label>
                    <Input id="event-city" maxLength={80} list="event-cities" value={city} onChange={e => setCity(e.target.value)} placeholder={t("place.cityPlaceholder")} {...invalid("city")} />
                    {fieldError("city")}
                    <datalist id="event-cities">{knownCities.map(c => <option key={c} value={c} />)}</datalist>
                  </div>
                  <div className="md:col-span-2">
                    <p className={field}>{t("branch.eventBranch")}</p>
                    <FilterSelect label={t("branch.eventBranch")} value={branch} onChange={setBranch} className="sm:w-full"
                      options={[{ value: "", label: t("branch.none") }, ...settings.branches.map((b) => ({ value: b, label: b }))]} />
                    <p className="mt-1.5 text-xs text-muted-foreground">{t("branch.eventBranchHint")}</p>
                  </div>
                </div>
              )}
              <div>
                <label htmlFor="event-location" className={field}>{locationType === "physical" ? t("eventForm.address") : t("eventForm.meetingLink")}{physicalTba ? "" : " *"}</label>
                <Input id="event-location" value={physicalTba ? "" : location} maxLength={500} disabled={physicalTba} onChange={e => setLocation(e.target.value)}
                  placeholder={physicalTba ? t("events.locationTba") : locationType === "physical" ? t("eventForm.addressPlaceholder") : "https://zoom.us/j/..."} {...invalid("location")} />
                {fieldError("location")}
                {locationType === "physical" && (
                  <label className="mt-2.5 flex cursor-pointer items-start gap-2.5 text-sm">
                    <input type="checkbox" checked={locationTba} onChange={(e) => setLocationTba(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
                    <span>
                      <span className="font-medium">{t("wizard.addressLater")}</span>
                      <span className="block text-xs text-muted-foreground">{t("wizard.addressLaterHint")}</span>
                    </span>
                  </label>
                )}
              </div>
              <ClashWarning clashes={clashes} />
            </section>
          )}

          {current === "details" && (
            <section className="space-y-6">
              <h2 className="text-lg font-bold tracking-tight">{t("wizard.step.details")}</h2>
              <div id="event-description" className={errorOf("description") ? "rounded-xl ring-3 ring-destructive/20 [&_.ql-container]:border-destructive [&_.ql-toolbar]:border-destructive" : ""}>
                <p className={field}>{t("eventForm.description")} *</p>
                <RichTextEditor value={description} onChange={setDescription} placeholder={t("eventForm.descriptionPlaceholder")} label={t("eventForm.description")} />
                {fieldError("description")}
              </div>
              <div>
                <p className={field}>{t("eventForm.tags")}</p>
                <div className="flex flex-wrap gap-2">
                  {[...settings.eventTags, ...tags.filter(x => !settings.eventTags.includes(x))].map(tag => {
                    const on = tags.includes(tag);
                    return (
                      <button key={tag} type="button" aria-pressed={on}
                        onClick={() => setTags(prev => on ? prev.filter(x => x !== tag) : prev.length < 10 ? [...prev, tag] : prev)}
                        className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${on ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}>
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
              <MoreOptions summary={t("wizard.moreDetails")} used={perks.some(Boolean) || faq.length > 0 || languages.length > 0 || audience.length > 0}>
              <div>
                <p className={field}>{t("wizard.perks")}</p>
                <p className="mb-2 text-xs text-muted-foreground">{t("wizard.perksHint")}</p>
                <ListEditor items={perks} onChange={setPerks} max={5} maxLength={80} placeholder={t("wizard.perkPlaceholder")} addLabel={t("wizard.addPerk")} label={t("wizard.perks")} />
              </div>
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <p className={field}>{t("wizard.languages")}</p>
                  <ChipGroup label={t("wizard.languages")} value={languages} onChange={setLanguages}
                    options={LANGUAGES.map((l) => ({ value: l, label: t(`wizard.lang.${l}`) }))} />
                </div>
                <div>
                  <p className={field}>{t("wizard.audience")}</p>
                  <ChipGroup label={t("wizard.audience")} value={audience} onChange={setAudience}
                    options={STUDENT_GRADES.map((g) => ({ value: g, label: gradeLabel(g) }))} />
                  <p className="mt-1.5 text-xs text-muted-foreground">{t("wizard.audienceHint")}</p>
                </div>
              </div>
              <div>
                <p className={field}>{t("wizard.faq")}</p>
                <p className="mb-2 text-xs text-muted-foreground">{t("wizard.faqHint")}</p>
                <FaqEditor items={faq} onChange={setFaq} />
              </div>
              </MoreOptions>
            </section>
          )}

          {current === "registration" && (
            <section className="space-y-6">
              <h2 className="text-lg font-bold tracking-tight">{t("eventForm.registration")}</h2>
              <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("wizard.howToRegister")}>
                {REGISTRATION_CHOICES.map((r) => {
                  const on = registration === r;
                  return (
                    <button key={r} type="button" role="radio" aria-checked={on} disabled={registrationLocked && !on} onClick={() => setRegistration(r)}
                      className={`rounded-2xl border-2 p-4 text-left transition-colors disabled:opacity-50 ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted"}`}>
                      <span className="block font-semibold text-heading">{t(`wizard.reg.${r}.title`)}</span>
                      <span className="mt-1 block text-sm text-muted-foreground">{t(`wizard.reg.${r}.body`)}</span>
                    </button>
                  );
                })}
              </div>
              {registrationLocked && <p className="text-xs text-muted-foreground">{t("wizard.registrationLocked")}</p>}

              {isTeam && (
                <div id="event-team">
                <div className="grid max-w-lg grid-cols-3 gap-3">
                  {(["min", "max", "maxTeams"] as const).map((k) => (
                    <div key={k}>
                      <label htmlFor={`team-${k}`} className="mb-1.5 block text-xs font-semibold">{t(`eventForm.team_${k}`)}</label>
                      <Input id={`team-${k}`} type="number" min={2} max={k === "maxTeams" ? 500 : 30} value={team[k]}
                        onChange={e => setTeam((x) => ({ ...x, [k]: e.target.value }))} {...invalid("team")} />
                    </div>
                  ))}
                </div>
                {fieldError("team")}
                </div>
              )}

              {!isDropIn && (
                <div className="grid gap-4 md:grid-cols-2">
                  {!isTeam && (
                    <div>
                      <label htmlFor="event-capacity" className={field}>{t("eventForm.capacity")}</label>
                      <Input id="event-capacity" value={capacity} onChange={e => setCapacity(e.target.value)} type="number" min={1} placeholder={t("eventForm.capacityPlaceholder")} />
                    </div>
                  )}
                  <div>
                    <label htmlFor="event-closes" className={field}>{t("eventForm.closes")}</label>
                    <Input id="event-closes" type="datetime-local" value={closesStr} onChange={e => setClosesStr(e.target.value)} max={dateStr || undefined} {...invalid("closes")} />
                    {fieldError("closes")}
                    <p className="mt-1.5 text-xs text-muted-foreground">{t("eventForm.closesHint")}</p>
                  </div>
                </div>
              )}


              {isDropIn && <p className="text-sm text-muted-foreground">{t("wizard.dropInDoor")}</p>}
              <MoreOptions summary={isDropIn ? t("wizard.moreRegistrationDropIn") : t("wizard.moreRegistration")}
                used={questions.some(Boolean) || priceOn || membersOnly || doorOn || allowGuests}>
              {!isDropIn && (
                <div>
                  <p className={field}>{t("wizard.questions")}</p>
                  <p className="mb-2 text-xs text-muted-foreground">{registration === "apply" ? t("wizard.questionsApplyHint") : t("wizard.questionsHint")}</p>
                  <ListEditor items={questions} onChange={setQuestions} max={3} maxLength={150} placeholder={t("wizard.questionPlaceholder")} addLabel={t("wizard.addQuestion")} label={t("wizard.questions")} />
                </div>
              )}
              <div className="divide-y divide-border rounded-2xl border border-border px-4">
                {!isTeam && !isDropIn && (
                  <ToggleRow title={t("eventForm.allowGuests")} hint={t("eventForm.allowGuestsHint")} checked={allowGuests} onChange={setAllowGuests} />
                )}
                <div className="space-y-3 py-3">
                  <ToggleRow bare title={t("wizard.fee")} hint={t("wizard.feeHint")} checked={priceOn} onChange={setPriceOn} />
                  {priceOn && (
                    <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
                      <div>
                        <label htmlFor="event-price" className="mb-1.5 block text-xs font-semibold">{t("wizard.feeAmount")}</label>
                        <Input id="event-price" type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="130000" {...invalid("price")} />
                        {fieldError("price")}
                      </div>
                      <div>
                        <label htmlFor="event-price-note" className="mb-1.5 block text-xs font-semibold">{t("wizard.feeNote")}</label>
                        <Input id="event-price-note" maxLength={150} value={priceNote} onChange={(e) => setPriceNote(e.target.value)} placeholder={t("wizard.feeNotePlaceholder")} />
                      </div>
                    </div>
                  )}
                </div>
                {!isDropIn && (
                  <ToggleRow title={t("wizard.membersOnly")} hint={t("wizard.membersOnlyHint")} checked={membersOnly} onChange={setMembersOnly} />
                )}
                {!isDropIn && (
                  <div className="space-y-3 py-3">
                    <ToggleRow bare title={t("wizard.door")} hint={t("wizard.doorHint")} checked={doorOn} onChange={setDoorOn} />
                    {doorOn && <ToggleRow bare title={t("wizard.doorFans")} hint={t("wizard.doorFansHint")} checked={doorFans} onChange={setDoorFans} />}
                  </div>
                )}
              </div>
              </MoreOptions>
            </section>
          )}

          {current === "publish" && (
            <section className="space-y-5">
              <h2 className="text-lg font-bold tracking-tight">{t("wizard.step.publish")}</h2>
              <dl className="divide-y divide-border rounded-2xl border border-border">
                {[
                  [t("eventForm.hostProject"), [hostName, ...coHostIds.map((id) => allClubs.find((c) => c.id === id)?.name || "")].filter(Boolean).join(" + ")],
                  [t("wizard.when"), `${whenLine(startMs, endMs)}${weeks > 1 ? ` · ${t("wizard.everyWeekN", { n: weeks })}` : ""}`],
                  [t("wizard.where"), place || "—"],
                  [t("wizard.howToRegister"), t(`wizard.reg.${registration}.title`) + (capacity && !isTeam && !isDropIn ? ` · ${t("wizard.seats", { n: capacity })}` : "")],
                  [t("wizard.fee"), priceAmount ? `${formatUzs(priceAmount)}${priceNote ? ` · ${priceNote}` : ""}` : t("wizard.free")],
                  [t("wizard.checkIn"), isDropIn || doorOn ? t("wizard.checkInDoor") : t("wizard.checkInTickets")],
                ].map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[8rem_1fr] gap-3 px-4 py-2.5 text-sm">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="min-w-0 font-medium break-words">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="rounded-2xl bg-secondary p-4 text-sm">{goesLive ? t("wizard.willGoLive") : t("wizard.willBeReviewed")}</p>
            </section>
          )}

          <div className="sticky bottom-above-nav z-20 flex items-center justify-between gap-2 rounded-2xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur-sm md:bottom-4">
            {/* Phones: the side buttons are compact and the main one gives way (its label shortens
                with an ellipsis), so all three fit on a 320px screen in any language */}
            <div className="flex shrink-0 gap-2">
              {step > 0 ? (
                <Button type="button" variant="ghost" className="max-sm:px-3" onClick={() => setStep((s) => s - 1)}><ArrowLeft data-icon="inline-start" /> {t("wizard.back")}</Button>
              ) : (
                <Link href={editEventId ? `/events/${editEventId}` : "/events"} className={buttonVariants({ variant: "ghost", className: "max-sm:px-3" })}>{t("common.cancel")}</Link>
              )}
            </div>
            <div className="flex min-w-0 justify-end gap-2">
              {editEventId && step < WIZARD_STEPS.length - 1 && (
                // Phones: just the arrow here, so Save changes fits beside it
                <Button type="button" variant="outline" className="max-sm:px-3" onClick={next} aria-label={t("wizard.next")}>
                  <span className="max-sm:hidden">{t("wizard.next")}</span> <ArrowRight data-icon="inline-end" className="max-sm:m-0" />
                </Button>
              )}
              {step < WIZARD_STEPS.length - 1 && !editEventId ? (
                <Button type="submit" className="min-w-0 shrink max-sm:px-3.5">{t("wizard.next")} <ArrowRight data-icon="inline-end" /></Button>
              ) : (
                <Button type="submit" className="min-w-0 shrink max-sm:px-3.5" disabled={loading} loading={loading}>
                  <span className="truncate">
                    {loading ? t("common.saving") : !editEventId ? (goesLive ? t("wizard.publish") : t("eventForm.submit"))
                      : editing?.approvalStatus === "Rejected" ? t("eventForm.resubmit") : t("eventForm.save")}
                  </span>
                </Button>
              )}
            </div>
          </div>
        </form>

        <aside className="hidden lg:block" aria-label={t("wizard.preview")}>
          <div className="sticky top-8 space-y-2">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("wizard.preview")}</p>
            <EventPreview title={title} category={category} coverImageUrl={coverImageUrl} startMs={startMs} endMs={endMs} place={place}
              clubName={hostName} registration={registration} price={priceAmount} perks={perks} weeks={weeks} />
          </div>
        </aside>
      </div>
    </div>
  );
}

function ToggleRow({ title, hint, checked, onChange, bare = false }: { title: string; hint: string; checked: boolean; onChange: (v: boolean) => void; bare?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-4 ${bare ? "" : "py-3"}`}>
      <div>
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <Switch checked={checked} onCheckedChange={(v) => onChange(!!v)} aria-label={title} />
    </div>
  );
}

// The fields a step can find a problem with, and the element each message points at.
type FieldKey = "title" | "host" | "category" | "start" | "end" | "country" | "city" | "location" | "description" | "team" | "closes" | "price";
const FIELD_IDS: Record<FieldKey, string> = {
  title: "event-title", host: "event-host", category: "event-category", start: "event-start", end: "event-end",
  country: "event-country", city: "event-city", location: "event-location", description: "event-description",
  team: "event-team", closes: "event-closes", price: "event-price",
};

// What's wrong with a field, right under it.
function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={`${id}-error`} className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-destructive">
      <CircleAlert className="size-3.5 shrink-0" aria-hidden /> {message}
    </p>
  );
}
