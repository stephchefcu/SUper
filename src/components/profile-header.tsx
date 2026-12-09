import { Camera, ExternalLink } from "lucide-react";
import { TITLE_FONT } from "@/components/page-header";
import { PersonAvatar } from "@/components/person-avatar";
import { t, tRich } from "@/i18n/translate";
import { countryName } from "@/lib/countries";
import { satMonthLabel } from "@/lib/people";
import { branchGradeLine } from "@/components/branch-grade";

// The top of a profile (yours or someone else's), on ruby. The main actions (Edit and Share, or
// Follow) sit on the right; profile links are a row of small pills under the bio.
export function ProfileHeader({ name, username, avatarUrl, bio, available, badges, stats, actions, links = [], emptyBio, onAvatarClick }: {
  name: string;
  username?: string;
  avatarUrl?: string | null;
  bio?: string;
  available: boolean;
  badges?: React.ReactNode;
  stats: { key: "projects" | "followers"; value: number }[];
  actions: React.ReactNode;
  links?: { label: string; href: string }[];
  /** Shown in place of the bio when there is none (your own profile). */
  emptyBio?: React.ReactNode;
  /** Your own profile: the picture is a button that opens the photo editor. */
  onAvatarClick?: () => void;
}) {
  const shown = stats.filter((s) => s.value > 0);
  return (
    <section className="rounded-3xl bg-primary p-6 text-primary-foreground md:p-8">
      <div className="flex flex-col gap-6 md:flex-row md:items-center">
        {onAvatarClick ? (
          <button type="button" onClick={onAvatarClick} aria-label={t("profile.changePhoto")}
            className="group relative w-fit shrink-0 rounded-full focus-visible:ring-4 focus-visible:ring-white/60 focus-visible:outline-none">
            <PersonAvatar name={name} src={avatarUrl} size={112} className="border-4 border-white" />
            <span className="absolute right-0.5 bottom-0.5 flex size-9 items-center justify-center rounded-full border-2 border-primary bg-white text-[#9B111E] shadow-sm transition-transform group-hover:scale-105">
              <Camera className="size-4" />
            </span>
          </button>
        ) : (
          <PersonAvatar name={name} src={avatarUrl} size={112} className="border-4 border-white" />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className={`text-3xl leading-tight md:text-4xl ${TITLE_FONT}`}>{name}</h1>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${available ? "bg-white text-success" : "bg-white/15 text-white"}`}>
              {available ? t("profile.open") : t("profile.busy")}
            </span>
            {badges}
          </div>
          {username && <p className="text-white/75">@{username}</p>}
          {bio ? <p className="max-w-xl text-white/90">{bio}</p> : emptyBio}
          {shown.length > 0 && (
            <p className="flex gap-5 pt-1 text-sm text-white/75">
              {shown.map((s) => (
                <span key={s.key}>
                  {tRich(`profile.stats.${s.key}`, { count: s.value, b: (chunks: React.ReactNode) => <b className="font-brand text-lg text-white">{chunks}</b> })}
                </span>
              ))}
            </p>
          )}
          {links.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-2">
              {links.map((l) => (
                <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3 text-sm font-medium transition-colors hover:bg-white/25">
                  {l.label} <ExternalLink className="size-3.5 opacity-75" />
                </a>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:flex-col md:items-stretch md:self-start">{actions}</div>
      </div>
    </section>
  );
}

// Buttons on the ruby header: white for the main one, translucent for the rest.
export const HEADER_BUTTON_MAIN = "bg-white text-[#9B111E] hover:bg-white/90";
export const HEADER_BUTTON = "bg-white/15 text-white hover:bg-white/25 hover:text-white";

// Studies, skills and languages as labeled rows (only the ones that are filled in).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ProfileDetails({ profile }: { profile: { [key: string]: any } }) {
  const place = profile.place?.country
    ? [profile.place.city, countryName(profile.place.country)].filter(Boolean).join(", ")
    : "";
  const rows = ([
    [t("branch.label"), [branchGradeLine(profile)].filter(Boolean)],
    [t("people.lookingFor"), (Array.isArray(profile.goals) ? profile.goals : []).map((g: string) => t(`people.goals.${g}`))],
    [t("people.livesIn"), place ? [place] : []],
    [t("profile.wantsToStudy"), profile.intendedMajor ? [profile.intendedMajor] : []],
    [t("profile.dreamUniversity"), profile.dreamUniversity ? [profile.dreamUniversity] : []],
    [t("profile.satMonth"), typeof profile.satMonth === "string" && profile.satMonth ? [satMonthLabel(profile.satMonth)] : []],
    [t("profile.skills"), profile.skills || []],
    [t("profile.languages"), profile.languages || []],
  ] as [string, string[]][]).filter(([, v]) => v.length > 0);
  if (rows.length === 0) return null;
  return (
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-[160px_minmax(0,1fr)]">
      {rows.map(([label, values]) => (
        <div key={label} className="contents">
          <dt className="text-sm text-muted-foreground sm:pt-1">{label}</dt>
          <dd className="flex flex-wrap gap-1.5">
            {values.map((v) => <span key={v} className="rounded-full bg-secondary px-3 py-1 text-sm font-medium">{v}</span>)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
