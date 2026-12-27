"use client";

import { useState } from "react";
import { officialProductIcon } from "@/src/domain/product-icons";
import { toolColor } from "@/src/domain/tool-color";
import styles from "./tool-mark.module.css";

/** Decoration beside a tool's name, never in place of it, so screen readers skip it. */
export function ToolMark({ name, slug, domain }: { name: string; slug?: string; domain?: string }) {
  const icon = slug && domain ? officialProductIcon({ slug, domain }) : undefined;
  const [failed, setFailed] = useState(false);
  const initial = [...name.trim()][0]?.toUpperCase() ?? "?";
  const shown = icon && !failed;
  // A native image keeps the onError fallback to the initial, as the product card's logo does.
  // eslint-disable-next-line @next/next/no-img-element
  return <span className={styles.mark} style={{ background: shown ? "transparent" : toolColor(name) }} aria-hidden="true">{shown ? <img src={icon.path} alt="" width={48} height={48} loading="lazy" onError={() => setFailed(true)} /> : initial}</span>;
}
