import ReactMarkdown from "react-markdown";

// MindSpark replies are written in Markdown (bold, lists, links). Render them as formatted text instead
// of showing the raw ** and - markers. Raw HTML is ignored and images aren't rendered.
export function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-2.5 leading-relaxed [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-[0.9em] [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-semibold [&_li]:pl-0.5 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
      <ReactMarkdown
        skipHtml
        disallowedElements={["img"]}
        components={{
          a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>,
          h1: ({ children }) => <p className="text-base">{children}</p>,
          h2: ({ children }) => <p className="text-base">{children}</p>,
          h3: ({ children }) => <p>{children}</p>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

// Short plain-text fields (report titles, bullets) that may contain stray Markdown markers.
export function stripMarkdown(text: string) {
  return String(text || "").replace(/\*\*|__/g, "").replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
}
