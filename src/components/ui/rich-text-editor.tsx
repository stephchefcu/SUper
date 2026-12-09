"use client";

import dynamic from "next/dynamic";
import "react-quill-new/dist/quill.snow.css";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { t } from "@/i18n/translate";

// react-quill-new (Quill 2), loaded only in the browser
const ReactQuill = dynamic(() => import("react-quill-new"), { ssr: false });

interface RichTextEditorProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  /** Read out by screen readers for the text box (the visible label sits outside the editor). */
  label?: string;
}

// Quill names its toolbar buttons in English ("bold", "list: ordered"); these replace them.
const BUTTON_KEYS: Record<string, string> = {
  bold: "bold", italic: "italic", underline: "underline", strike: "strike",
  "list:ordered": "ordered", "list:bullet": "bullet", link: "link", clean: "clean",
};

// Quill draws its menu and link-box words with CSS; globals.css reads them from these variables.
const cssText = (s: string) => JSON.stringify(s);

export function RichTextEditor({ value, onChange, placeholder, className, label }: RichTextEditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const modules = useMemo(() => ({
    toolbar: [
      [{ 'header': [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ 'list': 'ordered'}, { 'list': 'bullet' }],
      ['link'],
      ['clean']
    ],
  }), []);

  // Quill builds its DOM after loading, so label it once it appears (and again after a language change).
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const apply = () => {
      const editor = root.querySelector(".ql-editor");
      if (!editor) return false;
      editor.setAttribute("role", "textbox");
      editor.setAttribute("aria-multiline", "true");
      if (label) editor.setAttribute("aria-label", label);
      root.querySelectorAll<HTMLButtonElement>(".ql-toolbar button").forEach((b) => {
        const format = [...b.classList].find((c) => c.startsWith("ql-"))?.slice(3) || "";
        const key = BUTTON_KEYS[b.value ? `${format}:${b.value}` : format];
        if (key) {
          b.setAttribute("aria-label", t(`editor.${key}`));
          b.title = t(`editor.${key}`);
        }
      });
      root.querySelector(".ql-header .ql-picker-label")?.setAttribute("aria-label", t("editor.textStyle"));
      // Quill's default placeholder for the link box is its own demo address
      root.querySelector(".ql-tooltip input")?.setAttribute("data-link", "https://");
      return true;
    };
    if (apply()) return;
    const watch = new MutationObserver(() => { if (apply()) watch.disconnect(); });
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  });

  const words = {
    "--rte-normal": cssText(t("editor.normal")),
    "--rte-h1": cssText(t("editor.heading1")),
    "--rte-h2": cssText(t("editor.heading2")),
    "--rte-h3": cssText(t("editor.heading3")),
    "--rte-visit": cssText(t("editor.visit")),
    "--rte-enter-link": cssText(t("editor.enterLink")),
    "--rte-edit": cssText(t("editor.edit")),
    "--rte-save": cssText(t("editor.save")),
    "--rte-remove": cssText(t("editor.remove")),
  } as CSSProperties;

  return (
    <div ref={box} className={`rte ${className ?? ""}`} style={words}>
      <ReactQuill
        theme="snow"
        value={value}
        onChange={onChange}
        modules={modules}
        placeholder={placeholder}
      />
    </div>
  );
}
