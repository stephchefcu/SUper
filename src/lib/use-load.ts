"use client";

import { useEffect, useEffectEvent, useState } from "react";

/**
 * Loads something for the given `key` and returns it, or `undefined` while it loads, when the key is
 * null (nothing to load) or when the load failed. The value always belongs to the current key: when
 * the key changes the old value is hidden at once, so a page never shows one event's data on another.
 * `load` may read anything in scope; it runs again only when `key` changes (or `reloads` goes up).
 */
export function useLoad<T>(key: string | null, load: () => Promise<T>, reloads = 0): T | undefined {
  const [state, setState] = useState<{ key: string; reloads: number; value: T } | null>(null);
  const run = useEffectEvent(load);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    run().then(
      (value) => { if (live) setState({ key, reloads, value }); },
      (e) => { console.error(e); if (live) setState(null); },
    );
    return () => { live = false; };
  }, [key, reloads]);
  // While a reload runs, keep showing the last value for the same key.
  return key !== null && state?.key === key ? state.value : undefined;
}
