import Link from "next/link";
import { SEARCH_QUERY_MAX } from "@/src/domain/search-listing";
import styles from "./search/search.module.css";

export default function NotFound() {
  return (
    <main className={styles.page}>
      <p className={styles.kicker}>Page not found</p>
      <h1 className={styles.title}>Nothing is published here.</h1>
      <p className={styles.lede}>The address may have a typo, or the page may be private. Look for the person or the tool instead.</p>
      <form className={styles.form} role="search" action="/search" method="get">
        <label htmlFor="missing-q">Name, handle or tool</label>
        <div className={styles.field}>
          <input id="missing-q" name="q" type="search" maxLength={SEARCH_QUERY_MAX} autoComplete="off" spellCheck={false} />
          <button type="submit">Search</button>
        </div>
      </form>
      <Link className={styles.more} href="/app/collection">Make a page of your own</Link>
    </main>
  );
}
