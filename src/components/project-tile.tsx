import Link from "next/link";

// Compact project row (logo, name, role or category) for profile pages.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ProjectTile({ project, subtitle }: { project: { id: string; [key: string]: any }; subtitle?: string }) {
  return (
    <Link href={`/projects/${project.id}`} className="group flex h-full items-center gap-3.5 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-foreground/20 hover:shadow-sm">
      <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 font-bold text-primary">
        {project.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={project.logoUrl} alt="" className="size-full object-cover" />
        ) : (
          (project.name || "?").charAt(0).toUpperCase()
        )}
      </div>
      <div className="min-w-0">
        <h3 className="truncate font-semibold transition-colors group-hover:text-primary">{project.name}</h3>
        <p className="truncate text-sm text-muted-foreground">{subtitle || project.category}</p>
      </div>
    </Link>
  );
}

export function EmptyNote({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{children}</div>;
}
