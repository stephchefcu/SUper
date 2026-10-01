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

export type LegalKind = "terms" | "privacy";
export const LEGAL_TITLES: Record<LegalKind, string> = { terms: "Terms of Service", privacy: "Privacy Policy" };

export function LegalMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="space-y-4 leading-relaxed text-foreground/90 [&_h1]:text-3xl [&_h1]:font-black [&_h2]:text-xl [&_h2]:font-bold [&_h2]:pt-4 [&_h3]:font-bold [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:text-primary [&_a]:underline">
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
      <div className="max-w-3xl mx-auto space-y-8">
        <header className="space-y-6">
          <Link href="/" className="text-2xl font-black tracking-tight"><span className="text-primary">SU</span>per</Link>
          <nav className="flex gap-2">
            {(Object.keys(LEGAL_TITLES) as LegalKind[]).map((k) => (
              <Link key={k} href={`/${k}`}>
                <Button variant={k === kind ? "default" : "secondary"} className="rounded-2xl font-bold">{LEGAL_TITLES[k]}</Button>
              </Link>
            ))}
          </nav>
          {data?.version && (
            <p className="text-sm text-muted-foreground font-medium">
              Version {data.version}{data.lastUpdated ? ` - Last updated ${data.lastUpdated.toLocaleDateString()}` : ""}
            </p>
          )}
        </header>

        <main className="bg-white border border-border rounded-3xl p-6 md:p-10">
          {failed ? (
            <p className="text-muted-foreground font-medium">This page could not be loaded. Please try again later.</p>
          ) : !data ? (
            <p className="text-muted-foreground font-medium">Loading...</p>
          ) : data.bodyMarkdown ? (
            <LegalMarkdown markdown={data.bodyMarkdown} />
          ) : (
            <p className="text-muted-foreground font-medium">The {LEGAL_TITLES[kind]} has not been published yet.</p>
          )}
        </main>

        <Button variant="ghost" onClick={goBack} className="rounded-2xl font-bold"><ArrowLeft className="w-4 h-4 mr-2" /> Back</Button>
      </div>
    </div>
  );
}
