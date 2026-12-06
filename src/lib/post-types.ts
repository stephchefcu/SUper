import { t } from "@/i18n/translate";

// What students read for each post type. The STORED postType values never change (posts, security
// rules, Cloud Functions, trending and For You all use them), only the names shown:
//   SUgram  -> "Thread"       threads from the former SUgram forum (no new ones; old ones still show)
//   Moment  -> "Post"         text and photos (the feed on Home)
//   Collab  -> "Looking for"  requests for teammates, with applications (Network)
const POST_TYPES = ["SUgram", "Moment", "Collab"];

export const postTypeName = (postType: string) => (POST_TYPES.includes(postType) ? t(`postTypes.${postType}`) : postType);

// Where posts live: posts ("Moment") in the feed on Home, "Looking for" ("Collab") on Network.
export const LOOKING_FOR_HREF = "/people?tab=looking-for";

// Where a post opens (old SUgram threads open on Home too). Old links to /community?post={id}, as in
// notifications, are sent to Home, which opens any kind of post.
export const postHref = (post: { id: string; postType?: string }) =>
  post.postType === "Collab" ? `${LOOKING_FOR_HREF}&post=${post.id}` : `/dashboard?post=${post.id}`;
