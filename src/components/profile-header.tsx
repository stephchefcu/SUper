import { TITLE_CLASS } from "@/components/page-header";
import { PersonAvatar } from "@/components/person-avatar";
import { t, tRich } from "@/i18n/translate";

// The top of a profile (yours or someone else's): ruby, with the handle set huge behind it.
export function ProfileHeader({ name, username, avatarUrl, bio, available, badges, stats, actions, emptyBio }: {
  name: string;
  username?: string;
  avatarUrl?: string | null;
  bio?: string;
  available: boolean;
  badges?: React.ReactNode;
  stats: { key: "projects" | "followers"; value: number }[];
  actions: React.ReactNode;
  /** Shown in place of the bio when there is none (your own profile). */
  emptyBio?: React.ReactNode;
}) {
  const shown = stats.filter((s) => s.value > 0);
  return (
    <section className="relative isolate overflow-hidden rounded-3xl bg-primary p-6 text-primary-foreground md:p-8">
      {username && (
        <span aria-hidden className="absolute -right-[0.04em] -bottom-[0.3em] -z-10 font-brand text-[clamp(96px,22vw,210px)] leading-none font-bold tracking-[-0.06em] whitespace-nowrap text-white/[0.08] select-none">
          {username}
        </span>
      )}
      <div className="flex flex-col gap-6 md:flex-row md:items-center">
        <PersonAvatar name={name} src={avatarUrl} size={112} className="border-4 border-white" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className={`text-3xl leading-tight md:text-4xl ${TITLE_CLASS}`}>{name}</h1>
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
        </div>
        <div className="flex flex-wrap gap-2 md:flex-col md:items-stretch">{actions}</div>
      </div>
    </section>
  );
}

// Buttons on the ruby header: white for the main one, translucent for the rest.
export const HEADER_BUTTON_MAIN = "bg-white text-primary hover:bg-white/90";
export const HEADER_BUTTON = "bg-white/15 text-white hover:bg-white/25 hover:text-white";

// Studies, skills and languages as labeled rows (only the ones that are filled in).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ProfileDetails({ profile }: { profile: { [key: string]: any } }) {
  const rows = ([
    [t("profile.wantsToStudy"), profile.intendedMajor ? [profile.intendedMajor] : []],
    [t("profile.dreamUniversity"), profile.dreamUniversity ? [profile.dreamUniversity] : []],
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
