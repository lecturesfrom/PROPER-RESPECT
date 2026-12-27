"use client";

import { useEffect, useRef, useState } from "react";
import { ShareLinks } from "./share-links";
import styles from "./page-live.module.css";

/** The words offered beside the link in someone's own post. Theirs to change there. */
export const SHARE_TEXT = "Every tool I've used, on one page.";

/** What the link looks like once it is posted somewhere. Asked for afresh each time, since a publish changes it; gone if it can't load. */
function PostedLink({ url }: { url: string }) {
  const [src] = useState(() => `${url}/share-image.png?v=${Date.now()}`);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <figure className={styles.posted}>
    <figcaption>Post the link and people see this</figcaption>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={src} alt="Your name, your tools and your page's address on the Proper Respect yellow." width={1200} height={630} onError={() => setFailed(true)} />
  </figure>;
}

/** A live page's address and the ways to pass it on: the full bill the moment it is published (`fresh`), one line on later visits (`compact`). */
export function PageLive({ url, fresh = false, compact = false }: { url: string; fresh?: boolean; compact?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The publish button that had focus is gone, so focus moves to what it did.
  useEffect(() => { if (fresh) heading.current?.focus(); }, [fresh]);
  const address = <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, "")}</a>;
  if (compact) return <section className={styles.strip} aria-label="Your live page">
    <p className={styles.address}><strong>Live at</strong> {address}</p>
    <ShareLinks url={url} text={SHARE_TEXT} />
  </section>;
  return <div className={styles.live} data-fresh={fresh ? "" : undefined}>
    <div className={styles.words}>
      <h4 ref={heading} tabIndex={-1}>Your page is live.</h4>
      <p className={styles.address}>{address}</p>
      <ShareLinks url={url} text={SHARE_TEXT}><a href={url} target="_blank" rel="noreferrer">See your page</a></ShareLinks>
    </div>
    {/* Plain image: this component is also bundled without the Next image route (tests/e2e). */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className={styles.art} src="/brand/homepage/bump-art.png" alt="" width={1536} height={1024} loading="lazy" />
    <PostedLink url={url} />
  </div>;
}
