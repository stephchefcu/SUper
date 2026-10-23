import { t } from "@/i18n/translate";

// Shown the moment a link inside the app is clicked, while the next page loads: the sidebar and
// header stay put and the content area shows the page's shape instead of freezing on the old page.
// Next.js also prefetches up to this boundary, so the switch itself is instant.
export default function Loading() {
  return (
    <div className="mx-auto max-w-6xl animate-pulse space-y-8" aria-busy="true" aria-label={t("common.loading")}>
      <div className="space-y-3">
        <div className="h-9 w-56 rounded-xl bg-muted" />
        <div className="h-4 w-80 max-w-full rounded-lg bg-muted" />
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-2xl border border-border p-4">
            <div className="h-32 rounded-xl bg-muted" />
            <div className="h-4 w-2/3 rounded-lg bg-muted" />
            <div className="h-3 w-1/2 rounded-lg bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}
