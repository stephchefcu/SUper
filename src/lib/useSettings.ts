"use client";

import { useState, useEffect } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

export interface AppSettings {
  projectCategories: string[];
  eventTags: string[];
  majors: string[];
  skills: string[];
  universities: string[];
  branches: string[];
  /** Admin → Settings → Features (all off until SU turns them on). */
  features: { groupsNeedReview: boolean; budgets: boolean; standing: boolean };
}

// SATashkent's branches until an admin edits the list (Admin → Settings → Branches).
export const DEFAULT_BRANCHES = ["Drujba", "Shahriston", "Chilanzar", "Andijan", "Bukhara", "Fergana"];
/** Grades students pick themselves; Staff and Mentor are set by admins. */
export const STUDENT_GRADES = ["9", "10", "11", "gap", "alumni"] as const;

const defaultSettings: AppSettings = {
  projectCategories: [],
  eventTags: [],
  majors: [],
  skills: [],
  universities: [],
  branches: DEFAULT_BRANCHES,
  features: { groupsNeedReview: false, budgets: false, standing: false },
};

let cachedSettings: AppSettings | null = null;

export function useSettings(): { settings: AppSettings; loading: boolean } {
  const [settings, setSettings] = useState<AppSettings>(cachedSettings || defaultSettings);
  const [loading, setLoading] = useState(!cachedSettings);

  useEffect(() => {
    if (cachedSettings) return;

    async function fetchSettings() {
      try {
        const snap = await getDoc(doc(db, "settings", "global"));
        if (snap.exists()) {
          const data = snap.data() as AppSettings;
          const merged: AppSettings = {
            projectCategories: data.projectCategories || [],
            eventTags: data.eventTags || [],
            majors: data.majors || [],
            skills: data.skills || [],
            universities: data.universities || [],
            branches: data.branches?.length ? data.branches : DEFAULT_BRANCHES,
            features: {
              groupsNeedReview: data.features?.groupsNeedReview === true,
              budgets: data.features?.budgets === true,
              standing: data.features?.standing === true,
            },
          };
          cachedSettings = merged;
          setSettings(merged);
        }
      } catch (err) {
        console.error("Failed to fetch settings:", err);
      } finally {
        setLoading(false);
      }
    }

    fetchSettings();
  }, []);

  return { settings, loading };
}
