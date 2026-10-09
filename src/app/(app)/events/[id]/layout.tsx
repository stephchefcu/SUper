import type { Metadata } from "next";
import { loadShareEvent } from "@/lib/share-data";

// Title and text for a shared event link (the image comes from opengraph-image.tsx).
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const e = await loadShareEvent((await params).id);
  if (!e) return {};
  const title = `${e.title} · SUper`;
  const description = [e.when, e.place, e.summary].filter(Boolean).join(" · ");
  return { title, description, openGraph: { title, description, type: "website", siteName: "SUper" }, twitter: { card: "summary_large_image", title, description } };
}

export default function EventLayout({ children }: { children: React.ReactNode }) {
  return children;
}
