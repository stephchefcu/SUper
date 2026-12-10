"use client";

import Link from "next/link";

import { use, useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Settings, Users, Inbox, AlertTriangle, UserPlus, Check, X, Plus, Trash2, Award, Wallet } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc, collection, query, where, getDocs } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { ImageUpload } from "@/components/image-upload";
import { useSettings } from "@/lib/useSettings";
import { confirmAction } from "@/components/app-dialogs";
import { BackLink, PageHeader } from "@/components/page-header";
import { ProjectLogo } from "@/components/project-tile";
import { FormSkeleton } from "@/components/skeletons";
import { PersonAvatar } from "@/components/person-avatar";
import { ReviewStatus } from "@/components/review-status";
import { errorText } from "@/lib/errors";
import { SearchSelect } from "@/components/search-select";
import { t, tRich } from "@/i18n/translate";
import { JoinSettings, type JoinPolicy } from "@/components/club-settings";
import dynamic from "next/dynamic";

import { ClubLookingFor, useClubPosts } from "@/components/club-posts";
import { OFFICER_TITLES, officerTitleKey, officerTitleOf, presidentIdOf } from "@/lib/projects";
import { FilterSelect } from "@/components/filter-select";

// The Standing and Budget tabs load when opened.
const ClubStandingPanel = dynamic(() => import("@/components/club-standing").then((m) => m.ClubStandingPanel), { ssr: false });
const ClubBudgetPanel = dynamic(() => import("@/components/club-budget").then((m) => m.ClubBudgetPanel), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ManageProjectPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const clubPosts = useClubPosts(params.id);
  const { user } = useAuth();
  const router = useRouter();
  const { settings } = useSettings();
  
  const [project, setProject] = useState<GenericDoc | null>(null);
  const [loading, setLoading] = useState(true);
  // Deep links from the project page: /manage#roster, /manage#danger (app pages render only in the
  // browser, after sign-in, so the address can be read when the page starts).
  const [activeTab, setActiveTab] = useState(() => {
    const section = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    return ["general", "recruitment", "applications", "roster", "standing", "budget", "danger"].includes(section) ? section : "general";
  });

  // General Details State
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [socialLinks, setSocialLinks] = useState<string[]>([]);

  // Recruitment Engine State
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>("approve");
  const [joinQuestions, setJoinQuestions] = useState<string[]>([]);
  const [branch, setBranch] = useState("");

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
          toast.error(t("manage.leadersOnly"));
          router.push(`/clubs/${params.id}`);
          return;
        }

        // Fetch project
        const pRef = doc(db, "projects", params.id);
        const pSnap = await getDoc(pRef);
        if (!pSnap.exists()) {
          router.push("/clubs");
          return;
        }
        const pData = pSnap.data();
        setProject({ id: pSnap.id, ...pData });
        setName(pData.name);
        setDescription(pData.description);
        setCategory(pData.category || "");
        setLogoUrl(pData.logoUrl || "");
        setCoverImageUrl(pData.coverImageUrl || "");
        setSocialLinks(pData.socialLinks || []);
        setJoinPolicy(pData.joinPolicy || "approve");
        setJoinQuestions(pData.joinQuestions || []);
        setBranch(pData.branch || "");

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
      toast.error(errorText(e, t("manage.failed")));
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
      coverImageUrl,
      socialLinks: socialLinks.filter(l => l.trim() !== ""),
    });
    if (!ok) return;
    if (ok.result === "pendingReview") {
      setHasPendingEdit(true);
      toast.success(t("manage.pendingReview"));
    } else if (ok.result === "resubmitted") {
      setProject(prev => prev ? { ...prev, approvalStatus: "Pending", rejectionReason: undefined, changesRequested: undefined } : prev);
      toast.success(t("manage.resubmitted"));
    } else {
      toast.success(t("manage.updated"));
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

  const amPresident = !!user && presidentIdOf(members) === user.uid;

  const saveRecruitment = async () => {
    const ok = await callFn("updateProjectSettings", {
      projectId: params.id,
      joinPolicy, branch,
      joinQuestions: joinQuestions.map((q) => q.trim()).filter(Boolean),
    });
    if (ok) toast.success(t("manage.recruitingSaved"));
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
    toast.success(t(`manage.${app?.targetRole ? "role" : "join"}${decision}`));
  };

  const removeMember = async (memberId: string) => {
    if (memberId === user?.uid) return toast.error(t("manage.cantRemoveSelf"));
    const target = members.find(m => m.id === memberId);
    if (target?.role === "Leader") return toast.error(t("manage.cantRemoveLeader"));

    if (await callFn("updateMember", { projectId: params.id, memberId, action: "remove" })) {
      setMembers(prev => prev.filter(m => m.id !== memberId));
    }
  };

  const promoteLeader = async (memberId: string) => {
    if (await callFn("updateMember", { projectId: params.id, memberId, action: "promote" })) {
      setMembers(prev => prev.map(m => m.id === memberId ? { ...m, role: "Leader", officerTitle: "Officer" } : m));
    }
  };

  // The President retitles officers (Vice president, Treasurer, Officer) or makes one a member again.
  const setOfficerTitle = async (memberId: string, title: string) => {
    if (await callFn("updateMember", { projectId: params.id, memberId, action: "setOfficerTitle", roleTitle: title })) {
      setMembers(prev => prev.map(m => m.id === memberId ? { ...m, officerTitle: title } : m));
      toast.success(t("clubs.titleSaved"));
    }
  };
  const demoteOfficer = async (memberId: string) => {
    if (await callFn("updateMember", { projectId: params.id, memberId, action: "demote" })) {
      setMembers(prev => prev.map(m => m.id === memberId ? { ...m, role: "Member", officerTitle: undefined } : m));
    }
  };

  // Leadership & Archive Cascade: the only Leader hands over by promoting a member and stepping down
  // in one transaction (updateMember transferLeadership).
  const transferLeadership = async (memberId: string) => {
    const name = (usersCache[memberId]?.fullName || usersCache[memberId]?.username) || t("manage.thisMember");
    if (!await confirmAction({ title: t("manage.transferTitle", { name }), description: t("manage.staysMember"), confirmLabel: t("clubs.makePresident") })) return;
    if (await callFn("updateMember", { projectId: params.id, memberId, action: "transferLeadership" })) {
      toast.success(t("manage.transferred", { name }));
      router.push(`/clubs/${params.id}`);
    }
  };

  const stepDown = async () => {
    if (!user || !await confirmAction({ title: t("manage.stepDownTitle"), description: t("manage.staysMember"), confirmLabel: t("manage.stepDown") })) return;
    if (await callFn("updateMember", { projectId: params.id, action: "stepDown" })) {
      toast.success(t("manage.nowMember"));
      router.push(`/clubs/${params.id}`);
    }
  };

  const restoreProject = async () => {
    const res = await callFn("restoreProject", { projectId: params.id }) as false | { approvalStatus?: string };
    if (res) {
      toast.success(t("manage.restored"));
      // Back to the status it had before archiving (only an approved project comes back live).
      setProject(prev => prev ? { ...prev, approvalStatus: res.approvalStatus || "Approved", archivedBy: null } : prev);
    }
  };

    const archiveProject = async () => {
    if (await confirmAction({ title: t("manage.archiveTitle"), description: t("manage.archiveBody"), confirmLabel: t("manage.archive"), destructive: true })) {
      const archiveProjectFn = httpsCallable(functions, 'archiveProject');
      try {
        await archiveProjectFn({ projectId: params.id });
        toast.success(t("manage.archived"));
        router.push("/clubs");
      } catch (e) {
        toast.error(errorText(e, t("manage.archiveFailed")));
      }
    }
  };

  // Only a club with no history (no events, posts or other members); the server checks and says so.
  const deleteProject = async () => {
    if (!await confirmAction({ title: t("manage.deleteTitle"), description: t("manage.deleteBody"), confirmLabel: t("manage.delete"), destructive: true })) return;
    try {
      await httpsCallable(functions, "deleteProject")({ projectId: params.id });
      toast.success(t("manage.deleted"));
      router.push("/clubs");
    } catch (e) {
      toast.error(errorText(e, t("manage.deleteFailed")));
    }
  };

  if (loading || !project) return <FormSkeleton />;

  return (
    <div className="space-y-6">
      <BackLink href={`/clubs/${params.id}`} label={project.name} />
      <PageHeader title={t("manage.title")} description={t("manage.intro")} />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-8 md:data-[orientation=horizontal]:flex-row">
        
        {/* Left Navigation Menu */}
        <div className="w-full md:w-56 shrink-0">
          {/* The club you're managing, at the top of the menu (as in the design) */}
          <Link href={`/clubs/${params.id}`} className="mb-3 hidden items-center gap-3 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-muted md:flex">
            <ProjectLogo project={project} size={40} />
            <span className="min-w-0 leading-tight">
              <span className="block truncate font-semibold">{project.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{t("manage.title")}</span>
            </span>
          </Link>
          <TabsList className="flex h-auto! w-full gap-1 overflow-x-auto bg-transparent p-0 no-scrollbar md:flex-col md:items-stretch">
            <TabsTrigger value="general" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-primary data-active:text-primary-foreground data-active:shadow-sm data-active:shadow-primary/20">
              <Settings className="mr-3 size-4" /> {t("manage.general")}
            </TabsTrigger>
            <TabsTrigger value="recruitment" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-primary data-active:text-primary-foreground data-active:shadow-sm data-active:shadow-primary/20">
              <UserPlus className="mr-3 size-4" /> {t("manage.recruiting")}
            </TabsTrigger>
            <TabsTrigger value="applications" className="group h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-primary data-active:text-primary-foreground data-active:shadow-sm data-active:shadow-primary/20">
              <Inbox className="mr-3 size-4" /> {t("manage.requests")}
              {applications.length > 0 && <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground group-data-active:bg-white group-data-active:text-[#9B111E]">{applications.length}</span>}
            </TabsTrigger>
            <TabsTrigger value="roster" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-primary data-active:text-primary-foreground data-active:shadow-sm data-active:shadow-primary/20">
              <Users className="mr-3 size-4" /> {t("manage.members")}
            </TabsTrigger>
            {settings.features.standing && <TabsTrigger value="standing" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-primary data-active:text-primary-foreground data-active:shadow-sm data-active:shadow-primary/20">
              <Award className="mr-3 size-4" /> {t("standing.tab")}
            </TabsTrigger>}
            {settings.features.budgets && <TabsTrigger value="budget" className="h-10 flex-none justify-start rounded-xl px-3.5 hover:bg-muted data-active:bg-primary data-active:text-primary-foreground data-active:shadow-sm data-active:shadow-primary/20">
              <Wallet className="mr-3 size-4" /> {t("budget.tab")}
            </TabsTrigger>}
            <TabsTrigger value="danger" className="h-10 flex-none justify-start rounded-xl px-3.5 text-destructive hover:bg-destructive/5 hover:text-destructive data-active:bg-destructive/10 data-active:text-destructive data-active:shadow-none">
              <AlertTriangle className="mr-3 size-4" /> {t("manage.danger")}
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Right Active Panel */}
        <div className="min-w-0 flex-1">
          
          <TabsContent value="general" className="mt-0 outline-hidden space-y-6">
            <h2 className="text-lg font-bold tracking-tight">{t("manage.general")}</h2>
            <div className="max-w-2xl"><ReviewStatus status={project.approvalStatus} rejectionReason={project.rejectionReason} changesNote={project.changesRequested?.note} /></div>
            {hasPendingEdit && (
              <div className="max-w-2xl rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm font-medium">
                {t("manage.pendingBanner")}
              </div>
            )}
            <div className="space-y-4 max-w-2xl">
              <div>
                <label className="mb-2 block text-sm font-semibold">{t("projectForm.name")}</label>
                <Input value={name} onChange={e=>setName(e.target.value)} />
              </div>
              
              <div>
                <label htmlFor="manage-category" className="mb-2 block text-sm font-semibold">{t("eventForm.category")}</label>
                <SearchSelect id="manage-category" value={settings.projectCategories.find(c => c.toLowerCase() === category.toLowerCase()) || category}
                  onChange={setCategory} options={settings.projectCategories} placeholder={t("eventForm.categoryPlaceholder")} />
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold">{t("projectForm.logo")}</label>
                <div className="size-32"><ImageUpload value={logoUrl} onChange={setLogoUrl} aspectRatio="1:1" maxSizeMB={2} /></div>
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold">{t("projectForm.cover")}</label>
                <ImageUpload value={coverImageUrl} onChange={setCoverImageUrl} aspectRatio="16:9" />
                <p className="mt-2 text-xs text-muted-foreground">{t("projectForm.coverHint")}</p>
              </div>
              
              <div>
                <label className="mb-2 block text-sm font-semibold">{t("eventForm.description")}</label>
                <RichTextEditor value={description} onChange={setDescription} label={t("eventForm.description")} />
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold">{t("projectForm.links")}</label>
                <div className="space-y-3 mb-3">
                  {socialLinks.map((link, idx) => (
                    <div key={idx} className="flex gap-2">
                      <Input value={link} onChange={e => handleLinkChange(idx, e.target.value)} placeholder="https://..." className="flex-1" />
                      <Button variant="outline" size="icon" aria-label={t("manage.removeLink")} onClick={() => handleRemoveLink(idx)} className="shrink-0 text-muted-foreground hover:text-destructive"><Trash2 /></Button>
                    </div>
                  ))}
                </div>
                <Button variant="ghost" onClick={handleAddLink} className="-ml-2 text-primary hover:text-primary"><Plus data-icon="inline-start" /> {t("manage.addLink")}</Button>
              </div>

              <Button onClick={saveGeneral}>
                {t("eventForm.save")}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="recruitment" className="mt-0 outline-hidden space-y-6">
            <div className="max-w-2xl space-y-3">
              <h2 className="text-lg font-bold tracking-tight">{t("clubs.joining")}</h2>
              <JoinSettings policy={joinPolicy} questions={joinQuestions} branch={branch}
                onPolicy={setJoinPolicy} onQuestions={setJoinQuestions} onBranch={setBranch} />
            </div>
            <div>
              <Button onClick={saveRecruitment}>{t("manage.saveJoinSettings")}</Button>
            </div>
            <div className="max-w-2xl rounded-2xl border border-border p-5">
              <ClubLookingFor posts={clubPosts} canPost projectId={params.id} />
              <p className="mt-3 text-xs text-muted-foreground">{t("clubPosts.manageHint")}</p>
            </div>
          </TabsContent>

          <TabsContent value="standing" className="mt-0 outline-hidden">
            {activeTab === "standing" && <ClubStandingPanel projectId={params.id} />}
          </TabsContent>

          <TabsContent value="budget" className="mt-0 outline-hidden">
            {activeTab === "budget" && <ClubBudgetPanel projectId={params.id} />}
          </TabsContent>

          <TabsContent value="applications" className="mt-0 outline-hidden space-y-6">
            <div>
              <h2 className="text-lg font-bold tracking-tight">{t("manage.requestsTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("manage.requestsHint")}</p>
            </div>
            <div className="max-w-2xl divide-y divide-border">
              {applications.length === 0 ? <p className="text-sm text-muted-foreground">{t("manage.noRequests")}</p> : applications.map(app => (
                <div key={app.id} className="space-y-3 py-5 first:pt-0">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <PersonAvatar name={usersCache[app.userId]?.fullName || usersCache[app.userId]?.username} src={usersCache[app.userId]?.avatarUrl} size={40} />
                      <div>
                        <p className="font-semibold">{(usersCache[app.userId]?.fullName || usersCache[app.userId]?.username) || app.userId}</p>
                        <p className="text-sm text-muted-foreground">{app.targetRole ? tRich("manage.appliedAs", { role: app.targetRole, b: (chunks: React.ReactNode) => <span className="font-semibold text-primary">{chunks}</span> }) : t("manage.askedToJoin")}</p>
                      </div>
                    </div>
                  </div>
                  {app.pitch && <p className="border-l-[3px] border-primary pl-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{app.pitch}</p>}
                  <div className="flex justify-end gap-2">
                    <Button onClick={() => handleApp(app.id, app.userId, "Rejected")} variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
                      <X data-icon="inline-start" /> {t("manage.decline")}
                    </Button>
                    <Button onClick={() => handleApp(app.id, app.userId, "Accepted")}>
                      <Check data-icon="inline-start" /> {t("manage.accept")}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="roster" className="mt-0 outline-hidden space-y-6">
            <h2 className="text-lg font-bold tracking-tight">{t("manage.members")}</h2>
            {/* Phones: each member is a card (name and role, then the actions), so nothing is cut off */}
            <div className="border border-border rounded-2xl overflow-hidden">
              <table className="w-full text-sm text-left max-md:block">
                <thead className="bg-secondary/60 text-xs font-semibold text-muted-foreground max-md:hidden">
                  <tr>
                    <th className="px-4 py-3">{t("projects.member")}</th>
                    <th className="px-4 py-3">{t("project.role")}</th>
                    <th className="px-4 py-3">{t("manage.roleTitle")}</th>
                    <th className="px-4 py-3 text-right">{t("manage.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border max-md:block">
                  {members.map(m => (
                    <tr key={m.id} className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-3">
                      <td className="flex items-center gap-3 px-4 py-3 font-semibold max-md:min-w-0 max-md:flex-1 max-md:p-0">
                        <PersonAvatar name={usersCache[m.id]?.fullName || usersCache[m.id]?.username} src={usersCache[m.id]?.avatarUrl} size={32} />
                        {(usersCache[m.id]?.fullName || usersCache[m.id]?.username) || m.id}
                      </td>
                      <td className="px-4 py-3 max-md:p-0">
                        {m.role === "Leader" && amPresident && m.id !== user?.uid ? (
                          <FilterSelect label={t("clubs.officerTitle")} value={officerTitleOf(m, members)} onChange={(v) => setOfficerTitle(m.id, v)}
                            className="h-8 w-40 text-xs font-semibold sm:w-40"
                            options={OFFICER_TITLES.filter((x) => x !== "President").map((x) => ({ value: x, label: t(`clubs.titles.${officerTitleKey(x)}`) }))} />
                        ) : (
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${m.role === "Leader" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}>{m.role === "Leader" ? t(`clubs.titles.${officerTitleKey(officerTitleOf(m, members))}`) : t("projects.member")}</span>
                        )}
                      </td>
                      <td className={`px-4 py-3 text-muted-foreground max-md:w-full max-md:p-0 max-md:text-xs ${m.roleTitle ? "" : "max-md:hidden"}`}>{m.roleTitle || "–"}</td>
                      <td className="px-4 py-3 text-right max-md:w-full max-md:p-0 max-md:text-left">
                        {m.id === user?.uid ? (
                          amPresident ? (
                            <span className="text-xs text-muted-foreground">{t("clubs.presidentHint")}</span>
                          ) : members.filter(x => x.role === "Leader").length > 1 ? (
                            <Button onClick={stepDown} variant="outline" size="sm">{t("manage.stepDown")}</Button>
                          ) : (
                            <Button variant="ghost" size="sm" disabled>{t("manage.onlyLeader")}</Button>
                          )
                        ) : m.role === "Leader" ? (
                          amPresident ? (
                            <div className="flex flex-wrap gap-2 md:justify-end">
                              <Button onClick={() => transferLeadership(m.id)} variant="outline" size="sm">{t("clubs.makePresident")}</Button>
                              <Button onClick={() => demoteOfficer(m.id)} variant="ghost" size="sm">{t("clubs.makeMember")}</Button>
                            </div>
                          ) : <span className="text-xs text-muted-foreground">{t("manage.coLeader")}</span>
                        ) : (
                          <div className="flex flex-wrap gap-2 md:justify-end">
                            {amPresident && <Button onClick={() => promoteLeader(m.id)} variant="outline" size="sm">{t("clubs.makeOfficer")}</Button>}
                            {amPresident && <Button onClick={() => transferLeadership(m.id)} variant="outline" size="sm">{t("clubs.makePresident")}</Button>}
                            <Button onClick={() => removeMember(m.id)} variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">{t("manage.remove")}</Button>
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
            {/* Handing over is done from the roster (Make leader); this points there for leaders who want to leave. */}
            {(project.memberCount || 0) > 1 && project.approvalStatus !== "Archived" && (
            <div className="max-w-2xl space-y-3 rounded-2xl border border-border p-5">
              <div>
                <h2 className="text-lg font-bold tracking-tight">{t("project.transfer")}</h2>
                <p className="text-sm text-muted-foreground">{t("manage.transferHint")}</p>
              </div>
              <Button variant="outline" onClick={() => setActiveTab("roster")}>{t("manage.openRoster")}</Button>
            </div>
            )}
            <div className="max-w-2xl space-y-3 rounded-2xl border border-destructive/30 p-5">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-destructive">{t("project.archive")}</h2>
                <p className="text-sm text-muted-foreground">
                  {t("manage.archiveHint")}
                </p>
              </div>
              {project.approvalStatus === "Archived" ? (
                project.archivedBy === "Leader" ? (
                  <Button onClick={restoreProject}>{t("manage.restore")}</Button>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("manage.archivedByAdmin")}</p>
                )
              ) : (
                <Button onClick={archiveProject} variant="outline" className="border-destructive text-destructive hover:bg-destructive hover:text-white">{t("project.archive")}</Button>
              )}
            </div>
            {/* Clubs with other members can't be deleted, so it isn't offered (the server checks the rest) */}
            {(project.memberCount || 0) <= 1 && (
            <div className="max-w-2xl space-y-3 rounded-2xl border border-destructive/30 p-5">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-destructive">{t("manage.deleteHeading")}</h2>
                <p className="text-sm text-muted-foreground">{t("manage.deleteHint")}</p>
              </div>
              <Button onClick={deleteProject} variant="outline" className="border-destructive text-destructive hover:bg-destructive hover:text-white">{t("manage.deleteHeading")}</Button>
            </div>
            )}
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
