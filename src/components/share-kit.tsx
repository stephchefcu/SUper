"use client";

// The share kit: the event's link, a QR code for posters and a ready Telegram post. Its own file so
// the QR library loads only where the kit is shown (after publishing; Share on the event page).
import { useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Check, Copy, Download, Send } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { whenLine } from "@/components/event-form-parts";
import { formatUzs } from "@/lib/money";
import { t } from "@/i18n/translate";

/** After publishing (and on the event page for organizers): link, poster QR and a ready Telegram post. */
export function ShareKit({ eventId, title, startMs, endMs, place, price }: {
  eventId: string; title: string; startMs: number | null; endMs: number | null; place: string; price: number | null;
}) {
  const [copied, setCopied] = useState<"" | "link" | "caption">("");
  const qrRef = useRef<HTMLDivElement>(null);
  const link = typeof window === "undefined" ? `/events/${eventId}` : `${window.location.origin}/events/${eventId}`;
  const caption = [
    `🎉 ${title}`,
    `🗓 ${whenLine(startMs, endMs)}`,
    `📍 ${place}`,
    price ? `💸 ${formatUzs(price)}` : `✅ ${t("wizard.free")}`,
    "",
    `${t("wizard.captionRegister")} ${link}`,
  ].join("\n");

  const copy = async (what: "link" | "caption") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? link : caption);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch { /* clipboard blocked: the text is on screen to copy by hand */ }
  };
  const downloadQr = () => {
    const canvas = qrRef.current?.querySelector("canvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${title.replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-").toLowerCase() || "event"}-qr.png`;
    a.click();
  };

  return (
    <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
      <div className="flex flex-col items-center gap-3">
        <div ref={qrRef} className="rounded-2xl bg-white p-3">
          <QRCodeCanvas value={link} size={176} marginSize={1} aria-label={t("wizard.posterQr")} />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={downloadQr}><Download data-icon="inline-start" /> {t("wizard.downloadQr")}</Button>
      </div>
      <div className="min-w-0 space-y-4">
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("wizard.link")}</p>
          <div className="flex gap-2">
            <Input readOnly value={link} aria-label={t("wizard.link")} onFocus={(e) => e.target.select()} />
            <Button type="button" variant="outline" onClick={() => copy("link")}>
              {copied === "link" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />} {copied === "link" ? t("wizard.copied") : t("wizard.copy")}
            </Button>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("wizard.telegramPost")}</p>
          <Textarea readOnly value={caption} rows={7} aria-label={t("wizard.telegramPost")} className="font-mono text-xs" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => copy("caption")}>
              {copied === "caption" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />} {copied === "caption" ? t("wizard.copied") : t("wizard.copyPost")}
            </Button>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} target="_blank" rel="noreferrer"
              href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(caption.split("\n").slice(0, -2).join("\n"))}`}>
              <Send data-icon="inline-start" /> {t("wizard.shareTelegram")}
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
