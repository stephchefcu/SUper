"use client";

// Event page extras (design: SUper 3.2–3.5): who you know is going, saving an event, registering
// with a +1 guest, and team sign-up. The server side is in functions/src/event-registration.ts.
import Link from "next/link";
import { useEffect, useState } from "react";
import { collection, deleteDoc, doc, limit, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { Crown, Heart, UserPlus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatUzs } from "@/lib/money";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PersonAvatar } from "@/components/person-avatar";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import {
  getEventGoing, joinEventWithGuest, setEventGuest, teamAction,
  type GoingFriend, type Guest, type TeamDoc, type TeamSettings,
} from "@/lib/events";

// ---- Who you know is going ----

// One lookup per event and student while the page is open, shared by the panel and "Who's coming".
type Going = { friendsCount: number; friends: GoingFriend[] };
const goingLookups = new Map<string, Promise<Going>>();
function lookupGoing(uid: string, eventId: string): Promise<Going> {
  const key = `${uid}/${eventId}`;
  if (!goingLookups.has(key)) {
    const lookup = getEventGoing(eventId);
    goingLookups.set(key, lookup);
    lookup.catch(() => goingLookups.delete(key));
    setTimeout(() => goingLookups.delete(key), 60_000);
  }
  return goingLookups.get(key)!;
}

/** "Madina and 5 people you know are going", with their faces. Nothing when nobody you know is. */
export function GoingFriends({ eventId, list = false }: { eventId: string; list?: boolean }) {
  const { user } = useAuth();
  const [going, setGoing] = useState<Going | null>(null);
  useEffect(() => {
    if (!user) return;
    lookupGoing(user.uid, eventId).then(setGoing).catch(() => setGoing(null));
  }, [user, eventId]);
  if (!going || going.friendsCount === 0) return null;
  const [first] = going.friends;
  const others = going.friendsCount - 1;
  const sentence = others === 0
    ? t("eventExtras.oneFriendGoing", { name: first.name })
    : t("eventExtras.friendsGoing", { name: first.name, count: others });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="flex -space-x-2">
          {going.friends.slice(0, 4).map((f) => (
            <PersonAvatar key={f.uid} name={f.name} src={f.avatarUrl} size={32} className="ring-2 ring-card" />
          ))}
        </div>
        <p className="text-sm font-semibold text-heading">{sentence}</p>
      </div>
      {list && (
        <ul className="flex flex-wrap gap-2">
          {going.friends.map((f) => (
            <li key={f.uid}>
              <Link href={`/u/${f.username}`} className="flex items-center gap-2 rounded-full bg-secondary py-1 pr-3 pl-1 text-sm font-medium text-secondary-foreground transition-colors hover:bg-muted">
                <PersonAvatar name={f.name} src={f.avatarUrl} size={24} />
                {f.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- Save ----

/** ♡ Save: a private bookmark (users/{uid}/savedEvents), listed under Events → Saved. */
export function SaveEventButton({ eventId, className = "", compact = false }: { eventId: string; className?: string; compact?: boolean }) {
  const { user } = useAuth();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, "users", user.uid, "savedEvents", eventId), (s) => setSaved(s.exists()), () => setSaved(false));
  }, [user, eventId]);
  if (!user) return null;
  const ref = doc(db, "users", user.uid, "savedEvents", eventId);
  const toggle = async () => {
    try {
      if (saved) await deleteDoc(ref);
      else await setDoc(ref, { savedAt: serverTimestamp() });
    } catch (e) {
      toast.error(errorText(e, t("eventExtras.saveFailed")));
    }
  };
  return (
    <Button type="button" variant="outline" size={compact ? "sm" : "default"} onClick={toggle} aria-pressed={saved} className={className}>
      <Heart data-icon="inline-start" className={saved ? "fill-primary text-primary" : ""} />
      {saved ? t("eventExtras.saved") : t("eventExtras.save")}
    </Button>
  );
}

// ---- Register with a +1 ----

function GuestFields({ guest, onChange }: { guest: Guest; onChange: (g: Guest) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <label htmlFor="guest-name" className="text-sm font-medium">{t("eventExtras.guestName")}</label>
        <Input id="guest-name" value={guest.name} maxLength={80} onChange={(e) => onChange({ ...guest, name: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="guest-from" className="text-sm font-medium">{t("eventExtras.guestFrom")}</label>
        <Input id="guest-from" value={guest.from} maxLength={80} placeholder={t("eventExtras.guestFromPlaceholder")}
          onChange={(e) => onChange({ ...guest, from: e.target.value })} />
      </div>
    </div>
  );
}

/** The register sheet for events that allow a +1: you, optionally a guest, then Confirm. */
export function RegisterDialog({ open, onOpenChange, eventId, title, when, spotsLeft, allowGuests = true, questions = [], apply = false, price = null, onDone }: {
  open: boolean; onOpenChange: (open: boolean) => void; eventId: string; title: string; when: string; spotsLeft: number | null;
  /** +1 allowed; registration questions; apply-to-join (organizers accept); a fee paid in person. */
  allowGuests?: boolean; questions?: string[]; apply?: boolean; price?: { amount: number; note: string } | null;
  onDone?: (status: "registered" | "waitlisted" | "applied") => void;
}) {
  const { user } = useAuth();
  const [bring, setBring] = useState(false);
  const [guest, setGuest] = useState<Guest>({ name: "", from: "" });
  const [answers, setAnswers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const roomForGuest = spotsLeft === null || spotsLeft >= 2;
  const withGuest = allowGuests && bring && roomForGuest;

  const confirm = async () => {
    if (withGuest && !guest.name.trim()) return toast.error(t("server.errors.guestNameMissing"));
    if (questions.some((_, i) => !(answers[i] || "").trim())) return toast.error(t("server.errors.answersRequired"));
    setBusy(true);
    try {
      const res = await joinEventWithGuest(eventId, withGuest ? { name: guest.name.trim(), from: guest.from.trim() } : null,
        questions.map((_, i) => (answers[i] || "").trim()));
      if (res.status !== "registered" || !onDone) toast.success(res.status === "applied" ? t("eventPage.appliedToast") : res.status === "waitlisted" ? t("eventPage.waitlistedToast") : t("eventPage.registeredToast"));
      onDone?.(res.status);
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, t("eventPage.registerFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">{t("eventExtras.registerFor")}</p>
          <DialogTitle className="font-brand text-2xl leading-tight font-bold tracking-tight">{title}</DialogTitle>
          <p className="text-sm text-muted-foreground">{when}</p>
        </DialogHeader>
        {user && (
          <div className="flex items-center gap-3 rounded-2xl bg-muted p-3">
            <PersonAvatar name={user.displayName || user.username || ""} src={user.photoURL} size={40} />
            <div className="min-w-0 leading-tight">
              <p className="truncate font-semibold">{user.displayName || user.username}</p>
              <p className="text-xs text-muted-foreground">{t("eventExtras.fromProfile")}</p>
            </div>
          </div>
        )}
        {questions.length > 0 && (
          <div className="space-y-3">
            {questions.map((q, i) => (
              <label key={i} className="block text-sm font-semibold">{q}
                <Textarea rows={2} maxLength={300} value={answers[i] || ""} className="mt-1.5 font-normal"
                  onChange={(e) => setAnswers((a) => { const next = [...a]; next[i] = e.target.value; return next; })} />
              </label>
            ))}
            <p className="text-xs text-muted-foreground">{t("eventPage.answersPrivate")}</p>
          </div>
        )}
        {allowGuests && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">{t("eventExtras.bringGuest")}</p>
                <p className="text-sm text-muted-foreground">{roomForGuest ? t("eventExtras.guestNote") : t("eventExtras.noRoomForGuest")}</p>
              </div>
              <Switch checked={withGuest} disabled={!roomForGuest} onCheckedChange={(v) => setBring(!!v)} />
            </div>
            {withGuest && <GuestFields guest={guest} onChange={setGuest} />}
          </div>
        )}
        {price && <p className="rounded-2xl bg-secondary p-3 text-sm">{t("eventPage.feeToPay", { amount: formatUzs(price.amount) })}{price.note ? ` · ${price.note}` : ""}</p>}
        <Button size="lg" className="w-full" onClick={confirm} loading={busy}>
          {apply ? t("eventPage.sendRequest") : withGuest ? t("eventExtras.confirmSpots", { count: 2 }) : t("eventExtras.confirm")}
        </Button>
        <p className="text-center text-xs text-muted-foreground">{apply ? t("eventPage.applyNote") : t("eventExtras.cancelNote")}</p>
      </DialogContent>
    </Dialog>
  );
}

/** Your +1 on a ticket: shown, renamed or removed; or added if there's a spot. */
export function GuestRow({ eventId, guest, canAdd }: { eventId: string; guest: Guest | null; canAdd: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Guest>(guest || { name: "", from: "" });
  const [busy, setBusy] = useState(false);
  // A change to the ticket's +1 (saved here or elsewhere) replaces the draft.
  const [draftOf, setDraftOf] = useState(guest);
  if (guest !== draftOf) {
    setDraftOf(guest);
    setDraft(guest || { name: "", from: "" });
  }

  const save = async (next: Guest | null) => {
    if (next && !next.name.trim()) return toast.error(t("server.errors.guestNameMissing"));
    setBusy(true);
    try {
      await setEventGuest(eventId, next && { name: next.name.trim(), from: next.from.trim() });
      toast.success(next ? t("eventExtras.guestSaved") : t("eventExtras.guestRemoved"));
      setEditing(false);
    } catch (e) {
      toast.error(errorText(e, t("eventExtras.guestFailed")));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (await confirmAction({ title: t("eventExtras.removeGuestTitle"), description: t("eventExtras.removeGuestBody"), confirmLabel: t("eventExtras.removeGuest"), cancelLabel: t("common.cancel"), destructive: true })) {
      await save(null);
    }
  };

  if (editing) {
    return (
      <div className="space-y-3 rounded-2xl border border-border p-3">
        <GuestFields guest={draft} onChange={setDraft} />
        <div className="flex gap-2">
          <Button size="sm" onClick={() => save(draft)} loading={busy}>{t("eventExtras.saveGuest")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t("common.cancel")}</Button>
        </div>
      </div>
    );
  }
  if (guest) {
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-muted p-3 text-sm">
        <UserPlus className="size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate"><span className="font-semibold">{guest.name}</span>{guest.from ? ` · ${guest.from}` : ""}</p>
        <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>{t("eventExtras.edit")}</Button>
        <Button size="icon-xs" variant="ghost" onClick={remove} aria-label={t("eventExtras.removeGuest")} disabled={busy}><X /></Button>
      </div>
    );
  }
  if (!canAdd) return null;
  return (
    <Button variant="ghost" className="w-full" onClick={() => setEditing(true)}>
      <UserPlus data-icon="inline-start" /> {t("eventExtras.addGuest")}
    </Button>
  );
}

// ---- Teams ----

function useTeams(eventId: string, uid: string | undefined) {
  const [registered, setRegistered] = useState<TeamDoc[]>([]);
  const [mine, setMine] = useState<TeamDoc | null>(null);
  const [invites, setInvites] = useState<TeamDoc[]>([]);
  useEffect(() => {
    const teams = collection(db, "events", eventId, "teams");
    const toTeam = (d: { id: string; data: () => object }) => ({ id: d.id, ...d.data() }) as TeamDoc;
    const unsubs = [onSnapshot(query(teams, where("status", "==", "Registered"), limit(200)), (s) => setRegistered(s.docs.map(toTeam)), () => {})];
    if (uid) {
      unsubs.push(onSnapshot(query(teams, where("memberIds", "array-contains", uid), limit(1)), (s) => setMine(s.empty ? null : toTeam(s.docs[0])), () => {}));
      unsubs.push(onSnapshot(query(teams, where("invitedIds", "array-contains", uid), limit(20)), (s) => setInvites(s.docs.map(toTeam)), () => {}));
    }
    return () => unsubs.forEach((u) => u());
  }, [eventId, uid]);
  return { registered, mine, invites };
}

/** Team sign-up (design 3.5 · 2): start a team, invite players, and register it as captain. */
// open: changes allowed (until the start); signUpOpen: new teams and registering (until the deadline).
export function TeamSection({ eventId, settings, teamCount, open, signUpOpen }: {
  eventId: string; settings: TeamSettings; teamCount: number; open: boolean; signUpOpen: boolean;
}) {
  const { user } = useAuth();
  const { registered, mine, invites } = useTeams(eventId, user?.uid);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const full = teamCount >= settings.maxTeams;

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
      return true;
    } catch (e) {
      toast.error(errorText(e, t("eventExtras.teamFailed")));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const captain = mine?.captainId === user?.uid;
  const needed = mine ? Math.max(0, settings.min - mine.memberIds.length) : 0;

  return (
    <section id="teams" className="scroll-mt-24 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold tracking-tight">{t("eventExtras.teams")}</h2>
        <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold text-secondary-foreground">
          {t("eventExtras.teamsCount", { n: teamCount, total: settings.maxTeams })}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{t("eventExtras.teamRules", { min: settings.min, max: settings.max })}</p>

      {/* Your team */}
      {mine && user && (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-brand text-xl font-bold tracking-tight">{mine.name}</p>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${mine.status === "Registered" ? "bg-success/10 text-success" : "bg-primary/10 text-primary"}`}>
              {mine.status === "Registered" ? t("eventExtras.teamRegistered") : t("eventExtras.teamForming")}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t("eventExtras.playersCount", { n: mine.memberIds.length, min: settings.min, max: settings.max })}</p>
          <ul className="divide-y divide-border">
            {[...mine.memberIds.map((u) => [u, "joined"] as const), ...mine.invitedIds.map((u) => [u, "invited"] as const)].map(([uid, state]) => {
              const p = mine.people?.[uid];
              return (
                <li key={uid} className="flex items-center gap-3 py-2.5">
                  <PersonAvatar name={p?.name || "?"} src={p?.avatarUrl} size={32} />
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="flex items-center gap-1.5 truncate text-sm font-semibold">
                      {p?.name || p?.username}
                      {uid === mine.captainId && <Crown className="size-3.5 text-primary" aria-label={t("eventExtras.captain")} />}
                      {uid === user.uid && <span className="font-normal text-muted-foreground">· {t("eventExtras.you")}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">{state === "joined" ? t("eventExtras.joined") : t("eventExtras.invited")}</p>
                  </div>
                  {open && captain && uid !== user.uid && (
                    <Button size="icon-xs" variant="ghost" aria-label={t("eventExtras.removePlayer")} disabled={!!busy}
                      onClick={() => run(`rm-${uid}`, () => teamAction(eventId, { action: "remove", teamId: mine.id, uid }))}>
                      <X />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          {open && captain && mine.memberIds.length + mine.invitedIds.length < settings.max && (
            <form className="flex gap-2" onSubmit={async (e) => {
              e.preventDefault();
              if (!username.trim()) return;
              if (await run("invite", () => teamAction(eventId, { action: "invite", teamId: mine.id, username: username.trim() }), t("eventExtras.invitedToast"))) setUsername("");
            }}>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder={t("eventExtras.invitePlaceholder")} aria-label={t("eventExtras.invitePlaceholder")} />
              <Button type="submit" variant="secondary" loading={busy === "invite"} disabled={!username.trim()}>
                <UserPlus data-icon="inline-start" /> {t("eventExtras.invite")}
              </Button>
            </form>
          )}

          {open && (
            <div className="flex flex-wrap gap-2">
              {captain && mine.status === "Forming" && signUpOpen && (
                <Button disabled={needed > 0 || full || !!busy} loading={busy === "register"}
                  onClick={() => run("register", () => teamAction(eventId, { action: "register", teamId: mine.id }), t("eventExtras.teamRegisteredToast"))}>
                  {full ? t("eventExtras.teamsFull") : needed > 0 ? t("eventExtras.registerTeamNeed", { count: needed }) : t("eventExtras.registerTeam")}
                </Button>
              )}
              {captain ? (
                <Button variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!!busy}
                  onClick={async () => {
                    if (await confirmAction({ title: t("eventExtras.disbandTitle"), description: t("eventExtras.disbandBody"), confirmLabel: t("eventExtras.disband"), cancelLabel: t("common.cancel"), destructive: true })) {
                      await run("disband", () => teamAction(eventId, { action: "disband", teamId: mine.id }), t("eventExtras.disbandedToast"));
                    }
                  }}>
                  {t("eventExtras.disband")}
                </Button>
              ) : (
                <Button variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!!busy}
                  onClick={async () => {
                    if (await confirmAction({ title: t("eventExtras.leaveTeamTitle"), description: t("eventExtras.leaveTeamBody"), confirmLabel: t("eventExtras.leaveTeam"), cancelLabel: t("common.cancel"), destructive: true })) {
                      await run("leave", () => teamAction(eventId, { action: "remove", teamId: mine.id }), t("eventExtras.leftTeamToast"));
                    }
                  }}>
                  {t("eventExtras.leaveTeam")}
                </Button>
              )}
            </div>
          )}
          {mine.status === "Registered" && <p className="text-xs text-muted-foreground">{t("eventExtras.teamTicketNote")}</p>}
        </div>
      )}

      {/* Invites to you */}
      {!mine && user && invites.map((team) => (
        <div key={team.id} className="flex flex-col gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-sm">
            {t("eventExtras.inviteFrom", { name: team.people?.[team.captainId]?.name || "", team: team.name })}
          </p>
          {open && (
            <div className="flex shrink-0 gap-2">
              <Button size="sm" loading={busy === `a-${team.id}`} disabled={!!busy}
                onClick={() => run(`a-${team.id}`, () => teamAction(eventId, { action: "answer", teamId: team.id, accept: true }), t("eventExtras.joinedToast"))}>
                {t("eventExtras.accept")}
              </Button>
              <Button size="sm" variant="ghost" disabled={!!busy}
                onClick={() => run(`d-${team.id}`, () => teamAction(eventId, { action: "answer", teamId: team.id, accept: false }))}>
                {t("eventExtras.decline")}
              </Button>
            </div>
          )}
        </div>
      ))}

      {/* Start a team */}
      {!mine && user && open && signUpOpen && !full && (
        <form className="flex flex-col gap-2 rounded-2xl border border-dashed border-border p-4 sm:flex-row" onSubmit={async (e) => {
          e.preventDefault();
          if (await run("create", () => teamAction(eventId, { action: "create", name: name.trim() }), t("eventExtras.teamCreatedToast"))) setName("");
        }}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={t("eventExtras.teamNamePlaceholder")} aria-label={t("eventExtras.teamNamePlaceholder")} />
          <Button type="submit" loading={busy === "create"} disabled={name.trim().length < 2} className="shrink-0">
            <Users data-icon="inline-start" /> {t("eventExtras.startTeam")}
          </Button>
        </form>
      )}
      {!mine && full && <p className="text-sm font-semibold text-muted-foreground">{t("eventExtras.teamsFull")}</p>}

      {/* Registered teams */}
      {registered.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {registered.map((team) => (
            <li key={team.id} className="flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-3 text-sm">
              <span className="truncate font-semibold">{team.name}</span>
              <span className="shrink-0 text-muted-foreground">{t("eventExtras.players", { count: team.memberIds.length })}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
