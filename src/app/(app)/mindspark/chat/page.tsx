"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Send, Sparkles, Zap, RefreshCw, Plus, Trash2, Edit2, LayoutDashboard, Flag, Phone, X, FileText, Repeat, History } from "lucide-react";
import Link from "next/link";
import { useState, Suspense, useEffect, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { db, functions } from "@/lib/firebase";
import { doc, getDoc, updateDoc, collection, query, where, orderBy, onSnapshot, limit } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { confirmAction } from "@/components/app-dialogs";
import { StorageImage } from "@/components/storage-image";
import { ChatMarkdown } from "@/components/chat-markdown";
import { stripMarkdown } from "@/lib/text";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { AnyDoc } from "@/lib/types";
import { errorText } from "@/lib/errors";

const SPARKS_PER_DAY = 20;
const PAGE_SIZE = 30;

interface Helpline { name: string; phone: string; hours?: string; languages?: string[] }
interface ProjectCard { id: string; name: string; category: string; logoUrl: string | null }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ChatMessage = { id: string; sender: "User" | "AI"; text: string; safetyFlag?: string; projectCards?: ProjectCard[]; [key: string]: any };
interface SavedReport { id: string; generatedTitle: string; theVerdict: string; reasoningBullets: string[]; nextSteps: string[]; aiPersona: string }

// Shown even if /config/helplines cannot be loaded (e.g. offline). Admins manage the full list in
// System Settings > Safety Resources; every number there must be verified before launch.
const FALLBACK_HELPLINES: Helpline[] = [
  { name: "Emergency", phone: "112" },
  { name: "Ambulance", phone: "103" },
];

// Asia/Tashkent (UTC+5) calendar day, same as the server's daily Spark reset
const tashkentDay = (ms: number) => new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

function useHelplines() {
  const [helplines, setHelplines] = useState<Helpline[]>(FALLBACK_HELPLINES);
  useEffect(() => {
    try {
      const cached = localStorage.getItem("mindspark_helplines");
      if (cached) setHelplines(JSON.parse(cached));
    } catch { /* storage unavailable */ }
    getDoc(doc(db, "config", "helplines")).then(snap => {
      const items = snap.data()?.items;
      if (Array.isArray(items) && items.length > 0) {
        setHelplines(items);
        try { localStorage.setItem("mindspark_helplines", JSON.stringify(items)); } catch { /* ignore */ }
      }
    }).catch(() => { /* keep cached / fallback list */ });
  }, []);
  return helplines;
}

// Client-side typewriter for a reply that has already passed the server's safety checks
function Typewriter({ text, onDone }: { text: string; onDone: () => void }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= text.length) { onDone(); return; }
    const t = setTimeout(() => setShown(s => Math.min(text.length, s + 3)), 12);
    return () => clearTimeout(t);
  }, [shown, text, onDone]);
  return <ChatMarkdown text={text.slice(0, shown)} />;
}

function ChatInterface() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const agentType = searchParams.get("agent") || "activity"; // major, activity, uni
  const sessionId = searchParams.get("session");
  const handoffSessionId = searchParams.get("handoff");
  const counselor = PERSONA_NAMES[agentType] || "MindSpark";

  const { user } = useAuth();
  const helplines = useHelplines();

  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pageCount, setPageCount] = useState(1);
  const [hasOlder, setHasOlder] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  // The exchange just answered, shown from the server's reply until the saved messages arrive
  // through the listener (up to a second later); without it the chat blinks empty in between.
  // `navigating`: a first message, while the address still has no session in it.
  const [justSent, setJustSent] = useState<{ sessionId: string; messages: ChatMessage[]; navigating: boolean } | null>(null);
  const [sessions, setSessions] = useState<AnyDoc[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [animatingId, setAnimatingId] = useState<string | null>(null);
  const [tokens, setTokens] = useState(SPARKS_PER_DAY);
  const [report, setReport] = useState<SavedReport | null>(null);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [crisisDismissed, setCrisisDismissed] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  // 1. Sparks display (the server applies the daily reset and deducts Sparks)
  useEffect(() => {
    if (!user) return;
    getDoc(doc(db, `users/${user.uid}/private/account`)).then(snap => {
      const data = snap.data();
      if (!data) return;
      const lastReset = data.lastTokenReset?.toMillis?.() ?? 0;
      const isNewDay = tashkentDay(lastReset) !== tashkentDay(Date.now());
      setTokens(isNewDay ? SPARKS_PER_DAY : (data.dailyAiTokens ?? SPARKS_PER_DAY));
    }).catch(console.error);
  }, [user]);

  // 2. Session history (sidebar): each counselor lists only its own sessions
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, "mindspark_sessions"), where("userId", "==", user.uid), orderBy("updatedAt", "desc"));
    return onSnapshot(q, (snap) => setSessions(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
  }, [user]);

  // 3. Current session messages: newest first in pages of 30, older pages on demand
  useEffect(() => {
    setPageCount(1);
    setCrisisDismissed(false);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) {
      setMessages([]);
      return;
    }
    const unsubSession = onSnapshot(doc(db, "mindspark_sessions", sessionId), (snap) => {
      const data = snap.data();
      if (data && data.aiPersona !== agentType) {
        router.replace(`/mindspark/chat?agent=${data.aiPersona}&session=${sessionId}`);
      }
    });
    const msgQ = query(collection(db, `mindspark_sessions/${sessionId}/messages`), orderBy("timestamp", "desc"), limit(PAGE_SIZE * pageCount));
    const unsubMsg = onSnapshot(msgQ, (snap) => {
      setHasOlder(snap.docs.length === PAGE_SIZE * pageCount);
      setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() }) as ChatMessage).reverse());
    });
    return () => { unsubSession(); unsubMsg(); };
  }, [sessionId, agentType, router, pageCount]);

  useEffect(() => {
    if (pageCount === 1) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, justSent, pendingText, isGenerating, pageCount]);

  useEffect(() => {
    if (justSent?.navigating && sessionId === justSent.sessionId) setJustSent({ ...justSent, navigating: false });
  }, [sessionId, justSent]);

  const replyId = justSent?.messages[justSent.messages.length - 1]?.id;
  const shownMessages = justSent
    && (justSent.sessionId === sessionId || (justSent.navigating && !sessionId))
    && !messages.some(m => m.id === replyId)
    ? [...messages, ...justSent.messages]
    : messages;

  const inCrisis = shownMessages.some(m => m.safetyFlag === "CrisisMode");
  const counselorSessions = sessions.filter(s => s.aiPersona === agentType);

  const handleNewChat = () => {
    // The session document is created by the server with the first message
    router.push(`/mindspark/chat?agent=${agentType}`);
  };

  const deleteSession = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!await confirmAction({ title: "Delete this session?", description: "All of its messages are removed.", confirmLabel: "Delete", destructive: true })) return;
    try {
      await httpsCallable(functions, "deleteMindsparkSession")({ sessionId: id });
      if (sessionId === id) router.push(`/mindspark/chat?agent=${agentType}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      toast.error(errorText(err, "Could not delete the session."));
    }
  };

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  // The session being renamed, for the blur that can follow Enter or Escape (its handler still sees
  // the old state).
  const renaming = useRef<string | null>(null);

  const handleRenameSession = (e: React.MouseEvent, id: string, title: string) => {
    e.stopPropagation();
    renaming.current = id;
    setEditingSessionId(id);
    setEditTitle(title);
  };

  // Enter or leaving the field saves, Escape cancels. The editor closes at once: the sessions
  // listener shows the new title right away, so nothing waits for the server.
  const submitRename = (e: React.KeyboardEvent | React.FocusEvent, id: string) => {
    e.stopPropagation();
    if (e.type === "keydown") {
      const key = (e as React.KeyboardEvent).key;
      if (key === "Escape") { renaming.current = null; setEditingSessionId(null); }
      if (key !== "Enter") return;
    }
    if (renaming.current !== id) return;
    renaming.current = null;
    setEditingSessionId(null);
    const title = editTitle.trim().slice(0, 200);
    if (!title || title === sessions.find(s => s.id === id)?.sessionTitle) return;
    updateDoc(doc(db, "mindspark_sessions", id), { sessionTitle: title })
      .catch(() => toast.error("Couldn't rename that chat."));
  };

  // A ref, not just state: two Enters in the same moment would both see isGenerating === false.
  const sendingRef = useRef(false);
  const handleSend = async (e?: React.FormEvent, presetPrompt?: string) => {
    if (e) e.preventDefault();
    const promptText = (presetPrompt || input).trim();
    if (!promptText || tokens <= 0 || !user || isGenerating || sendingRef.current) return;
    sendingRef.current = true;

    setInput("");
    setPendingText(promptText);
    setIsGenerating(true);
    try {
      // The server checks the message, generates the full reply, checks it again, then saves both
      const res = await httpsCallable<Record<string, unknown>, {
        sessionId: string; messageId: string; sparksLeft: number; crisis: boolean;
        reply: string; safetyFlag: string; projectCards: ProjectCard[];
      }>(functions, "sendMindsparkMessage")({
        sessionId: sessionId || null,
        handoffSessionId: sessionId ? null : handoffSessionId,
        persona: agentType,
        text: promptText,
      });
      setTokens(res.data.sparksLeft);
      setJustSent({
        sessionId: res.data.sessionId,
        navigating: !sessionId,
        messages: [
          { id: `sent-${res.data.messageId}`, sender: "User", text: promptText, safetyFlag: res.data.crisis ? "CrisisMode" : "None" },
          { id: res.data.messageId, sender: "AI", text: res.data.reply, safetyFlag: res.data.safetyFlag, projectCards: res.data.projectCards || [] },
        ],
      });
      setAnimatingId(res.data.messageId);
      if (res.data.crisis) setCrisisDismissed(false);
      if (!sessionId) router.replace(`/mindspark/chat?agent=${agentType}&session=${res.data.sessionId}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error(error);
      setInput(promptText);
      toast.error(errorText(error, `Couldn't reach ${counselor}. Try again.`));
    } finally {
      setPendingText(null);
      setIsGenerating(false);
      sendingRef.current = false;
    }
  };

  const reportReply = async (messageId: string) => {
    if (!sessionId) return;
    if (!await confirmAction({ title: "Report this reply?", description: "The SUper team will review this AI reply.", confirmLabel: "Report" })) return;
    try {
      await httpsCallable(functions, "reportMindsparkReply")({ sessionId, messageId });
      toast.success("Thanks. The SUper team will review this reply.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      toast.error(errorText(err, "Could not report this reply."));
    }
  };

  const joinProject = async (projectId: string) => {
    try {
      await httpsCallable(functions, "joinProject")({ projectId });
      toast.success("Joined the project!");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      toast.error(errorText(err, "Could not join the project."));
    }
  };

  const [switchOpen, setSwitchOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const switchCounselor = (next: string) => {
    setSwitchOpen(false);
    // Context handoff: the next counselor starts from this session's summary + last 20 messages
    router.push(`/mindspark/chat?agent=${next}${sessionId ? `&handoff=${sessionId}` : ""}`);
  };

  const generateReport = async () => {
    if (!sessionId || !user) return;
    if (tokens < 2) {
      toast.error("You need 2 AI Sparks to generate a report.");
      return;
    }
    setGeneratingReport(true);
    try {
      const res = await httpsCallable<{ sessionId: string }, { reportId: string }>(functions, "generateMindsparkReport")({ sessionId });
      setTokens(t => Math.max(0, t - 2));
      const snap = await getDoc(doc(db, "mindspark_reports", res.data.reportId));
      if (snap.exists()) setReport({ id: snap.id, ...snap.data() } as SavedReport);
      toast.success("Report saved to your Private Vault!");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error(errorText(e, "Error generating report."));
    } finally {
      setGeneratingReport(false);
    }
  };

  const shareReport = async () => {
    if (!report) return;
    setSharing(true);
    try {
      const res = await httpsCallable<Record<string, unknown>, { quarantined: boolean }>(functions, "createPost")({
        postType: "Moment",
        content: `${stripMarkdown(report.generatedTitle)}\n\n${stripMarkdown(report.theVerdict)}`,
        linkedReportId: report.id,
        tags: [],
        media: [],
      });
      toast.success(res.data.quarantined
        ? "Shared. It will appear in the feed after a quick safety review."
        : "Shared to the Community feed!");
      setReport(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error(errorText(e, "Could not share the report."));
    } finally {
      setSharing(false);
    }
  };

  // Session list: the sidebar on larger screens, a "History" sheet on phones.
  const sessionsPanel = (
    <>
    <div className="shrink-0 border-b border-border p-4">
      <Button onClick={() => { setHistoryOpen(false); handleNewChat(); }} className="w-full">
        <Plus data-icon="inline-start" /> New chat
      </Button>
    </div>
    <div className="flex-1 overflow-y-auto p-4 space-y-2">
      <p className="mb-2 px-2 text-xs font-semibold text-muted-foreground">{counselor} sessions</p>
      {counselorSessions.length === 0 && <p className="px-2 text-sm text-muted-foreground">No sessions with {counselor} yet.</p>}
      {counselorSessions.map(s => (
        <div key={s.id} onClick={() => { setHistoryOpen(false); router.push(`/mindspark/chat?agent=${s.aiPersona}&session=${s.id}`); }} className={`group relative cursor-pointer rounded-xl p-3 transition-colors ${sessionId === s.id ? "bg-muted" : "hover:bg-muted/60"}`}>
          {editingSessionId === s.id ? (
            <input
              autoFocus
              aria-label="Chat name"
              maxLength={200}
              className="-mx-1.5 block w-[calc(100%+0.75rem)] rounded-md bg-card px-1.5 text-sm font-semibold outline-none ring-2 ring-primary/30"
              value={editTitle}
              onFocus={e => e.target.select()}
              onChange={e => setEditTitle(e.target.value)}
              onKeyDown={e => submitRename(e, s.id)}
              onBlur={e => submitRename(e, s.id)}
              onClick={e => e.stopPropagation()}
            />
          ) : (
            <p className="truncate pr-12 text-sm font-semibold">{s.sessionTitle}</p>
          )}
          <p className="text-xs text-muted-foreground truncate">{s.lastMessagePreview || <span>{PERSONA_NAMES[s.aiPersona] || "MindSpark"}</span>}</p>
          <div className={`absolute top-1/2 right-2 -translate-y-1/2 gap-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 ${editingSessionId === s.id ? "hidden" : "flex"}`}>
            <button onClick={(e) => handleRenameSession(e, s.id, s.sessionTitle)} className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-white rounded-md transition-colors" title="Rename">
              <Edit2 className="w-3.5 h-3.5" />
            </button>
            <button onClick={(e) => deleteSession(e, s.id)} className="p-1.5 text-muted-foreground hover:text-destructive hover:bg-white rounded-md transition-colors" title="Delete">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
    </>
  );

  return (
    <div className="mx-auto flex h-[calc(100dvh-11rem)] w-full max-w-7xl gap-6 md:h-[calc(100dvh-8rem)] md:pb-6">

      {/* 1. Left Sidebar (History) */}
      <div className="hidden w-64 shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card md:flex">
        {sessionsPanel}
      </div>

      {/* 2. Main Chat Area */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card">

        {/* Chat Header */}
        <div className="z-10 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-3 sm:h-16 sm:gap-3 md:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/mindspark">
              <Button variant="ghost" size="icon-sm" className="-ml-1 text-muted-foreground md:hidden" aria-label="Back to MindSpark">
                <ArrowLeft />
              </Button>
            </Link>
            <div className="flex min-w-0 items-center gap-3">
              <div className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:flex">
                <Sparkles className="size-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base leading-tight font-bold">{counselor}</h2>
                <p className="hidden max-w-48 truncate text-xs text-muted-foreground sm:block">
                  {sessions.find(s => s.id === sessionId)?.sessionTitle || "AI Counselor"}
                </p>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Button onClick={generateReport} disabled={generatingReport || !sessionId} variant="outline" size="sm" className="hidden lg:inline-flex" title="Turns this conversation into a saved report. Uses 2 Sparks.">
              <FileText data-icon="inline-start" /> {generatingReport ? "Generating…" : "Make report"}
            </Button>
            <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
              <DialogTrigger render={<Button variant="ghost" size="sm" className="md:hidden" aria-label="Sessions"><History data-icon="inline-start" /></Button>} />
              <DialogContent className="flex max-h-[80dvh] flex-col gap-0 overflow-hidden p-0 pt-10 sm:max-w-sm">
                <DialogTitle className="sr-only">{counselor} sessions</DialogTitle>
                {sessionsPanel}
              </DialogContent>
            </Dialog>
            <Popover open={switchOpen} onOpenChange={setSwitchOpen}>
              <PopoverTrigger render={<Button variant="ghost" size="sm" aria-label="Switch counselor"><Repeat data-icon="inline-start" /><span className="hidden sm:inline">Switch</span></Button>} />
              <PopoverContent align="end" className="w-72 p-1.5">
                <p className="px-2.5 pt-1.5 pb-2 text-xs text-muted-foreground">
                  {sessionId ? "The new counselor reads this conversation first." : "Talk to a different counselor."}
                </p>
                {Object.keys(PERSONA_NAMES).filter(k => k !== agentType).map(k => (
                  <button key={k} type="button" onClick={() => switchCounselor(k)} className="flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted">
                    <span className="text-sm font-semibold">{PERSONA_NAMES[k]}</span>
                    <span className="text-xs text-muted-foreground">{PERSONA_BLURBS[k]}</span>
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <div className="flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-sm" title={`${tokens} of ${SPARKS_PER_DAY} Sparks left today`}>
              <Zap className="size-4 text-primary" />
              <span className="font-semibold">{tokens}</span>
              <span className="hidden text-muted-foreground sm:inline">Sparks</span>
            </div>
          </div>
        </div>

        {/* Crisis Mode: fixed helpline card (not AI-written), pinned while the session has a crisis message */}
        {inCrisis && !crisisDismissed && (
          <div className="mx-6 mt-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 shrink-0">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-bold text-lg">You&apos;re not alone.</p>
                <p className="text-sm font-medium text-muted-foreground mt-1">
                  Talk to a parent, teacher or school counselor you trust. You can also call:
                </p>
              </div>
              <button onClick={() => setCrisisDismissed(true)} className="p-1 text-muted-foreground hover:text-foreground" title="Hide">
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {helplines.map(h => (
                <li key={`${h.name}-${h.phone}`}>
                  <a href={`tel:${h.phone.replace(/\s/g, "")}`} className="flex items-center gap-3 rounded-xl bg-white border border-border px-4 py-3 font-bold hover:border-primary">
                    <Phone className="w-4 h-4 text-primary" />
                    <span>{h.name}: {h.phone}</span>
                    {h.hours && <span className="ml-auto text-xs font-medium text-muted-foreground">{h.hours}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Chat Messages */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {hasOlder && (
            <div className="flex justify-center">
              <Button variant="ghost" onClick={() => setPageCount(p => p + 1)} className="text-muted-foreground">
                Load older messages
              </Button>
            </div>
          )}

          {shownMessages.length === 0 && !pendingText && (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
              <div className="w-16 h-16 bg-primary/10 rounded-3xl flex items-center justify-center mb-6">
                <Sparkles className="w-8 h-8 text-primary" />
              </div>
              <h3 className="text-2xl font-bold mb-2">Hello, {user?.displayName?.split(" ")[0] || "there"}!</h3>
              <p className="text-muted-foreground font-medium mb-8">
                I&apos;m {counselor}.{handoffSessionId ? " I've read your previous conversation, so we can pick up from there." : " Tell me what you're working on or pick a topic below to get started."}
              </p>

              {/* Blank State: Prompt Starters */}
              <div className="flex flex-col gap-3 w-full">
                {(PERSONA_STARTERS[agentType] || PERSONA_STARTERS.activity).map(p => (
                  <Button key={p} onClick={() => handleSend(undefined, p)} disabled={tokens <= 0 || isGenerating} variant="outline" className="w-full justify-start h-auto py-4 whitespace-normal text-left">
                    &quot;{p}&quot;
                  </Button>
                ))}
              </div>
            </div>
          )}

          {shownMessages.map((msg) => (
            <div key={msg.id} className={`flex flex-col ${msg.sender === "User" ? "items-end" : "items-start"}`}>
              <div className={`max-w-[80%] rounded-3xl px-6 py-4 shadow-xs ${
                msg.sender === "User"
                  ? "bg-primary text-primary-foreground rounded-br-sm"
                  : "bg-secondary text-foreground rounded-bl-sm border border-border/50"
              }`}>
                {msg.sender === "User" ? (
                  <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                ) : msg.id === animatingId ? (
                  <Typewriter text={msg.text} onDone={() => setAnimatingId(null)} />
                ) : (
                  <ChatMarkdown text={msg.text} />
                )}
              </div>

              {/* ActivitySpark: server-validated project cards with a live Join button */}
              {msg.sender === "AI" && msg.projectCards && msg.projectCards.length > 0 && msg.id !== animatingId && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 max-w-[80%] w-full">
                  {msg.projectCards.map(card => (
                    <div key={card.id} className="rounded-2xl border border-border bg-white p-4 flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-secondary overflow-hidden shrink-0">
                        {card.logoUrl && <StorageImage src={card.logoUrl} alt="" size={40} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <Link href={`/projects/${card.id}`} className="font-bold truncate block hover:underline">{card.name}</Link>
                        <p className="text-xs font-bold text-primary">{card.category}</p>
                      </div>
                      <Button size="sm" onClick={() => joinProject(card.id)}>Join</Button>
                    </div>
                  ))}
                </div>
              )}

              {msg.sender === "AI" && msg.id !== animatingId && (
                <button onClick={() => reportReply(msg.id)} className="mt-1 ml-3 flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-destructive" title="Report this reply">
                  <Flag className="w-3 h-3" /> Report
                </button>
              )}
            </div>
          ))}

          {pendingText && (
            <div className="flex justify-end">
              <div className="max-w-[80%] rounded-3xl rounded-br-sm px-6 py-4 bg-primary text-primary-foreground opacity-70">
                <p className="font-medium leading-relaxed whitespace-pre-wrap">{pendingText}</p>
              </div>
            </div>
          )}
          {isGenerating && (
            <div className="flex justify-start">
              <div className="max-w-[80%] bg-secondary text-foreground rounded-3xl rounded-bl-sm px-6 py-4 border border-border/50 shadow-xs">
                <div className="flex items-center gap-3 text-muted-foreground font-bold">
                  <RefreshCw className="w-4 h-4 animate-spin" /> {counselor} is thinking…
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Chat Input */}
        <div className="p-4 bg-white border-t border-border shrink-0">
          <form onSubmit={handleSend} className="relative">
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={2000}
              placeholder={tokens <= 0 ? "You have used all your AI Sparks for today." : `Message ${counselor}…`}
              className="h-16 pl-6 pr-16 bg-secondary border-transparent focus-visible:ring-primary focus-visible:bg-white transition-colors text-base font-medium shadow-inner"
              disabled={isGenerating || tokens <= 0}
            />
            <Button
              type="submit"
              size="icon"
              disabled={!input.trim() || isGenerating || tokens <= 0}
              className="absolute inset-y-0 right-2 my-auto size-12 rounded-2xl shadow-lg"
            >
              <Send className="w-5 h-5" />
            </Button>
          </form>
          <p className="mt-2 text-center text-xs font-medium text-muted-foreground">{counselor} is an AI and can make mistakes.</p>
        </div>
      </div>

      {/* 3. Saved Report (rendered from the structured report document) */}
      {report && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setReport(null)}>
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-3xl border border-border p-8 space-y-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 bg-primary/10 rounded-2xl flex items-center justify-center text-primary shrink-0">
                <LayoutDashboard className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-2xl font-bold leading-tight">{stripMarkdown(report.generatedTitle)}</h3>
                <p className="text-xs font-bold text-muted-foreground mt-1">{new Date().toLocaleDateString([], { dateStyle: "medium" })} · Saved to your Private Vault</p>
              </div>
            </div>
            <p className="text-lg font-bold leading-snug">{stripMarkdown(report.theVerdict)}</p>
            {report.reasoningBullets.length > 0 && (
              <div>
                <h4 className="font-bold mb-2">Why</h4>
                <ul className="list-disc pl-5 space-y-1 text-sm font-medium text-muted-foreground">
                  {report.reasoningBullets.map((b, i) => <li key={i}>{stripMarkdown(b)}</li>)}
                </ul>
              </div>
            )}
            {report.nextSteps.length > 0 && (
              <div>
                <h4 className="font-bold mb-2">Next steps</h4>
                <ol className="space-y-3">
                  {report.nextSteps.map((step, idx) => (
                    <li key={idx} className="flex gap-3 text-sm font-medium items-start">
                      <span className="w-7 h-7 rounded-xl bg-secondary flex items-center justify-center font-bold shrink-0">{idx + 1}</span>
                      <span className="leading-relaxed">{stripMarkdown(step)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <Button onClick={shareReport} disabled={sharing} className="flex-1">
                {sharing ? "Sharing…" : "Share to Community"}
              </Button>
              <Button onClick={() => setReport(null)} variant="outline">
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const PERSONA_NAMES: Record<string, string> = { major: "MajorSpark", activity: "ActivitySpark", uni: "UniSpark" };
// Suggested first messages, one set per counselor.
const PERSONA_STARTERS: Record<string, string[]> = {
  major: ["Which majors fit my interests?", "What careers does a Biology degree lead to?", "Compare Computer Science vs Data Science for me."],
  activity: ["Review my extracurricular portfolio.", "Help me brainstorm a unique passion project.", "Which projects on SUper fit my goals?"],
  uni: ["Help me build a balanced university list.", "What do top universities look for in applicants?", "Which universities are strong in my field?"],
};
const PERSONA_BLURBS: Record<string, string> = {
  major: "Majors and career paths that fit your interests.",
  activity: "Projects, clubs and events for your goals.",
  uni: "A balanced list of reach, match and safety schools.",
};

export default function MindSparkChatPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-[calc(100vh-8rem)] text-muted-foreground font-bold">Loading AI…</div>}>
      <ChatInterface />
    </Suspense>
  );
}
