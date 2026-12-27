"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { useConvex } from "convex/react";
import { CONNECTION_GRACE_MS, connectionNotice, type Connection } from "@/src/client/connection-notice";
import styles from "./connection-notice.module.css";

/** How tall the line is, for whatever else sits at the foot of the screen to rest above it. */
const HEIGHT = "--connection-notice-height";
function shareHeight(line: HTMLElement | null) {
  if (!line) return undefined;
  const root = document.documentElement.style;
  const watching = new ResizeObserver(() => root.setProperty(HEIGHT, `${line.offsetHeight}px`));
  watching.observe(line);
  return () => { watching.disconnect(); root.removeProperty(HEIGHT); };
}

/**
 * A line at the foot of the screen while someone signed in has no connection, so a save that waits doesn't look stuck.
 * Someone signed out has nothing to save yet: their list stays in the tab whatever the connection does.
 */
export function ConnectionNotice() {
  const convex = useConvex();
  const { isSignedIn } = useAuth();
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!isSignedIn) return undefined;
    let latest: Connection = convex.connectionState();
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let shown = false;
    const show = () => { shown = true; setNotice(connectionNotice(latest)); };
    const update = (state: Connection) => {
      latest = state;
      if (state.isWebSocketConnected) {
        clearTimeout(waiting);
        waiting = undefined;
        shown = false;
        return setNotice(null);
      }
      if (shown) return show();
      waiting ??= setTimeout(show, CONNECTION_GRACE_MS);
    };
    update(latest);
    const unsubscribe = convex.subscribeToConnectionState(update);
    return () => { clearTimeout(waiting); unsubscribe(); setNotice(null); };
  }, [convex, isSignedIn]);
  if (!isSignedIn) return null;
  // The region is always there, so a screen reader hears the words when they arrive.
  return <p role="status" ref={notice ? shareHeight : undefined} className={notice ? styles.notice : styles.quiet}>{notice}</p>;
}
