import { PublicProfile } from "@/components/public-profile";

export default async function UserProfilePage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <PublicProfile uid={params.id} />;
}
