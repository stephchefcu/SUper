import { t } from "@/i18n/translate";

// What students read for each post type. The STORED postType values never change (posts, security
// rules, Cloud Functions, trending and For You all use them), only the names shown:
//   SUgram  -> "Thread"       Reddit-like threads in a topic, with upvotes and nested replies (/sugram)
//   Moment  -> "Post"         text and photos (Community)
//   Collab  -> "Looking for"  requests for teammates, with applications (Community)
const POST_TYPES = ["SUgram", "Moment", "Collab"];

export const postTypeName = (postType: string) => (POST_TYPES.includes(postType) ? t(`postTypes.${postType}`) : postType);

// Community holds posts and "Looking for"; threads live in SUgram.
export const COMMUNITY_TYPES = ["Moment", "Collab"];

// Community sections, as they appear in the address (/community?section=...) and the menu; the
// names and hints are community.section.{tab} and community.sectionHint.{tab}.
export const COMMUNITY_SECTIONS = [
  { slug: "foryou", tab: "foryou" },
  { slug: "all", tab: "all" },
  { slug: "posts", tab: "Moment" },
  { slug: "looking-for", tab: "Collab" },
] as const;

// Where a post opens: threads have their own page in SUgram, the rest open in Community.
export const postHref = (post: { id: string; postType?: string }) =>
  post.postType === "SUgram" ? `/sugram/thread/${post.id}` : `/community?post=${post.id}`;
