import { PublicProfile } from "@/components/public-profile";

export default function UserProfilePage({ params }: { params: { id: string } }) {
  return <PublicProfile uid={params.id} />;
}
