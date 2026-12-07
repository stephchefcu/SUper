"use client";

import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { Segmented } from "@/components/segmented";
import { BarList, Columns, InsightCard, StatTile } from "@/components/insights-charts";
import { percent } from "@/lib/insights";
import { errorText } from "@/lib/errors";

type Count = { label: string; count: number };
interface UsageStats {
  days: number;
  today: string;
  dau: number;
  wau: number;
  mau: number;
  series: { day: string; active: number; pageViews: number; signUps: number }[];
  pages: Count[];
  features: Count[];
  languages: Count[];
  funnel: { accounts: number; withUsername: number; profile60: number; firstEvent: number; firstPost: number; firstProjectRequest: number; telegramStarted: number };
}

// What the server counts (successful calls), in plain words. Anything else shows its function name.
const FEATURES: Record<string, string> = {
  joinEvent: "Event registrations", leaveEvent: "Registrations cancelled", checkInTicket: "Tickets scanned",
  rateEvent: "Event ratings", saveEventReport: "Event reports", submitEvent: "Events submitted",
  createPost: "Posts and threads", editPost: "Post edits", createComment: "Comments and replies",
  sendTopicMessage: "Topic chat messages", requestTopic: "Topics requested", toggleFollow: "Follows and unfollows",
  applyToCollab: "“Looking for” applications", decideCollabApplicant: "“Looking for” decisions",
  joinProject: "Project join requests", applyForRole: "Role applications", submitProject: "Projects submitted",
  startGame: "Game runs", submitGuess: "WordSprint guesses", submitGameScore: "Scores saved",
  sendMindsparkMessage: "MindSpark messages", generateMindsparkReport: "MindSpark reports",
  createTelegramLink: "Telegram connects started", unlinkTelegram: "Telegram disconnects", signInWithTelegram: "Telegram sign-ins",
  updateProfile: "Profile edits", claimUsername: "Usernames picked", reportContent: "Content reports", submitFeedback: "Feedback sent",
};
const PAGES: Record<string, string> = {
  "/dashboard": "Home", "/welcome": "Welcome", "/events": "Events", "/events/[id]": "An event",
  "/events/create": "Create event", "/projects": "Projects", "/projects/[id]": "A project", "/projects/create": "Start a project", "/clubs": "Clubs", "/clubs/[id]": "A club", "/clubs/create": "Start a club",
  "/community": "Community", "/sugram": "SUgram", "/sugram/thread/[id]": "A SUgram thread", "/minigames": "Games",
  "/mindspark": "MindSpark", "/mindspark/chat": "MindSpark chat", "/profile": "Own profile", "/profile/[id]": "Someone's profile",
  "/@[user]": "Someone's profile (@link)",
};
const LANGUAGES: Record<string, string> = { en: "English", uz: "O‘zbekcha", ru: "Русский" };

const pageLabel = (path: string) =>
  PAGES[path] || (path.startsWith("/minigames/") ? `Game: ${path.slice(11)}` : path.startsWith("/sugram/") ? `SUgram topic: ${path.slice(8)}` : path);
const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// Admin > Usage: how students use SUper, counted inside SUper (no third-party tracking). Days are
// Tashkent days; admins aren't counted.
export function AdminUsageView() {
  const [days, setDays] = useState<"14" | "30" | "90">("30");
  const [data, setData] = useState<UsageStats | null>(null);
  const [error, setError] = useState("");

  const pickDays = (d: typeof days) => { setDays(d); setData(null); setError(""); };
  useEffect(() => {
    httpsCallable<{ days: number }, UsageStats>(functions, "adminUsageStats")({ days: Number(days) })
      .then((res) => setData(res.data))
      .catch((e) => setError(errorText(e, "Couldn't load usage. Try again in a minute.")));
  }, [days]);

  const f = data?.funnel;
  const funnel = f ? [
    { label: "Created an account", count: f.accounts },
    { label: "Picked a username", count: f.withUsername },
    { label: "Profile 60% or more", count: f.profile60 },
    { label: "Registered for an event*", count: f.firstEvent },
    { label: "Posted*", count: f.firstPost },
    { label: "Asked to join a project*", count: f.firstProjectRequest },
    { label: "Started connecting Telegram*", count: f.telegramStarted },
  ] : [];

  return (
    <div className="space-y-6 p-5 md:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold tracking-tight">Usage</h2>
          <p className="text-sm text-muted-foreground">How students use SUper. Counted inside SUper: no third-party tracking, no IP addresses, admins not counted.</p>
        </div>
        <Segmented value={days} onChange={pickDays} className="shrink-0" options={[{ value: "14", label: "14 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!data && !error && <p className="py-12 text-center text-muted-foreground">Loading usage…</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatTile label="Active today" value={data.dau} hint={`Students who opened SUper on ${shortDay(data.today)}`} />
            <StatTile label="Active this week" value={data.wau} hint="Last 7 days" />
            <StatTile label="Active this month" value={data.mau} hint={data.mau ? `${percent(data.wau, data.mau)}% of them this week` : "Last 30 days"} />
            <StatTile label="New accounts" value={data.series.reduce((s, d) => s + d.signUps, 0)} hint={`In the last ${data.days} days`} />
          </div>

          <InsightCard title="Active students per day" description="Each student counts once a day.">
            <Columns bins={data.series.map((d) => ({ label: shortDay(d.day), count: d.active }))} empty="No activity recorded yet." ariaLabel="Active students per day" />
          </InsightCard>

          <div className="grid gap-x-10 gap-y-10 lg:grid-cols-2">
            <InsightCard title="Most opened pages" description="By page type; ids and content are never recorded.">
              <BarList items={data.pages.map((p) => ({ label: pageLabel(p.label), count: p.count }))} empty="No page views yet." />
            </InsightCard>
            <InsightCard title="What students do" description="Completed actions in this period.">
              <BarList items={data.features.map((a) => ({ label: FEATURES[a.label] || a.label, count: a.count }))} empty="No actions yet." />
            </InsightCard>
            <InsightCard title="Getting started" description="All accounts so far. * counted since usage tracking began.">
              <ul className="space-y-2.5">
                {funnel.map((step) => (
                  <li key={step.label} className="text-sm">
                    <div className="flex justify-between gap-3">
                      <span>{step.label}</span>
                      <span className="shrink-0 font-semibold tabular-nums">{step.count} <span className="font-normal text-muted-foreground">· {percent(step.count, funnel[0].count)}%</span></span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-secondary">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${percent(step.count, funnel[0].count)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </InsightCard>
            <InsightCard title="Language" description="The language active students use SUper in (once per student per day).">
              <BarList items={data.languages.map((l) => ({ label: LANGUAGES[l.label] || l.label, count: l.count }))} empty="No activity yet." />
            </InsightCard>
          </div>
        </>
      )}
    </div>
  );
}
