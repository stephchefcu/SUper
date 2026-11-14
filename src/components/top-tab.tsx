// The laptop top bar's tabs (design: SUper "Top bar"): an icon over a small label, navy with a navy
// underline when it's the page you're on. Labels show from xl; below that the tabs are icon-only.
export const TOP_TAB_CLASS =
  "relative flex h-16 min-w-14 shrink-0 flex-col items-center justify-center gap-[3px] border-b-2 px-2 pt-0.5 text-xs whitespace-nowrap transition-colors xl:min-w-[76px]";
export const TOP_TAB_ON = "border-heading font-bold text-heading";
export const TOP_TAB_OFF = "border-transparent font-semibold text-muted-foreground hover:text-heading";

// A red count on a tab's icon (unread notifications, requests).
export function CountBadge({ count }: { count: number }) {
  return (
    <span className="absolute -top-1.5 left-3.5 h-[18px] min-w-[18px] rounded-full border-2 border-card bg-primary px-[5px] text-center text-[11px] leading-[14px] font-bold text-primary-foreground">
      {count > 9 ? "9+" : count}
    </span>
  );
}
