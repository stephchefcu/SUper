"use client";

// Branch and grade: pickers for the quick setup and profile settings, and the short
// "Grade 11 · Drujba" line shown on people cards and profiles.
import { useSettings, STUDENT_GRADES } from "@/lib/useSettings";
import { t } from "@/i18n/translate";

const ADMIN_GRADES = ["staff", "mentor"];

export const gradeLabel = (grade?: string | null) => (grade ? t(`grades.${grade}`) : "");

/** "Grade 11 · Drujba", or whichever part is set. */
export function branchGradeLine(p: { grade?: string | null; branch?: string | null }) {
  return [gradeLabel(p.grade), p.branch || ""].filter(Boolean).join(" · ");
}

function Chips({ label, options, value, onChange, name }: {
  label: string; name: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} name={name} onClick={() => onChange(on ? "" : o.value)}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function BranchGradeFields({ branch, grade, onBranch, onGrade }: {
  branch: string; grade: string; onBranch: (v: string) => void; onGrade: (v: string) => void;
}) {
  const { settings } = useSettings();
  const adminSet = ADMIN_GRADES.includes(grade);
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("branch.pickGrade")}</p>
        {adminSet ? (
          <p className="text-sm"><span className="rounded-full bg-gold-tint px-3 py-1 font-semibold text-gold-foreground dark:text-gold">{gradeLabel(grade)}</span></p>
        ) : (
          <Chips label={t("branch.pickGrade")} name="grade" value={grade} onChange={onGrade}
            options={STUDENT_GRADES.map((g) => ({ value: g, label: gradeLabel(g) }))} />
        )}
        <p className="text-xs text-muted-foreground">{t("branch.gradeHint")}</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("branch.pick")}</p>
        <Chips label={t("branch.pick")} name="branch" value={branch} onChange={onBranch}
          options={settings.branches.map((b) => ({ value: b, label: b }))} />
        <p className="text-xs text-muted-foreground">{t("branch.hint")}</p>
      </div>
    </div>
  );
}
