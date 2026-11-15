import { loadShareProject } from "@/lib/share-data";
import { genericShareCard, shareCard, SHARE_SIZE, SHARE_TYPE } from "@/lib/share-card";

// The preview image when a project's link is shared.
export const alt = "A project on SUper";
export const size = SHARE_SIZE;
export const contentType = SHARE_TYPE;
export const revalidate = 600;

export default async function ProjectShareImage({ params }: { params: Promise<{ id: string }> }) {
  const p = await loadShareProject((await params).id);
  if (!p) return genericShareCard();
  return shareCard({
    category: p.category,
    word: p.name.split(/\s+/)[0],
    eyebrow: p.recruiting ? "Project · Recruiting" : "Project",
    title: p.name,
    details: [`${p.members} ${p.members === 1 ? "member" : "members"}`],
    action: p.recruiting ? "Apply on SUper" : "Join on SUper",
  });
}
