"use client";

// Settings: language (this device), notifications (each kind in SUper and in
// Telegram, quiet hours for Telegram, the Saturday digest), and where privacy and the account live.
import { useEffect, useState } from "react";
import Link from "next/link";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { ChevronRight, Bell, Lock, User, KeyRound } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SwitchTableSkeleton } from "@/components/skeletons";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LANGUAGES_SHOWN } from "@/i18n/locales";
import { TelegramConnect, useTelegramLink } from "@/components/telegram-connect";
import { AccountSection, BlockedSection, PrivacySection } from "@/components/account-settings";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import { sideMenuItem } from "@/components/side-menu";
import { useSectionInView } from "@/lib/use-section-in-view";

const KINDS = ["eventReminders", "clubNews", "invites", "applicationUpdates", "collabRequests", "contacts", "mentions", "comments"] as const;
type Kind = (typeof KINDS)[number];
type Flags = Record<Kind, boolean>;
const ALL_ON = Object.fromEntries(KINDS.map((k) => [k, true])) as Flags;

const SECTIONS = ["notifications", "privacy", "profile", "account"] as const;



export default function SettingsPage() {
  const { reading, pick } = useSectionInView(SECTIONS);
  const { user } = useAuth();
  const { linked } = useTelegramLink();
  const [inApp, setInApp] = useState<Flags | null>(null);
  const [telegram, setTelegram] = useState<Flags>(ALL_ON);
  const [quiet, setQuiet] = useState({ enabled: false, from: "22:00", to: "08:00" });
  const [digest, setDigest] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    getDoc(doc(db, `users/${user.uid}/private/account`)).then((snap) => {
      const a = snap.data() || {};
      setInApp({ ...ALL_ON, ...(a.notificationPrefs || {}) });
      setTelegram({ ...ALL_ON, ...(a.telegramPrefs || {}) });
      if (a.quietHours) setQuiet({ enabled: a.quietHours.enabled === true, from: a.quietHours.from || "22:00", to: a.quietHours.to || "08:00" });
      setDigest(a.weeklyDigest !== false);
    }).catch(() => setInApp(ALL_ON));
  }, [user]);

  const save = async () => {
    if (!inApp) return;
    setSaving(true);
    try {
      await httpsCallable(functions, "updateNotificationSettings")({ inApp, telegram, quietHours: quiet, weeklyDigest: digest });
      toast.success(t("settingsPage.saved"));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    // Laptops: a menu on the left that jumps to each part (as in the design)
    <div className="grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
      <aside className="hidden lg:block">
        <nav aria-label={t("settingsPage.title")} className="sticky top-8 space-y-1">
          {([["notifications", t("settingsPage.notifications"), Bell], ["privacy", t("people.privacyTitle"), Lock], ["profile", t("settingsPage.profileTitle"), User], ["account", t("nav.account"), KeyRound]] as const).map(([id, label, Icon]) => (
            <a key={id} href={`#${id}`} onClick={() => pick(id)} aria-current={reading === id ? "location" : undefined} className={sideMenuItem(reading === id)}><Icon className="size-4" aria-hidden />{label}</a>
          ))}
        </nav>
      </aside>
    {/* A form to read down: centered in the space beside the menu */}
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-10">
      <PageHeader title={t("settingsPage.title")} description={t("settingsPage.intro")} />

      {LANGUAGES_SHOWN && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold tracking-tight">{t("settingsPage.language")}</h2>
          <LanguageSwitcher variant="inline" />
        </section>
      )}

      <section id="notifications" className="scroll-mt-24 space-y-5">
        <div>
          <h2 className="text-lg font-bold tracking-tight">{t("settingsPage.notifications")}</h2>
          <p className="text-sm text-muted-foreground">{t("settingsPage.notificationsHint")}</p>
        </div>
        <TelegramConnect />
        {!inApp ? <SwitchTableSkeleton count={KINDS.length} /> : (
          <>
            <div className="overflow-hidden rounded-2xl border border-border">
              <div className="grid grid-cols-[minmax(0,1fr)_3.75rem_3.75rem] sm:grid-cols-[1fr_4.5rem_4.5rem] items-center gap-2 bg-muted/50 px-4 py-2 text-xs font-semibold text-muted-foreground">
                <span>{t("settingsPage.kind")}</span><span className="text-center">{t("settingsPage.inSuper")}</span><span className="text-center">Telegram</span>
              </div>
              <ul className="divide-y divide-border">
                {KINDS.map((k) => (
                  <li key={k} className="grid grid-cols-[minmax(0,1fr)_3.75rem_3.75rem] sm:grid-cols-[1fr_4.5rem_4.5rem] items-center gap-2 px-4 py-3">
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{t(`profile.prefs.${k}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`profile.prefsHint.${k}`)}</span>
                    </span>
                    <span className="flex justify-center">
                      <Switch checked={inApp[k]} aria-label={`${t(`profile.prefs.${k}`)}: ${t("settingsPage.inSuper")}`}
                        onCheckedChange={(v) => setInApp((p) => p && { ...p, [k]: !!v })} />
                    </span>
                    <span className="flex justify-center">
                      <Switch checked={inApp[k] && telegram[k] && !!linked} disabled={!linked || !inApp[k]} aria-label={`${t(`profile.prefs.${k}`)}: Telegram`}
                        onCheckedChange={(v) => setTelegram((p) => ({ ...p, [k]: !!v }))} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-muted-foreground">{t("settingsPage.offMeansOff")}</p>

            <div className="divide-y divide-border rounded-2xl border border-border px-4">
              <div className="space-y-3 py-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold">{t("settingsPage.quietHours")}</p>
                    <p className="text-sm text-muted-foreground">{t("settingsPage.quietHoursHint")}</p>
                  </div>
                  <Switch checked={quiet.enabled} disabled={!linked} aria-label={t("settingsPage.quietHours")} onCheckedChange={(v) => setQuiet((q) => ({ ...q, enabled: !!v }))} />
                </div>
                {quiet.enabled && (
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <label className="flex items-center gap-2">{t("settingsPage.from")}
                      <Input type="time" value={quiet.from} onChange={(e) => setQuiet((q) => ({ ...q, from: e.target.value }))} className="w-32" />
                    </label>
                    <label className="flex items-center gap-2">{t("settingsPage.to")}
                      <Input type="time" value={quiet.to} onChange={(e) => setQuiet((q) => ({ ...q, to: e.target.value }))} className="w-32" />
                    </label>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="text-sm font-semibold">{t("settingsPage.digest")}</p>
                  <p className="text-sm text-muted-foreground">{t("settingsPage.digestHint")}</p>
                </div>
                <Switch checked={digest && !!linked} disabled={!linked} aria-label={t("settingsPage.digest")} onCheckedChange={(v) => setDigest(!!v)} />
              </div>
            </div>
            <Button onClick={save} loading={saving}>{t("settingsPage.save")}</Button>
          </>
        )}
      </section>

      <PrivacySection />
      <BlockedSection />

      <section id="profile" className="scroll-mt-24 space-y-3">
        <h2 className="text-lg font-bold tracking-tight">{t("settingsPage.profileTitle")}</h2>
        <Link href="/profile" className="flex items-center gap-3 rounded-2xl border border-border px-4 py-3.5 hover:bg-muted">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{t("settingsPage.editProfile")}</span>
            <span className="block text-xs text-muted-foreground">{t("settingsPage.editProfileHint")}</span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </Link>
      </section>

      <AccountSection />
    </div>
    </div>
  );
}
