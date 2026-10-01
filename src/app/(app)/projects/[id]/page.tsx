"use client";

import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Globe, ExternalLink, Calendar as CalendarIcon, Users, User as UserIcon } from "lucide-react";
import Link from "next/link";
import { useState, useEffect } from "react";
import { db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc, collection, query, where, getDocs, orderBy, limit, onSnapshot } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { v4 as uuidv4 } from "uuid";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ProjectDetailsPage({ params }: { params: { id: string } }) {
  const { user } = useAuth();
  const router = useRouter();
  
  const [project, setProject] = useState<GenericDoc | null>(null);
  const [userRole, setUserRole] = useState<"none" | "Member" | "Leader">("none");
  const [leaders, setLeaders] = useState<GenericDoc[]>([]);
  const [following, setFollowing] = useState(false);
  const [loading, setLoading] = useState(true);

  // Application state
  const [targetRole, setTargetRole] = useState("");
  const [pitch, setPitch] = useState("");
  const [applying, setApplying] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [events, setEvents] = useState<any[]>([]);

  useEffect(() => {
    async function fetchProject() {
      try {
        const pRef = doc(db, "projects", params.id);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          setProject({ id: pSnap.id, ...pSnap.data() });
        }

        // Fetch leaders
        const memQ = query(collection(db, `projects/${params.id}/members`), where("role", "==", "Leader"));
        const memSnap = await getDocs(memQ);
        const leaderIds = memSnap.docs.map(d => d.id);
        
        if (leaderIds.length > 0) {
          const lQ = query(collection(db, "users"), where("__name__", "in", leaderIds.slice(0,10)));
          const lSnap = await getDocs(lQ);
          setLeaders(lSnap.docs.map(d => ({ id: d.id, ...d.data() })));
        }

        // Check user role
        if (user) {
          const uMemRef = doc(db, `projects/${params.id}/members`, user.uid);
          const uMemSnap = await getDoc(uMemRef);
          if (uMemSnap.exists()) {
            setUserRole(uMemSnap.data().role === "Leader" ? "Leader" : "Member");
          }
          const followSnap = await getDoc(doc(db, "users", user.uid, "following", `project_${params.id}`));
          setFollowing(followSnap.exists());
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    fetchProject();

    // Fetch Events
    const eventsQuery = query(
      collection(db, "events"), 
      where("projectId", "==", params.id),
      orderBy("startDateTime", "asc"),
      limit(5)
    );
    const unsubEvents = onSnapshot(eventsQuery, snap => {
      setEvents(snap.docs.map(d => ({id: d.id, ...d.data()})));
    });

    return () => unsubEvents();
  }, [params.id, user]);

  // Follow Graph: follow a project to see its posts in For You.
  const handleFollow = async () => {
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")({ targetId: params.id, targetType: "project" });
      setFollowing(res.data.following);
      setProject(p => p && { ...p, followerCount: Math.max(0, (p.followerCount || 0) + (res.data.following ? 1 : -1)) });
    } catch (e) {
      toast.error((e as Error).message || "Could not update follow.");
    }
  };

  const handleJoin = async () => {
    if (!user) return toast.error("Log in first!");
    try {
      await httpsCallable(functions, "joinProject")({ projectId: params.id });

      setUserRole("Member");
      toast.success("Joined successfully!");
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const handleLeave = async () => {
    if (!user) return;
    try {
      await httpsCallable(functions, "leaveProject")({ projectId: params.id });

      setUserRole("none");
      toast.success("Left project.");
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const submitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !targetRole || !pitch) return;
    setApplying(true);
    try {
      await httpsCallable(functions, "applyForRole")({ projectId: params.id, targetRole, pitch });
      toast.success("Application submitted!");
      setModalOpen(false);
      setPitch("");
      setTargetRole("");
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setApplying(false);
    }
  };

  if (loading) return <div className="text-center py-24 font-bold text-muted-foreground">Loading Project...</div>;
  if (!project) return <div className="text-center py-24 font-bold">Project not found.</div>;

  return (
    <div className="max-w-4xl mx-auto space-y-8 pb-24">
      <Link href="/projects">
        <Button variant="ghost" className="mb-2 -ml-4 text-muted-foreground btn-spring">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Projects
        </Button>
      </Link>

      {/* 1. Hero Section */}
      <div className="flex flex-col md:flex-row gap-8 items-center md:items-start text-center md:text-left bg-white p-8 rounded-[40px] border border-border">
        {/* Large Circular Logo */}
        <div className="w-32 h-32 md:w-40 md:h-40 shrink-0 rounded-full bg-secondary border border-border flex items-center justify-center text-4xl font-bold text-muted-foreground overflow-hidden">
          {project.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={project.logoUrl} alt={project.name} className="w-full h-full object-cover" />
          ) : (
            project.name?.charAt(0).toUpperCase()
          )}
        </div>
        
        <div className="flex-1 space-y-4">
          <div>
            <Badge variant="secondary" className="bg-secondary text-muted-foreground mb-3 font-bold uppercase tracking-wider">
              {project.category}
            </Badge>
            <h1 className="text-4xl md:text-5xl font-black tracking-tight">{project.name}</h1>
          </div>
          
          <div className="flex items-center justify-center md:justify-start gap-2 text-muted-foreground font-medium">
            <Users className="w-5 h-5" />
            <span>{project.memberCount || "New"} Members</span>
            <span>·</span>
            <span>{project.followerCount || 0} followers</span>
            {project.approvalStatus === "Approved" && (
              <Button onClick={handleFollow} size="sm" variant={following ? "secondary" : "outline"} className="ml-2 rounded-xl font-bold h-8">
                {following ? "Following" : "Follow"}
              </Button>
            )}
          </div>

          {/* 2. Smart Action Bar */}
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-4 border-t border-border/50">
            {userRole === "none" && (
              <>
                <Button onClick={handleJoin} className="rounded-2xl h-12 px-8 font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring">
                  Join Project
                </Button>
                {project.isRecruiting && (
                  <Dialog open={modalOpen} onOpenChange={setModalOpen}>
                    <DialogTrigger asChild>
                      <Button variant="outline" className="rounded-2xl h-12 px-8 font-bold text-primary border-primary hover:bg-primary/5 btn-spring">
                        Apply for a Role
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-[425px] rounded-3xl p-6 border-border">
                      <DialogHeader>
                        <DialogTitle className="text-2xl font-bold">Apply to join {project.name}</DialogTitle>
                      </DialogHeader>
                      <form onSubmit={submitApplication} className="grid gap-4 py-4">
                        <div className="space-y-2">
                          <label className="text-sm font-bold">Target Role *</label>
                          <Select value={targetRole} onValueChange={setTargetRole} required>
                            <SelectTrigger className="rounded-2xl h-12 px-6">
                              <SelectValue placeholder="Select a role" />
                            </SelectTrigger>
                            <SelectContent>
                              {(project.openRoles || []).map((role: string) => (
                                <SelectItem key={role} value={role}>{role}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-bold">The Pitch *</label>
                          <Textarea 
                            value={pitch}
                            onChange={e => setPitch(e.target.value)}
                            maxLength={500}
                            placeholder="Why are you a good fit for this role?"
                            className="min-h-[120px] rounded-2xl p-4 resize-none"
                            required
                          />
                        </div>
                        <div className="flex gap-2 justify-end mt-4">
                          <Button type="button" variant="ghost" onClick={() => setModalOpen(false)} className="rounded-2xl font-bold">
                            Cancel
                          </Button>
                          <Button type="submit" disabled={applying} className="rounded-2xl font-bold bg-primary hover:bg-primary/90 btn-spring">
                            {applying ? "Submitting..." : "Submit Application"}
                          </Button>
                        </div>
                      </form>
                    </DialogContent>
                  </Dialog>
                )}
              </>
            )}

            {userRole === "Member" && (
              <Button onClick={handleLeave} variant="outline" className="rounded-2xl h-12 px-8 font-bold text-destructive border-destructive hover:bg-destructive/10 btn-spring">
                Leave Project
              </Button>
            )}

            {userRole === "Leader" && (
              <>
                <Link href={`/projects/${params.id}/manage`}>
                  <Button className="rounded-2xl h-12 px-8 font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
                    Manage Project
                  </Button>
                </Link>
                {(project?.leaderCount || 0) > 1 ? (
                  <Button onClick={handleLeave} variant="outline" className="rounded-2xl h-12 px-8 font-bold text-destructive border-destructive hover:bg-destructive/10 btn-spring">
                    Leave Project
                  </Button>
                ) : (
                  // The only Leader can't leave: hand over or archive instead.
                  <>
                    <Link href={`/projects/${params.id}/manage#roster`}>
                      <Button variant="outline" className="rounded-2xl h-12 px-6 font-bold btn-spring">Transfer Leadership</Button>
                    </Link>
                    <Link href={`/projects/${params.id}/manage#danger`}>
                      <Button variant="outline" className="rounded-2xl h-12 px-6 font-bold text-destructive border-destructive hover:bg-destructive/10 btn-spring">Archive Project</Button>
                    </Link>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* 3. Content Area */}
      <div className="bg-white p-8 rounded-[40px] border border-border space-y-12">
        
        {/* Recruitment Banner */}
        {project.isRecruiting && project.openRoles && project.openRoles.length > 0 && (
          <div className="bg-primary/5 border border-primary/20 rounded-3xl p-6">
            <h3 className="font-bold text-primary mb-3">🔥 We&apos;re currently recruiting for:</h3>
            <div className="flex flex-wrap gap-2">
              {project.openRoles.map((role: string) => (
                <Badge key={role} className="bg-primary hover:bg-primary border-0 rounded-2xl text-sm py-1 px-4">{role}</Badge>
              ))}
            </div>
          </div>
        )}

        <section>
          <h2 className="text-2xl font-black mb-4">About the Project</h2>
          <p className="text-foreground/80 leading-relaxed max-w-3xl whitespace-pre-wrap">
            {project.description}
          </p>

          {project.socialLinks && project.socialLinks.length > 0 && (
            <div className="flex flex-wrap gap-3 mt-6">
              {project.socialLinks.map((link: string) => (
                <a key={link} href={link} target="_blank" rel="noreferrer" className="flex items-center gap-2 px-5 py-2.5 rounded-2xl border border-border bg-secondary/30 hover:bg-secondary font-bold text-sm transition-colors">
                  <Globe className="w-4 h-4" />
                  Website / Social
                </a>
              ))}
            </div>
          )}
        </section>

        {/* Project Events Mini-feed */}
        {events.length > 0 && (
          <section>
            <h2 className="text-2xl font-black mb-4">Upcoming Events</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {events.map(ev => (
                <Link key={ev.id} href={`/events/${ev.id}`}>
                  <div className="group border border-border rounded-[24px] overflow-hidden hover:shadow-md transition-all btn-spring bg-secondary/20 h-full flex flex-col">
                    {ev.coverImageUrl ? (
                      <img src={ev.coverImageUrl} alt={ev.title} className="h-32 w-full object-cover group-hover:scale-105 transition-transform duration-500" />
                    ) : (
                      <div className="h-32 w-full bg-secondary flex items-center justify-center text-muted-foreground">
                        <CalendarIcon className="w-8 h-8 opacity-50" />
                      </div>
                    )}
                    <div className="p-4 flex-1 flex flex-col">
                      <h3 className="font-bold text-lg leading-tight mb-2 line-clamp-1 group-hover:text-primary transition-colors">{ev.title}</h3>
                      <div className="mt-auto space-y-1.5 text-xs font-bold text-muted-foreground">
                        <div className="flex items-center gap-1.5">
                          <CalendarIcon className="w-3.5 h-3.5" />
                          {ev.startDateTime?.toDate ? ev.startDateTime.toDate().toLocaleDateString() : ''}
                        </div>
                      </div>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="text-2xl font-black mb-6">Team Leaders</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {leaders.length === 0 ? (
              <p className="text-muted-foreground font-medium italic">No leaders found.</p>
            ) : leaders.map((leader) => (
              <div key={leader.id} className="flex items-center gap-4 p-4 rounded-2xl border border-border bg-background">
                <div className="w-12 h-12 rounded-full bg-secondary overflow-hidden shrink-0">
                  {leader.photoURL ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={leader.photoURL} alt={leader.displayName} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-primary/10 text-primary font-bold">
                       {leader.displayName?.charAt(0)}
                    </div>
                  )}
                </div>
                <div>
                  <p className="font-bold">{leader.displayName}</p>
                  <p className="text-xs font-bold text-primary">Project Admin</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
