/** What the page needs to know about its live connection. Convex's own state holds more, and may grow. */
export type Connection = Readonly<{ isWebSocketConnected: boolean; hasEverConnected: boolean; inflightMutations: number; inflightActions: number }>;

/** A drop shorter than this is over before anyone would notice, so nothing is said about it. */
export const CONNECTION_GRACE_MS = 4000;

/**
 * What to tell someone whose connection has been gone for longer than the grace, or null while it is fine. A save made
 * without a connection is held by this tab and sent when the connection is back, so closing the tab is what loses it.
 */
export function connectionNotice(connection: Connection): string | null {
  if (connection.isWebSocketConnected) return null;
  if (!connection.hasEverConnected) return "Still trying to reach Proper Respect. Check your internet connection. This page fills in by itself once it gets through.";
  if (connection.inflightMutations + connection.inflightActions > 0) return "No connection. Your last change is waiting in this tab and goes through when you're back online. Keep the tab open.";
  return "No connection. Everything you saved is safe. Anything you save now waits in this tab until you're back online.";
}
