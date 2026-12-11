"use client";

// "Invite" on an event page: pick contacts and they get a notification (in SUper and in Telegram).
// The server (eventInvites in functions/src/event-registration.ts) checks that each one is your
// contact, isn't going yet and wasn't invited by you before; a student sends at most 30 per event.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Check, Search, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PersonAvatar } from "@/components/person-avatar";
import { errorText } from "@/lib/errors";
import { listEventInvites, sendEventInvites } from "@/lib/events";
import { peopleApi, type PersonCard } from "@/lib/people";
import { t } from "@/i18n/translate";

type Loaded = { contacts: PersonCard[]; going: Set<string>; invited: Set<string> };

/** compact: an icon button (phones); block: full width (side panel, "You're in"); small: a short
 *  "Invite" button for the organizer tools row. */
export function InviteContactsButton({ eventId, compact = false, block = false, small = false, className = "" }: {
  eventId: string; compact?: boolean; block?: boolean; small?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {compact ? (
        <Button variant="outline" size="icon" className={`size-9 rounded-lg ${className}`} onClick={() => setOpen(true)}
          aria-label={t("eventInvite.title")} title={t("eventInvite.title")}>
          <UserPlus />
        </Button>
      ) : small ? (
        <Button variant="outline" size="sm" className={className} onClick={() => setOpen(true)} title={t("eventInvite.title")}>
          <UserPlus data-icon="inline-start" /> {t("eventInvite.button")}
        </Button>
      ) : (
        <Button variant="outline" className={`${block ? "w-full" : ""} ${className}`} onClick={() => setOpen(true)}>
          <UserPlus data-icon="inline-start" /> {t("eventInvite.title")}
        </Button>
      )}
      {open && <InviteDialog eventId={eventId} onClose={() => setOpen(false)} />}
    </>
  );
}

function InviteDialog({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([peopleApi.contacts({}), listEventInvites(eventId)])
      .then(([list, inv]) => {
        if (live) setData({ contacts: list.contacts, going: new Set(inv.going), invited: new Set(inv.invited) });
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [eventId]);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const matches = data.contacts.filter((c) => !q || c.name.toLowerCase().includes(q) || c.username.toLowerCase().includes(q));
    // The ones you can still invite first.
    const rank = (c: PersonCard) => (data.going.has(c.uid) || data.invited.has(c.uid) ? 1 : 0);
    return matches.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [data, search]);

  const toggle = (uid: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(uid)) next.delete(uid); else next.add(uid);
    return next;
  });

  const send = async () => {
    if (!picked.size) return;
    setSending(true);
    try {
      const res = await sendEventInvites(eventId, [...picked]);
      if (res.invited > 0) toast.success(t("eventInvite.sent", { count: res.invited }));
      else toast.info(t("eventInvite.noneSent"));
      onClose();
    } catch (e) {
      toast.error(errorText(e, t("eventInvite.failed")));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent sheet className="flex max-h-[85dvh] flex-col gap-4 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("eventInvite.title")}</DialogTitle>
          <DialogDescription>{t("eventInvite.hint")}</DialogDescription>
        </DialogHeader>

        {failed ? (
          <p className="text-sm text-muted-foreground">{t("eventInvite.loadFailed")}</p>
        ) : !data ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-secondary" />)}
          </div>
        ) : data.contacts.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("eventInvite.noContacts")}</p>
            <Link href="/people" className={buttonVariants({ variant: "outline" })}>{t("eventInvite.findPeople")}</Link>
          </div>
        ) : (
          <>
            {data.contacts.length > 6 && (
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder={t("eventInvite.search")} aria-label={t("eventInvite.search")} value={search}
                  onChange={(e) => setSearch(e.target.value)} className="pl-10" />
              </div>
            )}
            <ul className="-mx-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
              {shown.length === 0 && <li className="px-2 py-3 text-sm text-muted-foreground">{t("eventInvite.noMatch")}</li>}
              {shown.map((c) => {
                const status = data.going.has(c.uid) ? t("eventInvite.going") : data.invited.has(c.uid) ? t("eventInvite.invited") : null;
                const on = picked.has(c.uid);
                return (
                  <li key={c.uid}>
                    <button type="button" disabled={!!status} onClick={() => toggle(c.uid)} aria-pressed={on}
                      className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-secondary disabled:cursor-default disabled:hover:bg-transparent">
                      <PersonAvatar name={c.name} src={c.avatarUrl} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-heading">{c.name}</span>
                        {c.username && <span className="block truncate text-xs text-muted-foreground">@{c.username}</span>}
                      </span>
                      {status ? (
                        <span className="shrink-0 text-xs font-semibold text-muted-foreground">{status}</span>
                      ) : (
                        <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>
                          {on && <Check className="size-3.5" />}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button onClick={send} disabled={!picked.size || sending} loading={sending} className="w-full">
              {t("eventInvite.send", { count: picked.size })}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
