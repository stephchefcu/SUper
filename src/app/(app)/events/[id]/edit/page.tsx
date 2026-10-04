import { EventForm } from "@/components/event-form";

export default async function EditEventPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <EventForm editEventId={params.id} />;
}
