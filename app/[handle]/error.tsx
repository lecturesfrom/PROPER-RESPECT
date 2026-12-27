"use client";

// retry() fetches the page again; reset() would only re-render what failed.
export default function ProfileError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main className="system-message">
      <h1>This page couldn’t be loaded.</h1>
      <p>Something went wrong on our side. The page is still there, so give it another try.</p>
      <button className="button" onClick={retry}>
        Try again
      </button>
    </main>
  );
}
