"use client";

// Vanity URL: /@username is rewritten here (next.config.mjs) and resolved through /usernames.
import { use, useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PublicProfile } from "@/components/public-profile";
import { t } from "@/i18n/translate";

export default function UsernameProfilePage(props: { params: Promise<{ username: string }> }) {
  const params = use(props.params);
  const { user } = useAuth();
  const [uid, setUid] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!user) return;
    const handle = decodeURIComponent(params.username).replace(/^@/, "").toLowerCase();
    getDoc(doc(db, "usernames", handle))
      .then((snap) => setUid(snap.data()?.uid ?? null))
      .catch(() => setUid(null));
  }, [params.username, user]);

  if (uid === undefined) return <div className="text-center py-24 font-bold text-muted-foreground">{t("common.loading")}</div>;
  if (uid === null) return <div className="text-center py-24 font-bold">{t("profile.noSuchUser")}</div>;
  return <PublicProfile uid={uid} />;
}
