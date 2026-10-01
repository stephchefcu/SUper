"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { FilterSelect } from "@/components/filter-select";
import { toPlainText } from "@/components/rich-text";
import { Input } from "@/components/ui/input";
import { Search, Plus, Users } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useState, useEffect } from "react";
import { collection, query, where, onSnapshot, limit, getDocs, collectionGroup, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { EmptyState } from "@/components/empty-state";
import { useAuth } from "@/components/auth-provider";
import { searchProjectIds } from "@/lib/search";
import { useSettings } from "@/lib/useSettings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface ProjectDoc { id: string; [key: string]: any }

export default function ProjectsPage() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [myProjects, setMyProjects] = useState<ProjectDoc[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  // Typesense matches (name, category, description) for the search bar; null = use the local filter.
  const [searchMatches, setSearchMatches] = useState<Set<string> | null>(null);
  const { settings } = useSettings();

  useEffect(() => {
    const q = query(
      collection(db, "projects"),
      where("approvalStatus", "==", "Approved"), limit(50)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setProjects(data);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    async function fetchMyProjects() {
      if (!user?.uid) return;
      
      const q = query(collectionGroup(db, "members"), where("userId", "==", user.uid));
      const membershipsSnap = await getDocs(q);
      
      const projectPromises = membershipsSnap.docs.map(docSnap => {
        const projectRef = docSnap.ref.parent.parent;
        return projectRef ? getDoc(projectRef) : null;
      });
      
      const projectDocs = await Promise.all(projectPromises);
      const validProjects = projectDocs
        .filter(d => d && d.exists())
        .map(d => ({ id: d!.id, ...d!.data() }));
        
      setMyProjects(validProjects);
    }
    fetchMyProjects();
  }, [user]);

  // Debounced (300 ms) search-engine lookup; if Typesense is down the list is filtered locally.
  useEffect(() => {
    if (!search.trim()) {
      setSearchMatches(null);
      return;
    }
    const t = setTimeout(() => { searchProjectIds(search).then(setSearchMatches); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const filteredProjects = projects.filter(p => {
    const matchesSearch = !search.trim()
      || searchMatches?.has(p.id)
      || p.name?.toLowerCase().includes(search.toLowerCase());
    const matchesCat = category ? p.category === category : true;
    return matchesSearch && matchesCat;
  });

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="SU Projects"
        description="Discover, join, or lead student initiatives."
        actions={<Link href="/projects/create" className={buttonVariants()}><Plus data-icon="inline-start" />Start a project</Link>}
      />

      <Tabs defaultValue="discover" className="w-full gap-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="discover">Discover</TabsTrigger>
            <TabsTrigger value="my-projects">My projects</TabsTrigger>
          </TabsList>

          <div className="flex w-full gap-3 sm:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Search projects" aria-label="Search projects" value={search} onChange={e => setSearch(e.target.value)} className="pl-10" />
            </div>
            <FilterSelect
              label="Category"
              value={category}
              onChange={setCategory}
              options={[{ value: "", label: "All categories" }, ...settings.projectCategories.map(cat => ({ value: cat.toLowerCase(), label: cat }))]}
            />
          </div>
        </div>

        <TabsContent value="discover">
          {filteredProjects.length === 0 ? (
            <EmptyState 
              title="No projects found"
              description="We couldn't find any projects matching your search criteria."
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="my-projects">
          {myProjects.length === 0 ? (
            <EmptyState 
              title="No projects yet"
              description="You haven't joined or started any projects yet. Go to Discover to find one!"
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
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

function ProjectCard({ project }: { project: ProjectData }) {
  const members = project.memberCount || 1;
  return (
    <Link href={`/projects/${project.id}`} className="group flex h-full flex-col rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/20 hover:shadow-sm">
      <div className="flex items-start gap-3.5">
        <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 text-lg font-bold text-primary">
          {project.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={project.logoUrl} alt="" className="size-full object-cover" />
          ) : (
            project.name?.charAt(0).toUpperCase()
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-bold transition-colors group-hover:text-primary">{project.name}</h3>
          <p className="truncate text-sm text-muted-foreground">{project.category}</p>
        </div>
      </div>

      <p className="mt-4 line-clamp-3 flex-1 text-sm text-muted-foreground">{toPlainText(project.description)}</p>

      <div className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-sm text-muted-foreground">
        <Users className="size-4" />
        {members} {members === 1 ? "member" : "members"}
        {project.isRecruiting && <Badge className="ml-auto bg-primary/10 text-primary">Recruiting</Badge>}
      </div>
    </Link>
  );
}
