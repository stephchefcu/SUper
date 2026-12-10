"use client";

import { useEffect, useRef, useState } from "react";

// Which part of a long page you're reading, for a menu beside it (Settings, Guide): the last part
// whose top has scrolled past the top third of the screen (or the last part, once you're at the
// bottom). A part picked in the menu stays lit while the page jumps to it, even if it's too short to
// reach the top. `ids` are the parts' element ids, in page order.
export function useSectionInView<T extends string>(ids: readonly T[]) {
  const [reading, setReading] = useState<T>(ids[0]);
  const pickedAt = useRef(0);
  const pick = (id: T) => { pickedAt.current = Date.now(); setReading(id); };
  const key = ids.join(",");
  useEffect(() => {
    const list = key.split(",") as T[];
    const update = () => {
      if (Date.now() - pickedAt.current < 1000) return;
      const line = window.innerHeight / 3;
      let current: T = list[0];
      for (const id of list) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) current = id;
      }
      const last = document.getElementById(list[list.length - 1]);
      if (last && last.getBoundingClientRect().bottom <= window.innerHeight + 4) current = list[list.length - 1];
      setReading(current);
    };
    update();
    // The page scrolls inside the app's frame, not the window: listen to every scroll.
    document.addEventListener("scroll", update, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", update, { capture: true });
  }, [key]);
  return { reading, pick };
}
