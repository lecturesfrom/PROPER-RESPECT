// Stands in for convex/react on the real collection page, over window.callBackend: the repository's own Convex functions
// (fixtures/people-backend.ts). Queries run again after every write and on a short timer, as a live query would update.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getFunctionName } from "convex/server";
import { signedInNow, subscribeToSession } from "people-session";

const REFRESH_MS = 1000;
const listeners = new Set();
let version = 0;
const changed = () => { version += 1; listeners.forEach(listener => listener()); };
setInterval(changed, REFRESH_MS);
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const useVersion = () => useSyncExternalStore(subscribe, () => version);

async function call(kind, reference, args) {
  const result = await window.callBackend(kind, getFunctionName(reference), args ?? {});
  if (!("failure" in result)) return result.value;
  const error = new Error(result.failure.message);
  if ("data" in result.failure) Object.assign(error, { data: result.failure.data, [Symbol.for("ConvexError")]: true });
  throw error;
}
// convex/react resolves a write only once every open query shows it, so a write here waits for the reads it causes.
const reads = new Set();
const turn = () => new Promise(resolve => { setTimeout(resolve, 0); });
async function settled() {
  await turn();
  await turn();
  await Promise.allSettled([...reads]);
  await turn();
}
const writers = new Map();
function writer(kind, reference) {
  const key = `${kind}:${getFunctionName(reference)}`;
  if (!writers.has(key)) writers.set(key, async args => { try { return await call(kind, reference, args); } finally { changed(); await settled(); } });
  return writers.get(key);
}
const client = {
  query: (reference, args) => call("query", reference, args),
  mutation: (reference, args) => writer("mutation", reference)(args),
  action: (reference, args) => writer("action", reference)(args),
};
// The live connection, which a test drops and brings back with window.setConnection.
const connectionListeners = new Set();
let connection = { isWebSocketConnected: true, hasEverConnected: true, inflightMutations: 0, inflightActions: 0 };
window.setConnection = change => { connection = { ...connection, ...change }; connectionListeners.forEach(listener => listener(connection)); };
Object.assign(client, {
  connectionState: () => connection,
  subscribeToConnectionState: listener => { connectionListeners.add(listener); return () => connectionListeners.delete(listener); },
});
export const useConvex = () => client;
export const useConvexAuth = () => ({ isLoading: false, isAuthenticated: useSyncExternalStore(subscribeToSession, signedInNow) });
export const useMutation = reference => writer("mutation", reference);
export const useAction = reference => writer("action", reference);

/** The latest answer, kept as the same object while nothing in it changed. A failed read throws in render, as convex/react's does. */
function useAnswer(key, read) {
  const current = useVersion();
  const [answer, setAnswer] = useState({ key: null, text: undefined, value: undefined });
  useEffect(() => {
    if (key === null) return undefined;
    let live = true;
    const reading = read();
    reads.add(reading);
    reading.then(value => {
      const text = JSON.stringify(value);
      if (live) setAnswer(held => held.key === key && held.text === text ? held : { key, text, value });
    }, error => { if (live) setAnswer({ key, error }); }).finally(() => reads.delete(reading));
    return () => { live = false; };
    // The key names the function and its arguments; `read` is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, current]);
  if (answer.key !== key) return undefined;
  if (answer.error) throw answer.error;
  return answer.value;
}
export function useQuery(reference, args) {
  const key = args === "skip" ? null : JSON.stringify([getFunctionName(reference), args ?? {}]);
  return useAnswer(key, () => call("query", reference, args));
}
export function usePaginatedQuery(reference, args, { initialNumItems }) {
  const [wanted, setWanted] = useState(initialNumItems);
  const key = args === "skip" ? null : JSON.stringify([getFunctionName(reference), args, wanted]);
  const answer = useAnswer(key, async () => {
    const rows = [];
    let cursor = null, done = false;
    while (!done && rows.length < wanted) {
      const page = await call("query", reference, { ...args, paginationOpts: { numItems: wanted - rows.length, cursor } });
      rows.push(...page.page);
      cursor = page.continueCursor;
      done = page.isDone;
    }
    return { rows, done };
  });
  const loadMore = useCallback(count => setWanted(value => value + count), []);
  return useMemo(() => ({ results: answer?.rows ?? [], loadMore,
    status: answer ? answer.done ? "Exhausted" : "CanLoadMore" : "LoadingFirstPage" }), [answer, loadMore]);
}
