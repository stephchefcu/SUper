import { EventForm } from "@/components/event-form";

export default function EditEventPage({ params }: { params: { id: string } }) {
  return <EventForm editEventId={params.id} />;
}
