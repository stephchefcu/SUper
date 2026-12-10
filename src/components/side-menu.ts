// One look for every left-hand menu (Network, Search, Settings, the event steps rail, Club settings,
// Admin): the part you're on is filled in ruby, the same accent as the active tab in the top bar.
const BASE = "flex h-10 items-center gap-3 rounded-xl px-3.5 text-left text-sm font-semibold whitespace-nowrap transition-colors";
export const SIDE_MENU_ON = "bg-primary text-primary-foreground shadow-sm shadow-primary/20";
export const SIDE_MENU_OFF = "text-muted-foreground hover:bg-muted hover:text-foreground";

export function sideMenuItem(active: boolean) {
  return `${BASE} ${active ? SIDE_MENU_ON : SIDE_MENU_OFF}`;
}
