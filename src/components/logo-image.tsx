"use client";

import { useState } from "react";
import { StorageImage } from "@/components/storage-image";

// A club logo that shows the club's first letter (in gray, on the light square) until the picture
// has loaded, and keeps showing it if the picture can't load: never an empty box or a broken image.
export function LogoImage({ src, size, letter }: { src: string; size: number; letter: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  return (
    <>
      {state !== "loaded" && <span aria-hidden className="absolute inset-0 flex items-center justify-center text-muted-foreground/50">{letter}</span>}
      {state !== "failed" && (
        <StorageImage src={src} alt="" size={size} className={state === "loaded" ? "" : "opacity-0"}
          onLoad={() => setState("loaded")} onError={() => setState("failed")} />
      )}
    </>
  );
}
