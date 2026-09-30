import React from "react";

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: "folder" | "file" | "users" | "calendar" | "default";
}

export function EmptyState({ title, description, icon = "default" }: EmptyStateProps) {
  return (
    <div className="w-full py-24 flex flex-col items-center justify-center text-center bg-white border border-border rounded-3xl">
      <div className="mb-6 text-primary">
        <WireframeIcon type={icon} />
      </div>
      <h3 className="text-xl font-bold mb-2">{title}</h3>
      <p className="text-muted-foreground font-medium max-w-[300px]">{description}</p>
    </div>
  );
}

function WireframeIcon({ type }: { type: EmptyStateProps["icon"] }) {
  const commonProps = {
    width: "120",
    height: "120",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "0.5", // Single-line thin wireframe
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  switch (type) {
    case "folder":
      return (
        <svg {...commonProps}>
          <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
          <path d="M9 13h6" strokeDasharray="2 2" />
        </svg>
      );
    case "users":
      return (
        <svg {...commonProps}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          <path d="M6 13h6" strokeDasharray="1 2" />
        </svg>
      );
    case "calendar":
      return (
        <svg {...commonProps}>
          <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
          <line x1="16" x2="16" y1="2" y2="6" />
          <line x1="8" x2="8" y1="2" y2="6" />
          <line x1="3" x2="21" y1="10" y2="10" />
          <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
        </svg>
      );
    case "file":
      return (
        <svg {...commonProps}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
          <line x1="16" x2="8" y1="13" y2="13" />
          <line x1="16" x2="8" y1="17" y2="17" />
          <line x1="10" x2="8" y1="9" y2="9" />
        </svg>
      );
    default:
      return (
        <svg {...commonProps}>
          <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
          <path d="M9 3v18" />
          <circle cx="14" cy="9" r="2" />
          <path d="M14 11v4" />
        </svg>
      );
  }
}
