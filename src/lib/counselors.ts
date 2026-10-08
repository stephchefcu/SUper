// The three MindSpark counselors, with the color and word their cards use (the shared muted palette).
export const COUNSELORS = {
  major: { name: "MajorSpark", color: "#34489E", word: "MAJOR", desc: "Not sure what to study? Map your interests to majors and career paths." },
  activity: { name: "ActivitySpark", color: "#1B6468", word: "DO", desc: "Plan your extracurriculars: projects, clubs and events that fit your goals." },
  uni: { name: "UniSpark", color: "#5E3F8C", word: "UNI", desc: "Build a balanced university list of reach, match and safety schools." },
} as const;

export type CounselorId = keyof typeof COUNSELORS;
