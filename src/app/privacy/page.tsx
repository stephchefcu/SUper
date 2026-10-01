import { LegalDocument } from "@/components/legal-document";
import { loadLegal } from "@/lib/legal";

export const metadata = { title: "Privacy Policy - SUper" };
// Re-read /legal at most every 5 minutes; a newly published version shows up without a deploy.
export const revalidate = 300;

export default async function PrivacyPage() {
  return <LegalDocument kind="privacy" initial={await loadLegal("privacy")} />;
}
