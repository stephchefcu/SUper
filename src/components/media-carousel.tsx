"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { StorageImage } from "@/components/storage-image";
import { t } from "@/i18n/translate";

type Media = { url: string; altText?: string };

// Swipeable photo row for Moments: native scroll-snap (touch and trackpad), arrow buttons on
// larger screens, and dots showing the position. A single photo renders without any controls.
// Portrait (4:5) where the photo is the point; square in feeds, so one tall photo doesn't fill the screen.
export function MediaCarousel({ media, sizes = "(max-width: 768px) 100vw, 768px", shape = "portrait" }: { media: Media[]; sizes?: string; shape?: "portrait" | "square" }) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  if (!media.length) return null;

  const go = (i: number) => {
    const el = track.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
  };
  const onScroll = () => {
    const el = track.current;
    if (el) setIndex(Math.round(el.scrollLeft / el.clientWidth));
  };

  return (
    <div className={`group relative max-h-[75vh] w-full bg-secondary ${shape === "square" ? "aspect-square" : "aspect-4/5"}`} role="region" aria-roledescription="carousel" aria-label={t("upload.photos")}>
      <div ref={track} onScroll={onScroll} className="flex size-full snap-x snap-mandatory overflow-x-auto no-scrollbar">
        {media.map((m, i) => (
          <div key={m.url} className="relative size-full shrink-0 snap-center" aria-roledescription="slide" aria-label={t("upload.slide", { n: i + 1, total: media.length })}>
            <StorageImage src={m.url} alt={m.altText || t("upload.photo", { n: i + 1 })} sizes={sizes} priority={i === 0} />
          </div>
        ))}
      </div>

      {media.length > 1 && (
        <>
          <span className="absolute top-3 right-3 rounded-full bg-black/55 px-2 py-0.5 text-xs font-medium text-white">
            {index + 1}/{media.length}
          </span>
          {index > 0 && (
            <button type="button" onClick={() => go(index - 1)} aria-label={t("upload.previous")}
              className="absolute top-1/2 left-2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-full bg-card/90 shadow-sm transition-opacity hover:bg-card md:flex md:pointer-fine:opacity-0 md:group-hover:opacity-100">
              <ChevronLeft className="size-4" />
            </button>
          )}
          {index < media.length - 1 && (
            <button type="button" onClick={() => go(index + 1)} aria-label={t("upload.next")}
              className="absolute top-1/2 right-2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-full bg-card/90 shadow-sm transition-opacity hover:bg-card md:flex md:pointer-fine:opacity-0 md:group-hover:opacity-100">
              <ChevronRight className="size-4" />
            </button>
          )}
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
            {media.map((m, i) => (
              <button key={m.url} type="button" onClick={() => go(i)} aria-label={t("upload.goTo", { n: i + 1 })}
                className={`size-1.5 rounded-full transition-colors ${i === index ? "bg-white" : "bg-white/50"}`} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
