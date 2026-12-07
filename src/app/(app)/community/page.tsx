import { redirect } from "next/navigation";
import { LOOKING_FOR_HREF } from "@/lib/post-types";

// Community moved: posts are the feed on Home, "Looking for" is a tab on Network. Old links (as in
// notifications: /community?post={id}, ?section=looking-for, ?compose=1&type=Collab&as={club}) land
// in the right place.
export default async function CommunityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  const lookingFor = one("section") === "looking-for" || one("type") === "Collab";
  const next = new URLSearchParams();
  for (const key of ["post", "compose", "as"]) if (one(key)) next.set(key, one(key));
  const query = next.toString();
  if (lookingFor) redirect(query ? `${LOOKING_FOR_HREF}&${query}` : LOOKING_FOR_HREF);
  redirect(query ? `/dashboard?${query}` : "/dashboard");
}
