"use client";

// View: Terms & Privacy. Public (no login needed). The text is Markdown from /legal, edited and
// published by admins in System Settings > Legal. Raw HTML in the Markdown is not rendered.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import { doc, getDoc } from "firebase/firestore";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Wordmark } from "@/components/auth-shell";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

export type LegalKind = "terms" | "privacy";
export const LEGAL_TITLES: Record<LegalKind, string> = { terms: "Terms of Service", privacy: "Privacy Policy" };

export function LegalMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="space-y-4 leading-relaxed text-foreground/90 [&_h1]:font-brand [&_h1]:text-3xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h2]:pt-4 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:tracking-tight [&_h3]:font-bold [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:text-primary [&_a]:underline">
      <ReactMarkdown>{markdown}</ReactMarkdown>
    </div>
  );
}

// Rendered on the server when the page could read /legal there (initial); otherwise loaded here.
export interface LegalInitial { version?: string; lastUpdatedMs?: number | null; bodyMarkdown?: string }

export function LegalDocument({ kind, initial }: { kind: LegalKind; initial?: LegalInitial | null }) {
  const router = useRouter();
  const [data, setData] = useState<{ version?: string; lastUpdated?: Date; bodyMarkdown?: string } | null>(
    initial ? { version: initial.version, lastUpdated: initial.lastUpdatedMs ? new Date(initial.lastUpdatedMs) : undefined, bodyMarkdown: initial.bodyMarkdown } : null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (initial) return;
    getDoc(doc(db, "legal", kind))
      .then((snap) => {
        const d = snap.data();
        setData({ version: d?.version, lastUpdated: d?.lastUpdated?.toDate?.(), bodyMarkdown: d?.bodyMarkdown });
      })
      .catch(() => setFailed(true));
  }, [kind, initial]);

  const goBack = () => (window.history.length > 1 ? router.back() : router.push("/"));

  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-6">
          <Link href="/" aria-label="SUper home"><Wordmark className="text-xl" /></Link>
          <nav className="inline-flex rounded-xl bg-secondary p-1">
            {(Object.keys(LEGAL_TITLES) as LegalKind[]).map((k) => (
              <Link key={k} href={`/${k}`} aria-current={k === kind ? "page" : undefined}
                className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${k === kind ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                {LEGAL_TITLES[k]}
              </Link>
            ))}
          </nav>
          {data?.version && (
            <p className="text-sm text-muted-foreground">
              {t("legal.version", { version: data.version })}{data.lastUpdated ? ` · ${t("legal.updated", { date: formatDate(data.lastUpdated, { dateStyle: "medium" }) })}` : ""}
            </p>
          )}
        </header>

        <main>
          {failed ? (
            <p className="text-muted-foreground">{t("legal.loadFailed")}</p>
          ) : !data ? (
            <p className="text-muted-foreground">{t("common.loading")}</p>
          ) : data.bodyMarkdown ? (
            <LegalMarkdown markdown={data.bodyMarkdown} />
          ) : (
            <p className="text-muted-foreground">The {LEGAL_TITLES[kind]} has not been published yet.</p>
          )}
        </main>

        <Button variant="ghost" onClick={goBack} className="-ml-3"><ArrowLeft data-icon="inline-start" /> Back</Button>
      </div>
    </div>
  );
}
