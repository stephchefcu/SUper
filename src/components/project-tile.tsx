import { CoverArt } from "@/components/event-card";
import Link from "next/link";
import { isShownImage, StorageImage } from "@/components/storage-image";
import { LogoImage } from "@/components/logo-image";
import { categoryStyle } from "@/lib/category-style";
import { t } from "@/i18n/translate";
import { officerTitleKey } from "@/lib/projects";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ProjectLike = { id?: string; [key: string]: any };

// A project's logo, or its first letter on its category's color.
export function ProjectLogo({ project, size = 40, className = "" }: { project: ProjectLike; size?: number; className?: string }) {
  const initial = (project.name || "?").charAt(0).toUpperCase();
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden font-brand font-bold text-white ${className}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), fontSize: Math.round(size * 0.42), background: project.logoUrl && isShownImage(project.logoUrl) ? "var(--secondary)" : categoryStyle(project.category).color }}
    >
      {project.logoUrl && isShownImage(project.logoUrl) ? <LogoImage src={project.logoUrl} size={size} letter={initial} /> : initial}
    </span>
  );
}

// A project in a list: logo, name and category, and the person's role on the right (an officer's
// title, as the club page shows it, in ruby).
// An archived club is grayed out (logo, name and role), so the active ones stand out.
export function ProjectRow({ project, role, roleTitle, officerTitle }: { project: ProjectLike & { id: string }; role?: string; roleTitle?: string; officerTitle?: string }) {
  const archived = project.approvalStatus === "Archived" || !!project.archivedAt;
  const status = archived ? t("projects.archived")
    : project.approvalStatus === "Pending" ? t("projects.inReview")
    : project.approvalStatus === "Rejected" ? t("projects.rejected")
    : project.approvalStatus && project.approvalStatus !== "Approved" ? project.approvalStatus : "";
  return (
    <Link href={`/clubs/${project.id}`} className="group flex items-center gap-3.5 py-3 first:pt-0">
      <ProjectLogo project={project} size={44} className={archived ? "opacity-50 grayscale" : ""} />
      <span className="min-w-0 flex-1 leading-tight">
        <span className={`block truncate font-semibold transition-colors group-hover:text-primary ${archived ? "text-muted-foreground" : ""}`}>{project.name}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {[project.category, status].filter(Boolean).join(" · ")}
        </span>
      </span>
      {role && (
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${role === "Leader" && !archived ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}>
          {role === "Leader" ? t(`clubs.titles.${officerTitleKey(officerTitle || "Officer")}`) : roleTitle || t("projects.member")}
        </span>
      )}
    </Link>
  );
}

// Compact project row (logo, name, role or category) for profile pages.
export function ProjectTile({ project, subtitle }: { project: ProjectLike & { id: string }; subtitle?: string }) {
  return (
    <Link href={`/clubs/${project.id}`} className="group flex h-full items-center gap-3.5 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-foreground/20 hover:shadow-sm">
      <ProjectLogo project={project} size={44} />
      <div className="min-w-0">
        <h3 className="truncate font-semibold transition-colors group-hover:text-primary">{project.name}</h3>
        <p className="truncate text-sm text-muted-foreground">{subtitle || project.category}</p>
      </div>
    </Link>
  );
}

// A club's banner: its cover image when it has one, else the category's color with the first word of
// its name. Fills its positioned parent.
export function ClubCover({ project, sizes }: { project: ProjectLike; sizes: string }) {
  return project.coverImageUrl
    ? <StorageImage src={project.coverImageUrl} alt="" sizes={sizes} />
    : <CoverArt category={project.category} word={String(project.name || "").split(/\s+/)[0]} />;
}

