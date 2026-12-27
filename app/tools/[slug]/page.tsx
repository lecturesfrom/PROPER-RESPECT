import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getToolPage, getToolsOnSamePages, type ToolGroup, type ToolPageData } from "@/src/data/search";
import { SHOW_PAST_USERS, TOOL_CURSOR_MAX } from "@/src/domain/search-listing";
import { ToolMark } from "@/components/tool-mark";
import { directoryEntry } from "@/src/domain/product-directory";
import { publicPathMetadata } from "@/src/server/public-site";
import { toolCountsText } from "@/src/server/search-copy";
import styles from "../../search/search.module.css";

type ToolPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

type Cursors = { nowAfter?: string; beforeAfter?: string };

async function readCursors(searchParams: ToolPageProps["searchParams"]): Promise<Cursors> {
  const params = await searchParams;
  // A mark that is too long to be one of ours is ignored, and the group starts from A.
  const cursor = (value: string | string[] | undefined) => {
    const one = Array.isArray(value) ? value[0] : value;
    return one && one.length <= TOOL_CURSOR_MAX ? one : undefined;
  };
  return { nowAfter: cursor(params.now), beforeAfter: cursor(params.before) };
}

const toolTitle = (tool: Pick<ToolPageData, "name">) => `${tool.name}: who uses it`;

export async function generateMetadata({ params, searchParams }: ToolPageProps): Promise<Metadata> {
  const { slug } = await params;
  const tool = await getToolPage(slug);
  if (!tool) return { title: "Page not found", robots: { index: false, follow: false } };
  const metadata = publicPathMetadata(toolTitle(tool), `${toolCountsText(tool)}, on pages listed in search. Each links to their tooling page.`, `/tools/${tool.slug}`);
  const { nowAfter, beforeAfter } = await readCursors(searchParams);
  // Later pages of the same list point search engines back to the first.
  return nowAfter || beforeAfter ? { ...metadata, robots: { index: false, follow: true } } : metadata;
}

function moreHref(slug: string, cursors: Cursors) {
  const params = new URLSearchParams({ ...(cursors.nowAfter ? { now: cursors.nowAfter } : {}), ...(cursors.beforeAfter ? { before: cursors.beforeAfter } : {}) });
  return `/tools/${slug}?${params.toString()}`;
}

function People({ id, title, note, group, more }: {
  id: string; title: string; note?: string; group: ToolGroup; more?: { href: string; label: string };
}) {
  return <section className={styles.group} aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    {note && <p className={styles.note}>{note}</p>}
    <ul className={styles.list}>{group.people.map(person => <li key={person.handle}>
        <Link href={`/${person.handle}`}><span className={styles.name}>{person.displayName}</span><span className={styles.meta}>@{person.handle} · {person.levelLabel}</span>
          {person.line && <span className={styles.said} dir="auto">{person.line}</span>}</Link>
    </li>)}</ul>
    {more && <Link className={styles.more} href={more.href}>{more.label}</Link>}
  </section>;
}

export default async function ToolPage({ params, searchParams }: ToolPageProps) {
  const { slug } = await params;
  const cursors = await readCursors(searchParams);
  const [tool, alongside] = await Promise.all([getToolPage(slug, cursors), getToolsOnSamePages(slug)]);
  if (!tool) notFound();
  return (
    <main className={styles.page}>
      <p className={styles.kicker}><Link href="/search?tab=tools">Tools</Link> / {tool.name}</p>
      <div className={styles.toolTitle}><ToolMark name={tool.name} slug={tool.slug} domain={directoryEntry(tool.slug)?.domain} /><h1 className={styles.title}>{tool.name}</h1></div>
      <p className={styles.lede}>{toolCountsText(tool)}. Each name opens that person’s page.</p>
      <Link className={styles.add} href="/app/collection">Add {tool.name} to your page</Link>
      <div className={styles.groups}>
        {/* A group shows only when somebody is in it: a tool page never announces that nobody uses the tool. */}
        {tool.now.people.length > 0 && <People id="uses-now" title="Uses it now"
          group={tool.now} more={tool.now.nextAfter ? { href: moreHref(tool.slug, { ...cursors, nowAfter: tool.now.nextAfter }), label: "More people who use it now" } : undefined} />}
        {SHOW_PAST_USERS && tool.before.people.length > 0 && <People id="used-before" title="Used before" note="Past tools count. These people stopped, paused or tried it."
          group={tool.before} more={tool.before.nextAfter ? { href: moreHref(tool.slug, { ...cursors, beforeAfter: tool.before.nextAfter }), label: "More people who used it before" } : undefined} />}
      </div>
      {alongside.length > 0 && <section className={styles.alongside} aria-labelledby="also-on-their-pages">
        <h2 id="also-on-their-pages">Also on their pages</h2>
        <ul>{alongside.map(other => <li key={other.slug}><Link href={`/tools/${other.slug}`}><ToolMark name={other.name} slug={other.slug} domain={directoryEntry(other.slug)?.domain} />{other.name}</Link></li>)}</ul>
      </section>}
    </main>
  );
}
