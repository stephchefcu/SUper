"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import { PageHeader, PageMessage } from "@/components/page-header";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Activity, BarChart3, ShieldCheck, Users, MessageSquare, Settings as SettingsIcon, Megaphone, Check, Ban, Search, MessageCircle, AlertCircle, X, Plus, RotateCcw, Archive } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import {
  collection, collectionGroup, query, where, getDocs, doc, orderBy, getDoc, startAfter, limit as dbLimit,
  getCountFromServer, Timestamp, QueryDocumentSnapshot, DocumentData,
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
import { errorText } from "@/lib/errors";
import { AdminInsightsView } from "@/components/admin-insights";
import { AdminUsageView } from "@/components/admin-usage";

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
  projects: number; events: number; topics: number; reported: number; quarantine: number; safety: number; feedback: number;
};
const NO_COUNTS: AttentionCounts = { projects: 0, events: 0, topics: 0, reported: 0, quarantine: 0, safety: 0, feedback: 0 };

async function loadAttentionCounts(): Promise<AttentionCounts> {
  // Each count on its own: one failing query must not hide the others.
  const count = (q: Parameters<typeof getCountFromServer>[0]) =>
    getCountFromServer(q).then(s => s.data().count).catch((e) => { console.error(e); return 0; });
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const pendingEdits = (type: string) => count(query(collectionGroup(db, "private"), where("type", "==", type)));
  const [projects, events, topics, reported, quarantine, feedback, alerts] = await Promise.all([
    Promise.all([
      count(query(collection(db, "projects"), where("approvalStatus", "==", "Pending"))),
      pendingEdits("projectEdit"),
    ]).then(sum),
    Promise.all([
      count(query(collection(db, "events"), where("approvalStatus", "==", "Pending"))),
      pendingEdits("eventEdit"),
    ]).then(sum),
    count(query(collection(db, "topics"), where("approvalStatus", "==", "Pending"))),
    Promise.all([
      count(query(collection(db, "posts"), where("isDeleted", "==", false), where("flagCount", ">", 0))),
      count(query(collectionGroup(db, "comments"), where("isDeleted", "==", false), where("flagCount", ">", 0))),
      count(query(collectionGroup(db, "ratings"), where("flagCount", ">", 0))),
      count(query(collectionGroup(db, "chat"), where("isDeleted", "==", false), where("flagCount", ">", 0))),
    ]).then(sum),
    Promise.all([
      count(query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", true))),
      count(query(collectionGroup(db, "comments"), where("isDeleted", "==", false), where("isQuarantined", "==", true))),
      count(query(collectionGroup(db, "ratings"), where("isQuarantined", "==", true))),
    ]).then(sum),
    count(query(collection(db, "feedback"), where("status", "==", "Open"))),
    httpsCallable<Record<string, unknown>, { openCount: number }>(functions, "adminListSafetyAlerts")({ status: "Open" })
      .then(r => r.data.openCount || 0).catch((e) => { console.error(e); return 0; }),
  ]);
  return { projects, events, topics, reported, quarantine, safety: alerts, feedback };
}

function CountBadge({ n, onPrimary = false }: { n: number; onPrimary?: boolean }) {
  if (n <= 0) return null;
  return (
    <span className={`ml-auto min-w-5 rounded-full px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums ${onPrimary ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground"}`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

const TAB_CLASS = (active: boolean) =>
  `flex h-10 shrink-0 items-center gap-3 rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap transition-colors lg:w-full ${active ? "bg-primary text-primary-foreground shadow-sm shadow-primary/20" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;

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

  const refreshBadges = useCallback(async () => {
    setCounts(await loadAttentionCounts());
  }, []);

  useEffect(() => {
    if (isAdmin) refreshBadges();
  }, [isAdmin, refreshBadges]);

  if (authLoading || !isAdmin) return <PageMessage>Checking admin access…</PageMessage>;

  const tabs = [
    { id: "approvals", label: "Approvals", icon: ShieldCheck, badge: counts.projects + counts.events + counts.topics },
    { id: "insights", label: "Insights", icon: BarChart3, badge: 0 },
    { id: "usage", label: "Usage", icon: Activity, badge: 0 },
    { id: "users", label: "Users & safety", icon: Users, badge: counts.reported + counts.quarantine + counts.safety },
    { id: "feedback", label: "Feedback", icon: MessageSquare, badge: counts.feedback },
    { id: "settings", label: "Settings", icon: SettingsIcon, badge: 0 },
    { id: "broadcast", label: "Broadcasts", icon: Megaphone, badge: 0 },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader title="Admin" description="Every action here is recorded in the audit log." />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[13rem_1fr]">
        <nav className="-mx-4 flex gap-1 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:flex-col lg:px-0" aria-label="Admin sections">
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
          {activeTab === "approvals" && <ApprovalsView counts={counts} onChange={refreshBadges} />}
          {activeTab === "insights" && <AdminInsightsView />}
          {activeTab === "usage" && <AdminUsageView />}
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
type QueueItem = AnyDoc & { kind: "project" | "event" | "topic" | "projectEdit" | "eventEdit" };
const isEdit = (i: { kind: string }) => i.kind === "projectEdit" || i.kind === "eventEdit";

function ApprovalsView({ counts, onChange }: { counts: AttentionCounts; onChange: () => void }) {
  const [tab, setTab] = useState<"projects" | "events" | "topics">("projects");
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

  const load = useCallback(async (more = false) => {
    setLoading(true);
    let q = query(collection(db, tab), where("approvalStatus", "==", "Pending"), orderBy("createdAt", "asc"), dbLimit(25));
    if (more && cursor) q = query(q, startAfter(cursor));
    const snap = await getDocs(q);
    const kind = ({ projects: "project", events: "event", topics: "topic" } as const)[tab];
    const pending: QueueItem[] = snap.docs.map(d => ({ id: d.id, kind, ...d.data() }) as QueueItem);

    // Edits to already-approved projects / events appear in the same queue with an "Edit" badge
    let edits: QueueItem[] = [];
    if (!more && tab !== "topics") {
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
    setItems(prev => [...(more ? prev : []), ...edits, ...pending]);
    setCursor(snap.docs[snap.docs.length - 1] || null);
    setHasMore(snap.docs.length === 25);
    setLoading(false);
  }, [tab, cursor]);

  useEffect(() => {
    setSelected(null);
    setCursor(null);
    load(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Right pane: full details, the private Admin Pitch, or the diff for an edit
  useEffect(() => {
    setDetail(null);
    setMode(null);
    setNote("");
    if (!selected) return;
    (async () => {
      if (selected.kind === "project") {
        const pitch = await getDoc(doc(db, "projects", selected.id, "private", "pitch"));
        setDetail({ id: selected.id, pitch: pitch.data()?.pitch || "No pitch provided." });
      } else if (selected.kind === "topic") {
        const requester = await getDoc(doc(db, "users", selected.createdBy));
        setDetail({ id: selected.id, requester: requester.data()?.fullName || requester.data()?.username || "A student", username: requester.data()?.username });
      } else if (isEdit(selected)) {
        const live = await getDoc(doc(db, selected.kind === "projectEdit" ? "projects" : "events", selected.id));
        setDetail({ id: selected.id, live: live.data() || {} });
      } else {
        const project = await getDoc(doc(db, "projects", selected.projectId));
        setDetail({ id: selected.id, projectName: project.data()?.name || selected.organizerName });
      }
    })().catch(console.error);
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
      setSelected(null);
    }
    onChange();
  };

  const title = (i: QueueItem) => isEdit(i) ? (i.liveName || i.fields?.name || i.fields?.title || "Untitled") : (i.name || i.title);

  return (
    <div className="flex flex-col md:flex-row h-full min-h-[70vh] md:divide-x divide-border">
      <div className="flex flex-col md:w-80 md:shrink-0">
        <div className="border-b border-border p-3">
          <Segmented value={tab} onChange={setTab} options={[
            { value: "projects", label: counts.projects ? `Projects (${counts.projects})` : "Projects" },
            { value: "events", label: counts.events ? `Events (${counts.events})` : "Events" },
            { value: "topics", label: counts.topics ? `Topics (${counts.topics})` : "Topics" },
          ]} />
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2 max-h-[70vh]">
          {loading && items.length === 0 && <RowsSkeleton count={4} className="p-1" />}
          {!loading && items.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">Nothing waiting for review.</p>}
          {items.map(item => (
            <button
              key={`${item.kind}-${item.id}`}
              onClick={() => setSelected(item)}
              className={`w-full rounded-xl border p-3.5 text-left transition-colors ${selected?.id === item.id && selected?.kind === item.kind ? "border-primary/40 bg-primary/5" : "border-border bg-card hover:border-foreground/20"}`}
            >
              <div className="flex items-center gap-2 mb-1">
                <Badge variant="outline" className="text-[10px] font-bold">{isEdit(item) ? "Edit" : "New"}</Badge>
                {(item.changesRequested || item.updatedAt) && !isEdit(item) && (
                  <Badge variant="outline" className="text-[10px] font-bold text-primary border-primary/30">Updated</Badge>
                )}
              </div>
              <p className="font-bold truncate">{title(item)}</p>
              <p className="text-xs text-muted-foreground font-medium mt-1">{fmtDate(item.createdAt || item.submittedAt)}</p>
            </button>
          ))}
          {hasMore && <Button variant="ghost" onClick={() => load(true)} className="w-full">Load more</Button>}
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
                <Badge className="mb-2">{{ project: "New project", event: "New event", topic: "SUgram topic request", projectEdit: "Project edit", eventEdit: "Event edit" }[selected.kind]}</Badge>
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

              {selected.kind === "topic" && (
                <>
                  <DetailRow label="Requested by" value={detail?.requester ? `${detail.requester}${detail.username ? ` (@${detail.username})` : ""}` : "…"} />
                  <DetailRow label="What it's for" value={selected.description || "No description."} />
                  <p className="text-sm text-muted-foreground">Approving opens the topic in SUgram, with its threads and chat. You can rename or archive it later in Settings.</p>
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
                    {!isEdit(selected) && selected.kind !== "topic" && (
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

// ---------------------------------------------------------
// User Directory & Moderation
// ---------------------------------------------------------
function UsersAndModerationView({ counts, onChange }: { counts: AttentionCounts; onChange: () => void }) {
  // Open on whatever needs attention first: safety alerts, then held content, then reports.
  const [sub, setSub] = useState<"users" | "reported" | "quarantine" | "safety">(() =>
    counts.safety ? "safety" : counts.quarantine ? "quarantine" : counts.reported ? "reported" : "users");
  const subs = [
    { id: "users", label: "User directory", n: 0 },
    { id: "reported", label: "Reported content", n: counts.reported },
    { id: "quarantine", label: "Quarantine queue", n: counts.quarantine },
    { id: "safety", label: "Safety alerts", n: counts.safety },
  ] as const;
  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-2 overflow-x-auto border-b border-border p-3 no-scrollbar">
        {subs.map(s => (
          <button key={s.id} type="button" onClick={() => setSub(s.id)} aria-pressed={sub === s.id}
            className={`flex shrink-0 h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors ${sub === s.id ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"}`}>
            {s.label}
            <CountBadge n={s.n} onPrimary={sub === s.id} />
          </button>
        ))}
      </div>
      {sub === "users" && <UserDirectory />}
      {sub === "reported" && <ContentQueue mode="reported" onChange={onChange} />}
      {sub === "quarantine" && <ContentQueue mode="quarantine" onChange={onChange} />}
      {sub === "safety" && <SafetyAlertsView onChange={onChange} />}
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

  const loadPage = async (startDoc: QueryDocumentSnapshot<DocumentData> | null) => {
    setLoading(true);
    let q = query(collection(db, "users"), orderBy("createdAt", "desc"), dbLimit(51));
    if (startDoc) q = query(collection(db, "users"), orderBy("createdAt", "desc"), startAfter(startDoc), dbLimit(51));
    const snap = await getDocs(q);
    const docs = snap.docs.slice(0, 50);
    const list = docs.map(d => ({ id: d.id, ...d.data() }));
    setUsers(list);
    setLastVisible(docs[docs.length - 1] || null);
    setHasNext(snap.docs.length > 50);
    await loadPrivate(list);
    setLoading(false);
  };

  useEffect(() => {
    loadPage(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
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

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full text-left whitespace-nowrap text-sm">
          <thead className="bg-secondary/50">
            <tr>
              {["User", "Email", "Role", "Created", "Status"].map(h => (
                <th key={h} className="px-4 py-3 text-xs font-semibold text-muted-foreground">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading && <tr><td colSpan={5} className="p-4"><RowsSkeleton count={4} /></td></tr>}
            {!loading && users.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No users found.</td></tr>}
            {!loading && users.map(u => (
              <tr key={u.id} onClick={() => setSelected(u)} className="hover:bg-secondary/20 cursor-pointer">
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
                <td className="px-4 py-3"><Badge variant="outline" className="font-bold text-[10px]">{privateData[u.id]?.role || "Student"}</Badge></td>
                <td className="px-4 py-3 text-muted-foreground">{fmtDate(u.createdAt)}</td>
                <td className="px-4 py-3">
                  {u.isSuspended
                    ? <Badge variant="outline" className="bg-destructive/10 text-destructive border-0 font-bold">Suspended</Badge>
                    : u.isDeleted ? <Badge variant="outline" className="font-bold">Deleted</Badge>
                    : <Badge variant="outline" className="bg-success/10 text-success border-0 font-bold">Active</Badge>}
                </td>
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
    if (res) { toast.success("Account restored, with their scores back on the leaderboards."); onChanged(user.id, { isSuspended: false }); }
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
      <div className="w-full max-w-md space-y-4 rounded-3xl bg-background p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-brand text-xl font-bold tracking-tight">{user.fullName || user.displayName || (user.username ? `@${user.username}` : "No name yet")}</h3>
            <p className="text-sm text-muted-foreground">@{user.username || user.id}</p>
          </div>
          <button onClick={onClose} className="p-1 text-muted-foreground"><X className="w-4 h-4" /></button>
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

  useEffect(() => {
    setLoading(true);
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
      // SUgram chat lines are never held (borderline ones are refused), so they only show as reported.
      const chatQ = mode === "reported"
        ? query(collectionGroup(db, "chat"), where("isDeleted", "==", false), where("flagCount", ">", 0), orderBy("flagCount", "desc"), dbLimit(50))
        : null;
      const [posts, comments, ratings, chat] = await Promise.all([getDocs(postQ), getDocs(commentQ), getDocs(ratingQ), chatQ ? getDocs(chatQ) : null]);
      setItems([
        ...posts.docs.map(d => ({ id: d.id, _kind: "post", postId: d.id, ...d.data() }) as AnyDoc),
        ...comments.docs.map(d => ({ id: d.id, _kind: "comment", postId: d.ref.parent.parent?.id, ...d.data() }) as AnyDoc),
        // Event rating comments: anonymous to organizers, but admins see who wrote them.
        ...ratings.docs.map(d => ({ ...d.data(), id: d.id, _kind: "rating", eventId: d.ref.parent.parent?.id, content: `${d.data().score}/5 · ${d.data().comment || ""}` }) as AnyDoc),
        ...(chat?.docs || []).map(d => ({ ...d.data(), id: d.id, _kind: "chat message", topicId: d.ref.parent.parent?.id, content: d.data().text }) as AnyDoc),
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
      : item._kind === "chat message"
      ? await callAdmin("adminModerateContent", { topicId: item.topicId, messageId: item.id, action })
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
          ? "Posts, comments, SUgram chat messages and event rating comments that were reported. Repeat offenders can be suspended from the user directory."
          : "Posts, comments and event rating comments held by the automated safety pipeline. Only their author sees them until you decide."}
      </p>
      {loading ? <RowsSkeleton count={3} />
        : items.length === 0 ? <p className="py-8 text-center text-muted-foreground">Nothing to review.</p>
        : items.map(item => (
          <div key={`${item._kind}-${item.id}`} className="border border-border p-4 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="font-bold capitalize">{item._kind}</Badge>
              {item.topicId && item._kind === "chat message" && <span className="text-xs text-muted-foreground">in /sugram/{item.topicId}</span>}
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

// MindSpark Safety Alerts: the list never contains message text; opening an alert is audit-logged.
function SafetyAlertsView({ onChange }: { onChange: () => void }) {
  const [status, setStatus] = useState<"Open" | "Reviewed">("Open");
  const [alerts, setAlerts] = useState<AnyDoc[]>([]);
  const [opened, setOpened] = useState<AnyDoc | null>(null);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await callAdmin<{ alerts: AnyDoc[] }>("adminListSafetyAlerts", { status });
    setAlerts(res?.alerts || []);
    setLoading(false);
  }, [status]);

  useEffect(() => { load(); setOpened(null); }, [load]);

  const open = async (id: string) => {
    const res = await callAdmin<AnyDoc>("adminOpenSafetyAlert", { alertId: id });
    if (res) { setOpened(res); setNote(res.adminNote || ""); }
  };

  const markReviewed = async () => {
    if (!opened) return;
    const ok = await callAdmin("adminReviewSafetyAlert", { alertId: opened.id, note: note.trim() });
    if (ok) {
      toast.success("Marked as reviewed.");
      setOpened(null);
      load();
      onChange();
    }
  };

  const categoryLabel: Record<string, string> = { SelfHarm: "Self-harm", Threat: "Threat", UserReportedAiReply: "Reported AI reply" };

  return (
    <div className="p-6 space-y-4">
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm font-medium">
        Follow the school&apos;s safeguarding procedure. Only the flagged message is shown, never the rest of the chat.
      </div>
      <Segmented value={status} onChange={setStatus} className="w-fit" options={[{ value: "Open", label: "Open" }, { value: "Reviewed", label: "Reviewed" }]} />
      {loading ? <RowsSkeleton count={3} />
        : alerts.length === 0 ? <p className="py-8 text-center text-muted-foreground">No {status.toLowerCase()} alerts.</p>
        : (
          <div className="space-y-2">
            {alerts.map(a => (
              <button key={a.id} onClick={() => open(a.id)} className="w-full text-left border border-border rounded-2xl p-4 hover:border-primary flex flex-wrap items-center gap-3">
                <Badge className={a.category === "UserReportedAiReply" ? "" : "bg-destructive text-white"}>{categoryLabel[a.category] || a.category}</Badge>
                <span className="font-bold">{a.studentName}</span>
                {typeof a.score === "number" && <span className="text-xs text-muted-foreground">score {a.score.toFixed(2)}</span>}
                <span className="ml-auto text-xs text-muted-foreground">{fmtDate(a.createdAt)}</span>
              </button>
            ))}
          </div>
        )}

      {opened && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setOpened(null)}>
          <div className="w-full max-w-lg space-y-4 rounded-3xl bg-background p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <Badge>{categoryLabel[opened.category] || opened.category}</Badge>
                <h3 className="mt-2 font-brand text-xl font-bold tracking-tight">{opened.studentName}</h3>
                <p className="text-xs text-muted-foreground">{fmtDate(opened.createdAt)}</p>
              </div>
              <button onClick={() => setOpened(null)} className="p-1 text-muted-foreground"><X className="w-4 h-4" /></button>
            </div>
            <div className="bg-secondary/40 rounded-2xl p-4">
              <p className="mb-1 text-sm font-semibold text-muted-foreground">Flagged message</p>
              <p className="font-medium whitespace-pre-wrap">{opened.messageText}</p>
            </div>
            {opened.status === "Open" ? (
              <>
                <Textarea value={note} onChange={e => setNote(e.target.value)} maxLength={2000} placeholder="Optional note (e.g. who was contacted)…" />
                <Button onClick={markReviewed} className="w-full">Mark reviewed</Button>
              </>
            ) : opened.adminNote && (
              <p className="text-sm"><span className="font-bold">Note:</span> {opened.adminNote}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------
// Feedback Inbox (ticket system)
// ---------------------------------------------------------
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

  const load = useCallback(async () => {
    const snap = await getDocs(query(collection(db, "feedback"), where("status", "==", filter), orderBy("createdAt", "desc"), dbLimit(50)));
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as AnyDoc);
    setTickets(list);
    const ids = Array.from(new Set(list.map(t => t.userId).filter(Boolean))) as string[];
    const profiles = await Promise.all(ids.map(id => getDoc(doc(db, "users", id))));
    setNames(Object.fromEntries(profiles.map(p => [p.id, p.data()?.fullName || p.data()?.username || p.id])));
  }, [filter]);

  useEffect(() => { load().catch(console.error); setSelected(null); }, [load]);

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
          <Segmented value={filter} onChange={setFilter} options={[{ value: "Open", label: "Open" }, { value: "Resolved", label: "Resolved" }]} />
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2 max-h-[70vh]">
          {tickets.length === 0 && <p className="text-center font-bold text-muted-foreground p-4">Queue is empty!</p>}
          {tickets.map(t => (
            <button key={t.id} onClick={() => setSelected(t)} className={`w-full rounded-xl border p-3.5 text-left transition-colors ${selected?.id === t.id ? "border-primary/40 bg-primary/5" : "border-border bg-card hover:border-foreground/20"}`}>
              <div className="flex justify-between items-start mb-1">
                <Badge variant="outline" className="text-[10px] font-bold">{t.category || "General"}</Badge>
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
// System Settings: taxonomy (Active / Retired), Safety Resources, AI Models, Blocklist
// ---------------------------------------------------------
const TAXONOMY_TABS = [
  { id: "projectCategories", label: "Project categories" },
  { id: "eventTags", label: "Event tags" },
  { id: "majors", label: "Intended majors" },
  { id: "skills", label: "Skills" },
  { id: "universities", label: "Dream universities" },
];

function SystemSettingsView() {
  const [tab, setTab] = useState("projectCategories");
  const tabs = [...TAXONOMY_TABS, { id: "topics", label: "SUgram topics" }, { id: "helplines", label: "Safety resources" }, { id: "ai", label: "AI models" }, { id: "moderation", label: "Blocklist" }, { id: "legal", label: "Legal" }];
  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-lg font-bold tracking-tight">System settings</h2>
        <p className="text-sm text-muted-foreground">Change the app&apos;s lists and safety settings without a release.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {tabs.map(t => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-pressed={tab === t.id}
            className={`h-9 rounded-full border px-3.5 text-sm font-semibold transition-colors ${tab === t.id ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {TAXONOMY_TABS.some(t => t.id === tab) && <TaxonomyEditor list={tab} />}
      {tab === "topics" && <TopicsEditor />}
      {tab === "helplines" && <HelplinesEditor />}
      {tab === "ai" && <AiModelsEditor />}
      {tab === "moderation" && <BlocklistEditor />}
      {tab === "legal" && <LegalEditor />}
    </div>
  );
}

// SUgram topics: create them directly, edit their name and description, archive (hidden, no new
// threads or chat; threads stay readable). Students' requests are decided in Approvals > Topics.
function TopicsEditor() {
  const [topics, setTopics] = useState<AnyDoc[] | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; description: string } | null>(null);

  const load = useCallback(async () => {
    const snap = await getDocs(query(collection(db, "topics"), where("approvalStatus", "==", "Approved")));
    setTopics(snap.docs.map(d => ({ id: d.id, ...d.data() }) as AnyDoc)
      .sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || String(a.name).localeCompare(String(b.name))));
  }, []);
  useEffect(() => { load().catch(console.error); }, [load]);

  const create = async () => {
    setBusy(true);
    const ok = await callAdmin("adminCreateTopic", { name: name.trim(), description: description.trim() });
    setBusy(false);
    if (!ok) return;
    toast.success("Topic created.");
    setName("");
    setDescription("");
    load();
  };
  const update = async (topicId: string, changes: Record<string, unknown>, done: string) => {
    if (await callAdmin("adminUpdateTopic", { topicId, ...changes })) {
      toast.success(done);
      setEditing(null);
      load();
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3 rounded-2xl border border-border p-4">
        <p className="text-sm font-semibold">New topic</p>
        <Input value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder="Name, e.g. SAT & exams" aria-label="Topic name" />
        <Textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={300} placeholder="One line on what it's for" className="min-h-[70px]" />
        <Button onClick={create} disabled={busy || name.trim().length < 2}>Create topic</Button>
      </div>
      {topics === null ? <RowsSkeleton count={3} /> : (
        <ul className="divide-y divide-border">
          {topics.map(t => (
            <li key={t.id} className="space-y-2 py-3">
              {editing?.id === t.id ? (
                <>
                  <Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} maxLength={40} aria-label="Topic name" />
                  <Textarea value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} maxLength={300} className="min-h-[70px]" />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => update(t.id, { name: editing.name.trim(), description: editing.description.trim() }, "Saved.")} disabled={editing.name.trim().length < 2}>Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="size-3 shrink-0 rounded-full" style={{ background: t.color || "#44474F" }} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{t.name} {t.archived && <span className="text-xs font-medium text-muted-foreground">· Archived</span>}</p>
                    <p className="truncate text-sm text-muted-foreground">{t.description || "No description"} · {t.threadCount || 0} threads</p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ id: t.id, name: t.name, description: t.description || "" })}>Edit</Button>
                  {t.id !== "general" && (
                    <Button size="sm" variant="outline" onClick={() => update(t.id, { archived: !t.archived }, t.archived ? "Topic restored." : "Topic archived.")}>
                      {t.archived ? "Restore" : "Archive"}
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TaxonomyEditor({ list }: { list: string }) {
  const [active, setActive] = useState<string[]>([]);
  const [retired, setRetired] = useState<string[]>([]);
  const [newItem, setNewItem] = useState("");

  const load = useCallback(async () => {
    const data = (await getDoc(doc(db, "settings", "global"))).data() || {};
    setActive(data[list] || []);
    setRetired(data.retired?.[list] || []);
  }, [list]);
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

interface HelplineRow { name: string; phone: string; hours: string; languages: string }

function HelplinesEditor() {
  const [rows, setRows] = useState<HelplineRow[]>([]);
  useEffect(() => {
    getDoc(doc(db, "config", "helplines")).then(snap => {
      const items = snap.data()?.items || [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setRows(items.map((h: any) => ({ name: h.name, phone: h.phone, hours: h.hours || "", languages: (h.languages || []).join(", ") })));
    }).catch(console.error);
  }, []);
  const update = (i: number, key: keyof HelplineRow, value: string) => setRows(r => r.map((row, idx) => idx === i ? { ...row, [key]: value } : row));
  const save = async () => {
    const items = rows.filter(r => r.name.trim() && r.phone.trim()).map(r => ({
      name: r.name.trim(), phone: r.phone.trim(), hours: r.hours.trim(),
      languages: r.languages.split(",").map(l => l.trim()).filter(Boolean),
    }));
    if (await callAdmin("adminSetConfig", { key: "helplines", value: { items } })) toast.success("Helplines saved.");
  };
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-muted-foreground">
        Shown to students in MindSpark Crisis Mode. Call every number to confirm it works before saving.
      </p>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-1 md:grid-cols-[2fr_1.5fr_1.5fr_1.5fr_auto] gap-2">
          <Input value={r.name} onChange={e => update(i, "name", e.target.value)} placeholder="Name" />
          <Input value={r.phone} onChange={e => update(i, "phone", e.target.value)} placeholder="Phone" />
          <Input value={r.hours} onChange={e => update(i, "hours", e.target.value)} placeholder="Hours (e.g. 24/7)" />
          <Input value={r.languages} onChange={e => update(i, "languages", e.target.value)} placeholder="Languages (comma separated)" />
          <Button variant="ghost" onClick={() => setRows(rs => rs.filter((_, idx) => idx !== i))}><X className="w-4 h-4" /></Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setRows(r => [...r, { name: "", phone: "", hours: "", languages: "" }])}>
          <Plus className="w-4 h-4 mr-1" /> Add Helpline
        </Button>
        <Button onClick={save}>Save</Button>
      </div>
    </div>
  );
}

function AiModelsEditor() {
  const [chatModel, setChatModel] = useState("");
  const [classifierModel, setClassifierModel] = useState("");
  useEffect(() => {
    getDoc(doc(db, "config", "ai")).then(snap => {
      setChatModel(snap.data()?.chatModel || "gemini-3.8-flash");
      setClassifierModel(snap.data()?.classifierModel || "gemini-3.5-flash-lite");
    }).catch(console.error);
  }, []);
  const save = async () => {
    if (await callAdmin("adminSetConfig", { key: "ai", value: { chatModel: chatModel.trim(), classifierModel: classifierModel.trim() } })) {
      toast.success("AI models saved. Servers pick up the change within 5 minutes.");
    }
  };
  return (
    <div className="space-y-4 max-w-lg">
      <label className="block text-sm font-bold">Chat model (MindSpark replies and reports)
        <Input value={chatModel} onChange={e => setChatModel(e.target.value)} className="mt-1" />
      </label>
      <label className="block text-sm font-bold">Classifier model (content screening, MindSpark safety, summaries)
        <Input value={classifierModel} onChange={e => setClassifierModel(e.target.value)} className="mt-1" />
      </label>
      <Button onClick={save} disabled={!chatModel.trim() || !classifierModel.trim()}>Save</Button>
    </div>
  );
}

// Starting outline from the canvas (Terms & Privacy), used until real text has been written.
const LEGAL_OUTLINES = {
  terms: ["Who can use SUper and account rules", "Community guidelines (what is not allowed)", "Content you post and how moderation works",
    "Projects, events and tickets", "MindSpark (AI counselors) disclaimer", "Suspension and account deletion", "Changes to these terms", "Contact"],
  privacy: ["What data we collect", "How we use it",
    "MindSpark safety: chats are private, but if a message suggests someone may be at risk of harm, that one message is shown to SUper admins",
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
// Broadcast Center & MindSpark Trend Analytics
// ---------------------------------------------------------
function isoWeek(date: Date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

const PRIVACY_THRESHOLD = 10; // a tag is shown only with >= 10 reports that week

function BroadcastCenterView() {
  const [type, setType] = useState("FeatureUpdate");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [isDismissible, setIsDismissible] = useState(true);
  const [activeDays, setActiveDays] = useState(7);
  const [active, setActive] = useState<AnyDoc[]>([]);
  const [topMajors, setTopMajors] = useState<[string, number][]>([]);
  const [topSkills, setTopSkills] = useState<[string, number][]>([]);
  const [week] = useState(() => isoWeek(new Date()));

  const loadActive = useCallback(async () => {
    const snap = await getDocs(query(collection(db, "system_announcements"), where("activeUntil", ">", Timestamp.now()), orderBy("activeUntil"), dbLimit(20)));
    setActive(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, []);

  useEffect(() => {
    loadActive().catch(console.error);
    (async () => {
      const [analytics, settings] = await Promise.all([
        getDoc(doc(db, "analytics", `mindspark_${week}`)),
        getDoc(doc(db, "settings", "global")),
      ]);
      const counts = (analytics.data()?.counts || {}) as Record<string, number>;
      const s = settings.data() || {};
      const majors = new Set<string>([...(s.majors || []), ...(s.retired?.majors || [])]);
      const skills = new Set<string>([...(s.skills || []), ...(s.retired?.skills || [])]);
      const top = (set: Set<string>) => Object.entries(counts)
        .filter(([tag, n]) => set.has(tag) && n >= PRIVACY_THRESHOLD)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);
      setTopMajors(top(majors));
      setTopSkills(top(skills));
    })().catch(console.error);
  }, [loadActive, week]);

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

  const TopList = ({ label, rows }: { label: string; rows: [string, number][] }) => (
    <div className="rounded-2xl bg-secondary p-5">
      <h3 className="mb-4 text-sm font-semibold text-muted-foreground">{label}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not enough reports this week yet (each tag needs at least {PRIVACY_THRESHOLD}).</p>
      ) : (
        <ol className="space-y-3">
          {rows.map(([name, n], i) => (
            <li key={name} className="flex items-center justify-between">
              <span className="font-bold"><span className="text-muted-foreground/50 mr-3">{i + 1}</span>{name}</span>
              <span className="font-bold text-primary">{n} reports</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );

  return (
    <div className="flex flex-col xl:flex-row xl:divide-x divide-border">
      <div className="xl:w-1/2 p-8 space-y-5">
        <div>
          <h2 className="mb-1 text-lg font-bold tracking-tight">Global broadcasts</h2>
          <p className="text-muted-foreground font-medium text-sm">One announcement document that every app reads on startup.</p>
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

      <div className="xl:w-1/2 p-8 space-y-6 bg-secondary/10">
        <div>
          <h2 className="mb-1 text-lg font-bold tracking-tight">MindSpark trends</h2>
          <p className="text-muted-foreground font-medium text-sm">
            Week {week}. Built only from topic tags on saved reports. No chat content, and no student can be identified.
          </p>
        </div>
        <TopList label="Most discussed majors this week" rows={topMajors} />
        <TopList label="Most requested skills this week" rows={topSkills} />
      </div>
    </div>
  );
}
