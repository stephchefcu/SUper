"use client";

// Network: "Looking for" requests (students and clubs looking for teammates, with applications),
// find students to build with (findPeople: name, skill, goal, studies, language, city,
// open to projects) and manage contacts (listContacts: requests waiting for me, requests I sent,
// my contacts with the links they share). Contact requests replace direct messages: accepted, the
// two students see each other's social links.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Chip, ChipRow } from "@/components/category-filter";
import { Check, Clock, Contact, ExternalLink, Search, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, WithSideColumn } from "@/components/page-header";
import { MyPeopleYouMayKnow } from "@/components/home-columns";
import { SectionTitle } from "@/components/section-title";
import { Segmented } from "@/components/segmented";
import { SearchSelect } from "@/components/search-select";
import { PlaceFields } from "@/components/place-fields";
import { PersonAvatar } from "@/components/person-avatar";
import { EmptyState } from "@/components/empty-state";
import { confirmAction } from "@/components/app-dialogs";
import { useSettings } from "@/lib/useSettings";
import { countryName } from "@/lib/countries";
import { errorText } from "@/lib/errors";
import { LINK_LABELS, profileLinkHref } from "@/lib/links";
import { GOALS, peopleApi, satMonthLabel, type ContactsList, type PeopleFilters, type PersonCard, type Relation } from "@/lib/people";
import { t } from "@/i18n/translate";
import { useAuth } from "@/components/auth-provider";
import { branchGradeLine, gradeLabel } from "@/components/branch-grade";
import { STUDENT_GRADES } from "@/lib/useSettings";
import { FilterSelect } from "@/components/filter-select";
import { CommunityFeed } from "@/components/community/feed";
import { LOOKING_FOR_HREF } from "@/lib/post-types";
import { Handshake, UserSearch, UsersRound } from "lucide-react";
import { sideMenuItem } from "@/components/side-menu";

const LANGUAGES = ["Uzbek", "Russian", "English", "Karakalpak", "Tajik", "Kazakh", "Turkish", "Korean", "German", "French", "Chinese", "Arabic", "Spanish", "Japanese"];
type Tab = "find" | "lookingFor" | "contacts";

export default function PeoplePage() {
  return (
    <Suspense fallback={null}>
      <People />
    </Suspense>
  );
}

function People() {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get("tab");
  const initialTab: Tab = asked === "requests" || asked === "contacts" ? "contacts" : asked === "looking-for" ? "lookingFor" : "find";
  const [tab, setTab] = useState<Tab>(initialTab);
  const [requestCount, setRequestCount] = useState(0);

  const switchTab = (next: Tab) => {
    setTab(next);
    router.replace(next === "contacts" ? "/people?tab=contacts" : next === "lookingFor" ? LOOKING_FOR_HREF : "/people", { scroll: false });
  };

  const tabs: { value: Tab; label: string; icon: React.ReactNode }[] = [
    { value: "find", label: t("people.findTab"), icon: <UserSearch className="size-4" /> },
    { value: "lookingFor", label: t("community.section.Collab"), icon: <Handshake className="size-4" /> },
    { value: "contacts", label: requestCount ? t("people.contactsTabCount", { n: requestCount }) : t("people.contactsTab"), icon: <UsersRound className="size-4" /> },
  ];
  return (
    // Laptops: the three parts of Network as a menu on the left (as in the design); smaller screens
    // keep them as a switch under the title.
    <div className="grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
      <aside className="hidden lg:block">
        <nav aria-label={t("people.title")} className="sticky top-8 space-y-1">
          {tabs.map((o) => (
            <button key={o.value} type="button" onClick={() => switchTab(o.value)} aria-current={tab === o.value ? "page" : undefined}
              className={`w-full ${sideMenuItem(tab === o.value)}`}>
              {o.icon}{o.label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="min-w-0 space-y-6">
        <PageHeader title={t("people.title")} description={t("people.subtitle")} />
        <Segmented<Tab> value={tab} onChange={switchTab} className="max-w-md lg:hidden"
          options={tabs.map(({ value, label }) => ({ value, label }))} />
        {tab === "find" ? <FindPeople /> : tab === "lookingFor" ? <LookingFor /> : <Contacts onRequests={setRequestCount} />}
      </div>
    </div>
  );
}

// Looking for: the posts, and beside them (laptops) how it works and people you may know.
function LookingFor() {
  const { user } = useAuth();
  return (
    <WithSideColumn side={<>
      <section>
        <SectionTitle title={t("people.lookingForHow.title")} />
        <ol className="space-y-3 text-sm">
          {([1, 2, 3] as const).map((n) => (
            <li key={n} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{n}</span>
              <span className="text-muted-foreground">{t(`people.lookingForHow.p${n}`)}</span>
            </li>
          ))}
        </ol>
      </section>
      <MyPeopleYouMayKnow userData={user?.userData} />
    </>}>
      <CommunityFeed variant="lookingFor" />
    </WithSideColumn>
  );
}

function FindPeople() {
  const { settings } = useSettings();
  // Study partners: your own SAT month (Profile → Settings), offered as a one-tap filter.
  const { user } = useAuth();
  const mySatMonth: string = typeof user?.userData?.satMonth === "string" ? user.userData.satMonth : "";
  const myBranch: string = typeof user?.userData?.branch === "string" ? user.userData.branch : "";
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<PeopleFilters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [people, setPeople] = useState<(PersonCard & { relation: Relation })[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [requestFor, setRequestFor] = useState<PersonCard | null>(null);
  const seq = useRef(0);

  const set = (patch: PeopleFilters) => setFilters((f) => ({ ...f, ...patch }));
  const activeCount = Object.values(filters).filter((v) => v !== undefined && v !== "" && v !== false).length;

  const load = useCallback(async (nextPage: number, query: string, f: PeopleFilters) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await peopleApi.find({ ...f, q: query.trim(), page: nextPage });
      if (mine !== seq.current) return;
      setPeople((prev) => (nextPage === 0 || !prev ? res.people : [...prev, ...res.people]));
      setTotal(res.total);
      setHasMore(res.hasMore);
      setPage(nextPage);
    } catch (e) {
      if (mine === seq.current) toast.error(errorText(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  // Filters apply at once; typing waits a moment.
  useEffect(() => {
    const timer = setTimeout(() => load(0, q, filters), q ? 350 : 0);
    return () => clearTimeout(timer);
  }, [q, filters, load]);

  const setRelation = (uid: string, relation: Relation) =>
    setPeople((list) => list && list.map((p) => (p.uid === uid ? { ...p, relation } : p)));

  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("people.searchPlaceholder")}
            aria-label={t("people.searchLabel")} className="pl-9" />
        </div>
        <Button variant={showFilters ? "default" : "outline"} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
          <SlidersHorizontal data-icon="inline-start" /> {activeCount ? t("people.filtersCount", { n: activeCount }) : t("people.filters")}
        </Button>
      </div>

      <ChipRow label={t("people.lookingFor")}>
        {GOALS.map((g) => {
          const on = filters.goal === g;
          return <Chip key={g} label={t(`people.goals.${g}`)} active={on} onClick={() => set({ goal: on ? undefined : g })} />;
        })}
        {myBranch && (
          <Chip label={t("branch.people", { branch: myBranch })} active={filters.branch === myBranch}
            onClick={() => set({ branch: filters.branch === myBranch ? undefined : myBranch })} />
        )}
        {mySatMonth && (
          <Chip label={t("people.sameSat", { month: satMonthLabel(mySatMonth) })} active={!!filters.satMonth}
            onClick={() => set({ satMonth: filters.satMonth ? undefined : mySatMonth })} />
        )}
      </ChipRow>

      {showFilters && (
        <section className="space-y-4 rounded-2xl border border-border p-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FilterSelect label={t("branch.label")} value={filters.branch || ""} onChange={(v) => set({ branch: v || undefined })}
              options={[{ value: "", label: t("people.any") }, ...settings.branches.map((b) => ({ value: b, label: b }))]} />
            <FilterSelect label={t("branch.grade")} value={filters.grade || ""} onChange={(v) => set({ grade: v || undefined })}
              options={[{ value: "", label: t("people.any") }, ...[...STUDENT_GRADES, "staff", "mentor"].map((g) => ({ value: g, label: gradeLabel(g) }))]} />
            <Field id="people-skill" label={t("profile.skills")}>
              <SearchSelect id="people-skill" value={filters.skill || ""} onChange={(v) => set({ skill: v || undefined })}
                options={settings.skills} placeholder={t("people.anySkill")} />
            </Field>
            <Field id="people-major" label={t("profile.major")}>
              <SearchSelect id="people-major" value={filters.major || ""} onChange={(v) => set({ major: v || undefined })}
                options={settings.majors} placeholder={t("people.anyMajor")} />
            </Field>
            <Field id="people-university" label={t("profile.dreamUniversity")}>
              <SearchSelect id="people-university" value={filters.university || ""} onChange={(v) => set({ university: v || undefined })}
                options={settings.universities} placeholder={t("people.anyUniversity")} />
            </Field>
            <Field id="people-language" label={t("profile.languages")}>
              <SearchSelect id="people-language" value={filters.language || ""} onChange={(v) => set({ language: v || undefined })}
                options={LANGUAGES} placeholder={t("people.anyLanguage")} />
            </Field>
          </div>
          <PlaceFields idPrefix="people" country={filters.country || ""} city={filters.city || ""}
            onCountry={(code) => set({ country: code || undefined, city: code ? filters.city : undefined })}
            onCity={(city) => set({ city: city.trim() || undefined })} />
          <p className="text-xs text-muted-foreground">{t("people.cityHint")}</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-3 text-sm font-medium">
              <Switch checked={!!filters.available} onCheckedChange={(v) => set({ available: v ? true : undefined })} />
              {t("people.openOnly")}
            </label>
            <Button variant="ghost" size="sm" onClick={() => { setFilters({}); setQ(""); }}>{t("people.clearAll")}</Button>
          </div>
        </section>
      )}

      {people === null ? (
        <CardsSkeleton />
      ) : people.length === 0 ? (
        <EmptyState title={t("people.emptyTitle")} description={t("people.emptyText")}
          action={activeCount || q ? { label: t("people.clearAll"), onClick: () => { setFilters({}); setQ(""); } } : undefined} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">{t("people.found", { n: total })}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {people.map((p) => (
              <PersonTile key={p.uid} person={p} onRequest={() => setRequestFor(p)}
                onAccepted={() => setRelation(p.uid, "contact")} />
            ))}
          </div>
          {hasMore && (
            <div className="flex justify-center">
              <Button variant="outline" disabled={loading} onClick={() => load(page + 1, q, filters)}>{t("people.more")}</Button>
            </div>
          )}
        </>
      )}

      <RequestDialog person={requestFor} onClose={() => setRequestFor(null)} onSent={(uid) => setRelation(uid, "sent")} />
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
      {children}
    </div>
  );
}

function PersonTile({ person: p, onRequest, onAccepted }: {
  person: PersonCard & { relation: Relation }; onRequest: () => void; onAccepted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    try {
      await peopleApi.respond({ from: p.uid, accept: true });
      toast.success(t("people.accepted", { name: p.name }));
      onAccepted();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    // The whole card opens the profile (the name link stretches over it); the contact button sits above that.
    <article className="relative flex flex-col gap-3 rounded-2xl border border-border p-4 transition-colors hover:border-foreground/20 hover:bg-secondary/40">
      <div className="flex items-start gap-3">
        <PersonAvatar name={p.name} src={p.avatarUrl} size={48} />
        <div className="min-w-0 flex-1">
          <Link href={`/profile/${p.uid}`} className="block truncate font-semibold after:absolute after:inset-0 after:rounded-2xl hover:text-primary">{p.name}</Link>
          <p className="truncate text-sm text-muted-foreground">@{p.username}</p>
          {p.available && <span className="mt-1 inline-block rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">{t("profile.open")}</span>}
        </div>
      </div>
      {branchGradeLine(p) && <p className="text-sm font-semibold text-heading">{branchGradeLine(p)}</p>}
      {(p.intendedMajor || p.place) && (
        <p className="text-sm text-muted-foreground">
          {[p.intendedMajor, p.place ? [p.place.city, countryName(p.place.country)].filter(Boolean).join(", ") : ""].filter(Boolean).join(" · ")}
        </p>
      )}
      {p.satMonth && <p className="text-sm text-muted-foreground">{t("people.satOn", { month: satMonthLabel(p.satMonth) })}</p>}
      {p.goals.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {p.goals.map((g) => <span key={g} className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">{t(`people.goals.${g}`)}</span>)}
        </div>
      )}
      {p.skills.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {p.skills.slice(0, 4).map((s) => <span key={s} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{s}</span>)}
        </div>
      )}
      <div className="relative mt-auto flex gap-2 pt-1">
        {p.relation === "contact" ? (
          <span className={buttonVariants({ variant: "ghost", size: "sm", className: "pointer-events-none flex-1 text-success" })}><Check data-icon="inline-start" /> {t("people.isContact")}</span>
        ) : p.relation === "sent" ? (
          <span className={buttonVariants({ variant: "ghost", size: "sm", className: "pointer-events-none flex-1 text-muted-foreground" })}><Clock data-icon="inline-start" /> {t("people.requested")}</span>
        ) : p.relation === "received" ? (
          <Button size="sm" className="flex-1" disabled={busy} onClick={accept}><Check data-icon="inline-start" /> {t("people.accept")}</Button>
        ) : (
          <Button size="sm" variant="outline" className="flex-1" onClick={onRequest}><Contact data-icon="inline-start" /> {t("people.addContact")}</Button>
        )}
      </div>
    </article>
  );
}

function RequestDialog({ person, onClose, onSent }: { person: PersonCard | null; onClose: () => void; onSent: (uid: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // A request to someone new starts empty.
  const [for_, setFor] = useState(person);
  if (person !== for_) {
    setFor(person);
    if (person) setText("");
  }
  const send = async () => {
    if (!person) return;
    setBusy(true);
    try {
      await peopleApi.request({ to: person.uid, message: text.trim() });
      toast.success(t("people.requestSent"));
      onSent(person.uid);
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!person} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("people.requestTitle", { name: person?.name || "" })}</DialogTitle>
          <DialogDescription>{t("people.requestIntro")}</DialogDescription>
        </DialogHeader>
        <Textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 300))} placeholder={t("people.requestPlaceholder")}
          aria-label={t("people.requestLabel")} className="min-h-24 resize-none" />
        <p className="text-right text-xs text-muted-foreground">{text.length}/300</p>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button onClick={send} disabled={busy}>{t("people.sendRequest")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- Contacts ----

function Contacts({ onRequests }: { onRequests: (n: number) => void }) {
  const [data, setData] = useState<ContactsList | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => peopleApi.contacts({}).then((res) => {
    setData(res);
    onRequests(res.incoming.length);
  }, (e) => {
    toast.error(errorText(e));
    setData({ contacts: [], incoming: [], outgoing: [] });
  }), [onRequests]);
  useEffect(() => { load(); }, [load]);

  const act = async (uid: string, action: () => Promise<unknown>, done: string) => {
    setBusy(uid);
    try {
      await action();
      toast.success(done);
      await load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!data) return <CardsSkeleton />;
  const nothing = !data.contacts.length && !data.incoming.length && !data.outgoing.length;
  if (nothing) {
    return <EmptyState title={t("people.noContactsTitle")} description={t("people.noContactsText")} />;
  }

  return (
    <div className="space-y-8">
      {data.incoming.length > 0 && (
        <ContactSection title={t("people.incomingTitle", { n: data.incoming.length })}>
          {data.incoming.map((p) => (
            <ContactRow key={p.uid} person={p} note={p.message ? `“${p.message}”` : null}>
              <Button size="sm" disabled={busy === p.uid} onClick={() => act(p.uid, () => peopleApi.respond({ from: p.uid, accept: true }), t("people.accepted", { name: p.name }))}>
                <Check data-icon="inline-start" /> {t("people.accept")}
              </Button>
              <Button size="sm" variant="outline" disabled={busy === p.uid} onClick={() => act(p.uid, () => peopleApi.respond({ from: p.uid, accept: false }), t("people.declined"))}>
                <X data-icon="inline-start" /> {t("people.decline")}
              </Button>
            </ContactRow>
          ))}
        </ContactSection>
      )}

      {data.contacts.length > 0 && (
        <ContactSection title={t("people.contactsTitle", { n: data.contacts.length })}>
          {data.contacts.map((p) => {
            const links = Object.entries(p.links || {})
              .map(([kind, value]) => [kind, profileLinkHref(kind, value)] as const)
              .filter((l): l is readonly [string, string] => !!l[1]);
            return (
              <ContactRow key={p.uid} person={p} note={t(`people.via.${p.via === "collab" || p.via === "project" ? p.via : "request"}`)}
                extra={links.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {links.map(([kind, href]) => (
                      <a key={kind} href={href} target="_blank" rel="noopener noreferrer"
                        className="inline-flex h-7 items-center gap-1 rounded-full bg-secondary px-2.5 text-xs font-medium hover:bg-secondary/70">
                        {LINK_LABELS[kind] || kind} <ExternalLink className="size-3 opacity-70" />
                      </a>
                    ))}
                  </div>
                ) : <p className="text-xs text-muted-foreground">{t("people.noLinksShared")}</p>}>
                <Button size="sm" variant="ghost" disabled={busy === p.uid} onClick={async () => {
                  if (!await confirmAction({ title: t("people.removeTitle", { name: p.name }), description: t("people.removeBody"), confirmLabel: t("people.remove"), destructive: true })) return;
                  act(p.uid, () => peopleApi.remove({ uid: p.uid }), t("people.removed"));
                }}>{t("people.remove")}</Button>
              </ContactRow>
            );
          })}
        </ContactSection>
      )}

      {data.outgoing.length > 0 && (
        <ContactSection title={t("people.outgoingTitle", { n: data.outgoing.length })}>
          {data.outgoing.map((p) => (
            <ContactRow key={p.uid} person={p} note={t("people.waitingReply")}>
              <Button size="sm" variant="ghost" disabled={busy === p.uid} onClick={() => act(p.uid, () => peopleApi.withdraw({ to: p.uid }), t("people.withdrawn"))}>
                {t("people.withdraw")}
              </Button>
            </ContactRow>
          ))}
        </ContactSection>
      )}
    </div>
  );
}

function ContactSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>
      <div className="divide-y divide-border rounded-2xl border border-border">{children}</div>
    </section>
  );
}

function ContactRow({ person: p, note, extra, children }: { person: PersonCard; note?: string | null; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <PersonAvatar name={p.name} src={p.avatarUrl} size={44} />
        <div className="min-w-0 flex-1 space-y-1">
          <Link href={`/profile/${p.uid}`} className="block truncate font-semibold hover:text-primary">{p.name}</Link>
          <p className="truncate text-xs text-muted-foreground">@{p.username}{p.intendedMajor ? ` · ${p.intendedMajor}` : ""}</p>
          {note && <p className="text-sm text-muted-foreground">{note}</p>}
          {extra}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">{children}</div>
    </div>
  );
}

function CardsSkeleton() {
  const items = useMemo(() => [1, 2, 3, 4, 5, 6], []);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((i) => <div key={i} className="h-48 animate-pulse rounded-2xl bg-secondary" />)}
    </div>
  );
}
