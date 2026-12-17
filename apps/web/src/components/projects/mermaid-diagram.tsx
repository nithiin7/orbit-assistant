"use client";

import { useTheme } from "next-themes";
import { useEffect, useId, useState } from "react";

type Rendered = { code: string; theme: string; svg: string } | { code: string; error: true };

/**
 * A Mermaid diagram drawn from its source. Mermaid is loaded only when a diagram is shown, and
 * runs at its strictest security level: labels are sanitized and clicks and scripts are off.
 * If the source doesn't parse, the source is shown instead.
 */
export function MermaidDiagram({ code }: { code: string }) {
  const id = `mermaid-${useId().replaceAll(":", "")}`;
  const theme = useTheme().resolvedTheme === "dark" ? "dark" : "neutral";
  const [rendered, setRendered] = useState<Rendered | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { default: mermaid } = await import("mermaid");
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme });
        const { svg } = await mermaid.render(id, code);
        if (!cancelled) setRendered({ code, theme, svg });
      } catch {
        if (!cancelled) setRendered({ code, error: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, id, theme]);

  const current = rendered?.code === code ? rendered : null;
  if (current && "error" in current) {
    return (
      <figure className="space-y-1">
        <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs">
          <code>{code}</code>
        </pre>
        <figcaption className="text-xs text-muted-foreground">
          This diagram couldn’t be drawn; check its Mermaid syntax.
        </figcaption>
      </figure>
    );
  }
  if (!current) {
    return (
      <div
        role="img"
        aria-label="Drawing diagram…"
        className="h-32 animate-pulse rounded-lg bg-muted/50"
      />
    );
  }
  return (
    <div
      role="img"
      aria-label="Diagram"
      className="overflow-x-auto rounded-lg border bg-card p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
      // Mermaid's own output at securityLevel "strict", which sanitizes every label.
      dangerouslySetInnerHTML={{ __html: current.svg }}
    />
  );
}
