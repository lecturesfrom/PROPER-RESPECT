import Link from "next/link";
import { ToolMark } from "@/components/tool-mark";
import type { PublicProfile } from "@/src/domain/public-profile";
import type { CommonPage } from "@/src/domain/search-listing";
import styles from "@/app/[handle]/profile.module.css";

const TOOLS_NAMED = 4;

/** Where to go next from someone's page: other people's pages with some of the same tools. Nothing when there are none. */
export function PagesInCommon({ pages, cards }: { pages: readonly CommonPage[]; cards: PublicProfile["cards"] }) {
  if (pages.length === 0) return null;
  const products = new Map(cards.map(({ product }) => [product.name, product]));
  return <section className={styles.common} aria-labelledby="common-heading">
    <h2 id="common-heading" className={styles.shelfTitle}>Same tools, other people</h2>
    <ul>{pages.map(({ handle, displayName, tools }) => <li key={handle}><Link href={`/${handle}`}>
      <strong>{displayName}</strong> <small>@{handle}</small>
      <span className={styles.commonTools}>
        {tools.slice(0, TOOLS_NAMED).map(tool => <span key={tool}><ToolMark name={tool} slug={products.get(tool)?.slug} domain={products.get(tool)?.domain} />{tool}</span>)}
        {tools.length > TOOLS_NAMED && <span>and {tools.length - TOOLS_NAMED} more</span>}
      </span>
    </Link></li>)}</ul>
  </section>;
}
