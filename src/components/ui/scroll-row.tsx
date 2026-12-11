"use client";

import { useEdgeFade } from "@/lib/use-edge-fade";

// A row that scrolls sideways (chips, tab pills, cards), with the hidden side faded so it's clear
// there's more. `fade`: how long the fade is.
export function ScrollRow({ as: Tag = "div", fade = "3rem", ...props }: React.ComponentProps<"div"> & { as?: "div" | "ol"; fade?: string }) {
  const { ref, onScroll, style } = useEdgeFade(fade);
  const Row = Tag as "div"; // an <ol> takes the same props here
  return <Row {...props} ref={ref} onScroll={onScroll} style={style} />;
}
