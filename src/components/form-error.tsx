import { CircleAlert } from "lucide-react";

// A form's error (wrong password, link expired…): an icon as well as the color, so it reads as a
// problem and not as the brand's ruby.
export function FormError({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
