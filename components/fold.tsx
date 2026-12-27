"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";

/**
 * A part of the collection most people never need, one press away. Its contents stay mounted, so nothing typed inside is
 * lost by closing it. A link to anything inside it, or to `anchor`, opens it,
 * and so does `wanted` turning true.
 */
export function Fold({ title, hint, anchor, wanted = false, children }: {
  title: string; hint?: string; anchor?: string; wanted?: boolean; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(wanted);
  const [seen, setSeen] = useState(wanted);
  if (wanted !== seen) {
    setSeen(wanted);
    if (wanted) setOpen(true);
  }
  // The browser looks for a link's target before the part it sits in opens, finds nothing to scroll to, and stays put.
  const landing = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !landing.current) return;
    document.getElementById(landing.current)?.scrollIntoView({ block: "start" });
    landing.current = null;
  }, [open]);
  useEffect(() => {
    const follow = () => {
      const id = window.location.hash.slice(1);
      if (!id || (id !== anchor && !root.current?.contains(document.getElementById(id)))) return;
      landing.current = id;
      setOpen(true);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [anchor]);
  return <div ref={root} className="fold"><Collapsible open={open} onOpenChange={setOpen}>
    <CollapsibleTrigger className="collection-disclosure fold-trigger">{title}</CollapsibleTrigger>
    {hint && <p className="fold-hint">{hint}</p>}
    <CollapsiblePanel keepMounted className="fold-panel">{children}</CollapsiblePanel>
  </Collapsible></div>;
}
