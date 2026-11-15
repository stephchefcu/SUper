"use client";

// The top bar's Create button (laptops), as in the design: an event, a club or a post.
import { useState } from "react";
import Link from "next/link";
import { CalendarPlus, PenSquare, Plus, UsersRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/i18n/translate";

export function CreateMenu() {
  const [open, setOpen] = useState(false);
  const items = [
    { href: "/events/create", icon: CalendarPlus, title: t("createMenu.event"), hint: t("createMenu.eventHint") },
    { href: "/clubs/create", icon: UsersRound, title: t("createMenu.club"), hint: t("createMenu.clubHint") },
    { href: "/community?compose=1", icon: PenSquare, title: t("createMenu.post"), hint: t("createMenu.postHint") },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <button type="button" className="my-auto ml-2 inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90">
          <Plus className="size-4" strokeWidth={2.5} /> {t("createMenu.create")}
        </button>
      } />
      <PopoverContent side="bottom" align="end" className="w-72 p-1">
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
