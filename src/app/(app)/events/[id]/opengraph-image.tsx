import { loadShareEvent } from "@/lib/share-data";
import { genericShareCard, shareCard, SHARE_SIZE, SHARE_TYPE } from "@/lib/share-card";

// The preview image when an event's link is shared.
export const alt = "An event on SUper";
export const size = SHARE_SIZE;
export const contentType = SHARE_TYPE;
export const revalidate = 600;

export default async function EventShareImage({ params }: { params: Promise<{ id: string }> }) {
  const e = await loadShareEvent((await params).id);
  if (!e) return genericShareCard();
  return shareCard({
    category: e.category,
    eyebrow: e.cancelled ? "Cancelled" : e.host ? `Event by ${e.host}` : "Event",
    title: e.title,
    details: [e.when, e.place, ...(e.going > 2 ? [`${e.going} going`] : [])].filter(Boolean),
    action: e.cancelled ? "See details on SUper" : "Register on SUper",
  });
}
