"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Send, Sparkles, Zap, RefreshCw, Plus, Trash2, Edit2, LayoutDashboard, Flag, Phone, X } from "lucide-react";
import Link from "next/link";
import { useState, Suspense, useEffect, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { db, functions } from "@/lib/firebase";
import { doc, getDoc, updateDoc, collection, query, where, orderBy, onSnapshot, limit } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { confirmAction } from "@/components/app-dialogs";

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
  return <>{text.slice(0, shown)}</>;
}

function ChatInterface() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const agentType = searchParams.get("agent") || "activity"; // major, activity, uni
  const sessionId = searchParams.get("session");
  const handoffSessionId = searchParams.get("handoff");

  const { user } = useAuth();
  const helplines = useHelplines();

  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pageCount, setPageCount] = useState(1);
  const [hasOlder, setHasOlder] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);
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

  // 2. Session history (sidebar)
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
  }, [messages.length, pendingText, isGenerating, pageCount]);

  const inCrisis = messages.some(m => m.safetyFlag === "CrisisMode");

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
      toast.error(err?.message || "Could not delete the session.");
    }
  };

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  const handleRenameSession = (e: React.MouseEvent, id: string, title: string) => {
    e.stopPropagation();
    setEditingSessionId(id);
    setEditTitle(title);
  };

  const submitRename = async (e: React.KeyboardEvent | React.FocusEvent, id: string) => {
    e.stopPropagation();
    if (e.type === "keydown" && (e as React.KeyboardEvent).key !== "Enter") return;
    try {
      await updateDoc(doc(db, "mindspark_sessions", id), { sessionTitle: (editTitle || "Untitled").slice(0, 200) });
    } catch { /* keep the old title */ }
    setEditingSessionId(null);
  };

  const handleSend = async (e?: React.FormEvent, presetPrompt?: string) => {
    if (e) e.preventDefault();
    const promptText = (presetPrompt || input).trim();
    if (!promptText || tokens <= 0 || !user || isGenerating) return;

    setInput("");
    setPendingText(promptText);
    setIsGenerating(true);
    try {
      // The server checks the message, generates the full reply, checks it again, then saves both
      const res = await httpsCallable<Record<string, unknown>, {
        sessionId: string; messageId: string; sparksLeft: number; crisis: boolean;
      }>(functions, "sendMindsparkMessage")({
        sessionId: sessionId || null,
        handoffSessionId: sessionId ? null : handoffSessionId,
        persona: agentType,
        text: promptText,
      });
      setTokens(res.data.sparksLeft);
      setAnimatingId(res.data.messageId);
      if (res.data.crisis) setCrisisDismissed(false);
      if (!sessionId) router.replace(`/mindspark/chat?agent=${agentType}&session=${res.data.sessionId}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error(error);
      setInput(promptText);
      toast.error(error?.message || "Failed to connect to MindSpark.");
    } finally {
      setPendingText(null);
      setIsGenerating(false);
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
      toast.error(err?.message || "Could not report this reply.");
    }
  };

  const joinProject = async (projectId: string) => {
    try {
      await httpsCallable(functions, "joinProject")({ projectId });
      toast.success("Joined the project!");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      toast.error(err?.message || "Could not join the project.");
    }
  };

  const switchCounselor = () => {
    const next = ["major", "activity", "uni"].filter(o => o !== agentType)[0];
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
      toast.error(e?.message || "Error generating report.");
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
        content: `${report.generatedTitle}\n\n${report.theVerdict}`,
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
      toast.error(e?.message || "Could not share the report.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-8rem)] gap-6 pb-6 w-full max-w-7xl mx-auto">

      {/* 1. Left Sidebar (History) */}
      <div className="w-64 bg-white rounded-[40px] border border-border hidden md:flex flex-col overflow-hidden shrink-0">
        <div className="p-6 border-b border-border shrink-0">
          <Button onClick={handleNewChat} className="w-full rounded-2xl font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring">
            <Plus className="w-4 h-4 mr-2" /> New Chat
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-4 px-2">Recent Sessions</p>
          {sessions.length === 0 && <p className="text-sm text-muted-foreground px-2">No history.</p>}
          {sessions.map(s => (
            <div key={s.id} onClick={() => router.push(`/mindspark/chat?agent=${s.aiPersona}&session=${s.id}`)} className={`group relative p-3 rounded-2xl cursor-pointer transition-colors ${sessionId === s.id ? "bg-secondary" : "hover:bg-secondary/50"}`}>
              {editingSessionId === s.id ? (
                <input
                  autoFocus
                  className="w-full text-sm font-bold bg-white border border-border rounded px-2 py-0.5 outline-none"
                  value={editTitle}
                  onChange={e => setEditTitle(e.target.value)}
                  onKeyDown={e => submitRename(e, s.id)}
                  onBlur={e => submitRename(e, s.id)}
                  onClick={e => e.stopPropagation()}
                />
              ) : (
                <p className="font-bold text-sm truncate pr-12">{s.sessionTitle}</p>
              )}
              <p className="text-xs text-muted-foreground truncate">{s.lastMessagePreview || <span>{PERSONA_NAMES[s.aiPersona] || "MindSpark"}</span>}</p>
              <div className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 flex gap-1 transition-opacity">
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
      </div>

      {/* 2. Main Chat Area */}
      <div className="flex-1 flex flex-col bg-white rounded-[40px] border border-border overflow-hidden relative min-w-0">

        {/* Chat Header */}
        <div className="h-20 border-b border-border px-6 flex items-center justify-between bg-white z-10 shrink-0">
          <div className="flex items-center gap-4">
            <Link href="/mindspark">
              <Button variant="ghost" size="icon" className="rounded-2xl -ml-2 text-muted-foreground btn-spring md:hidden">
                <ArrowLeft className="w-5 h-5" />
              </Button>
            </Link>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-[1.25rem] bg-primary/10 text-primary flex items-center justify-center">
                <Sparkles className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-black text-xl leading-none mb-1">{PERSONA_NAMES[agentType] || "MindSpark"}</h2>
                <p className="text-xs font-bold text-muted-foreground truncate max-w-[12rem]">
                  {sessions.find(s => s.id === sessionId)?.sessionTitle || "AI Counselor"}
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={generateReport} disabled={generatingReport || !sessionId} variant="outline" className="hidden sm:flex rounded-2xl font-bold border-primary text-primary hover:bg-primary/10 btn-spring">
              {generatingReport ? "Generating..." : "Generate Report (2 Sparks)"}
            </Button>
            <Button onClick={switchCounselor} variant="outline" className="hidden sm:flex rounded-2xl font-bold border-border bg-white text-foreground hover:bg-secondary btn-spring">
              Switch Counselor
            </Button>
            <div className="flex items-center gap-1.5 bg-secondary px-4 py-2 rounded-2xl border border-border/50">
              <Zap className="w-4 h-4 text-primary" />
              <span className="text-sm font-bold">{tokens} / {SPARKS_PER_DAY} Sparks</span>
            </div>
          </div>
        </div>

        {/* Crisis Mode: fixed helpline card (not AI-written), pinned while the session has a crisis message */}
        {inCrisis && !crisisDismissed && (
          <div className="mx-6 mt-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 shrink-0">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-black text-lg">You&apos;re not alone.</p>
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
              <Button variant="ghost" onClick={() => setPageCount(p => p + 1)} className="rounded-2xl font-bold text-muted-foreground">
                Load older messages
              </Button>
            </div>
          )}

          {messages.length === 0 && !pendingText && (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
              <div className="w-16 h-16 bg-primary/10 rounded-[1.5rem] flex items-center justify-center mb-6">
                <Sparkles className="w-8 h-8 text-primary" />
              </div>
              <h3 className="text-2xl font-black mb-2">Hello, {user?.displayName?.split(" ")[0] || "there"}!</h3>
              <p className="text-muted-foreground font-medium mb-8">
                I&apos;m {PERSONA_NAMES[agentType] || "MindSpark"}.{handoffSessionId ? " I've read your previous conversation, so we can pick up from there." : " Tell me what you're working on or pick a topic below to get started."}
              </p>

              {/* Blank State: Prompt Starters */}
              <div className="flex flex-col gap-3 w-full">
                {["Review my extracurricular portfolio.", "Help me brainstorm a unique passion project.", "Compare Computer Science vs Data Science for me."].map(p => (
                  <Button key={p} onClick={() => handleSend(undefined, p)} disabled={tokens <= 0 || isGenerating} variant="outline" className="w-full justify-start h-auto py-4 px-6 rounded-2xl font-bold whitespace-normal text-left btn-spring">
                    &quot;{p}&quot;
                  </Button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`flex flex-col ${msg.sender === "User" ? "items-end" : "items-start"}`}>
              <div className={`max-w-[80%] rounded-[2rem] px-6 py-4 shadow-sm ${
                msg.sender === "User"
                  ? "bg-foreground text-background rounded-br-sm"
                  : "bg-secondary text-foreground rounded-bl-sm border border-border/50"
              }`}>
                <p className="font-medium leading-relaxed whitespace-pre-wrap">
                  {msg.id === animatingId ? <Typewriter text={msg.text} onDone={() => setAnimatingId(null)} /> : msg.text}
                </p>
              </div>

              {/* ActivitySpark: server-validated project cards with a live Join button */}
              {msg.sender === "AI" && msg.projectCards && msg.projectCards.length > 0 && msg.id !== animatingId && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 max-w-[80%] w-full">
                  {msg.projectCards.map(card => (
                    <div key={card.id} className="rounded-2xl border border-border bg-white p-4 flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-secondary overflow-hidden shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {card.logoUrl && <img src={card.logoUrl} alt="" className="w-full h-full object-cover" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <Link href={`/projects/${card.id}`} className="font-bold truncate block hover:underline">{card.name}</Link>
                        <p className="text-xs font-bold text-primary">{card.category}</p>
                      </div>
                      <Button size="sm" onClick={() => joinProject(card.id)} className="rounded-xl font-bold btn-spring">Join</Button>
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
              <div className="max-w-[80%] rounded-[2rem] rounded-br-sm px-6 py-4 shadow-sm bg-foreground text-background opacity-70">
                <p className="font-medium leading-relaxed whitespace-pre-wrap">{pendingText}</p>
              </div>
            </div>
          )}
          {isGenerating && (
            <div className="flex justify-start">
              <div className="max-w-[80%] bg-secondary text-foreground rounded-[2rem] rounded-bl-sm px-6 py-4 border border-border/50 shadow-sm">
                <div className="flex items-center gap-3 text-muted-foreground font-bold">
                  <RefreshCw className="w-4 h-4 animate-spin" /> MindSpark is thinking...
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
              placeholder={tokens <= 0 ? "You have used all your AI Sparks for today." : "Message MindSpark..."}
              className="rounded-2xl h-16 pl-6 pr-16 bg-secondary border-transparent focus-visible:ring-primary focus-visible:bg-white transition-colors text-base font-medium shadow-inner"
              disabled={isGenerating || tokens <= 0}
            />
            <Button
              type="submit"
              size="icon"
              disabled={!input.trim() || isGenerating || tokens <= 0}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-2xl w-12 h-12 bg-primary text-primary-foreground hover:bg-primary/90 btn-spring shadow-lg"
            >
              <Send className="w-5 h-5" />
            </Button>
          </form>
          <p className="mt-2 text-center text-xs font-medium text-muted-foreground">MindSpark is an AI and can make mistakes.</p>
        </div>
      </div>

      {/* 3. Saved Report (rendered from the structured report document) */}
      {report && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setReport(null)}>
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-[2rem] border border-border p-8 space-y-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 bg-primary/10 rounded-2xl flex items-center justify-center text-primary shrink-0">
                <LayoutDashboard className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-2xl font-black leading-tight">{report.generatedTitle}</h3>
                <p className="text-xs font-bold text-muted-foreground mt-1">{new Date().toLocaleDateString()} · Saved to your Private Vault</p>
              </div>
            </div>
            <p className="text-lg font-bold leading-snug">{report.theVerdict}</p>
            {report.reasoningBullets.length > 0 && (
              <div>
                <h4 className="font-black mb-2">Why</h4>
                <ul className="list-disc pl-5 space-y-1 text-sm font-medium text-muted-foreground">
                  {report.reasoningBullets.map((b, i) => <li key={i}>{b}</li>)}
                </ul>
              </div>
            )}
            {report.nextSteps.length > 0 && (
              <div>
                <h4 className="font-black mb-2">Next steps</h4>
                <ol className="space-y-3">
                  {report.nextSteps.map((step, idx) => (
                    <li key={idx} className="flex gap-3 text-sm font-medium items-start">
                      <span className="w-7 h-7 rounded-xl bg-secondary flex items-center justify-center font-black shrink-0">{idx + 1}</span>
                      <span className="leading-relaxed">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <Button onClick={shareReport} disabled={sharing} className="flex-1 rounded-2xl h-12 font-bold btn-spring">
                {sharing ? "Sharing..." : "Share to Community Feed"}
              </Button>
              <Button onClick={() => setReport(null)} variant="outline" className="rounded-2xl h-12 font-bold btn-spring">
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

export default function MindSparkChatPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-[calc(100vh-8rem)] text-muted-foreground font-bold">Loading AI...</div>}>
      <ChatInterface />
    </Suspense>
  );
}
