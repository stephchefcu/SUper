"use client";

import { useTranslations } from "next-intl";
import { MissingPage } from "@/components/page-header";

// Any address SUper doesn't have (an old link, a typo): the brand, one line, and the way home,
// instead of the framework's black 404 screen.
export default function NotFound() {
  const t = useTranslations("notFound");
  return (
    <main className="flex min-h-screen items-center justify-center bg-background">
      <MissingPage title={t("title")} body={t("body")} href="/" label={t("home")} />
    </main>
  );
}
