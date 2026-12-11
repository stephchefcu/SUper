"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// A row that scrolls sideways fades out on whichever side has more hidden, so it's clear there's
// more to swipe to (and no fade once you reach the end, or when everything fits). Spread the result
// on the scrolling element: {...useEdgeFade()}. `width`: how long the fade is (shorter for small
// controls such as tab pills).
export function useEdgeFade<T extends HTMLElement = HTMLDivElement>(width = "3rem") {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  // What's in the row can change (items load, the selection changes): measure again.
  useEffect(measure);
  const mask = edges.left || edges.right
    ? `linear-gradient(to right, ${edges.left ? `transparent, black ${width}` : "black"}, ${edges.right ? `black calc(100% - ${width}), transparent` : "black"})`
    : undefined;
  return { ref, onScroll: measure, style: { maskImage: mask, WebkitMaskImage: mask } };
}
