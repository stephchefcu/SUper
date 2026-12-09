"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ProfileSection } from "@/components/profile-editor";

// What's still missing from the profile score, in the same five checks the server scores (20% each,
// onUserUpdate in functions/src/accounts.ts), and which part of the profile adds it.
export type MissingItem = { key: "photo" | "bio" | "studies" | "skills" | "links"; section: ProfileSection; n?: number };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function profileMissing(user: { photoURL?: string | null; userData?: Record<string, any> } | null): MissingItem[] {
  const d = user?.userData || {};
  const skills = Array.isArray(d.skills) ? d.skills.length : 0;
  const hasLinks = d.hasLinks === true || Object.values(d.externalLinks || {}).some(Boolean);
  const items: (MissingItem | false)[] = [
    !(d.avatarUrl || d.photoURL || user?.photoURL) && { key: "photo", section: "about" },
    !d.bio && { key: "bio", section: "about" },
    !(d.intendedMajor && d.dreamUniversity) && { key: "studies", section: "studies" },
    skills < 3 && { key: "skills", section: "studies", n: 3 - skills },
    !hasLinks && { key: "links", section: "links" },
  ];
  return items.filter((x): x is MissingItem => !!x);
}

// Server-computed profile completion (Progressive Onboarding). 60% is the Collab gate.
// A quiet grey panel with a thin ruby bar and what's left to add; hidden at 100%. Each item either
// opens that part of the profile (onEdit, on /profile) or links there (`/profile?edit=…`).
export function ProfileCompletionCard({ score, missing, onEdit }: {
  score: number;
  missing: MissingItem[];
  onEdit?: (section: ProfileSection) => void;
}) {
  const t = useTranslations("profileCompletion");
  if (score >= 100) return null;
  const row = "flex w-full items-center gap-2 py-1.5 text-left text-sm font-semibold text-primary hover:underline";
  const text = (m: MissingItem) => {
    switch (m.key) {
      case "photo": return t("missingPhoto");
      case "bio": return t("missingBio");
      case "studies": return t("missingStudies");
      case "skills": return t("missingSkills", { n: m.n ?? 3 });
      case "links": return t("missingLinks");
    }
  };
  return (
    <section className="rounded-2xl bg-secondary p-5">
      <p className="font-semibold">{t("done", { score })}</p>
      <div className="my-3 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label={t("aria")}>
        <div className="h-full rounded-full bg-primary transition-all duration-700" style={{ width: `${score}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">{score >= 60 ? t("almost") : t("reach60")}</p>
      {missing.length > 0 && (
        <ul className="mt-2">
          {missing.map((m) => (
            <li key={m.key}>
              {onEdit ? (
                <button type="button" onClick={() => onEdit(m.section)} className={row}>
                  <span className="flex-1">{text(m)}</span><ChevronRight className="size-4" />
                </button>
              ) : (
                <Link href={`/profile?edit=${m.section}`} className={row}>
                  <span className="flex-1">{text(m)}</span><ChevronRight className="size-4" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
