"use client";

// Editing your own profile one part at a time: each section of /profile has a pencil that opens just
// its fields here (full screen on phones, a dialog on wider screens), with its own Save. The form
// starts from the saved profile every time it opens, so a half-edited section never leaks into
// another; closing with unsaved changes asks first.
import { useState } from "react";
import { httpsCallable } from "firebase/functions";
import { updateProfile } from "firebase/auth";
import { toast } from "sonner";
import { X } from "lucide-react";
import { auth, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ImageUpload } from "@/components/image-upload";
import { BranchGradeFields } from "@/components/branch-grade";
import { PlaceFields } from "@/components/place-fields";
import { SearchMultiSelect, SearchSelect } from "@/components/search-select";
import { useSettings } from "@/lib/useSettings";
import { GOALS, GOALS_MAX } from "@/lib/people";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";

export const PROFILE_SECTIONS = ["about", "school", "studies", "lookingFor", "links"] as const;
export type ProfileSection = (typeof PROFILE_SECTIONS)[number];
export const isProfileSection = (v: unknown): v is ProfileSection =>
  typeof v === "string" && (PROFILE_SECTIONS as readonly string[]).includes(v);

export function sectionTitle(section: ProfileSection) {
  switch (section) {
    case "about": return t("profile.about");
    case "school": return t("profile.sectionSchool");
    case "studies": return t("profile.studies");
    case "lookingFor": return t("people.lookingFor");
    case "links": return t("profile.links");
  }
}

// Languages students here speak most; anything else can be typed in.
const LANGUAGE_OPTIONS = [
  "Uzbek", "Russian", "English", "Karakalpak", "Tajik", "Kazakh", "Kyrgyz", "Turkmen", "Turkish",
  "Korean", "Chinese", "Japanese", "German", "French", "Spanish", "Italian", "Arabic", "Persian", "Hindi", "Urdu",
];

const LINK_FIELDS = [
  ["telegram", "Telegram", "@username"],
  ["instagram", "Instagram", "@username"],
  ["linkedin", "LinkedIn", "https://linkedin.com/in/..."],
  ["github", "GitHub", ""],
] as const;

type Links = { linkedin: string; github: string; instagram: string; telegram: string };
interface Form {
  displayName: string; bio: string; avatarUrl: string;
  intendedMajor: string; dreamUni: string; skills: string[]; languages: string[]; satMonth: string;
  country: string; city: string; branch: string; grade: string;
  goals: string[]; links: Links;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formFrom(user: { displayName?: string | null; photoURL?: string | null; userData?: Record<string, any> }): Form {
  const d = user.userData || {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    displayName: user.displayName || "",
    bio: str(d.bio),
    avatarUrl: user.photoURL || str(d.avatarUrl),
    intendedMajor: str(d.intendedMajor) === "none" ? "" : str(d.intendedMajor),
    dreamUni: str(d.dreamUniversity) === "none" ? "" : str(d.dreamUniversity),
    skills: list(d.skills),
    languages: list(d.languages),
    satMonth: str(d.satMonth),
    country: str(d.country),
    city: str(d.city),
    branch: str(d.branch),
    grade: str(d.grade),
    goals: list(d.goals),
    links: {
      linkedin: str(d.externalLinks?.linkedin), github: str(d.externalLinks?.github),
      instagram: str(d.externalLinks?.instagram), telegram: str(d.externalLinks?.telegram),
    },
  };
}

export function ProfileEditDialog({ section, onClose }: { section: ProfileSection; onClose: () => void }) {
  const { user, reloadUser } = useAuth();
  const { settings } = useSettings();
  const [initial] = useState(() => formFrom(user || {}));
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const title = sectionTitle(section);

  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  const save = async () => {
    if (!user) return;
    if (!dirty) return onClose();
    setSaving(true);
    try {
      if (auth.currentUser && form.avatarUrl !== (user.photoURL || "")) {
        await updateProfile(auth.currentUser, { photoURL: form.avatarUrl });
      }
      // The whole profile goes every time (the callable checks and screens it all); only this
      // section's fields differ from what's saved.
      await httpsCallable(functions, "updateProfile")({
        fullName: form.displayName,
        bio: form.bio,
        avatarUrl: form.avatarUrl,
        intendedMajor: form.intendedMajor,
        dreamUniversity: form.dreamUni,
        skills: form.skills,
        languages: form.languages,
        externalLinks: form.links,
        goals: form.goals,
        satMonth: form.satMonth,
        branch: form.branch,
        // Staff and Mentor are set by SU admins only, so they're never sent back.
        ...(["staff", "mentor"].includes(form.grade) ? {} : { grade: form.grade }),
        country: form.country,
        city: form.country ? form.city : "",
      });
      await reloadUser();
      toast.success(t("profile.saved"));
      onClose();
    } catch (e) {
      console.error(e);
      toast.error((e as { code?: string })?.code === "auth/requires-recent-login" ? t("profile.recentLogin") : errorText(e, t("profile.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const label = "mb-2 block text-sm font-semibold";
  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent showCloseButton={false}
        className="inset-0 flex h-dvh max-h-none max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-auto sm:max-h-[85vh] sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <DialogTitle className="text-lg font-bold tracking-tight">{title}</DialogTitle>
          <Button variant="ghost" size="icon-sm" onClick={requestClose} disabled={saving} aria-label={t("common.close")}><X /></Button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {section === "about" && (
            <>
              <div>
                <span className={label}>{t("profile.picture")}</span>
                <div className="w-56 max-w-full"><ImageUpload value={form.avatarUrl} onChange={(v) => set("avatarUrl", v)} aspectRatio="1:1" /></div>
              </div>
              <div>
                <label htmlFor="edit-name" className={label}>{t("profile.displayName")}</label>
                <Input id="edit-name" value={form.displayName} maxLength={100} onChange={(e) => set("displayName", e.target.value)} />
              </div>
              <div>
                <label htmlFor="edit-bio" className={label}>{t("profile.bio")}</label>
                <Textarea id="edit-bio" value={form.bio} maxLength={1000} onChange={(e) => set("bio", e.target.value)}
                  placeholder={t("profile.bioPlaceholder")} className="min-h-[120px] resize-none" />
              </div>
            </>
          )}

          {section === "school" && (
            <>
              <BranchGradeFields branch={form.branch} grade={form.grade} onBranch={(v) => set("branch", v)} onGrade={(v) => set("grade", v)} />
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-semibold">{t("profile.whereYouLive")}</p>
                  <p className="text-sm text-muted-foreground">{t("profile.whereYouLiveHint")}</p>
                </div>
                <PlaceFields idPrefix="edit" country={form.country} city={form.city} onCountry={(v) => set("country", v)} onCity={(v) => set("city", v)} />
              </div>
            </>
          )}

          {section === "studies" && (
            <>
              <div>
                <label htmlFor="edit-major" className={label}>{t("profile.major")}</label>
                <SearchSelect id="edit-major" value={form.intendedMajor} onChange={(v) => set("intendedMajor", v)}
                  options={settings.majors} placeholder={t("profile.undecidedPlaceholder")} />
              </div>
              <div>
                <label htmlFor="edit-university" className={label}>{t("profile.dreamUniversity")}</label>
                <SearchSelect id="edit-university" value={form.dreamUni} onChange={(v) => set("dreamUni", v)}
                  options={settings.universities} placeholder={t("profile.undecidedPlaceholder")} />
              </div>
              <div>
                <label htmlFor="edit-skills" className={label}>{t("profile.skills")}</label>
                <SearchMultiSelect id="edit-skills" values={form.skills} onChange={(v) => set("skills", v)} options={settings.skills}
                  max={30} allowCustom placeholder={form.skills.length ? t("profile.addAnother") : t("profile.skillPlaceholder")} />
              </div>
              <div>
                <label htmlFor="edit-languages" className={label}>{t("profile.languages")}</label>
                <SearchMultiSelect id="edit-languages" values={form.languages} onChange={(v) => set("languages", v)} options={LANGUAGE_OPTIONS}
                  max={20} allowCustom placeholder={form.languages.length ? t("profile.addAnother") : t("profile.languagesSearch")} />
              </div>
              <div>
                <label htmlFor="edit-sat" className={label}>{t("profile.satMonth")}</label>
                <div className="flex max-w-sm gap-2">
                  <Input id="edit-sat" type="month" value={form.satMonth} onChange={(e) => set("satMonth", e.target.value)} />
                  {form.satMonth && <Button type="button" variant="ghost" onClick={() => set("satMonth", "")}>{t("profile.satClear")}</Button>}
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{t("profile.satHint")}</p>
              </div>
            </>
          )}

          {section === "lookingFor" && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t("people.goalsHint", { max: GOALS_MAX })}</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label={title}>
                {GOALS.map((g) => {
                  const on = form.goals.includes(g);
                  return (
                    <button key={g} type="button" aria-pressed={on} disabled={!on && form.goals.length >= GOALS_MAX}
                      onClick={() => set("goals", on ? form.goals.filter((x) => x !== g) : [...form.goals, g])}
                      className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:opacity-40 ${on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
                      {t(`people.goals.${g}`)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {section === "links" && (
            <>
              <p className="text-sm text-muted-foreground">{t("profile.linksHint")}</p>
              {LINK_FIELDS.map(([key, name, placeholder]) => (
                <div key={key}>
                  <label htmlFor={`edit-${key}`} className={label}>{name}</label>
                  <Input id={`edit-${key}`} value={form.links[key]} maxLength={200} placeholder={placeholder || t("profile.usernamePlaceholder")}
                    onChange={(e) => set("links", { ...form.links, [key]: e.target.value })} />
                </div>
              ))}
            </>
          )}
        </div>

        <div className="border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {confirmDiscard ? (
            <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
              <p className="font-semibold">{t("profile.discardTitle")}</p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setConfirmDiscard(false)}>{t("profile.keepEditing")}</Button>
                <Button variant="destructive" onClick={onClose}>{t("profile.discard")}</Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={requestClose} disabled={saving}>{t("common.cancel")}</Button>
              <Button onClick={save} loading={saving}>{saving ? t("common.saving") : t("eventForm.save")}</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
