"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, Plus } from "lucide-react";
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
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Page Header & Actions */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-4xl font-black tracking-tight">SU Projects</h1>
          <p className="text-muted-foreground mt-1">Discover, join, or lead student initiatives.</p>
        </div>
        <Link href="/projects/create">
          <Button className="btn-spring rounded-2xl font-bold bg-primary text-primary-foreground hover:bg-primary/90">
            <Plus className="mr-2 h-5 w-5" />
            Start a Project
          </Button>
        </Link>
      </div>

      <Tabs defaultValue="discover" className="w-full">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <TabsList className="bg-white border border-border h-12 rounded-2xl p-1">
            <TabsTrigger value="discover" className="rounded-2xl px-6 font-bold data-[state=active]:bg-foreground data-[state=active]:text-background">
              Discover
            </TabsTrigger>
            <TabsTrigger value="my-projects" className="rounded-2xl px-6 font-bold data-[state=active]:bg-foreground data-[state=active]:text-background">
              My Projects
            </TabsTrigger>
          </TabsList>

          {/* Controls */}
          <div className="flex w-full sm:w-auto gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search projects..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="pl-10 rounded-2xl border-border focus-visible:ring-primary h-12"
              />
            </div>
            <select 
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="h-12 rounded-full border border-border px-4 bg-white text-sm font-medium outline-none focus:ring-2 focus:ring-primary/50"
            >
              <option value="">All Categories</option>
              {settings.projectCategories.map(cat => (
                <option key={cat} value={cat.toLowerCase()}>{cat}</option>
              ))}
            </select>
          </div>
        </div>

        <TabsContent value="discover" className="mt-0 outline-none">
          {filteredProjects.length === 0 ? (
            <EmptyState 
              title="No projects found"
              description="We couldn't find any projects matching your search criteria."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {filteredProjects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="my-projects" className="mt-0 outline-none">
          {myProjects.length === 0 ? (
            <EmptyState 
              title="No projects yet"
              description="You haven't joined or started any projects yet. Go to Discover to find one!"
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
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
  return (
    <Link href={`/projects/${project.id}`}>
      <div className="bg-white border border-border rounded-3xl p-6 hover:border-primary transition-all btn-spring group flex flex-col h-full cursor-pointer relative overflow-hidden">
        
        {/* Recruiting Badge */}
        {project.isRecruiting && (
          <div className="absolute top-4 right-4">
            <Badge variant="secondary" className="bg-primary/10 text-primary hover:bg-primary/20 border-0 font-bold px-3 py-1">
              We&apos;re Recruiting!
            </Badge>
          </div>
        )}

        <div className="flex items-center gap-4 mb-4 mt-2">
          <div className="w-16 h-16 rounded-full bg-secondary border border-border flex items-center justify-center text-xl font-bold text-muted-foreground shrink-0 group-hover:scale-105 transition-transform overflow-hidden">
            {project.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={project.logoUrl} alt={project.name} className="w-full h-full object-cover" />
            ) : (
              project.name?.charAt(0).toUpperCase()
            )}
          </div>
          <div>
            <h3 className="font-bold text-lg leading-tight group-hover:text-primary transition-colors line-clamp-2">
              {project.name}
            </h3>
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider mt-1 block">
              {project.category}
            </span>
          </div>
        </div>

        <p className="text-sm text-muted-foreground line-clamp-3 mb-6 flex-1">
          {project.description}
        </p>

        <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground pt-4 border-t border-border">
          <span className="bg-secondary px-3 py-1.5 rounded-full">{project.memberCount || 1} Members</span>
        </div>
      </div>
    </Link>
  );
}
