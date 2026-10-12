"use client";

// First day: right after sign-up, three short steps so the dashboard and the For You feed have
// something in them from the start. 1) where you live, what you study and are good at, 2) follow a few projects,
// 3) a look at what's coming up. Every step can be skipped; nothing here is required.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, getDocs, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { Check, Plus } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { useSettings } from "@/lib/useSettings";
import { Button, buttonVariants } from "@/components/ui/button";
import { TITLE_CLASS } from "@/components/page-header";
import { SearchSelect, SearchMultiSelect } from "@/components/search-select";
import { ProjectLogo } from "@/components/project-tile";
import { EventCard } from "@/components/event-card";
import { PlaceFields } from "@/components/place-fields";
import { errorText } from "@/lib/errors";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };

const STEPS = ["About you", "Projects", "Events"];

// Projects that share words with what you study or your skills come first, then the biggest ones.
function rankProjects(projects: Doc[], words: Set<string>) {
  const score = (p: Doc) => {
    const text = `${p.name || ""} ${p.category || ""}`.toLowerCase();
    const match = [...words].some((w) => w.length > 2 && text.includes(w)) ? 1000 : 0;
    return match + (p.memberCount || 0) * 3 + (p.followerCount || 0);
  };
  return [...projects].sort((a, b) => score(b) - score(a));
}

export default function WelcomePage() {
  const { user, reloadUser } = useAuth();
  const { settings } = useSettings();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const data = user?.userData || {};

  // Step 1
  const [major, setMajor] = useState<string>(data.intendedMajor || "");
  const [skills, setSkills] = useState<string[]>(Array.isArray(data.skills) ? data.skills : []);
  const [country, setCountry] = useState<string>(data.country || "");
  const [city, setCity] = useState<string>(data.city || "");
  const [saving, setSaving] = useState(false);

  // Step 2
  const [projects, setProjects] = useState<Doc[] | null>(null);
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  // Step 3
  const [events, setEvents] = useState<Doc[] | null>(null);

  useEffect(() => {
    getDocs(query(collection(db, "projects"), where("approvalStatus", "==", "Approved"), orderBy("createdAt", "desc"), limit(40)))
      .then((snap) => setProjects(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => setProjects([]));
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"),
      where("startDateTime", ">=", Timestamp.now()), orderBy("startDateTime", "asc"), limit(9)))
      .then((snap) => setEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Doc).filter((e) => e.status !== "Cancelled").slice(0, 3)))
      .catch(() => setEvents([]));
  }, []);

  const words = useMemo(() => new Set(
    [major, ...skills].join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean),
  ), [major, skills]);
  const suggested = useMemo(() => (projects ? rankProjects(projects, words).slice(0, 6) : null), [projects, words]);

  const firstName = user?.displayName?.split(" ")[0] || user?.username || "";

  // updateProfile replaces the whole public profile, so everything else is sent back as it is.
  const saveAboutYou = async () => {
    const unchanged = major === (data.intendedMajor || "") && JSON.stringify(skills) === JSON.stringify(data.skills || [])
      && country === (data.country || "") && city.trim() === (data.city || "");
    if (unchanged) return setStep(1);
    setSaving(true);
    try {
      await httpsCallable(functions, "updateProfile")({
        fullName: data.fullName || user?.displayName || "",
        bio: data.bio || "",
        avatarUrl: data.avatarUrl || user?.photoURL || "",
        intendedMajor: major,
        dreamUniversity: data.dreamUniversity || "",
        skills,
        languages: Array.isArray(data.languages) ? data.languages : [],
        externalLinks: data.externalLinks || {},
        isAvailableForProjects: data.isAvailableForProjects !== false,
        country,
        city: country ? city : "",
      });
      await reloadUser();
      setStep(1);
    } catch (e) {
      toast.error(errorText(e, "Couldn't save that. You can add it later on your profile."));
    } finally {
      setSaving(false);
    }
  };

  const toggleFollow = async (projectId: string) => {
    setBusy(projectId);
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")({ targetId: projectId, targetType: "project" });
      setFollowed((prev) => {
        const next = new Set(prev);
        if (res.data.following) next.add(projectId); else next.delete(projectId);
        return next;
      });
    } catch (e) {
      toast.error(errorText(e, "Couldn't follow that project. Try again."));
    } finally {
      setBusy(null);
    }
  };

  const finish = () => router.push("/dashboard");

  return (
    <div className="mx-auto max-w-3xl space-y-8 pb-12">
      {/* Where you are: three steps */}
      <ol className="flex items-center gap-2" aria-label="Setup steps">
        {STEPS.map((label, i) => (
          <li key={label} className="flex flex-1 items-center gap-2" aria-current={i === step ? "step" : undefined}>
            <span className={`flex size-7 shrink-0 items-center justify-center rounded-full font-brand text-xs font-bold ${i < step ? "bg-primary text-primary-foreground" : i === step ? "bg-primary text-primary-foreground ring-4 ring-primary/15" : "bg-secondary text-muted-foreground"}`}>
              {i < step ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={`hidden text-sm font-semibold sm:inline ${i === step ? "text-foreground" : "text-muted-foreground"}`}>{label}</span>
            {i < STEPS.length - 1 && <span className={`h-0.5 flex-1 rounded-full ${i < step ? "bg-primary" : "bg-border"}`} />}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <section className="space-y-6">
          <div>
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>
              Welcome{firstName ? <>, <span className="text-primary">{firstName}</span></> : ""}
            </h1>
            <p className="mt-2 max-w-prose text-muted-foreground">A few quick questions, so SUper can suggest events, projects, people and posts that fit you. You can change them any time on your profile.</p>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-semibold">Where do you live?</p>
            <PlaceFields idPrefix="welcome" country={country} city={city} onCountry={setCountry} onCity={setCity} />
            <p className="text-xs text-muted-foreground">Only you can see this. Events near you show first.</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="welcome-major" className="block text-sm font-semibold">What do you want to study?</label>
            <SearchSelect id="welcome-major" value={major} onChange={setMajor} options={settings.majors} placeholder="Type to search, or leave empty if you're not sure yet" />
          </div>
          <div className="space-y-2">
            <label htmlFor="welcome-skills" className="block text-sm font-semibold">What are you good at, or want to learn?</label>
            <SearchMultiSelect id="welcome-skills" values={skills} onChange={setSkills} options={settings.skills} max={30} allowCustom
              placeholder={skills.length ? "Add another" : "Type a skill, e.g. Python, design, debate"} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button type="button" onClick={() => setStep(1)} className="text-sm font-semibold text-muted-foreground hover:text-foreground">Skip for now</button>
            <Button size="lg" onClick={saveAboutYou} loading={saving}>Continue</Button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="space-y-6">
          <div>
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>Follow a few projects</h1>
            <p className="mt-2 max-w-prose text-muted-foreground">Their posts and events show up on your dashboard and in your For you feed. You can join a project later from its page.</p>
          </div>
          {suggested === null ? (
            <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-secondary" />)}</div>
          ) : suggested.length === 0 ? (
            <p className="rounded-2xl bg-secondary p-5 text-sm text-muted-foreground">No projects yet. You could be the first to <Link href="/projects/create" className="font-semibold text-primary hover:underline">start one</Link>.</p>
          ) : (
            <ul className="divide-y divide-border">
              {suggested.map((p) => {
                const on = followed.has(p.id);
                const members = p.memberCount || 1;
                return (
                  <li key={p.id} className="flex items-center gap-4 py-3.5 first:pt-0">
                    <ProjectLogo project={p} size={48} />
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="truncate font-semibold">{p.name}</p>
                      <p className="truncate text-sm text-muted-foreground">{[p.category, `${members} ${members === 1 ? "member" : "members"}`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <Button size="sm" variant={on ? "secondary" : "outline"} onClick={() => toggleFollow(p.id)} loading={busy === p.id} aria-pressed={on}>
                      {on ? <><Check data-icon="inline-start" /> Following</> : <><Plus data-icon="inline-start" /> Follow</>}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button type="button" onClick={() => setStep(0)} className="text-sm font-semibold text-muted-foreground hover:text-foreground">Back</button>
            <Button size="lg" onClick={() => setStep(2)}>{followed.size ? `Continue with ${followed.size} followed` : "Continue"}</Button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="space-y-6">
          <div>
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>Coming up</h1>
            <p className="mt-2 max-w-prose text-muted-foreground">Register for an event and you get a QR ticket to check in at the door.</p>
          </div>
          {events === null ? (
            <div className="grid gap-5 sm:grid-cols-3">{[1, 2, 3].map((i) => <div key={i} className="aspect-[16/10] animate-pulse rounded-2xl bg-secondary" />)}</div>
          ) : events.length === 0 ? (
            <p className="rounded-2xl bg-secondary p-5 text-sm text-muted-foreground">No events coming up right now. New ones from projects show up on your dashboard.</p>
          ) : (
            <div className="grid gap-x-5 gap-y-8 sm:grid-cols-3">
              {events.map((e) => <EventCard key={e.id} event={e} />)}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button type="button" onClick={() => setStep(1)} className="text-sm font-semibold text-muted-foreground hover:text-foreground">Back</button>
            <div className="flex gap-2">
              <Link href="/events" className={buttonVariants({ variant: "outline", size: "lg" })}>All events</Link>
              <Button size="lg" onClick={finish}>Go to my dashboard</Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
