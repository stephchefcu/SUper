// What students read for each post type. The STORED postType values never change (posts, security
// rules, Cloud Functions, trending and For You all use them), only the names shown:
//   SUgram  -> "Thread"       Reddit-like threads in a topic, with upvotes and nested replies (/sugram)
//   Moment  -> "Post"         text and photos (Community)
//   Collab  -> "Looking for"  requests for teammates, with applications (Community)
export const POST_TYPE_NAME: Record<string, string> = {
  SUgram: "Thread",
  Moment: "Post",
  Collab: "Looking for",
};

export const postTypeName = (postType: string) => POST_TYPE_NAME[postType] || postType;

// Community holds posts and "Looking for"; threads live in SUgram.
export const COMMUNITY_TYPES = ["Moment", "Collab"];

// Community sections, as they appear in the address (/community?section=...) and the menu.
export const COMMUNITY_SECTIONS = [
  { slug: "foryou", tab: "foryou", label: "For you", hint: "Posts from people and projects you follow, ranked for you." },
  { slug: "all", tab: "all", label: "Everything", hint: "Every post and teammate request, newest first." },
  { slug: "posts", tab: "Moment", label: "Posts", hint: "Updates and photos from students and projects." },
  { slug: "looking-for", tab: "Collab", label: "Looking for", hint: "Students and projects looking for teammates. Apply with a short note." },
] as const;

// Where a post opens: threads have their own page in SUgram, the rest open in Community.
export const postHref = (post: { id: string; postType?: string }) =>
  post.postType === "SUgram" ? `/sugram/thread/${post.id}` : `/community?post=${post.id}`;
