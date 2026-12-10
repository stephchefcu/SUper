"use client";

// First day: right after sign-up, three short steps so the dashboard and the For You feed have
// something in them from the start. 1) where you live, what you study and are good at, 2) follow a few projects,
// 3) a look at what's coming up. Every step can be skipped; nothing here is required.
import { useEffect, useMemo, useRef, useState } from "react";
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
import { useTranslations } from "next-intl";
import { LanguageSwitcher } from "@/components/language-switcher";
import { BranchGradeFields, branchGradeLine } from "@/components/branch-grade";
import { PersonAvatar } from "@/components/person-avatar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };

const STEPS = ["about", "projects", "events"] as const;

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
  const t = useTranslations("welcome");
  const [step, setStep] = useState(0);
  // Each new step starts at the top: Continue sits at the bottom of a long step on phones.
  const topRef = useRef<HTMLDivElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    topRef.current?.scrollIntoView({ block: "start" });
  }, [step]);
  const data = user?.userData || {};

  // Step 1
  const [major, setMajor] = useState<string>(data.intendedMajor || "");
  const [skills, setSkills] = useState<string[]>(Array.isArray(data.skills) ? data.skills : []);
  const [country, setCountry] = useState<string>(data.country || "");
  const [city, setCity] = useState<string>(data.city || "");
  const [branch, setBranch] = useState<string>(data.branch || "");
  const [grade, setGrade] = useState<string>(data.grade || "");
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
      && country === (data.country || "") && city.trim() === (data.city || "")
      && branch === (data.branch || "") && grade === (data.grade || "");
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
        branch,
        ...(["staff", "mentor"].includes(grade) ? {} : { grade }),
      });
      await reloadUser();
      setStep(1);
    } catch (e) {
      toast.error(errorText(e, t("saveFailed")));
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
      toast.error(errorText(e, t("followFailed")));
    } finally {
      setBusy(null);
    }
  };

  const finish = () => router.push("/dashboard");

  return (
    // Laptops: the steps on the left and, on the right, how your profile looks so far (as in the design)
    <div ref={topRef} className="mx-auto grid max-w-5xl scroll-mt-4 gap-10 pb-12 lg:grid-cols-[minmax(0,1fr)_280px]">
    <div className="min-w-0 space-y-8">
      {/* Where you are: three steps */}
      <ol className="flex items-center gap-2" aria-label={t("stepsAria")}>
        {STEPS.map((key, i) => (
          <li key={key} className="flex flex-1 items-center gap-2" aria-current={i === step ? "step" : undefined}>
            <span className={`flex size-7 shrink-0 items-center justify-center rounded-full font-brand text-xs font-bold ${i < step ? "bg-primary text-primary-foreground" : i === step ? "bg-primary text-primary-foreground ring-4 ring-primary/15" : "bg-secondary text-muted-foreground"}`}>
              {i < step ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={`whitespace-nowrap text-sm font-semibold ${i === step ? "text-foreground" : "hidden text-muted-foreground sm:inline"}`}>{t(`steps.${key}`)}</span>
            {i < STEPS.length - 1 && <span className={`h-0.5 flex-1 rounded-full ${i < step ? "bg-primary" : "bg-border"}`} />}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <section className="space-y-6">
          <LanguageSwitcher variant="inline" />
          <div>
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>
              {firstName ? t.rich("titleNamed", { name: firstName, highlight: (chunks) => <span className="text-primary">{chunks}</span> }) : t("title")}
            </h1>
            <p className="mt-2 max-w-prose text-muted-foreground">{t("intro")}</p>
          </div>
          <BranchGradeFields branch={branch} grade={grade} onBranch={setBranch} onGrade={setGrade} />
          <div className="space-y-2">
            <p className="text-sm font-semibold">{t("whereLive")}</p>
            <PlaceFields idPrefix="welcome" country={country} city={city} onCountry={setCountry} onCity={setCity} />
            <p className="text-xs text-muted-foreground">{t("whereLiveHint")}</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="welcome-major" className="block text-sm font-semibold">{t("study")}</label>
            <SearchSelect id="welcome-major" value={major} onChange={setMajor} options={settings.majors} placeholder={t("studyPlaceholder")} />
          </div>
          <div className="space-y-2">
            <label htmlFor="welcome-skills" className="block text-sm font-semibold">{t("skills")}</label>
            <SearchMultiSelect id="welcome-skills" values={skills} onChange={setSkills} options={settings.skills} max={30} allowCustom
              placeholder={skills.length ? t("addAnother") : t("skillsPlaceholder")} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 md:sticky md:bottom-0 md:z-10 md:border-t md:border-border md:bg-background/95 md:py-4 md:backdrop-blur-sm">
            <button type="button" onClick={() => setStep(1)} className="text-sm font-semibold text-muted-foreground hover:text-foreground">{t("skip")}</button>
            <Button size="lg" onClick={saveAboutYou} loading={saving}>{t("continue")}</Button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="space-y-6">
          <div>
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>{t("followTitle")}</h1>
            <p className="mt-2 max-w-prose text-muted-foreground">{t("followIntro")}</p>
          </div>
          {suggested === null ? (
            <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-secondary" />)}</div>
          ) : suggested.length === 0 ? (
            <p className="rounded-2xl bg-secondary p-5 text-sm text-muted-foreground">{t.rich("noProjects", { link: (chunks) => <Link href="/clubs/create" className="font-semibold text-primary hover:underline">{chunks}</Link> })}</p>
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
                      <p className="truncate text-sm text-muted-foreground">{[t("members", { count: members }), p.category].filter(Boolean).join(" · ")}</p>
                    </div>
                    <Button size="sm" variant={on ? "secondary" : "outline"} onClick={() => toggleFollow(p.id)} loading={busy === p.id} aria-pressed={on}>
                      {on ? <><Check data-icon="inline-start" /> {t("following")}</> : <><Plus data-icon="inline-start" /> {t("follow")}</>}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 md:sticky md:bottom-0 md:z-10 md:border-t md:border-border md:bg-background/95 md:py-4 md:backdrop-blur-sm">
            <button type="button" onClick={() => setStep(0)} className="text-sm font-semibold text-muted-foreground hover:text-foreground">{t("back")}</button>
            <Button size="lg" onClick={() => setStep(2)}>{followed.size ? t("continueFollowed", { count: followed.size }) : t("continue")}</Button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="space-y-6">
          <div>
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>{t("comingTitle")}</h1>
            <p className="mt-2 max-w-prose text-muted-foreground">{t("comingIntro")}</p>
          </div>
          {events === null ? (
            <div className="grid gap-4 sm:grid-cols-3 sm:gap-5">{[1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-secondary sm:h-auto sm:aspect-[16/10]" />)}</div>
          ) : events.length === 0 ? (
            <p className="rounded-2xl bg-secondary p-5 text-sm text-muted-foreground">{t("noEvents")}</p>
          ) : (
            <div className="grid gap-x-5 gap-y-4 sm:grid-cols-3 sm:gap-y-8">
              {events.map((e) => <EventCard key={e.id} event={e} />)}
            </div>
          )}
          {/* Phones: the dashboard button on top, full width; Back last. */}
          <div className="flex flex-col-reverse gap-4 pt-2 sm:flex-row sm:items-center sm:justify-between md:sticky md:bottom-0 md:z-10 md:border-t md:border-border md:bg-background/95 md:py-4 md:backdrop-blur-sm">
            <button type="button" onClick={() => setStep(1)} className="self-start text-sm font-semibold text-muted-foreground hover:text-foreground sm:self-auto">{t("back")}</button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap">
              <Link href="/guide" className={buttonVariants({ variant: "ghost", size: "lg" })}>{t("guide")}</Link>
              <Link href="/events" className={buttonVariants({ variant: "outline", size: "lg" })}>{t("allEvents")}</Link>
              <Button size="lg" onClick={finish}>{t("toDashboard")}</Button>
            </div>
          </div>
        </section>
      )}
    </div>

    <aside className="hidden lg:block" aria-label={t("previewTitle")}>
      <div className="sticky top-8 space-y-3">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("previewTitle")}</p>
        <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center gap-3">
            <PersonAvatar name={user?.displayName || user?.username || ""} src={data.avatarUrl || user?.photoURL} size={48} />
            <div className="min-w-0 leading-tight">
              <p className="truncate font-semibold">{user?.displayName || user?.username}</p>
              <p className="truncate text-sm text-muted-foreground">{branchGradeLine({ grade, branch })}</p>
            </div>
          </div>
          {major && <p className="text-sm font-semibold">{major}</p>}
          {skills.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {skills.slice(0, 8).map((s) => <span key={s} className="max-w-full truncate rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{s}</span>)}
            </div>
          )}
          {followed.size > 0 && <p className="text-sm font-semibold text-primary">{t("previewFollowing", { count: followed.size })}</p>}
        </div>
        <p className="text-xs text-muted-foreground">{t("previewHint")}</p>
      </div>
    </aside>
    </div>
  );
}
