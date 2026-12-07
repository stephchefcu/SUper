"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { CategoryFilter } from "@/components/category-filter";
import { ClubCover, ProjectLogo } from "@/components/project-tile";
import { toPlainText } from "@/components/rich-text";
import { Input } from "@/components/ui/input";
import { Search, Plus } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useState, useEffect } from "react";
import { collection, query, where, onSnapshot, limit, orderBy, getDocs, collectionGroup, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { EmptyState } from "@/components/empty-state";
import { useAuth } from "@/components/auth-provider";
import { useSettings } from "@/lib/useSettings";
import { t } from "@/i18n/translate";
import { ClubBadge } from "@/components/club-settings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface ProjectDoc { id: string; [key: string]: any }

const PAGE = 24;

export default function ProjectsPage() {
  const { user } = useAuth();
  // null while loading: the empty messages ("No clubs yet") only show once the list has arrived.
  const [projects, setProjects] = useState<ProjectDoc[] | null>(null);
  const [myProjects, setMyProjects] = useState<ProjectDoc[] | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const { settings } = useSettings();

  // Newest first, a page at a time ("Show more" asks for the next page). The category is filtered
  // in the query, so every project in it can be reached; the search box narrows what's loaded.
  const [max, setMax] = useState(PAGE);
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    const q = query(
      collection(db, "projects"),
      where("approvalStatus", "==", "Approved"),
      ...(category ? [where("category", "==", category)] : []),
      orderBy("createdAt", "desc"), limit(max + 1)
    );
    return onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setHasMore(data.length > max);
      setProjects(data.slice(0, max));
    }, (err) => { console.error(err); setProjects([]); setHasMore(false); });
  }, [category, max]);

  useEffect(() => {
    async function fetchMyProjects() {
      if (!user?.uid) return;
      try {
        const q = query(collectionGroup(db, "members"), where("userId", "==", user.uid));
        const membershipsSnap = await getDocs(q);

        const projectPromises = membershipsSnap.docs.map(docSnap => {
          const projectRef = docSnap.ref.parent.parent;
          return projectRef ? getDoc(projectRef) : null;
        });

        const projectDocs = await Promise.all(projectPromises);
        const validProjects = projectDocs
          .filter(d => d && d.exists())
          .map(d => ({ id: d!.id, ...d!.data() }))
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

        setMyProjects(validProjects);
      } catch (err) {
        console.error(err);
        setMyProjects([]);
      }
    }
    fetchMyProjects();
  }, [user]);

  // Kind of club and branch: Official clubs, Student groups, or the student's own branch.
  const [kind, setKind] = useState<"all" | "official" | "group" | "branch">("all");
  const myBranch: string = typeof user?.userData?.branch === "string" ? user.userData.branch : "";
  const filteredProjects = (projects || []).filter(p => {
    const needle = search.trim().toLowerCase();
    const kindOk = kind === "all" || (kind === "official" && p.clubType !== "group") || (kind === "group" && p.clubType === "group")
      || (kind === "branch" && !!myBranch && p.branch === myBranch);
    return kindOk && (!needle
      || [p.name, p.category, toPlainText(p.description)].some(v => String(v || "").toLowerCase().includes(needle)));
  });

  return (
    <div className="max-w-6xl space-y-8">
      <PageHeader
        title={t("nav.projects")}
        description={t("projects.intro")}
        actions={<Link href="/clubs/create" className={buttonVariants()}><Plus data-icon="inline-start" />{t("projects.start")}</Link>}
      />

      <Tabs defaultValue="discover" className="w-full gap-6">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="discover">{t("projects.discover")}</TabsTrigger>
              <TabsTrigger value="my-projects">{t("projects.mine")}{myProjects?.length ? ` (${myProjects.length})` : ""}</TabsTrigger>
            </TabsList>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder={t("projects.search")} aria-label={t("projects.search")} value={search} onChange={e => setSearch(e.target.value)} className="pl-10" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("clubs.kind")}>
            {(["all", "official", "group", ...(myBranch ? ["branch"] as const : [])] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors ${kind === k ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
                {k === "branch" ? t("branch.myBranch", { branch: myBranch }) : t(`clubs.kinds.${k}`)}
              </button>
            ))}
          </div>
          <CategoryFilter categories={settings.projectCategories} value={category} onChange={(c) => { setCategory(c); setMax(PAGE); }} />
        </div>

        <TabsContent value="discover" className="space-y-8">
          {/* Your clubs first, as in the design (when not searching) */}
          {/* Your active clubs as a shortcut row (archived ones stay under My clubs) */}
          {!!myProjects?.some((p) => p.approvalStatus !== "Archived") && !search && !category && kind === "all" && (
            <section aria-labelledby="your-clubs">
              <h2 id="your-clubs" className="mb-3 text-lg font-bold tracking-tight">{t("clubs.yours")}</h2>
              <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0">
                {myProjects!.filter((p) => p.approvalStatus !== "Archived").map((p) => (
                  <Link key={p.id} href={`/clubs/${p.id}`} className="flex w-56 shrink-0 snap-start items-center gap-3 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-muted">
                    <ProjectLogo project={p} size={44} />
                    <span className="min-w-0 leading-tight">
                      <span className="block truncate font-semibold">{p.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{t("projects.members", { count: p.memberCount || 1 })}</span>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}
          {projects === null ? <CardsSkeleton /> : filteredProjects.length === 0 ? (
            <EmptyState
              title={search || category ? t("projects.noMatch") : t("projects.none")}
              description={search || category ? t("projects.noMatchHint") : t("projects.noneHint")}
              action={search || category ? undefined : { href: "/clubs/create", label: t("projects.start") }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-x-5 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
          {hasMore && (
            <div className="mt-10 flex justify-center">
              <Button variant="outline" size="lg" onClick={() => setMax((m) => m + PAGE)}>{t("projects.showMore")}</Button>
            </div>
          )}
        </TabsContent>

        <TabsContent value="my-projects">
          {myProjects === null ? <CardsSkeleton /> : myProjects.length === 0 ? (
            <EmptyState
              title={t("projects.notInOne")}
              description={t("projects.notInOneHint")}
              action={{ href: "/clubs/create", label: t("projects.start") }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-x-5 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
              {myProjects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface ProjectData { id: string; [key: string]: any }

// A project as a card: its banner (category color and its first word) with the logo on it,
// then the name and what it's about. No border: the banner carries the card.
function ProjectCard({ project }: { project: ProjectData }) {
  const members = project.memberCount || 1;
  return (
    <Link href={`/clubs/${project.id}`} className="group flex min-w-0 flex-col">
      <div className="relative aspect-[16/7] overflow-hidden rounded-2xl bg-secondary">
        <ClubCover project={project} sizes="(max-width: 768px) 100vw, 400px" />
        {project.isRecruiting && (project.openRoles || []).length > 0 && (
          <span className="absolute top-3 right-3 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shadow-sm">{t("projects.recruiting")}</span>
        )}
      </div>
      <ProjectLogo project={project} size={56} className="relative -mt-7 ml-3 border-[3px] border-background" />
      <div className="mt-2 space-y-1 px-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-base font-bold transition-colors group-hover:text-primary">{project.name}</h3>
          <ClubBadge clubType={project.clubType} className="shrink-0" />
        </div>
        <p className="truncate text-sm text-muted-foreground">{[project.category, project.branch, t("projects.members", { count: members })].filter(Boolean).join(" · ")}</p>
        <p className="line-clamp-2 text-sm text-foreground/75">{toPlainText(project.description)}</p>
      </div>
    </Link>
  );
}

// Club cards while the list loads: banner, logo and two lines, like ProjectCard.
function CardsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-x-5 gap-y-8 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-3">
          <div className="aspect-[16/7] animate-pulse rounded-2xl bg-secondary" />
          <div className="h-4 w-2/3 animate-pulse rounded-lg bg-secondary" />
          <div className="h-3 w-1/2 animate-pulse rounded-lg bg-secondary" />
        </div>
      ))}
    </div>
  );
}
