"use client";

// The app's own replacements for the browser's built-in pop-ups:
// - confirmAction(): an in-app dialog instead of window.confirm(). Resolves true or false.
// - Form validation: the browser's "Please fill out this field" bubbles are suppressed app-wide. The
//   first invalid field in a form gets our own message underneath it and a red outline instead.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n/translate";

type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let openConfirm: ((p: Pending) => void) | null = null;

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!openConfirm) return resolve(false); // not mounted: never act without an answer
    openConfirm({ ...options, resolve });
  });
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function fieldName(el: Field) {
  let label = el.labels?.[0]?.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
  // Hidden inputs behind custom controls (Select) have no label of their own: use the field's label.
  for (let node = el.parentElement, depth = 0; !label && node && depth < 4; node = node.parentElement, depth++) {
    label = node.querySelector("label")?.textContent || "";
  }
  return label.replace(/\*/g, "").trim();
}

function messageFor(el: Field) {
  const v = el.validity;
  const name = fieldName(el);
  if (v.valueMissing) {
    if (el instanceof HTMLInputElement && el.type === "checkbox") return t("validation.tick");
    return name ? t("validation.requiredNamed", { name }) : t("validation.required");
  }
  if (v.typeMismatch && el.type === "email") return t("validation.email");
  if (v.typeMismatch && el.type === "url") return t("validation.url");
  if (v.tooShort) return t("validation.tooShort", { min: (el as HTMLInputElement).minLength });
  if (v.tooLong) return t("validation.tooLong", { max: (el as HTMLInputElement).maxLength });
  if (v.rangeUnderflow || v.rangeOverflow) return t("validation.range", { min: (el as HTMLInputElement).min || "…", max: (el as HTMLInputElement).max || "…" });
  if (v.patternMismatch) return el.title || t("validation.pattern");
  return t("validation.check");
}

// Visible element to outline and focus: hidden inputs (e.g. behind a Select) point at their trigger.
function visibleTarget(el: Field): HTMLElement {
  if (el.offsetParent !== null && el.type !== "hidden") return el;
  const wrapper = el.parentElement;
  return (wrapper?.querySelector<HTMLElement>("button, [role='combobox'], [tabindex='0']")) || el;
}

function clearError(target: HTMLElement) {
  target.removeAttribute("aria-invalid");
  const id = target.getAttribute("data-error-id");
  if (id) document.getElementById(id)?.remove();
  target.removeAttribute("data-error-id");
}

let errorSeq = 0;
function showError(el: Field) {
  const target = visibleTarget(el);
  clearError(target);
  const msg = document.createElement("p");
  msg.id = `field-error-${++errorSeq}`;
  msg.setAttribute("role", "alert");
  msg.className = "field-error mt-1.5 text-xs font-medium text-destructive";
  msg.textContent = messageFor(el);
  // Checkboxes sit inside a label row; put the message after the row instead of inside it.
  const anchor = el.type === "checkbox" ? (el.closest("label") || target) : target;
  anchor.insertAdjacentElement("afterend", msg);
  target.setAttribute("aria-invalid", "true");
  target.setAttribute("aria-describedby", msg.id);
  target.setAttribute("data-error-id", msg.id);
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  const clear = () => { clearError(target); el.removeEventListener("input", clear); el.removeEventListener("change", clear); };
  el.addEventListener("input", clear);
  el.addEventListener("change", clear);
}

export function AppDialogs() {
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    openConfirm = (p) => setPending(p);
    // A submit fires "invalid" on every bad field; only the first one in each form gets a message.
    const reported = new WeakSet<HTMLFormElement>();
    const onInvalid = (e: Event) => {
      const el = e.target as Field;
      e.preventDefault(); // no browser bubble
      const form = el.form;
      if (form) {
        if (reported.has(form)) return;
        reported.add(form);
        setTimeout(() => reported.delete(form), 0);
      }
      showError(el);
    };
    document.addEventListener("invalid", onInvalid, true);
    return () => {
      openConfirm = null;
      document.removeEventListener("invalid", onInvalid, true);
    };
  }, []);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <Dialog open={!!pending} onOpenChange={(open) => { if (!open) close(false); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-md p-6 gap-5 rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold leading-snug">{pending?.title}</DialogTitle>
          {pending?.description && <DialogDescription className="leading-relaxed">{pending.description}</DialogDescription>}
        </DialogHeader>
        <DialogFooter className="-mx-6 -mb-6 px-6 py-4 rounded-b-2xl">
          <Button variant="outline" size="lg" className="px-4" onClick={() => close(false)}>
            {pending?.cancelLabel || t("common.cancel")}
          </Button>
          <Button
            size="lg"
            className={pending?.destructive ? "px-4 bg-destructive text-white hover:bg-destructive/90" : "px-4"}
            onClick={() => close(true)}
            autoFocus
          >
            {pending?.confirmLabel || t("common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
