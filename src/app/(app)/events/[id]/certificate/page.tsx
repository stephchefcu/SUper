"use client";

// A printable certificate for an event: "of participation" for students who were checked in at the
// door, "of organization" for the host project's Leaders. Print → Save as PDF keeps it as a file.
import { use, useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { Printer } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { BackLink, PageMessage } from "@/components/page-header";
import { DetailSkeleton } from "@/components/skeletons";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

type Kind = "participation" | "organization";

export default function CertificatePage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  const { user } = useAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [event, setEvent] = useState<any | null | undefined>(undefined);
  const [kind, setKind] = useState<Kind | null | undefined>(undefined);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const snap = await getDoc(doc(db, "events", id)).catch(() => null);
      const e = snap?.data();
      setEvent(e ? { id, ...e } : null);
      if (!e) return setKind(null);
      const [attendee, member] = await Promise.all([
        getDoc(doc(db, "events", id, "attendees", user.uid)).catch(() => null),
        getDoc(doc(db, "projects", e.projectId, "members", user.uid)).catch(() => null),
      ]);
      const ended = (e.endDateTime?.toMillis?.() ?? Infinity) < Date.now();
      const held = ended && e.approvalStatus === "Approved" && e.status !== "Cancelled";
      setKind(!held ? null : member?.data()?.role === "Leader" ? "organization" : attendee?.data()?.status === "CheckedIn" ? "participation" : null);
    })();
  }, [id, user]);

  if (event === undefined || kind === undefined) return <DetailSkeleton />;
  if (!event || !kind) return <PageMessage>{t("certificate.unavailable")}</PageMessage>;

  const name = user?.userData?.fullName || user?.displayName || user?.username || "";
  const startDate = event.startDateTime?.toDate?.();
  const date = startDate ? formatDate(startDate, { day: "numeric", month: "long", year: "numeric" }) : "";
  const code = `SU-${id.slice(0, 4)}-${(user?.uid || "").slice(0, 4)}`.toUpperCase();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <BackLink href={`/events/${id}`} label={event.title} />
        <Button onClick={() => window.print()}><Printer data-icon="inline-start" /> {t("certificate.print")}</Button>
      </div>

      {/* Light paper: it's a document. A4 landscape from tablets up and in print; on phones it grows
          taller instead, so the text isn't cut off. */}
      <article className="relative isolate overflow-hidden sm:aspect-[1.414/1] print:aspect-[1.414/1] rounded-2xl border-[10px] border-[#9B111E] bg-white p-[6%] text-center text-[#0A0A0A] shadow-xl print:rounded-none print:shadow-none">
        <div className="flex h-full flex-col items-center justify-between gap-6 sm:gap-0">
          <div className="flex flex-col items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand art */}
            <img src="/brand/seal.svg" alt={t("certificate.sealAlt")} className="size-[clamp(56px,11vw,104px)]" />
            <p className="text-[clamp(10px,1.4vw,13px)] font-bold tracking-[0.2em] text-[#9B111E] uppercase">{t("certificate.union")}</p>
          </div>
          <div className="space-y-[1.5vw]">
            <h1 className="font-brand text-[clamp(22px,4.2vw,44px)] leading-none font-bold tracking-[-0.035em] text-[#0A0A0A]">
              {kind === "organization" ? t("certificate.titleOrganization") : t("certificate.titleParticipation")}
            </h1>
            <p className="text-[clamp(11px,1.5vw,15px)] text-[#444]">{t("certificate.presentedTo")}</p>
            <p className="font-brand text-[clamp(20px,3.8vw,38px)] leading-tight font-bold tracking-[-0.035em] text-[#9B111E]">{name}</p>
            <p className="mx-auto max-w-[80%] text-[clamp(11px,1.6vw,16px)] text-[#444]">
              {kind === "organization"
                ? t("certificate.bodyOrganization", { event: event.title, host: event.organizerName || "", date })
                : t("certificate.bodyParticipation", { event: event.title, host: event.organizerName || "", date })}
            </p>
          </div>
          <div className="flex w-full items-end justify-between gap-4 text-left text-[clamp(9px,1.2vw,12px)] text-[#444]">
            <div>
              <p className="font-brand text-[clamp(14px,2vw,20px)] font-bold tracking-[-0.045em] text-[#0A0A0A]"><span className="text-[#9B111E]">SU</span>per</p>
              <p>{t("certificate.tagline")}</p>
            </div>
            <div className="text-right">
              <p className="font-semibold">{t("certificate.id", { code })}</p>
              <p>{t("certificate.fromRecords")}</p>
            </div>
          </div>
        </div>
      </article>
      <p className="text-center text-sm text-muted-foreground print:hidden">{t("certificate.printHint")}</p>
    </div>
  );
}
