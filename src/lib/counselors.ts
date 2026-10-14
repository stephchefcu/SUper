// The three MindSpark counselors, with the color and word their cards use (the shared muted palette).
// What each one does is mindspark.counselors.{id}.
export const COUNSELORS = {
  major: { name: "MajorSpark", color: "#34489E", word: "MAJOR" },
  activity: { name: "ActivitySpark", color: "#1B6468", word: "DO" },
  uni: { name: "UniSpark", color: "#5E3F8C", word: "UNI" },
} as const;

export type CounselorId = keyof typeof COUNSELORS;
