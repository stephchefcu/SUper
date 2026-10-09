// What students read for each post type. The STORED postType values never change (posts, security
// rules, Cloud Functions, trending and For You all use them), only the names shown:
//   Moment  -> "SUgram"       photo posts, in their own SUgram space (/sugram)
//   SUgram  -> "Discussion"   text posts with votes and replies (Community)
//   Collab  -> "Looking for"  requests for teammates, with applications (Community)
export const POST_TYPE_NAME: Record<string, string> = {
  Moment: "SUgram",
  SUgram: "Discussion",
  Collab: "Looking for",
};

export const postTypeName = (postType: string) => POST_TYPE_NAME[postType] || postType;

// Community sections, as they appear in the address (/community?section=...) and the menu.
// "Everything" here is Discussions + Looking for: photos have their own space, SUgram (/sugram).
export const COMMUNITY_SECTIONS = [
  { slug: "foryou", tab: "foryou", label: "For you", hint: "Posts from people and projects you follow, ranked for you." },
  { slug: "all", tab: "all", label: "Everything", hint: "Every discussion and teammate request, newest first." },
  { slug: "discussions", tab: "SUgram", label: "Discussions", hint: "Questions, ideas and debates. Vote and reply." },
  { slug: "looking-for", tab: "Collab", label: "Looking for", hint: "Students and projects looking for teammates. Apply with a short note." },
] as const;
