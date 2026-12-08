"use client";

// Settings → Privacy and account: who sees what, blocked people, password, the terms you accepted and
// deleting your account. (Moved here from the profile, which now only edits the profile itself.)
import { useState } from "react";
import Link from "next/link";
import { httpsCallable } from "firebase/functions";
import { updatePassword, reauthenticateWithCredential, reauthenticateWithPopup, browserPopupRedirectResolver, EmailAuthProvider, GoogleAuthProvider } from "firebase/auth";
import { toast } from "sonner";
import { auth, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Segmented } from "@/components/segmented";
import { PersonAvatar } from "@/components/person-avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { peopleApi, privacyFrom, useBlockedPeople, type LinkVisibility, type PrivacySettings } from "@/lib/people";
import { errorText } from "@/lib/errors";
import { t, tRich } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

const H2 = "text-lg font-bold tracking-tight";

export function PrivacySection() {
  const { user, reloadUser } = useAuth();
  const [privacy, setPrivacy] = useState<PrivacySettings>(privacyFrom(undefined));
  const [saving, setSaving] = useState(false);
  const userData = user?.userData;
  // Starts from the saved settings, and starts over whenever they change.
  const [filledFrom, setFilledFrom] = useState<typeof userData>(undefined);
  if (userData && userData !== filledFrom) {
    setFilledFrom(userData);
    setPrivacy(privacyFrom(userData));
  }

  const save = async () => {
    setSaving(true);
    try {
      await peopleApi.privacy(privacy);
      await reloadUser();
      toast.success(t("settingsPage.saved"));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section id="privacy" className="scroll-mt-24 space-y-4">
      <div>
        <h2 className={H2}>{t("people.privacyTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("people.privacyHint")}</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("people.linksWho")}</p>
        <Segmented<LinkVisibility> value={privacy.links} onChange={(v) => setPrivacy((p) => ({ ...p, links: v }))} className="max-w-md"
          options={(["nobody", "connections", "everyone"] as const).map((v) => ({ value: v, label: t(`people.linksVisibility.${v}`) }))} />
        <p className="text-xs text-muted-foreground">{t(`people.linksVisibilityHint.${privacy.links}`)}</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("people.goingWho")}</p>
        <Segmented<LinkVisibility> value={privacy.showGoing} onChange={(v) => setPrivacy((p) => ({ ...p, showGoing: v }))} className="max-w-md"
          options={(["nobody", "connections", "everyone"] as const).map((v) => ({ value: v, label: t(`people.linksVisibility.${v}`) }))} />
        <p className="text-xs text-muted-foreground">{t(`people.goingHint.${privacy.showGoing}`)}</p>
      </div>
      <div className="divide-y divide-border rounded-2xl border border-border px-4">
        {([
          ["discoverable", privacy.discoverable],
          ["showCity", privacy.showCity],
          ["contactRequests", privacy.contactRequests === "everyone"],
        ] as const).map(([key, on]) => (
          <div key={key} className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="text-sm font-semibold">{t(`people.privacy.${key}`)}</p>
              <p className="text-sm text-muted-foreground">{t(`people.privacyHints.${key}`)}</p>
            </div>
            <Switch checked={on} aria-label={t(`people.privacy.${key}`)} onCheckedChange={(v) => setPrivacy((p) => key === "contactRequests"
              ? { ...p, contactRequests: v ? "everyone" : "nobody" } : { ...p, [key]: !!v })} />
          </div>
        ))}
      </div>
      <Button onClick={save} loading={saving}>{t("settingsPage.savePrivacy")}</Button>
    </section>
  );
}

export function BlockedSection() {
  const blockedPeople = useBlockedPeople();
  const [unblocking, setUnblocking] = useState<string | null>(null);
  return (
    <section className="space-y-4">
      <div>
        <h2 className={H2}>{t("people.blockedTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("people.blockedHint")}</p>
      </div>
      {blockedPeople.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("people.blockedEmpty")}</p>
      ) : (
        <div className="divide-y divide-border">
          {blockedPeople.map((b) => (
            <div key={b.uid} className="flex items-center gap-3 py-2.5 first:pt-0">
              <PersonAvatar name={b.name || b.username} src={b.avatarUrl} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{b.name || b.username}</p>
                {b.username && <p className="truncate text-xs text-muted-foreground">@{b.username}</p>}
              </div>
              <Button size="sm" variant="outline" disabled={unblocking === b.uid} onClick={async () => {
                setUnblocking(b.uid);
                try {
                  await peopleApi.unblock({ uid: b.uid });
                  toast.success(t("people.unblocked", { name: b.name || b.username }));
                } catch (e) {
                  toast.error(errorText(e));
                } finally {
                  setUnblocking(null);
                }
              }}>{t("people.unblock")}</Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function AccountSection() {
  const { user } = useAuth();
  const userData = user?.userData || {};
  const usesPassword = !!auth.currentUser?.providerData.some((p) => p.providerId === "password");
  const [newPassword, setNewPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePosts, setDeletePosts] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [blockingProjects, setBlockingProjects] = useState<{ id: string; name: string }[]>([]);

  const changePassword = async () => {
    if (newPassword.length < 8) { toast.error(t("profile.passwordShort")); return; }
    if (!auth.currentUser) return;
    setSavingPassword(true);
    try {
      await updatePassword(auth.currentUser, newPassword);
      setNewPassword("");
      toast.success(t("settingsPage.passwordChanged"));
    } catch (e) {
      toast.error((e as { code?: string })?.code === "auth/requires-recent-login" ? t("profile.recentLogin") : errorText(e, t("profile.saveFailed")));
    } finally {
      setSavingPassword(false);
    }
  };

  // Flow: Account Deletion. Re-authenticate (the server requires a sign-in from the last 5 minutes),
  // then start the 14-day grace period and sign out.
  const handleRequestDeletion = async () => {
    const current = auth.currentUser;
    if (!current) return;
    setDeleting(true);
    setBlockingProjects([]);
    try {
      if (usesPassword) {
        await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email || "", deletePassword));
      } else {
        await reauthenticateWithPopup(current, new GoogleAuthProvider(), browserPopupRedirectResolver);
      }
      await current.getIdToken(true);
      await httpsCallable(functions, "requestDeletion")({ confirmUsername: deleteConfirm.trim(), deletePosts });
      toast.success(t("profile.deletionScheduled"));
      await auth.signOut();
      window.location.replace("/");
    } catch (e) {
      const err = e as { code?: string; message?: string; details?: { projects?: { id: string; name: string }[] } };
      if (err.details?.projects?.length) setBlockingProjects(err.details.projects);
      const wrongPassword = err.code === "auth/wrong-password" || err.code === "auth/invalid-credential";
      toast.error(wrongPassword ? t("profile.wrongPassword") : errorText(err, t("profile.deleteFailed")));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section id="account" className="scroll-mt-24 space-y-8">
      {usesPassword && (
        <div className="space-y-3">
          <h2 className={H2}>{t("profile.password")}</h2>
          <div className="flex max-w-md gap-2">
            <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder={t("profile.newPasswordPlaceholder")} aria-label={t("profile.newPassword")} autoComplete="new-password" />
            <Button onClick={changePassword} loading={savingPassword} disabled={!newPassword}>{t("settingsPage.changePassword")}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("settingsPage.passwordHint")}</p>
        </div>
      )}

      <div className="space-y-2">
        <h2 className={H2}>{t("profile.legal")}</h2>
        <div className="flex gap-4 text-sm font-semibold">
          <Link href="/terms" className="text-primary hover:underline">{t("profile.terms")}</Link>
          <Link href="/privacy" className="text-primary hover:underline">{t("profile.privacy")}</Link>
        </div>
        {userData.termsVersion && (
          <p className="text-sm text-muted-foreground">
            {userData.termsAcceptedAt?.toDate
              ? t("profile.acceptedOn", { version: userData.termsVersion, date: formatDate(userData.termsAcceptedAt.toDate(), { dateStyle: "medium" }) })
              : t("profile.accepted", { version: userData.termsVersion })}
          </p>
        )}
      </div>

      <div className="space-y-3 rounded-2xl border border-destructive/30 p-5">
        <h2 className="text-lg font-bold tracking-tight text-destructive">{t("profile.deleteAccount")}</h2>
        <p className="text-sm text-muted-foreground">{t("profile.deleteHint")}</p>
        <Button onClick={() => setDeleteOpen(true)} variant="outline" className="border-destructive text-destructive hover:bg-destructive hover:text-white">
          {t("profile.deleteAccount")}
        </Button>
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">{t("profile.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("profile.deleteBody")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {blockingProjects.length > 0 && (
              <div className="space-y-2 rounded-2xl bg-destructive/10 p-4 text-sm">
                <p className="font-semibold">{t("profile.onlyLeader")}</p>
                {blockingProjects.map((p) => (
                  <Link key={p.id} href={`/clubs/${p.id}/manage`} className="block font-semibold text-primary hover:underline">{p.name}</Link>
                ))}
              </div>
            )}
            <div className="space-y-2">
              <label className="text-sm font-semibold">{tRich("profile.typeUsername", { username: user?.username || "", code: (chunks: React.ReactNode) => <span className="font-mono">{chunks}</span> })}</label>
              <Input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} autoComplete="off" />
            </div>
            {usesPassword && (
              <div className="space-y-2">
                <label className="text-sm font-semibold">{t("profile.yourPassword")}</label>
                <Input type="password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} autoComplete="current-password" />
              </div>
            )}
            <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
              <input type="checkbox" checked={deletePosts} onChange={(e) => setDeletePosts(e.target.checked)} className="size-4 accent-primary" />
              {t("profile.deletePosts")}
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={handleRequestDeletion} variant="destructive"
              disabled={deleting || deleteConfirm.trim().toLowerCase() !== (user?.username || "") || (usesPassword && !deletePassword)}>
              {deleting ? t("profile.deleting") : usesPassword ? t("profile.deleteMine") : t("profile.deleteGoogle")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
