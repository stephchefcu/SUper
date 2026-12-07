import { t } from "@/i18n/translate";

// Grey placeholders in the shape of the page that's loading, so the layout doesn't jump and
// the page feels faster than a "Loading…" line.

export function Bone({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-xl bg-secondary ${className}`} />;
}

function Loading({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div role="status" aria-label={t("common.loading")} className={className}>{children}</div>;
}

// List rows: a square, then two lines.
export function RowsSkeleton({ count = 3, className = "" }: { count?: number; className?: string }) {
  return (
    <Loading className={`space-y-4 ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          <Bone className="size-12 shrink-0" />
          <div className="flex-1 space-y-2">
            <Bone className="h-4 w-2/3 rounded-md" />
            <Bone className="h-3 w-1/3 rounded-md" />
          </div>
        </div>
      ))}
    </Loading>
  );
}

// An event or project page: back link, cover band, title, then content beside a side column.
export function DetailSkeleton({ withLogo = false }: { withLogo?: boolean }) {
  return (
    <Loading className="mx-auto max-w-6xl space-y-6">
      <Bone className="h-4 w-20 rounded-md" />
      <Bone className="h-44 w-full rounded-3xl sm:h-56 md:h-64" />
      {withLogo && <Bone className="-mt-14 ml-6 size-24 rounded-3xl border-4 border-background" />}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
        <div className="space-y-4">
          <Bone className="h-6 w-28 rounded-full" />
          <Bone className="h-10 w-3/4 rounded-lg" />
          <Bone className="h-4 w-1/3 rounded-md" />
          <div className="space-y-3 pt-4">
            <Bone className="h-4 w-full rounded-md" />
            <Bone className="h-4 w-11/12 rounded-md" />
            <Bone className="h-4 w-4/5 rounded-md" />
          </div>
        </div>
        <Bone className="hidden h-56 rounded-3xl lg:block" />
      </div>
    </Loading>
  );
}

// A profile: the header band, then labeled rows.
export function ProfileSkeleton() {
  return (
    <Loading className="mx-auto max-w-4xl space-y-10">
      <Bone className="h-52 w-full rounded-3xl" />
      <RowsSkeleton count={3} />
    </Loading>
  );
}

// Insights: four number tiles, then chart sections.
export function InsightsSkeleton() {
  return (
    <Loading className="mx-auto max-w-5xl space-y-8">
      <div className="space-y-3">
        <Bone className="h-4 w-24 rounded-md" />
        <Bone className="h-10 w-48 rounded-lg" />
        <Bone className="h-4 w-72 rounded-md" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => <Bone key={i} className="h-28 rounded-2xl" />)}
      </div>
      <div className="grid gap-10 lg:grid-cols-2">
        {[1, 2].map((i) => (
          <div key={i} className="space-y-3 border-t border-border pt-6">
            <Bone className="h-5 w-40 rounded-md" />
            <Bone className="h-36 rounded-xl" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

// A settings form: a side menu and labeled fields.
export function FormSkeleton() {
  return (
    <Loading className="mx-auto max-w-6xl space-y-6">
      <Bone className="h-4 w-24 rounded-md" />
      <Bone className="h-10 w-64 rounded-lg" />
      <div className="flex flex-col gap-8 md:flex-row">
        <div className="space-y-2 md:w-64">
          {[1, 2, 3, 4].map((i) => <Bone key={i} className="h-10" />)}
        </div>
        <div className="flex-1 space-y-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="space-y-2">
              <Bone className="h-4 w-28 rounded-md" />
              <Bone className="h-11" />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

// A table of on/off switches (Settings → Notifications): a header row, then rows of two text lines
// and two switches, the same height as the real rows.
export function SwitchTableSkeleton({ count = 7 }: { count?: number }) {
  return (
    <Loading className="overflow-hidden rounded-2xl border border-border">
      <div className="h-8 bg-muted/50" />
      <div className="divide-y divide-border">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="grid grid-cols-[1fr_4.5rem_4.5rem] items-center gap-2 px-4 py-3">
            <div className="space-y-1.5 py-0.5">
              <Bone className="h-3.5 w-1/3 rounded-md" />
              <Bone className="h-3 w-2/3 rounded-md" />
            </div>
            <Bone className="mx-auto h-[1.15rem] w-8 rounded-full" />
            <Bone className="mx-auto h-[1.15rem] w-8 rounded-full" />
          </div>
        ))}
      </div>
    </Loading>
  );
}
