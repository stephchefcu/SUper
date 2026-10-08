"use client";

import { use, useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Settings, Users, Inbox, AlertTriangle, UserPlus, Check, X, Plus, Trash2 } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc, collection, query, where, getDocs } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings } from "@/lib/useSettings";
import { confirmAction } from "@/components/app-dialogs";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { StorageImage } from "@/components/storage-image";
import { ReviewStatus } from "@/components/review-status";
import { errorText } from "@/lib/errors";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchSelect } from "@/components/search-select";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ManageProjectPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { user } = useAuth();
  const router = useRouter();
  const { settings } = useSettings();
  
  const [project, setProject] = useState<GenericDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("general");
  // Deep links from the project page: /manage#roster, /manage#danger
  useEffect(() => {
    const section = window.location.hash.slice(1);
    if (["general", "recruitment", "applications", "roster", "danger"].includes(section)) setActiveTab(section);
  }, []);

  // General Details State
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [socialLinks, setSocialLinks] = useState<string[]>([]);

  // Recruitment Engine State
  const [isRecruiting, setIsRecruiting] = useState(false);
  const [openRoles, setOpenRoles] = useState<string[]>([]);

  // Inbox & Roster State
  const [applications, setApplications] = useState<GenericDoc[]>([]);
  const [members, setMembers] = useState<GenericDoc[]>([]);
  const [usersCache, setUsersCache] = useState<Record<string, GenericDoc>>({});
  const [hasPendingEdit, setHasPendingEdit] = useState(false);

  useEffect(() => {
    async function fetchData() {
      if (!user) return;
      try {
        // Auth check - Must be a leader
        const uMemRef = doc(db, `projects/${params.id}/members`, user.uid);
        const uMemSnap = await getDoc(uMemRef);
        if (!uMemSnap.exists() || uMemSnap.data().role !== "Leader") {
          toast.error("Only project leaders can open project settings.");
          router.push(`/projects/${params.id}`);
          return;
        }

        // Fetch project
        const pRef = doc(db, "projects", params.id);
        const pSnap = await getDoc(pRef);
        if (!pSnap.exists()) {
          router.push("/projects");
          return;
        }
        const pData = pSnap.data();
        setProject({ id: pSnap.id, ...pData });
        setName(pData.name);
        setDescription(pData.description);
        setCategory(pData.category || "");
        setLogoUrl(pData.logoUrl || "");
        setSocialLinks(pData.socialLinks || []);
        setIsRecruiting(pData.isRecruiting || false);
        setOpenRoles(pData.openRoles || []);

        // A reviewed edit waiting for admin approval (readable by Leaders only)
        const pendingEditSnap = await getDoc(doc(db, `projects/${params.id}/private/pendingEdit`));
        setHasPendingEdit(pendingEditSnap.exists());

        // Fetch Applications
        const appQ = query(collection(db, `projects/${params.id}/applicants`), where("status", "==", "Pending"));
        const appSnap = await getDocs(appQ);
        setApplications(appSnap.docs.map(d => ({ id: d.id, ...d.data() })));

        // Fetch Members
        const memQ = query(collection(db, `projects/${params.id}/members`));
        const memSnap = await getDocs(memQ);
        setMembers(memSnap.docs.map(d => ({ id: d.id, ...d.data() })));

        // Fetch user cache for names
        const userIds = [...new Set([...appSnap.docs.map(d => d.data().userId), ...memSnap.docs.map(d => d.id)])];
        if (userIds.length > 0) {
           const chunked = userIds.slice(0,10); // Firestore IN limit
           const uQ = query(collection(db, "users"), where("__name__", "in", chunked));
           const uSnap = await getDocs(uQ);
           const cache: Record<string, GenericDoc> = {};
           uSnap.forEach(d => { cache[d.id] = { id: d.id, ...d.data() }; });
           setUsersCache(cache);
        }

      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [params.id, user, router]);

  // Every write on this page goes through a callable; clients cannot write project or member docs.
  const callFn = async (name: string, payload: Record<string, unknown>): Promise<false | { result?: string }> => {
    try {
      const res = await httpsCallable<Record<string, unknown>, { result?: string }>(functions, name)(payload);
      return res.data || {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error(errorText(e, "Something went wrong."));
      return false;
    }
  };

  const saveGeneral = async () => {
    const ok = await callFn("editProject", {
      projectId: params.id,
      name,
      description,
      category,
      logoUrl,
      socialLinks: socialLinks.filter(l => l.trim() !== ""),
    });
    if (!ok) return;
    if (ok.result === "pendingReview") {
      setHasPendingEdit(true);
      toast.success("Changes submitted for review. The live page stays unchanged until approved.");
    } else if (ok.result === "resubmitted") {
      setProject(prev => prev ? { ...prev, approvalStatus: "Pending", rejectionReason: undefined, changesRequested: undefined } : prev);
      toast.success("Resubmitted for review.");
    } else {
      toast.success("Project updated.");
    }
  };

  const handleAddLink = () => setSocialLinks([...socialLinks, ""]);
  const handleRemoveLink = (idx: number) => {
    const newLinks = [...socialLinks];
    newLinks.splice(idx, 1);
    setSocialLinks(newLinks);
  };
  const handleLinkChange = (idx: number, val: string) => {
    const newLinks = [...socialLinks];
    newLinks[idx] = val;
    setSocialLinks(newLinks);
  };

  const saveRecruitment = async () => {
    const ok = await callFn("updateProjectSettings", {
      projectId: params.id,
      isRecruiting,
      openRoles: openRoles.filter(r => r.trim() !== ""),
    });
    if (ok) toast.success("Saved recruitment settings.");
  };

  const handleApp = async (appId: string, applicantId: string, action: "Accepted" | "Rejected") => {
    const decision = action === "Accepted" ? "Accepted" : "Declined";
    const ok = await callFn("decideRoleApplication", { projectId: params.id, applicantId, decision });
    if (!ok) return;
    const app = applications.find(a => a.id === appId);
    setApplications(prev => prev.filter(a => a.id !== appId));
    if (decision === "Accepted") {
      // New members join (with the role title, for a role application); existing members get the title on their row.
      const roleTitle = app?.targetRole || undefined;
      setMembers(prev => prev.some(m => m.id === applicantId)
        ? prev.map(m => m.id === applicantId && roleTitle ? { ...m, roleTitle } : m)
        : [...prev, { id: applicantId, role: "Member", roleTitle }]);
    }
    const what = app?.targetRole ? "Application" : "Join request";
    toast.success(decision === "Accepted" ? `${what} accepted.` : `${what} declined.`);
  };

  const removeMember = async (memberId: string) => {
    if (memberId === user?.uid) return toast.error("You cannot remove yourself.");
    const target = members.find(m => m.id === memberId);
    if (target?.role === "Leader") return toast.error("You cannot remove another Leader.");

    if (await callFn("updateMember", { projectId: params.id, memberId, action: "remove" })) {
      setMembers(prev => prev.filter(m => m.id !== memberId));
    }
  };

  const promoteLeader = async (memberId: string) => {
    if (await callFn("updateMember", { projectId: params.id, memberId, action: "promote" })) {
      setMembers(prev => prev.map(m => m.id === memberId ? { ...m, role: "Leader" } : m));
    }
  };

  // Leadership & Archive Cascade: the only Leader hands over by promoting a member and stepping down
  // in one transaction (updateMember transferLeadership).
  const transferLeadership = async (memberId: string) => {
    const name = (usersCache[memberId]?.fullName || usersCache[memberId]?.username) || "this member";
    if (!await confirmAction({ title: `Make ${name} the Leader?`, description: "You will stay on the project as a Member.", confirmLabel: "Make leader" })) return;
    if (await callFn("updateMember", { projectId: params.id, memberId, action: "transferLeadership" })) {
      toast.success(`${name} is now the Leader.`);
      router.push(`/projects/${params.id}`);
    }
  };

  const stepDown = async () => {
    if (!user || !await confirmAction({ title: "Step down as Leader?", description: "You will stay on the project as a Member.", confirmLabel: "Step down" })) return;
    if (await callFn("updateMember", { projectId: params.id, action: "stepDown" })) {
      toast.success("You are now a Member.");
      router.push(`/projects/${params.id}`);
    }
  };

  const restoreProject = async () => {
    if (await callFn("restoreProject", { projectId: params.id })) {
      toast.success("Project restored.");
      setProject(prev => prev ? { ...prev, approvalStatus: "Approved", archivedBy: null } : prev);
    }
  };

    const archiveProject = async () => {
    if (await confirmAction({ title: "Archive this project?", description: "All its events are cancelled and pending applications are rejected. This cannot be undone.", confirmLabel: "Archive", destructive: true })) {
      const archiveProjectFn = httpsCallable(functions, 'archiveProject');
      try {
        await archiveProjectFn({ projectId: params.id });
        toast.success("Project archived.");
        router.push("/projects");
      } catch (e) {
        toast.error(errorText(e, "Couldn't archive the project. Try again."));
      }
    }
  };

  if (loading || !project) return <PageMessage>Loading project…</PageMessage>;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <BackLink href={`/projects/${params.id}`} label={project.name} />
      <PageHeader title="Project settings" description="Members, applications, recruiting and project details." />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col md:flex-row gap-8">
        
        {/* Left Navigation Menu */}
        <div className="w-full md:w-64 shrink-0">
          <TabsList className="flex h-auto! w-full gap-1 overflow-x-auto bg-transparent p-0 no-scrollbar md:flex-col md:items-stretch">
            <TabsTrigger value="general" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-muted data-active:shadow-none">
              <Settings className="w-4 h-4 mr-3" /> General details
            </TabsTrigger>
            <TabsTrigger value="recruitment" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-muted data-active:shadow-none">
              <UserPlus className="w-4 h-4 mr-3" /> Recruiting
            </TabsTrigger>
            <TabsTrigger value="applications" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-muted data-active:shadow-none">
              <Inbox className="w-4 h-4 mr-3" /> Requests
              {applications.length > 0 && <span className="ml-auto bg-primary text-primary-foreground text-xs px-2 py-0.5 rounded-2xl">{applications.length}</span>}
            </TabsTrigger>
            <TabsTrigger value="roster" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-muted data-active:shadow-none">
              <Users className="w-4 h-4 mr-3" /> Members
            </TabsTrigger>
            <TabsTrigger value="danger" className="h-10 flex-none justify-start rounded-xl px-3.5 text-destructive hover:bg-destructive/5 hover:text-destructive data-active:bg-destructive/10 data-active:text-destructive data-active:shadow-none">
              <AlertTriangle className="w-4 h-4 mr-3" /> Danger zone
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Right Active Panel */}
        <div className="flex-1 bg-white border border-border rounded-3xl p-6 md:p-10 min-h-[500px]">
          
          <TabsContent value="general" className="mt-0 outline-hidden space-y-6">
            <h2 className="text-2xl font-bold border-b border-border pb-4">General details</h2>
            <div className="max-w-2xl"><ReviewStatus status={project.approvalStatus} rejectionReason={project.rejectionReason} changesNote={project.changesRequested?.note} /></div>
            {hasPendingEdit && (
              <div className="max-w-2xl rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm font-medium">
                Changes pending review. The live project page stays unchanged until an admin approves them.
              </div>
            )}
            <div className="space-y-4 max-w-2xl">
              <div>
                <label className="text-sm font-bold mb-2 block">Project name</label>
                <Input value={name} onChange={e=>setName(e.target.value)} />
              </div>
              
              <div>
                <label htmlFor="manage-category" className="text-sm font-bold mb-2 block">Category</label>
                <SearchSelect id="manage-category" value={settings.projectCategories.find(c => c.toLowerCase() === category.toLowerCase()) || category}
                  onChange={setCategory} options={settings.projectCategories} placeholder="Type to search categories" />
              </div>

              <div>
                <label className="text-sm font-bold mb-2 block">Project logo</label>
                <ImageUpload value={logoUrl} onChange={setLogoUrl} />
              </div>
              
              <div>
                <label className="text-sm font-bold mb-2 block">Description</label>
                <RichTextEditor value={description} onChange={setDescription} />
              </div>

              <div>
                <label className="text-sm font-bold mb-2 block">Social links</label>
                <div className="space-y-3 mb-3">
                  {socialLinks.map((link, idx) => (
                    <div key={idx} className="flex gap-2">
                      <Input value={link} onChange={e => handleLinkChange(idx, e.target.value)} placeholder="https://..." className="flex-1" />
                      <Button variant="outline" size="icon" onClick={() => handleRemoveLink(idx)} className="h-12 w-12 rounded-2xl shrink-0 border-border text-muted-foreground hover:text-destructive"><Trash2 className="w-4 h-4" /></Button>
                    </div>
                  ))}
                </div>
                <Button variant="outline" onClick={handleAddLink} className="border-border bg-white text-foreground hover:bg-secondary"><Plus className="w-4 h-4 mr-2" /> Add link</Button>
              </div>

              <Button onClick={saveGeneral}>
                Save changes
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="recruitment" className="mt-0 outline-hidden space-y-6">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h2 className="text-2xl font-bold">Recruitment engine</h2>
              <label className="flex items-center gap-3 cursor-pointer">
                <span className="font-bold">Actively recruiting</span>
                <input 
                  type="checkbox" 
                  checked={isRecruiting} 
                  onChange={(e) => setIsRecruiting(e.target.checked)} 
                  className="w-5 h-5 rounded border-border text-primary focus:ring-primary"
                />
              </label>
            </div>
            {isRecruiting && (
              <div className="space-y-4 max-w-2xl">
                <h3 className="font-bold">Open roles</h3>
                {openRoles.map((role, idx) => (
                  <div key={idx} className="flex gap-2">
                    <Input 
                      value={role}
                      onChange={(e) => {
                        const newRoles = [...openRoles];
                        newRoles[idx] = e.target.value;
                        setOpenRoles(newRoles);
                      }}
                      placeholder="e.g. Marketing lead"
                    />
                    <Button type="button" variant="outline" size="icon" onClick={() => setOpenRoles(openRoles.filter((_, i) => i !== idx))} className="size-11 shrink-0 text-muted-foreground hover:text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="ghost" onClick={() => setOpenRoles([...openRoles, ""])} className="text-primary hover:bg-primary/10 mt-2">
                  <Plus className="mr-2 h-4 w-4" /> Add Role
                </Button>
                <div className="pt-4 border-t border-border">
                  <Button onClick={saveRecruitment}>
                    Save Roles
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="applications" className="mt-0 outline-hidden space-y-6">
            <div className="space-y-1 border-b border-border pb-4">
              <h2 className="text-2xl font-bold">Requests and applications</h2>
              <p className="text-sm text-muted-foreground">Students who asked to join, and applications for open roles. Nobody joins until a Leader accepts.</p>
            </div>
            <div className="space-y-4">
              {applications.length === 0 ? <p className="text-muted-foreground font-bold">Nothing waiting.</p> : applications.map(app => (
                <div key={app.id} className="border border-border p-5 rounded-2xl space-y-3">
                  <div className="flex justify-between items-start">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-secondary overflow-hidden">
                        {usersCache[app.userId]?.avatarUrl ? <StorageImage src={usersCache[app.userId].avatarUrl} alt="" size={40} /> : null}
                      </div>
                      <div>
                        <p className="font-bold">{(usersCache[app.userId]?.fullName || usersCache[app.userId]?.username) || app.userId}</p>
                        <p className="text-sm font-medium text-primary">{app.targetRole ? `Applied as ${app.targetRole}` : "Asked to join"}</p>
                      </div>
                    </div>
                  </div>
                  {app.pitch && <p className="text-sm text-foreground bg-secondary/50 p-4 rounded-xl whitespace-pre-wrap [overflow-wrap:anywhere]">{app.pitch}</p>}
                  <div className="flex justify-end gap-2 pt-2">
                    <Button onClick={() => handleApp(app.id, app.userId, "Rejected")} variant="outline" className="border-destructive text-destructive hover:bg-destructive/10">
                      <X className="mr-2 h-4 w-4" /> Decline
                    </Button>
                    <Button onClick={() => handleApp(app.id, app.userId, "Accepted")}>
                      <Check className="mr-2 h-4 w-4" /> Accept
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="roster" className="mt-0 outline-hidden space-y-6">
            <h2 className="text-2xl font-bold border-b border-border pb-4">Roster & members</h2>
            <div className="border border-border rounded-2xl overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-secondary/50 font-bold text-muted-foreground">
                  <tr>
                    <th className="px-6 py-4">Member</th>
                    <th className="px-6 py-4">Role</th>
                    <th className="px-6 py-4">Title</th>
                    <th className="px-6 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {members.map(m => (
                    <tr key={m.id}>
                      <td className="px-6 py-4 font-bold flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-secondary overflow-hidden">
                          {usersCache[m.id]?.avatarUrl ? <StorageImage src={usersCache[m.id].avatarUrl} alt="" size={32} /> : null}
                        </div>
                        {(usersCache[m.id]?.fullName || usersCache[m.id]?.username) || m.id}
                      </td>
                      <td className="px-6 py-4 font-medium">{m.role}</td>
                      <td className="px-6 py-4 text-muted-foreground">{m.roleTitle || "-"}</td>
                      <td className="px-6 py-4 text-right">
                        {m.id === user?.uid ? (
                          members.filter(x => x.role === "Leader").length > 1 ? (
                            <Button onClick={stepDown} variant="outline" size="sm">Step down</Button>
                          ) : (
                            <Button variant="ghost" size="sm" disabled>Only leader</Button>
                          )
                        ) : m.role === "Leader" ? (
                          <span className="text-xs font-bold text-muted-foreground">Leader</span>
                        ) : (
                          <div className="flex justify-end gap-2">
                            <Button onClick={() => promoteLeader(m.id)} variant="outline" size="sm">Promote to leader</Button>
                            <Button onClick={() => transferLeadership(m.id)} variant="outline" size="sm">Transfer leadership</Button>
                            <Button onClick={() => removeMember(m.id)} variant="outline" size="sm" className="border-destructive text-destructive hover:bg-destructive/10">Remove</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="danger" className="mt-0 outline-hidden space-y-6">
            <h2 className="text-2xl font-bold border-b border-border pb-4 text-destructive">Danger zone</h2>
            <div className="border border-destructive/20 bg-destructive/5 rounded-2xl p-6 space-y-4">
              <div>
                <h3 className="font-bold text-lg">Archive project</h3>
                <p className="text-sm text-muted-foreground">
                  Instantly freeze the project, lock it to read-only, and hide it from the public Discover feed.
                </p>
              </div>
              {project.approvalStatus === "Archived" ? (
                project.archivedBy === "Leader" ? (
                  <Button onClick={restoreProject}>
                    Restore Project
                  </Button>
                ) : (
                  <p className="text-sm font-bold text-muted-foreground">This project was archived by an admin or the system. Contact an admin to restore it.</p>
                )
              ) : (
                <Button onClick={archiveProject} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                  Archive Project
                </Button>
              )}
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
