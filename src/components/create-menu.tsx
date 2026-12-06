"use client";

// The sidebar's Create button (laptops and tablets): an event, a club or a post.
import { useState } from "react";
import Link from "next/link";
import { CalendarPlus, PenSquare, Plus, UsersRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/i18n/translate";

export function CreateMenu({ collapsed = false }: { collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const items = [
    { href: "/events/create", icon: CalendarPlus, title: t("createMenu.event"), hint: t("createMenu.eventHint") },
    { href: "/clubs/create", icon: UsersRound, title: t("createMenu.club"), hint: t("createMenu.clubHint") },
    { href: "/dashboard?compose=1", icon: PenSquare, title: t("createMenu.post"), hint: t("createMenu.postHint") },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <button type="button" title={collapsed ? t("createMenu.create") : undefined} aria-label={t("createMenu.create")}
          className="flex w-full items-center gap-3 rounded-xl border border-primary/30 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap text-primary transition-colors hover:bg-primary/10">
          <Plus className="size-5 shrink-0" strokeWidth={2.5} />
          <span className={`transition-opacity ${collapsed ? "opacity-0 duration-100" : "opacity-100 delay-150 duration-200"}`}>{t("createMenu.create")}</span>
        </button>
      } />
      <PopoverContent side="right" align="start" className="w-72 p-1">
        {items.map(({ href, icon: Icon, title, hint }) => (
          <Link key={href} href={href} onClick={() => setOpen(false)} className="flex items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-muted">
            <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
            <span className="leading-tight">
              <span className="block text-sm font-semibold">{title}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </span>
          </Link>
        ))}
      </PopoverContent>
    </Popover>
  );
}
