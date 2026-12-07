"use client";

// Club settings shared by "Start a club" and the club's Manage page: the kind of club (student
// group or official club), who can join (with up to two questions) and an optional branch.
import { Input } from "@/components/ui/input";
import { FilterSelect } from "@/components/filter-select";
import { useSettings } from "@/lib/useSettings";
import { t } from "@/i18n/translate";

export type ClubType = "group" | "official";
export type JoinPolicy = "open" | "approve" | "invite";

/** The badge on a club: Official club or Student group (older clubs without a type are official). */
// Official clubs in the ruby accent, as a soft tint so a page of club cards isn't a wall of solid ruby.
export function ClubBadge({ clubType, className = "" }: { clubType?: string; className?: string }) {
  const official = clubType !== "group";
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${official ? "bg-primary/10 text-primary" : "bg-secondary text-secondary-foreground"} ${className}`}>
      {official ? t("clubs.official") : t("clubs.group")}
    </span>
  );
}

export function ClubTypePicker({ value, onChange }: { value: ClubType; onChange: (v: ClubType) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("clubs.typeLabel")}>
      {(["group", "official"] as const).map((type) => {
        const on = value === type;
        return (
          <button key={type} type="button" role="radio" aria-checked={on} onClick={() => onChange(type)}
            className={`flex flex-col gap-2 rounded-2xl border-2 p-4 text-left transition-colors ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted"}`}>
            <span className="flex items-center justify-between gap-2">
              <span className="font-semibold text-heading">{t(`clubs.types.${type}.title`)}</span>
              <span className="text-xs font-semibold text-muted-foreground">{t(`clubs.types.${type}.when`)}</span>
            </span>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {[1, 2, 3].map((n) => <li key={n}>✓ {t(`clubs.types.${type}.p${n}`)}</li>)}
            </ul>
          </button>
        );
      })}
    </div>
  );
}

export function JoinSettings({ policy, questions, branch, onPolicy, onQuestions, onBranch }: {
  policy: JoinPolicy; questions: string[]; branch: string;
  onPolicy: (v: JoinPolicy) => void; onQuestions: (v: string[]) => void; onBranch: (v: string) => void;
}) {
  const { settings } = useSettings();
  const qs = [questions[0] || "", questions[1] || ""];
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("clubs.whoCanJoin")}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("clubs.whoCanJoin")}>
          {(["open", "approve", "invite"] as const).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={policy === p} onClick={() => onPolicy(p)}
              className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${policy === p ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
              {t(`clubs.policy.${p}`)}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t(`clubs.policyHint.${policy}`)}</p>
      </div>
      {policy === "approve" && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("clubs.questions")}</p>
          {qs.map((q, i) => (
            <Input key={i} value={q} maxLength={150} placeholder={t(i === 0 ? "clubs.questionPlaceholder1" : "clubs.questionPlaceholder2")}
              aria-label={t("clubs.questionN", { n: i + 1 })}
              onChange={(e) => { const next = [...qs]; next[i] = e.target.value; onQuestions(next); }} />
          ))}
          <p className="text-xs text-muted-foreground">{t("clubs.questionsHint")}</p>
        </div>
      )}
      <div className="max-w-sm">
        <FilterSelect label={t("clubs.branch")} value={branch} onChange={onBranch} className="sm:w-full"
          options={[{ value: "", label: t("clubs.allBranches") }, ...settings.branches.map((b) => ({ value: b, label: b }))]} />
        <p className="mt-1.5 text-xs text-muted-foreground">{t("clubs.branchHint")}</p>
      </div>
    </div>
  );
}
