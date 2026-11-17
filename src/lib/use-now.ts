"use client";

import { useEffect, useState } from "react";

/**
 * The current time, read once when the component mounts and refreshed every `everyMs` (a minute by
 * default). Use it instead of calling Date.now() while rendering, so a page shows one consistent "now"
 * and things like "starts in 5 min" or "ended" flip on their own while the page stays open.
 */
export function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
