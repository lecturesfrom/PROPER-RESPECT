"use client";

import Link from "next/link";

// Search, tool pages and every page with no boundary of its own. retry() fetches the page again; reset() would only
// re-render what failed.
export default function PageError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main className="system-message">
      <h1>That didn’t load.</h1>
      <p>Something went wrong on our side, not yours. Give it another try. If it keeps failing, come back in a few minutes.</p>
      <button className="button" onClick={retry}>
        Try again
      </button>
      <Link className="text-link" href="/">Go to the homepage</Link>
    </main>
  );
}
