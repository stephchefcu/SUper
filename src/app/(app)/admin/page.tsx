"use client";

import Link from "next/link";
import { useState, useEffect, useEffectEvent, useCallback, useRef } from "react";
import { toast } from "sonner";
import { PageHeader, PageMessage } from "@/components/page-header";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Activity, BarChart3, ShieldCheck, Users, MessageSquare, Settings as SettingsIcon, Megaphone, Check, Ban, Search, MessageCircle, AlertCircle, X, Plus, RotateCcw, Archive, Award, Wallet, ChevronRight } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import {
  collection, collectionGroup, query, where, getDocs, doc, orderBy, getDoc, startAfter, limit as dbLimit,
  getCountFromServer, Timestamp, QueryDocumentSnapshot, QuerySnapshot, DocumentData,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useAuth } from "@/components/auth-provider";
import { RichText, toPlainText } from "@/components/rich-text";
import { useRouter } from "next/navigation";
import { LegalMarkdown } from "@/components/legal-document";
import { confirmAction } from "@/components/app-dialogs";
import { StorageImage } from "@/components/storage-image";
import { PersonAvatar } from "@/components/person-avatar";
import { RowsSkeleton } from "@/components/skeletons";
import { EmptyState } from "@/components/empty-state";
import { errorText } from "@/lib/errors";
import dynamic from "next/dynamic";
import { FilterSelect } from "@/components/filter-select";
import { sideMenuItem } from "@/components/side-menu";
import { ScrollRow } from "@/components/ui/scroll-row";


// Each Admin section loads when it is opened (charts, trackers and editors aren't needed up front).
const AdminInsightsView = dynamic(() => import("@/components/admin-insights").then((m) => m.AdminInsightsView), { ssr: false });
const AdminUsageView = dynamic(() => import("@/components/admin-usage").then((m) => m.AdminUsageView), { ssr: false });
const AdminClubTracker = dynamic(() => import("@/components/admin-clubs").then((m) => m.AdminClubTracker), { ssr: false });
const FeaturesEditor = dynamic(() => import("@/components/admin-clubs").then((m) => m.FeaturesEditor), { ssr: false });
const StandingRulesEditor = dynamic(() => import("@/components/admin-clubs").then((m) => m.StandingRulesEditor), { ssr: false });
const AdminFinanceView = dynamic(() => import("@/components/club-budget").then((m) => m.AdminFinanceView), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDoc = { id: string; [key: string]: any };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fields = Record<string, any>;

// Every admin write goes through a SuperAdmin callable (audit-logged server-side).
async function callAdmin<T = unknown>(name: string, payload: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await httpsCallable<Record<string, unknown>, T>(functions, name)(payload);
    return res.data;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (e: any) {
    toast.error(errorText(e, "Action failed."));
    return null;
  }
}

const fmtDate = (v: unknown) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ms = typeof v === "number" ? v : (v as any)?.toMillis?.();
  return ms ? new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "-";
};

// What is waiting for an admin, shown as badges on every section and sub-tab.
type AttentionCounts = {
  projects: number; events: number; reported: number; quarantine: number; feedback: number;
};
const NO_COUNTS: AttentionCounts = { projects: 0, events: 0, reported: 0, quarantine: 0, feedback: 0 };

async function loadAttentionCounts(): Promise<AttentionCounts> {
  // Each count on its own: one failing query must not hide the others.
  const count = (q: Parameters<typeof getCountFromServer>[0]) =>
    getCountFromServer(q).then(s => s.data().count).catch((e) => { console.error(e); return 0; });
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const pendingEdits = (type: string) => count(query(collectionGroup(db, "private"), where("type", "==", type)));
  const [projects, events, reported, quarantine, feedback] = await Promise.all([
    Promise.all([
      count(query(collection(db, "projects"), where("approvalStatus", "==", "Pending"))),
      pendingEdits("projectEdit"),
    ]).then(sum),
    Promise.all([
      count(query(collection(db, "events"), where("approvalStatus", "==", "Pending"))),
      pendingEdits("eventEdit"),
    ]).then(sum),
    Promise.all([
      count(query(collection(db, "posts"), where("isDeleted", "==", false), where("flagCount", ">", 0))),
      count(query(collectionGroup(db, "comments"), where("isDeleted", "==", false), where("flagCount", ">", 0))),
      count(query(collectionGroup(db, "ratings"), where("flagCount", ">", 0))),
    ]).then(sum),
    Promise.all([
      count(query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", true))),
      count(query(collectionGroup(db, "comments"), where("isDeleted", "==", false), where("isQuarantined", "==", true))),
      count(query(collectionGroup(db, "ratings"), where("isQuarantined", "==", true))),
    ]).then(sum),
    count(query(collection(db, "feedback"), where("status", "==", "Open"))),
  ]);
  return { projects, events, reported, quarantine, feedback };
}

function CountBadge({ n, onPrimary = false }: { n: number; onPrimary?: boolean }) {
  if (n <= 0) return null;
  return (
    <span className={`ml-auto min-w-5 rounded-full px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums ${onPrimary ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground"}`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

const TAB_CLASS = (active: boolean) => `shrink-0 lg:w-full ${sideMenuItem(active)}`;

export default function AdminDashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState("approvals");
  const [counts, setCounts] = useState<AttentionCounts>(NO_COUNTS);

  // Hiding the portal is cosmetic: every admin read rule and callable re-checks the claim server-side.
  const isAdmin = user?.role === "SuperAdmin";
  useEffect(() => {
    if (!authLoading && !isAdmin) router.replace("/");
  }, [isAdmin, authLoading, router]);

  const refreshBadges = useCallback(() => loadAttentionCounts().then(setCounts), []);

  useEffect(() => {
    if (isAdmin) refreshBadges();
  }, [isAdmin, refreshBadges]);

  if (authLoading || !isAdmin) return <PageMessage>Checking admin access…</PageMessage>;

  const tabs = [
    { id: "approvals", label: "Approvals", icon: ShieldCheck, badge: counts.projects + counts.events },
    { id: "insights", label: "Insights", icon: BarChart3, badge: 0 },
    { id: "usage", label: "Usage", icon: Activity, badge: 0 },
    { id: "clubs", label: "Clubs", icon: Award, badge: 0 },
    { id: "finance", label: "Finance", icon: Wallet, badge: 0 },
    { id: "users", label: "Users & safety", icon: Users, badge: counts.reported + counts.quarantine },
    { id: "feedback", label: "Feedback", icon: MessageSquare, badge: counts.feedback },
    { id: "settings", label: "Settings", icon: SettingsIcon, badge: 0 },
    { id: "broadcast", label: "Broadcasts", icon: Megaphone, badge: 0 },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Admin" description="Every action here is recorded in the audit log." />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[14rem_1fr]">
        <nav className="flex flex-wrap gap-1 lg:flex-col lg:flex-nowrap" aria-label="Admin sections">
          {tabs.map(t => (
            <button key={t.id} onClick={() => setActiveTab(t.id)} className={TAB_CLASS(activeTab === t.id)} aria-current={activeTab === t.id ? "page" : undefined}>
              <t.icon className="size-4 shrink-0" />
              {t.label}
              <CountBadge n={t.badge} onPrimary={activeTab === t.id} />
            </button>
          ))}
        </nav>

        {/* Content. overflow-clip (not hidden) keeps the rounded corners without becoming a scroll
            container, so the Approvals action bar can stick to the bottom of the window. */}
        <div className="min-h-[70vh] min-w-0 overflow-clip rounded-2xl border border-border bg-card">
          {activeTab === "approvals" && <ApprovalsPanel counts={counts} onChange={refreshBadges} />}
          {activeTab === "insights" && <AdminInsightsView />}
          {activeTab === "usage" && <AdminUsageView />}
          {activeTab === "clubs" && <AdminClubTracker />}
          {activeTab === "finance" && <AdminFinanceView />}
          {activeTab === "users" && <UsersAndModerationView counts={counts} onChange={refreshBadges} />}
          {activeTab === "feedback" && <FeedbackInboxView onChange={refreshBadges} />}
          {activeTab === "settings" && <SystemSettingsView />}
          {activeTab === "broadcast" && <BroadcastCenterView />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------
// Approvals Inbox: two-pane reader, oldest first, 25 per page
// ---------------------------------------------------------
type QueueItem = AnyDoc & { kind: "project" | "event" | "projectEdit" | "eventEdit" };
const isEdit = (i: { kind: string }) => i.kind === "projectEdit" || i.kind === "eventEdit";

// Approvals: new submissions and edits, and student groups asking to become official clubs.
function ApprovalsPanel({ counts, onChange }: { counts: AttentionCounts; onChange: () => void }) {
  const [view, setView] = useState<"submissions" | "official">("submissions");
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border p-3">
        <Segmented value={view} onChange={setView} className="max-w-sm" options={[
          { value: "submissions", label: "Submissions" },
          { value: "official", label: "Official club requests" },
        ]} />
      </div>
      {view === "submissions" ? <ApprovalsView counts={counts} onChange={onChange} /> : <OfficialRequests />}
    </div>
  );
}

function OfficialRequests() {
  const [items, setItems] = useState<AnyDoc[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  useEffect(() => {
    getDocs(query(collection(db, "projects"), where("officialRequest.status", "==", "Pending"), dbLimit(50)))
      .then((snap) => Promise.all(snap.docs.map(async (d) => {
        const pitch = await getDoc(doc(db, "projects", d.id, "private", "pitch")).catch(() => null);
        return { id: d.id, ...d.data(), pitch: pitch?.data()?.pitch || "" } as AnyDoc;
      })))
      .then(setItems)
      .catch((e) => { console.error(e); setItems([]); });
  }, []);
  const decide = async (id: string, approve: boolean) => {
    if (!approve && !notes[id]?.trim()) return toast.error("Please write a reason.");
    if (await callAdmin("adminDecideOfficialClub", { projectId: id, approve, note: notes[id]?.trim() || "" })) {
      toast.success(approve ? "Now an official club." : "Request declined.");
      setItems((list) => (list || []).filter((x) => x.id !== id));
    }
  };
  if (items === null) return <RowsSkeleton count={3} className="p-6" />;
  if (items.length === 0) return <p className="p-8 text-center text-sm text-muted-foreground">No student groups are asking to become official.</p>;
  return (
    <div className="space-y-4 p-6">
      {items.map((c) => (
        <div key={c.id} className="space-y-3 rounded-2xl border border-border p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Link href={`/clubs/${c.id}`} className="font-bold hover:underline">{c.name}</Link>
            <span className="text-xs text-muted-foreground">{c.memberCount || 0} members · {c.category}{c.branch ? ` · ${c.branch}` : ""}</span>
          </div>
          <p className="whitespace-pre-wrap text-sm">{c.pitch || "No pitch."}</p>
          <Input value={notes[c.id] || ""} onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))} placeholder="Note to the club (needed to decline)" aria-label="Note" />
          <div className="flex gap-2">
            <Button size="sm" onClick={() => decide(c.id, true)}>Make official</Button>
            <Button size="sm" variant="ghost" onClick={() => decide(c.id, false)}>Decline</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

function ApprovalsView({ counts, onChange }: { counts: AttentionCounts; onChange: () => void }) {
  const [tab, setTab] = useState<"projects" | "events">("projects");
  const [items, setItems] = useState<QueueItem[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<QueueItem | null>(null);
  // Phones stack the list above the details: bring the details into view when an item is picked.
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected && window.innerWidth < 768) detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selected]);
  const [detail, setDetail] = useState<AnyDoc | null>(null);
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"reject" | "requestChanges" | null>(null);
  const [busy, setBusy] = useState(false);

  // One page of the queue for `tab`: the first page (no cursor) also has the pending edits.
  const fetchPage = useCallback(async (tab: "projects" | "events", cursor: QueryDocumentSnapshot<DocumentData> | null) => {
    const more = !!cursor;
    let q = query(collection(db, tab), where("approvalStatus", "==", "Pending"), orderBy("createdAt", "asc"), dbLimit(25));
    if (cursor) q = query(q, startAfter(cursor));
    const snap = await getDocs(q);
    const kind = ({ projects: "project", events: "event" } as const)[tab];
    const pending: QueueItem[] = snap.docs.map(d => ({ id: d.id, kind, ...d.data() }) as QueueItem);

    // Edits to already-approved projects / events appear in the same queue with an "Edit" badge
    let edits: QueueItem[] = [];
    if (!more) {
      const editKind = tab === "projects" ? "projectEdit" : "eventEdit";
      const editSnap = await getDocs(query(collectionGroup(db, "private"), where("type", "==", editKind), dbLimit(25)));
      const liveDocs = await Promise.all(editSnap.docs.map(d => d.ref.parent.parent ? getDoc(d.ref.parent.parent).catch(() => null) : null));
      edits = editSnap.docs.map((d, i) => ({
        ...d.data(),
        id: d.data().projectId || d.data().eventId,
        kind: editKind,
        liveName: liveDocs[i]?.data()?.name || liveDocs[i]?.data()?.title || "",
      }) as QueueItem);
    }
    return { items: [...edits, ...pending], cursor: snap.docs[snap.docs.length - 1] || null, hasMore: snap.docs.length === 25 };
  }, []);
  const showPage = (more: boolean) => (page: { items: QueueItem[]; cursor: QueryDocumentSnapshot<DocumentData> | null; hasMore: boolean }) => {
    setItems(prev => [...(more ? prev : []), ...page.items]);
    setCursor(page.cursor);
    setHasMore(page.hasMore);
    setLoading(false);
  };
  useEffect(() => {
    let live = true;
    fetchPage(tab, null).then((page) => { if (live) showPage(false)(page); }).catch(console.error);
    return () => { live = false; };
  }, [tab, fetchPage]);
  const switchTab = (next: "projects" | "events") => {
    setTab(next);
    setLoading(true);
    pick(null);
    setCursor(null);
  };
  const loadMore = () => {
    setLoading(true);
    fetchPage(tab, cursor).then(showPage(true)).catch(console.error);
  };

  // Right pane: full details, the private Admin Pitch, or the diff for an edit
  const pick = (item: QueueItem | null) => {
    setSelected(item);
    setDetail(null);
    setMode(null);
    setNote("");
  };
  useEffect(() => {
    if (!selected) return;
    let live = true;
    (async (): Promise<AnyDoc> => {
      if (selected.kind === "project") {
        const pitch = await getDoc(doc(db, "projects", selected.id, "private", "pitch"));
        return { id: selected.id, pitch: pitch.data()?.pitch || "No pitch provided." };
      } else if (isEdit(selected)) {
        const current = await getDoc(doc(db, selected.kind === "projectEdit" ? "projects" : "events", selected.id));
        return { id: selected.id, live: current.data() || {} };
      }
      const project = await getDoc(doc(db, "projects", selected.projectId));
      return { id: selected.id, projectName: project.data()?.name || selected.organizerName };
    })().then((d) => { if (live) setDetail(d); }).catch(console.error);
    return () => { live = false; };
  }, [selected]);

  const decide = async (decision: "approve" | "reject" | "requestChanges") => {
    if (!selected) return;
    if (decision !== "approve" && !note.trim()) return toast.error("Please write a reason.");
    setBusy(true);
    const ok = await callAdmin("adminDecideSubmission", { kind: selected.kind, id: selected.id, decision, note: note.trim() });
    setBusy(false);
    if (!ok) return;
    toast.success(decision === "approve" ? "Approved and published." : decision === "reject" ? "Rejected." : "Changes requested.");
    if (decision === "requestChanges") {
      setItems(prev => prev.map(i => i.id === selected.id && i.kind === selected.kind ? { ...i, changesRequested: { note } } : i));
      setMode(null);
      setNote("");
    } else {
      setItems(prev => prev.filter(i => !(i.id === selected.id && i.kind === selected.kind)));
      pick(null);
    }
    onChange();
  };

  const title = (i: QueueItem) => isEdit(i) ? (i.liveName || i.fields?.name || i.fields?.title || "Untitled") : (i.name || i.title);

  return (
    <div className="flex flex-col md:flex-row h-full min-h-[70vh] md:divide-x divide-border">
      <div className="flex flex-col md:w-80 md:shrink-0">
        <div className="border-b border-border p-3">
          <Segmented value={tab} onChange={switchTab} options={[
            { value: "projects", label: counts.projects ? `Projects (${counts.projects})` : "Projects" },
            { value: "events", label: counts.events ? `Events (${counts.events})` : "Events" },
          ]} />
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2 max-h-[70vh]">
          {loading && items.length === 0 && <RowsSkeleton count={4} className="p-1" />}
          {!loading && items.length === 0 && <EmptyState compact icon={ShieldCheck} title="All caught up" description="New clubs, events and edits that need a review show up here." />}
          {items.map(item => (
            <button
              key={`${item.kind}-${item.id}`}
              onClick={() => pick(item)}
              className={`w-full rounded-xl border p-3.5 text-left transition-colors ${selected?.id === item.id && selected?.kind === item.kind ? "border-primary/40 bg-primary/5" : "border-border bg-card hover:border-foreground/20"}`}
            >
              <div className="flex items-center gap-2 mb-1">
                <Badge variant="outline" className="text-xs font-bold">{isEdit(item) ? "Edit" : "New"}</Badge>
                {(item.changesRequested || item.updatedAt) && !isEdit(item) && (
                  <Badge variant="outline" className="text-xs font-bold text-primary border-primary/30">Updated</Badge>
                )}
              </div>
              <p className="font-bold truncate">{title(item)}</p>
              <p className="text-xs text-muted-foreground font-medium mt-1">{fmtDate(item.createdAt || item.submittedAt)}</p>
            </button>
          ))}
          {hasMore && <Button variant="ghost" onClick={loadMore} className="w-full">Load more</Button>}
        </div>
      </div>

      {/* min-w-0: a long link in the content must wrap, not widen the pane past the card
          (which pushed Approve off screen). */}
      <div ref={detailRef} className="flex min-w-0 flex-1 scroll-mt-20 flex-col">
        {!selected ? (
          <div className="hidden flex-1 flex-col items-center justify-center p-8 text-center md:flex">
            <ShieldCheck className="w-16 h-16 text-muted-foreground/20 mb-4" />
            <h3 className="text-lg font-semibold">Select an item from the queue</h3>
            <p className="text-sm text-muted-foreground">Read the admin pitch carefully before approving.</p>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-6 p-5 md:p-8">
              <div>
                <Badge className="mb-2">{{ project: "New project", event: "New event", projectEdit: "Project edit", eventEdit: "Event edit" }[selected.kind]}</Badge>
                <h2 className="font-brand text-2xl font-bold tracking-tight">{title(selected)}</h2>
                {selected.changesRequested?.note && (
                  <p className="mt-2 text-sm font-bold text-primary">Changes requested: {selected.changesRequested.note}</p>
                )}
              </div>

              {selected.kind === "project" && (
                <>
                  <div className="border-l-[3px] border-primary pl-4">
                    <h3 className="mb-2 text-sm font-semibold text-muted-foreground">Admin pitch (private)</h3>
                    <p className="font-medium whitespace-pre-wrap">{detail?.pitch || "Loading…"}</p>
                  </div>
                  {selected.logoUrl && <ImageRow label="Logo" src={selected.logoUrl} square />}
                  {selected.coverImageUrl && <ImageRow label="Cover image" src={selected.coverImageUrl} />}
                  <DetailRow label="Category" value={selected.category} />
                  <DetailRow label="Description" value={selected.description} html />
                  <DetailRow label="Social links" value={(selected.socialLinks || []).join("\n")} />
                </>
              )}

              {selected.kind === "event" && (
                <>
                  {selected.coverImageUrl && <ImageRow label="Cover image" src={selected.coverImageUrl} />}
                  <DetailRow label="Host project" value={detail?.projectName} />
                  <DetailRow label="When" value={`${fmtDate(selected.startDateTime)} to ${fmtDate(selected.endDateTime)}`} />
                  <DetailRow label="Where" value={[selected.locationType === "Virtual" ? "Online" : "In person", selected.location, selected.city, selected.country].filter(Boolean).join(" · ")} />
                  <DetailRow label="Capacity" value={selected.capacity ? String(selected.capacity) : "Unlimited"} />
                  <DetailRow label="Category / tags" value={[selected.category, ...(selected.tags || [])].filter(Boolean).join(", ")} />
                  <DetailRow label="Description" value={selected.description} html />
                </>
              )}

              {isEdit(selected) && detail?.live && <EditDiff fields={selected.fields || {}} live={detail.live} />}
            </div>

            {/* Always in view on larger screens while the reviewer scrolls through a long submission */}
            <div className="z-10 space-y-3 border-t border-border bg-card p-4 md:sticky md:bottom-0">

              {mode && (
                <Textarea
                  autoFocus
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  maxLength={2000}
                  placeholder={mode === "reject" ? "Reason for rejection (sent to the student)…" : "Required fixes (sent to the student)…"}
                  className="p-4 min-h-[90px]"
                />
              )}
              <div className="flex flex-wrap gap-3">
                {mode ? (
                  <>
                    <Button onClick={() => { setMode(null); setNote(""); }} variant="ghost">Cancel</Button>
                    <Button onClick={() => decide(mode)} disabled={busy || !note.trim()} className="flex-1">
                      {mode === "reject" ? "Confirm rejection" : "Send request"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button onClick={() => setMode("reject")} disabled={busy} variant="outline" className="flex-1 border-destructive text-destructive hover:bg-destructive/10">
                      <Ban className="w-4 h-4 mr-2" /> Reject
                    </Button>
                    {!isEdit(selected) && (
                      <Button onClick={() => setMode("requestChanges")} disabled={busy} variant="outline" className="flex-1">
                        <AlertCircle className="w-4 h-4 mr-2" /> Request changes
                      </Button>
                    )}
                    <Button onClick={() => decide("approve")} disabled={busy} className="flex-1">
                      <Check className="w-4 h-4 mr-2" /> Approve
                    </Button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Field names as people read them, in the order a reviewer expects.
const FIELD_LABELS: Record<string, string> = {
  name: "Name", title: "Title", category: "Category", tags: "Tags", description: "Description",
  logoUrl: "Logo", coverImageUrl: "Cover image", socialLinks: "Social links",
  locationType: "Location type", location: "Location", country: "Country", city: "City", startDateTime: "Starts", endDateTime: "Ends", capacity: "Capacity",
};
const isImageField = (k: string) => k === "logoUrl" || k === "coverImageUrl";
const isTimestamp = (v: unknown): v is { toDate: () => Date } => !!v && typeof (v as { toDate?: unknown }).toDate === "function";

// Comparable form of a value: descriptions by their text (the editor re-wraps unchanged text in tags).
function comparable(k: string, v: unknown) {
  if (k === "description") return toPlainText(String(v || "")).replace(/\s+/g, " ").trim();
  if (isTimestamp(v)) return v.toDate().getTime();
  return JSON.stringify(v ?? "");
}

function FieldValue({ k, v }: { k: string; v: unknown }) {
  if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) {
    return <p className="text-sm text-muted-foreground italic">Empty</p>;
  }
  if (isImageField(k)) {
    return (
      <div className={`relative overflow-hidden rounded-xl border border-border bg-secondary ${k === "logoUrl" ? "size-24" : "aspect-video w-full max-w-sm"}`}>
        <StorageImage src={String(v)} alt="" sizes="384px" />
      </div>
    );
  }
  if (k === "description") return <RichText html={String(v)} className="text-sm" />;
  if (isTimestamp(v)) return <p className="text-sm">{fmtDate(v)}</p>;
  if (k === "locationType") return <p className="text-sm">{v === "Virtual" ? "Online" : "In person"}</p>;
  if (Array.isArray(v)) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {v.map((x) => <span key={String(x)} className="max-w-full truncate rounded-full bg-secondary px-2.5 py-1 text-xs">{String(x)}</span>)}
      </div>
    );
  }
  return <p className="text-sm break-words whitespace-pre-wrap">{String(v)}</p>;
}

function EditDiff({ fields, live }: { fields: AnyDoc; live: AnyDoc }) {
  const order = Object.keys(FIELD_LABELS);
  const changed = Object.keys(fields)
    .filter((k) => comparable(k, fields[k]) !== comparable(k, live[k]))
    .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const unchanged = Object.keys(fields).length - changed.length;
  if (changed.length === 0) return <p className="text-sm text-muted-foreground">This edit doesn&apos;t change anything visible.</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {changed.length} {changed.length === 1 ? "change" : "changes"} waiting for review
        {unchanged > 0 ? ` · ${unchanged} unchanged ${unchanged === 1 ? "field" : "fields"} hidden` : ""}. The live version stays as it is until you approve.
      </p>
      {changed.map((k) => (
        <section key={k} className="overflow-hidden rounded-2xl border border-border">
          <h3 className="border-b border-border bg-secondary/50 px-4 py-2.5 text-sm font-semibold">{FIELD_LABELS[k] || k}</h3>
          <div className="grid gap-px bg-border sm:grid-cols-2">
            <div className="min-w-0 space-y-2 bg-card p-4">
              <p className="text-xs font-semibold text-muted-foreground">Before</p>
              <FieldValue k={k} v={live[k]} />
            </div>
            {/* Solid tint: a see-through one would show the grey divider colour underneath. */}
            <div className="min-w-0 space-y-2 bg-[color-mix(in_oklab,var(--primary)_5%,var(--card))] p-4">
              <p className="text-xs font-semibold text-primary">After</p>
              <FieldValue k={k} v={fields[k]} />
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

function ImageRow({ label, src, square = false }: { label: string; src: string; square?: boolean }) {
  return (
    <div>
      <h3 className="mb-2 font-bold">{label}</h3>
      <div className={`relative overflow-hidden rounded-xl border border-border bg-secondary ${square ? "size-24" : "aspect-video w-full max-w-sm"}`}>
        <StorageImage src={src} alt="" sizes="384px" />
      </div>
    </div>
  );
}

function DetailRow({ label, value, html }: { label: string; value?: string; html?: boolean }) {
  if (!value) return null;
  return (
    <div>
      <h3 className="font-bold mb-1">{label}</h3>
      {html
        // Descriptions come from the rich-text editor; RichText sanitizes them before rendering
        ? <RichText html={value} className="text-muted-foreground" />
        : <p className="text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</p>}
    </div>
  );
}

function UserStatusBadge({ user }: { user: AnyDoc }) {
  return user.isSuspended
    ? <Badge variant="outline" className="bg-destructive/10 text-destructive border-0 font-bold">Suspended</Badge>
    : user.isDeleted ? <Badge variant="outline" className="font-bold">Deleted</Badge>
    : <Badge variant="outline" className="bg-success/10 text-success border-0 font-bold">Active</Badge>;
}

// ---------------------------------------------------------
// User Directory & Moderation
// ---------------------------------------------------------
function UsersAndModerationView({ counts, onChange }: { counts: AttentionCounts; onChange: () => void }) {
  // Open on whatever needs attention first: held content, then reports.
  const [sub, setSub] = useState<"users" | "reported" | "quarantine">(() =>
    counts.quarantine ? "quarantine" : counts.reported ? "reported" : "users");
  const subs = [
    { id: "users", label: "User directory", n: 0 },
    { id: "reported", label: "Reported content", n: counts.reported },
    { id: "quarantine", label: "Quarantine queue", n: counts.quarantine },
  ] as const;
  return (
    <div className="flex flex-col h-full">
      <ScrollRow className="flex gap-2 overflow-x-auto border-b border-border p-3 no-scrollbar">
        {subs.map(s => (
          <button key={s.id} type="button" onClick={() => setSub(s.id)} aria-pressed={sub === s.id}
            className={`flex shrink-0 h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors ${sub === s.id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"}`}>
            {s.label}
            <CountBadge n={s.n} onPrimary={sub === s.id} />
          </button>
        ))}
      </ScrollRow>
      {sub === "users" && <UserDirectory />}
      {sub === "reported" && <ContentQueue mode="reported" onChange={onChange} />}
      {sub === "quarantine" && <ContentQueue mode="quarantine" onChange={onChange} />}
    </div>
  );
}

function UserDirectory() {
  const [users, setUsers] = useState<AnyDoc[]>([]);
  const [privateData, setPrivateData] = useState<Record<string, Fields>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [searchMode, setSearchMode] = useState<"name" | "email">("name");
  const [pageStack, setPageStack] = useState<(QueryDocumentSnapshot<DocumentData> | null)[]>([null]);
  const [lastVisible, setLastVisible] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasNext, setHasNext] = useState(false);
  const [selected, setSelected] = useState<AnyDoc | null>(null);

  const loadPrivate = async (list: AnyDoc[]) => {
    // Email and role live on the admin-only /private/account doc, never on the public profile
    const entries = await Promise.all(list.map(async u => {
      const snap = await getDoc(doc(db, `users/${u.id}/private/account`));
      return [u.id, snap.data() || {}] as const;
    }));
    setPrivateData(Object.fromEntries(entries));
  };

  const fetchPage = async (startDoc: QueryDocumentSnapshot<DocumentData> | null) => {
    let q = query(collection(db, "users"), orderBy("createdAt", "desc"), dbLimit(51));
    if (startDoc) q = query(collection(db, "users"), orderBy("createdAt", "desc"), startAfter(startDoc), dbLimit(51));
    return getDocs(q);
  };
  const showPage = async (snap: QuerySnapshot<DocumentData>) => {
    const docs = snap.docs.slice(0, 50);
    const list = docs.map(d => ({ id: d.id, ...d.data() }));
    setUsers(list);
    setLastVisible(docs[docs.length - 1] || null);
    setHasNext(snap.docs.length > 50);
    await loadPrivate(list);
    setLoading(false);
  };
  const loadPage = (startDoc: QueryDocumentSnapshot<DocumentData> | null) => {
    setLoading(true);
    return fetchPage(startDoc).then(showPage).catch((e) => { console.error(e); setLoading(false); });
  };

  // The first page, once (the list starts out loading).
  const showFirst = useEffectEvent(showPage);
  useEffect(() => {
    fetchPage(null).then((snap) => showFirst(snap)).catch(console.error);
  }, []);

  const runSearch = async () => {
    const term = search.trim();
    if (!term) {
      setPageStack([null]);
      return loadPage(null);
    }
    setLoading(true);
    let list: AnyDoc[] = [];
    if (searchMode === "email") {
      const snap = await getDocs(query(collectionGroup(db, "private"), where("email", "==", term.toLowerCase()), dbLimit(10)));
      const snap2 = term.toLowerCase() === term ? { docs: [] } : await getDocs(query(collectionGroup(db, "private"), where("email", "==", term), dbLimit(10)));
      const ids = Array.from(new Set([...snap.docs, ...snap2.docs].map(d => d.ref.parent.parent?.id).filter(Boolean))) as string[];
      const profiles = await Promise.all(ids.map(id => getDoc(doc(db, "users", id))));
      list = profiles.filter(p => p.exists()).map(p => ({ id: p.id, ...p.data() }));
    } else {
      const snap = await getDocs(query(collection(db, "users"), where("fullName", ">=", term), where("fullName", "<=", term + ""), dbLimit(50)));
      list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    }
    setUsers(list);
    setHasNext(false);
    await loadPrivate(list);
    setLoading(false);
  };

  const next = () => {
    if (!hasNext || !lastVisible) return;
    setPageStack(prev => [...prev, lastVisible]);
    loadPage(lastVisible);
  };
  const prev = () => {
    if (pageStack.length <= 1) return;
    const stack = pageStack.slice(0, -1);
    setPageStack(stack);
    loadPage(stack[stack.length - 1]);
  };

  const afterChange = (uid: string, patch: Fields, privatePatch: Fields = {}) => {
    setUsers(list => list.map(u => u.id === uid ? { ...u, ...patch } : u));
    setPrivateData(p => ({ ...p, [uid]: { ...(p[uid] || {}), ...privatePatch } }));
    setSelected(null);
  };

  return (
    <div className="flex flex-col p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[16rem]">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => e.key === "Enter" && runSearch()}
            placeholder={searchMode === "name" ? "Search by full name (starts with)…" : "Search by exact email…"}
            className="pl-12"
          />
        </div>
        <Segmented value={searchMode} onChange={setSearchMode} className="shrink-0" options={[{ value: "name", label: "Name" }, { value: "email", label: "Email" }]} />
        <Button onClick={runSearch}>Search</Button>
      </div>

      {/* Phones: one card per user (name, email, role and status all in view); the table from md up */}
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border md:hidden">
        {loading && <li className="p-4"><RowsSkeleton count={4} /></li>}
        {!loading && users.length === 0 && <li className="p-8 text-center text-muted-foreground">No users found.</li>}
        {!loading && users.map(u => (
          <li key={u.id}>
            <button type="button" onClick={() => setSelected(u)} aria-label={`Manage ${u.fullName || u.username || "user"}`}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition-colors hover:bg-secondary/20 focus-visible:bg-secondary/40 focus-visible:outline-none">
              <PersonAvatar name={u.fullName || u.displayName || u.username} src={u.avatarUrl || u.photoURL} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{u.fullName || u.displayName || (u.username ? `@${u.username}` : "No name yet")}</span>
                <span className="block truncate text-xs text-muted-foreground">{privateData[u.id]?.email || `@${u.username || u.id.slice(0, 8)}`}</span>
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge variant="outline" className="font-bold text-xs">{privateData[u.id]?.role || "Student"}</Badge>
                  <UserStatusBadge user={u} />
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-2xl border border-border md:block">
        <table className="w-full text-left whitespace-nowrap text-sm">
          <thead className="bg-secondary/50">
            <tr>
              {/* Created is the least needed: it shows only on wide screens, so Status stays in view. */}
              {["User", "Email", "Role", "Status", "Created"].map(h => (
                <th key={h} className={`px-4 py-3 text-xs font-semibold text-muted-foreground ${h === "Created" ? "hidden 2xl:table-cell" : ""}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading && <tr><td colSpan={5} className="p-4"><RowsSkeleton count={4} /></td></tr>}
            {!loading && users.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No users found.</td></tr>}
            {!loading && users.map(u => (
              <tr key={u.id} onClick={() => setSelected(u)} tabIndex={0} aria-label={`Manage ${u.fullName || u.username || "user"}`}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(u); } }}
                className="cursor-pointer outline-none hover:bg-secondary/20 focus-visible:bg-secondary/40">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <PersonAvatar name={u.fullName || u.displayName || u.username} src={u.avatarUrl || u.photoURL} size={36} />
                    <div>
                      <p className="font-semibold">{u.fullName || u.displayName || (u.username ? `@${u.username}` : "No name yet")}</p>
                      <p className="text-xs text-muted-foreground">@{u.username || u.id.slice(0, 8)}</p>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{privateData[u.id]?.email || "-"}</td>
                <td className="px-4 py-3"><Badge variant="outline" className="font-bold text-xs">{privateData[u.id]?.role || "Student"}</Badge></td>
                <td className="px-4 py-3"><UserStatusBadge user={u} /></td>
                <td className="hidden px-4 py-3 text-muted-foreground 2xl:table-cell">{fmtDate(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!search.trim() && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground font-medium">Page {pageStack.length}</span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={pageStack.length <= 1} onClick={prev}>Prev</Button>
            <Button variant="outline" disabled={!hasNext} onClick={next}>Next</Button>
          </div>
        </div>
      )}

      {selected && (
        <UserActionsModal
          user={selected}
          role={privateData[selected.id]?.role || "Student"}
          onClose={() => setSelected(null)}
          onChanged={afterChange}
        />
      )}
    </div>
  );
}

function UserActionsModal({ user, role, onClose, onChanged }: {
  user: AnyDoc; role: string; onClose: () => void; onChanged: (uid: string, patch: Fields, privatePatch?: Fields) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const suspend = async () => {
    if (!reason.trim()) return toast.error("A reason is required.");
    if (!await confirmAction({
      title: `Suspend ${user.fullName || "this user"}?`,
      description: "They are signed out, can't post or join anything, and are hidden from others until you unsuspend them. Nothing of theirs is deleted. Their upcoming event registrations are cancelled so the seats go to the waitlist.",
      confirmLabel: "Suspend", destructive: true,
    })) return;
    setBusy(true);
    const res = await callAdmin<{ cancelledRegistrations: number; soleLedProjects: { id: string; name: string }[] }>("suspendUser", { uid: user.id, reason: reason.trim() });
    setBusy(false);
    if (!res) return;
    const regs = res.cancelledRegistrations === 1 ? "1 registration" : `${res.cancelledRegistrations} registrations`;
    if (res.soleLedProjects.length) {
      // Those projects keep running for their members, with no active Leader until the suspension ends.
      toast.warning(`Suspended. ${regs} cancelled. They were the only Leader of ${res.soleLedProjects.map(p => p.name).join(", ")}, which keeps running without a Leader for now.`, { duration: 12000 });
    } else {
      toast.success(`Suspended. ${regs} cancelled.`);
    }
    onChanged(user.id, { isSuspended: true });
  };
  const unsuspend = async () => {
    setBusy(true);
    const res = await callAdmin("unsuspendUser", { uid: user.id });
    setBusy(false);
    if (res) { toast.success("Account restored."); onChanged(user.id, { isSuspended: false }); }
  };
  const setRole = async (newRole: "Student" | "SuperAdmin") => {
    if (!await confirmAction({ confirmLabel: newRole === "SuperAdmin" ? "Make SuperAdmin" : "Remove access", destructive: newRole !== "SuperAdmin", title: newRole === "SuperAdmin" ? "Give this user full admin access?" : "Remove SuperAdmin access?" })) return;
    setBusy(true);
    const res = await callAdmin("setUserRole", { uid: user.id, role: newRole });
    setBusy(false);
    if (res) { toast.success("Role updated."); onChanged(user.id, {}, { role: newRole }); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-4 overflow-y-auto overscroll-contain rounded-2xl bg-card p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-brand text-xl font-bold tracking-tight">{user.fullName || user.displayName || (user.username ? `@${user.username}` : "No name yet")}</h3>
            <p className="text-sm text-muted-foreground">@{user.username || user.id}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="touch-target relative rounded-lg p-1 text-muted-foreground hover:bg-muted"><X className="w-4 h-4" /></button>
        </div>

        {user.isSuspended ? (
          <Button onClick={unsuspend} disabled={busy} className="w-full">
            <RotateCcw className="w-4 h-4 mr-2" /> Unsuspend Account
          </Button>
        ) : role !== "SuperAdmin" && (
          <div className="space-y-2">
            <Textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="Reason category (shown to the user on the suspended screen)…" />
            <Button onClick={suspend} disabled={busy || !reason.trim()} className="w-full bg-destructive text-white hover:bg-destructive/90">
              <Ban className="w-4 h-4 mr-2" /> Suspend Account
            </Button>
          </div>
        )}

        {/* Grade or role on the profile: Staff and Mentor can only be set here. */}
        <div className="space-y-1.5 border-t border-border pt-3">
          <p className="text-sm font-semibold">Grade or role</p>
          <FilterSelect label="Grade or role" value={user.grade || ""} className="sm:w-full"
            onChange={async (grade) => {
              if (busy) return;
              setBusy(true);
              const res = await callAdmin("adminSetGrade", { uid: user.id, grade });
              setBusy(false);
              if (res) { toast.success("Saved."); onChanged(user.id, { grade: grade || null }); }
            }}
            options={[["", "Not set"], ["9", "Grade 9"], ["10", "Grade 10"], ["11", "Grade 11"], ["gap", "Gap year"], ["alumni", "Alumni"], ["staff", "Staff"], ["mentor", "Mentor"]].map(([value, label]) => ({ value, label }))} />
          <p className="text-xs text-muted-foreground">Staff and Mentor can only be set here; students choose the rest themselves.</p>
        </div>

        <div className="pt-2 border-t border-border">
          {role === "SuperAdmin" ? (
            <Button onClick={() => setRole("Student")} disabled={busy} variant="outline" className="w-full">Remove SuperAdmin</Button>
          ) : (
            <Button onClick={() => setRole("SuperAdmin")} disabled={busy || user.isSuspended} variant="outline" className="w-full">Make SuperAdmin</Button>
          )}
        </div>
      </div>
    </div>
  );
}

// Reported content (flagCount > 0) and the automated Quarantine Queue, for posts AND comments
function ContentQueue({ mode, onChange }: { mode: "reported" | "quarantine"; onChange: () => void }) {
  const [items, setItems] = useState<AnyDoc[]>([]);
  const [loading, setLoading] = useState(true);

  // (Each mode is its own instance, so the list starts out loading.)
  useEffect(() => {
    (async () => {
      // Deleted content keeps its flags and hold for the record; filtering it in the query (not after)
      // keeps it from using up the 50 slots and hiding newer items.
      const postQ = mode === "reported"
        ? query(collection(db, "posts"), where("isDeleted", "==", false), where("flagCount", ">", 0), orderBy("flagCount", "desc"), dbLimit(50))
        : query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", true), dbLimit(50));
      const commentQ = mode === "reported"
        ? query(collectionGroup(db, "comments"), where("isDeleted", "==", false), where("flagCount", ">", 0), orderBy("flagCount", "desc"), dbLimit(50))
        : query(collectionGroup(db, "comments"), where("isDeleted", "==", false), where("isQuarantined", "==", true), dbLimit(50));
      const ratingQ = mode === "reported"
        ? query(collectionGroup(db, "ratings"), where("flagCount", ">", 0), orderBy("flagCount", "desc"), dbLimit(50))
        : query(collectionGroup(db, "ratings"), where("isQuarantined", "==", true), dbLimit(50));
      const [posts, comments, ratings] = await Promise.all([getDocs(postQ), getDocs(commentQ), getDocs(ratingQ)]);
      setItems([
        ...posts.docs.map(d => ({ id: d.id, _kind: "post", postId: d.id, ...d.data() }) as AnyDoc),
        ...comments.docs.map(d => ({ id: d.id, _kind: "comment", postId: d.ref.parent.parent?.id, ...d.data() }) as AnyDoc),
        // Event rating comments: anonymous to organizers, but admins see who wrote them.
        ...ratings.docs.map(d => ({ ...d.data(), id: d.id, _kind: "rating", eventId: d.ref.parent.parent?.id, content: `${d.data().score}/5 · ${d.data().comment || ""}` }) as AnyDoc),
      ].filter(i => !i.isDeleted));
      setLoading(false);
    })().catch(e => { console.error(e); setLoading(false); });
  }, [mode]);

  const act = async (item: AnyDoc, action: "delete" | "dismissReports" | "approveQuarantine") => {
    if (action === "delete" && !await confirmAction({ title: "Delete this content?", description: "It is hidden everywhere. The record is kept for the audit log.", confirmLabel: "Delete", destructive: true })) return;
    const ok = item._kind === "rating"
      ? await callAdmin("adminModerateRating", {
        eventId: item.eventId, ratingId: item.id,
        action: action === "approveQuarantine" ? "approve" : action === "dismissReports" ? "dismiss" : "delete",
      })
      : await callAdmin("adminModerateContent", {
        postId: item.postId, commentId: item._kind === "comment" ? item.id : null, action,
      });
    if (ok) {
      setItems(prev => prev.filter(i => !(i.id === item.id && i._kind === item._kind)));
      toast.success("Done.");
      onChange();
    }
  };

  return (
    <div className="p-6 space-y-4">
      <p className="text-sm font-medium text-muted-foreground">
        {mode === "reported"
          ? "Posts, comments and event rating comments that were reported. Repeat offenders can be suspended from the user directory."
          : "Posts, comments and event rating comments held by the automated safety pipeline. Only their author sees them until you decide."}
      </p>
      {loading ? <RowsSkeleton count={3} />
        : items.length === 0 ? <p className="py-8 text-center text-muted-foreground">Nothing to review.</p>
        : items.map(item => (
          <div key={`${item._kind}-${item.id}`} className="border border-border p-4 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="font-bold capitalize">{item._kind}</Badge>
              <span className="font-bold text-sm">{item.authorName || item.authorId}</span>
              {mode === "reported" && <Badge className="bg-destructive/10 text-destructive border-0">{item.flagCount} reports</Badge>}
              {mode === "quarantine" && item.quarantineReason && <Badge variant="outline">{item.quarantineReason}</Badge>}
              <span className="ml-auto text-xs text-muted-foreground">{fmtDate(item.createdAt)}</span>
            </div>
            {item.title && <p className="font-bold">{item.title}</p>}
            <p className="bg-secondary/30 p-3 rounded-xl text-sm font-medium whitespace-pre-wrap">{item.content}</p>
            {mode === "quarantine" && item.moderationScores && (
              <p className="text-xs font-mono text-muted-foreground">
                {Object.entries(item.moderationScores as Record<string, number>).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(" · ")}
              </p>
            )}
            <div className="flex gap-2">
              {mode === "reported"
                ? <Button size="sm" variant="outline" onClick={() => act(item, "dismissReports")}>Dismiss reports</Button>
                : <Button size="sm" variant="outline" onClick={() => act(item, "approveQuarantine")}><Check className="w-4 h-4 mr-1" /> Approve</Button>}
              <Button size="sm" onClick={() => act(item, "delete")} className="bg-destructive text-white hover:bg-destructive/90">Delete</Button>
            </div>
          </div>
        ))}
    </div>
  );
}

function FeedbackInboxView({ onChange }: { onChange: () => void }) {
  const [tickets, setTickets] = useState<AnyDoc[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<"Open" | "Resolved">("Open");
  const [selected, setSelected] = useState<AnyDoc | null>(null);
  // Phones stack the list above the details: bring the details into view when an item is picked.
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected && window.innerWidth < 768) detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selected]);
  const [reply, setReply] = useState("");

  useEffect(() => {
    let live = true;
    getDocs(query(collection(db, "feedback"), where("status", "==", filter), orderBy("createdAt", "desc"), dbLimit(50)))
      .then(async (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as AnyDoc);
        if (live) setTickets(list);
        const ids = Array.from(new Set(list.map(t => t.userId).filter(Boolean))) as string[];
        const profiles = await Promise.all(ids.map(id => getDoc(doc(db, "users", id))));
        if (live) setNames(Object.fromEntries(profiles.map(p => [p.id, p.data()?.fullName || p.data()?.username || p.id])));
      })
      .catch(console.error);
    return () => { live = false; };
  }, [filter]);
  const switchFilter = (next: "Open" | "Resolved") => { setFilter(next); setSelected(null); };

  const handle = async (action: "reply" | "resolve" | "reopen") => {
    if (!selected) return;
    if (action === "reply" && !reply.trim()) return;
    const ok = await callAdmin("adminHandleFeedback", { feedbackId: selected.id, action, message: reply.trim() });
    if (!ok) return;
    if (action === "reply") {
      toast.success("Reply sent to the student's notifications.");
      setSelected(s => s ? { ...s, replies: [...(s.replies || []), { message: reply.trim(), at: Timestamp.now() }] } : s);
      setReply("");
    } else {
      toast.success(action === "resolve" ? "Marked as resolved." : "Reopened.");
      setTickets(prev => prev.filter(t => t.id !== selected.id));
      setSelected(null);
      onChange();
    }
  };

  return (
    <div className="flex flex-col md:flex-row min-h-[70vh] md:divide-x divide-border">
      <div className="flex flex-col md:w-80 md:shrink-0">
        <div className="border-b border-border p-3">
          <Segmented value={filter} onChange={switchFilter} options={[{ value: "Open", label: "Open" }, { value: "Resolved", label: "Resolved" }]} />
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2 max-h-[70vh]">
          {tickets.length === 0 && (filter === "Open"
            ? <EmptyState compact icon={MessageSquare} title="No open feedback" description="Feedback students send from the app shows up here." />
            : <EmptyState compact icon={MessageSquare} title="Nothing resolved yet" description="Feedback you mark resolved moves here." />)}
          {tickets.map(t => (
            <button key={t.id} onClick={() => setSelected(t)} className={`w-full rounded-xl border p-3.5 text-left transition-colors ${selected?.id === t.id ? "border-primary/40 bg-primary/5" : "border-border bg-card hover:border-foreground/20"}`}>
              <div className="flex justify-between items-start mb-1">
                <Badge variant="outline" className="text-xs font-bold">{t.category || "General"}</Badge>
                <span className="text-xs text-muted-foreground">{fmtDate(t.createdAt)}</span>
              </div>
              <p className="font-bold text-sm truncate">{t.details}</p>
            </button>
          ))}
        </div>
      </div>

      {/* min-w-0: a long link in the content must wrap, not widen the pane past the card
          (which pushed Approve off screen). */}
      <div ref={detailRef} className="flex min-w-0 flex-1 scroll-mt-20 flex-col">
        {!selected ? (
          <div className="hidden flex-1 flex-col items-center justify-center p-8 text-center md:flex">
            <MessageSquare className="w-16 h-16 text-muted-foreground/20 mb-4" />
            <h3 className="text-lg font-semibold">Select a ticket to review</h3>
          </div>
        ) : (
          <>
            <div className="p-8 space-y-4 flex-1 overflow-y-auto">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-muted-foreground">
                <Badge variant="secondary">{selected.category}</Badge>
                <span>From: {names[selected.userId] || selected.userId}</span>
                <span>· {fmtDate(selected.createdAt)}</span>
              </div>
              <div className="border-l-[3px] border-primary pl-4">
                <p className="font-medium leading-relaxed whitespace-pre-wrap">{selected.details}</p>
              </div>
              {selected.userAgent && (
                <p className="text-xs font-mono text-muted-foreground">Browser: {selected.userAgent}</p>
              )}
              {(selected.replies || []).map((r: AnyDoc, i: number) => (
                <div key={i} className="ml-8 bg-primary/5 border border-primary/20 p-4 rounded-2xl text-sm">
                  <p className="text-xs font-bold text-primary mb-1">Admin reply · {fmtDate(r.at)}</p>
                  <p className="whitespace-pre-wrap">{r.message}</p>
                </div>
              ))}
            </div>
            <div className="p-6 border-t border-border space-y-3">
              {selected.status !== "Resolved" && (
                <Textarea value={reply} onChange={e => setReply(e.target.value)} maxLength={1000} placeholder="Reply (sent to the student's notifications)…" />
              )}
              <div className="flex justify-end gap-3">
                {selected.status === "Resolved" ? (
                  <Button onClick={() => handle("reopen")} variant="outline">Reopen</Button>
                ) : (
                  <>
                    <Button onClick={() => handle("resolve")} variant="outline">Mark as Resolved</Button>
                    <Button onClick={() => handle("reply")} disabled={!reply.trim()}>
                      <MessageCircle className="w-4 h-4 mr-2" /> Reply
                    </Button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------
// System Settings: taxonomy (Active / Retired), AI model, Blocklist, Legal
// ---------------------------------------------------------
const TAXONOMY_TABS = [
  { id: "projectCategories", label: "Project categories" },
  { id: "eventTags", label: "Event tags" },
  { id: "majors", label: "Intended majors" },
  { id: "skills", label: "Skills" },
  { id: "universities", label: "Dream universities" },
  { id: "branches", label: "Branches" },
];

function SystemSettingsView() {
  const [tab, setTab] = useState("projectCategories");
  const tabs = [...TAXONOMY_TABS, { id: "features", label: "Features" }, { id: "standing", label: "Club standing" }, { id: "ai", label: "AI model" }, { id: "moderation", label: "Blocklist" }, { id: "legal", label: "Legal" }];
  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-lg font-bold tracking-tight">System settings</h2>
        <p className="text-sm text-muted-foreground">Change the app&apos;s lists and safety settings without a release.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {tabs.map(t => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-pressed={tab === t.id}
            className={`h-9 rounded-full border px-3.5 text-sm font-semibold transition-colors ${tab === t.id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {TAXONOMY_TABS.some(t => t.id === tab) && <TaxonomyEditor list={tab} />}
      {tab === "features" && <FeaturesEditor callAdmin={callAdmin} />}
      {tab === "standing" && <StandingRulesEditor callAdmin={callAdmin} />}
      {tab === "ai" && <AiModelsEditor />}
      {tab === "moderation" && <BlocklistEditor />}
      {tab === "legal" && <LegalEditor />}
    </div>
  );
}

function TaxonomyEditor({ list }: { list: string }) {
  const [active, setActive] = useState<string[]>([]);
  const [retired, setRetired] = useState<string[]>([]);
  const [newItem, setNewItem] = useState("");

  const load = useCallback(() => getDoc(doc(db, "settings", "global")).then((snap) => {
    const data = snap.data() || {};
    setActive(data[list] || []);
    setRetired(data.retired?.[list] || []);
  }), [list]);
  useEffect(() => { load().catch(console.error); }, [load]);

  const change = async (action: "add" | "retire" | "reactivate", value: string) => {
    const ok = await callAdmin("adminUpdateTaxonomy", { list, action, value });
    if (ok) {
      if (action === "add") setNewItem("");
      await load();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-3">
        <Input value={newItem} onChange={e => setNewItem(e.target.value)} maxLength={100} placeholder="Add an item" aria-label="New item" />
        <Button onClick={() => change("add", newItem.trim())} disabled={!newItem.trim()} className="shrink-0">
          <Plus data-icon="inline-start" /> Add
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Retiring hides an item from every dropdown and filter. Existing projects, events and profiles keep showing it. Items are never deleted.
      </p>
      <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border md:grid-cols-2 [&>*]:border-b [&>*]:border-border">
        {active.map(item => (
          <div key={item} className="flex items-center justify-between gap-3 py-1.5 pr-1.5 pl-4">
            <span className="min-w-0 text-sm font-medium">{item}</span>
            <Button onClick={() => change("retire", item)} variant="ghost" size="sm" className="shrink-0 text-muted-foreground">
              <Archive data-icon="inline-start" /> Retire
            </Button>
          </div>
        ))}
        {retired.map(item => (
          <div key={item} className="flex items-center justify-between gap-3 bg-muted/40 py-1.5 pr-1.5 pl-4">
            <span className="min-w-0 text-sm text-muted-foreground line-through">{item}</span>
            <Button onClick={() => change("reactivate", item)} variant="ghost" size="sm" className="shrink-0">
              <RotateCcw data-icon="inline-start" /> Reactivate
            </Button>
          </div>
        ))}
        {active.length + retired.length === 0 && <p className="p-4 text-sm text-muted-foreground">No items yet.</p>}
      </div>
    </div>
  );
}

function AiModelsEditor() {
  const [classifierModel, setClassifierModel] = useState("");
  useEffect(() => {
    getDoc(doc(db, "config", "ai")).then(snap => {
      setClassifierModel(snap.data()?.classifierModel || "gemini-3.5-flash-lite");
    }).catch(console.error);
  }, []);
  const save = async () => {
    if (await callAdmin("adminSetConfig", { key: "ai", value: { classifierModel: classifierModel.trim() } })) {
      toast.success("AI model saved. Servers pick up the change within 5 minutes.");
    }
  };
  return (
    <div className="space-y-4 max-w-lg">
      <label className="block text-sm font-bold">Classifier model (screening posts, comments and images)
        <Input value={classifierModel} onChange={e => setClassifierModel(e.target.value)} className="mt-1" />
      </label>
      <Button onClick={save} disabled={!classifierModel.trim()}>Save</Button>
    </div>
  );
}

// Starting outline from the canvas (Terms & Privacy), used until real text has been written.
const LEGAL_OUTLINES = {
  terms: ["Who can use SUper and account rules", "Community guidelines (what is not allowed)", "Content you post and how moderation works",
    "Projects, events and tickets", "Suspension and account deletion", "Changes to these terms", "Contact"],
  privacy: ["What data we collect", "How we use it",
    "What is public on your profile vs private", "How long we keep data and how to delete your account", "Contact"],
};
const outline = (title: string, sections: string[]) => `# ${title}\n\n` + sections.map(h => `## ${h}\n\n`).join("");

// System Settings > Legal: [ Save draft ] keeps the live version; [ Publish new version ] bumps the
// version, and every student accepts it once before the app loads again.
function LegalEditor() {
  const [terms, setTerms] = useState("");
  const [privacy, setPrivacy] = useState("");
  const [liveVersion, setLiveVersion] = useState("0");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [liveTerms, livePrivacy, draftTerms, draftPrivacy] = await Promise.all([
        getDoc(doc(db, "legal", "terms")), getDoc(doc(db, "legal", "privacy")),
        getDoc(doc(db, "legalDrafts", "terms")), getDoc(doc(db, "legalDrafts", "privacy")),
      ]);
      setLiveVersion(String(liveTerms.data()?.version ?? "0"));
      setTerms(draftTerms.data()?.bodyMarkdown || liveTerms.data()?.bodyMarkdown || outline("Terms of Service", LEGAL_OUTLINES.terms));
      setPrivacy(draftPrivacy.data()?.bodyMarkdown || livePrivacy.data()?.bodyMarkdown || outline("Privacy Policy", LEGAL_OUTLINES.privacy));
    })().catch(console.error);
  }, []);

  const saveDraft = async () => {
    setBusy(true);
    if (await callAdmin("adminLegal", { action: "saveDraft", terms, privacy })) toast.success("Draft saved. The live version is unchanged.");
    setBusy(false);
  };
  const publish = async () => {
    if (!await confirmAction({ title: `Publish version ${Number(liveVersion) + 1}?`, description: "Every student will have to accept it before using the app again.", confirmLabel: "Publish" })) return;
    setBusy(true);
    const res = await callAdmin<{ version: string }>("adminLegal", { action: "publish", terms, privacy });
    if (res) {
      setLiveVersion(res.version);
      toast.success(`Version ${res.version} is live.`);
    }
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">Live version: <span className="font-bold text-foreground">{liveVersion === "0" ? "not published yet" : liveVersion}</span></p>
        <Button variant="secondary" onClick={() => setPreview(p => !p)}>{preview ? "Edit" : "Preview"}</Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {([["Terms of Service", terms, setTerms], ["Privacy Policy", privacy, setPrivacy]] as const).map(([label, value, set]) => (
          <div key={label} className="space-y-2">
            <p className="text-sm font-bold">{label} (Markdown)</p>
            {preview ? (
              <div className="border border-border rounded-2xl p-4 max-h-[60vh] overflow-y-auto"><LegalMarkdown markdown={value} /></div>
            ) : (
              <Textarea value={value} onChange={e => set(e.target.value)} className="min-h-[50vh] font-mono text-sm" />
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-3">
        <Button variant="secondary" onClick={saveDraft} disabled={busy}>Save draft</Button>
        <Button onClick={publish} disabled={busy || !terms.trim() || !privacy.trim()}>Publish new version</Button>
      </div>
    </div>
  );
}

function BlocklistEditor() {
  const [text, setText] = useState("");
  useEffect(() => {
    getDoc(doc(db, "config", "moderation")).then(snap => setText((snap.data()?.blocklist || []).join("\n"))).catch(console.error);
  }, []);
  const save = async () => {
    const blocklist = Array.from(new Set(text.split("\n").map(w => w.trim()).filter(Boolean)));
    if (await callAdmin("adminSetConfig", { key: "moderation", value: { blocklist } })) toast.success(`Saved ${blocklist.length} terms.`);
  };
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-muted-foreground">
        One term per line, in Uzbek (Latin and Cyrillic), Russian and English. Terms match whole words
        (&quot;ass&quot; does not block &quot;class&quot;). End a term with * to match every word that starts with it
        (&quot;пизд*&quot;). Terms with spaces match that phrase. Case, stretched letters (&quot;fuuuck&quot;), symbol
        swaps (&quot;sh1t&quot;, &quot;a$$&quot;) and spelled-out words (&quot;f.u.c.k&quot;) are handled automatically.
      </p>
      <Textarea value={text} onChange={e => setText(e.target.value)} className="min-h-[300px] font-mono text-sm" />
      <Button onClick={save}>Save blocklist</Button>
    </div>
  );
}

// ---------------------------------------------------------
// Broadcast Center
// ---------------------------------------------------------
function BroadcastCenterView() {
  const [type, setType] = useState("FeatureUpdate");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [isDismissible, setIsDismissible] = useState(true);
  const [activeDays, setActiveDays] = useState(7);
  const [active, setActive] = useState<AnyDoc[]>([]);

  const loadActive = useCallback(() => getDocs(query(collection(db, "system_announcements"), where("activeUntil", ">", Timestamp.now()), orderBy("activeUntil"), dbLimit(20)))
    .then((snap) => setActive(snap.docs.map(d => ({ id: d.id, ...d.data() })))), []);

  useEffect(() => {
    loadActive().catch(console.error);
  }, [loadActive]);

  const push = async () => {
    const ok = await callAdmin("adminCreateAnnouncement", {
      title: title.trim(), message: message.trim(), type, isDismissible, activeDays, linkUrl: linkUrl.trim() || null,
    });
    if (ok) {
      toast.success("Broadcast is live for all users.");
      setTitle(""); setMessage(""); setLinkUrl("");
      loadActive();
    }
  };

  const end = async (id: string) => {
    if (await callAdmin("adminEndAnnouncement", { id })) {
      setActive(prev => prev.filter(a => a.id !== id));
      toast.success("Broadcast ended.");
    }
  };

  return (
    <div className="flex flex-col">
      <div className="max-w-2xl space-y-5 p-5 md:p-6">
        <div>
          <h2 className="text-lg font-bold tracking-tight">Broadcasts</h2>
          <p className="text-sm text-muted-foreground">One announcement at a time, shown to everyone at the top of SUper.</p>
        </div>
        <Segmented value={type} onChange={setType} options={[{ value: "FeatureUpdate", label: "Update" }, { value: "Maintenance", label: "Maintenance" }, { value: "Alert", label: "Alert" }]} />
        <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="Headline" />
        <Textarea value={message} onChange={e => setMessage(e.target.value)} maxLength={2000} placeholder="Write your announcement…" className="min-h-[120px]" />
        <Input value={linkUrl} onChange={e => setLinkUrl(e.target.value)} maxLength={500} placeholder="Optional link (e.g. /events)" />
        <div className="flex flex-wrap items-center gap-6 text-sm font-bold">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={isDismissible} onChange={e => setIsDismissible(e.target.checked)} className="w-4 h-4" /> Dismissible
          </label>
          <label className="flex items-center gap-2">
            Active for
            <input type="number" min={1} max={30} value={activeDays} onChange={e => setActiveDays(Math.min(30, Math.max(1, Number(e.target.value) || 7)))} className="w-16 h-9 rounded-xl border border-border px-2" />
            days
          </label>
        </div>
        <Button onClick={push} disabled={!title.trim() || !message.trim()} className="w-full">Push to all users</Button>

        {active.length > 0 && (
          <div className="pt-4 space-y-2">
            <h3 className="font-bold">Live now</h3>
            {active.map(a => (
              <div key={a.id} className="flex items-center gap-3 border border-border rounded-2xl p-3">
                <Badge variant="outline">{({ FeatureUpdate: "Update", Maintenance: "Maintenance", Alert: "Alert" } as Record<string, string>)[a.type] || a.type}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{a.title}</p>
                  <p className="text-xs text-muted-foreground">Until {fmtDate(a.activeUntil)}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => end(a.id)}>End</Button>
              </div>
            ))}
          </div>
        )}
      </div>

    </div>
  );
}
