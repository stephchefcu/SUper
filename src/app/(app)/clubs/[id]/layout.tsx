import type { Metadata } from "next";
import { loadShareProject } from "@/lib/share-data";

// Title and text for a shared project link (the image comes from opengraph-image.tsx).
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const p = await loadShareProject((await params).id);
  if (!p) return {};
  const title = `${p.name} · SUper`;
  const description = [p.category, `${p.members} ${p.members === 1 ? "member" : "members"}`, p.summary].filter(Boolean).join(" · ");
  return { title, description, openGraph: { title, description, type: "website", siteName: "SUper" }, twitter: { card: "summary_large_image", title, description } };
}

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  return children;
}
