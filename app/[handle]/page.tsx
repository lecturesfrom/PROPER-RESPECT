import { PublicProfileWebMcp } from "@/components/public-profile-webmcp";
import { projectVisiblePublicProfile } from "@/src/domain/visible-public-profile";
import { ProfileName, ProfileLinks } from "@/components/profile-identity";
import { RetainedMailboxAggregate } from "@/components/retained-mailbox-aggregate";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ProductCard } from "@/components/product-card";
import { getPublicMailboxAggregate } from "@/src/data/get-public-mailbox-aggregate";
import { getListedToolSlugs, getPagesInCommon } from "@/src/data/search";
import { listedToolSlug } from "@/src/domain/search-listing";
import { getPublicProfile } from "@/src/data/get-public-profile";
import { pageDescription, pageShelves, shelfCounts } from "@/src/domain/page-shelves";
import { shareImagePath } from "@/src/server/page-share-image";
import { publicPageMetadata, publicSiteOrigin } from "@/src/server/public-site";
import { cardAnchor, PageTools } from "@/components/page-tools";
import { PagesInCommon } from "@/components/pages-in-common";
import { ShareLinks } from "@/components/share-links";
import { reportHref } from "@/src/domain/report-link";
import styles from "./profile.module.css";

type ProfilePageProps = {
  params: Promise<{ handle: string }>;
};

export async function generateMetadata({
  params,
}: ProfilePageProps): Promise<Metadata> {
  const { handle } = await params;
  try {
    const profile = await getPublicProfile(handle);
    if (!profile) return { title: "Page not found", robots: { index: false, follow: false } };
    return publicPageMetadata(`${profile.displayName}: tools used now and before`, pageDescription(profile), profile.handle,
      { path: shareImagePath(profile), alt: `${profile.displayName}'s tooling page on Proper Respect.` });
  } catch {
    return { title: "Tooling page", robots: { index: false, follow: false } };
  }
}

export default async function ProfilePage({ params }: ProfilePageProps) {
  const { handle: rawHandle } = await params;

  // An invalid handle or an unpublished profile is absent (404). A malformed
  // payload or an unavailable backend throws to ./error.tsx instead.
  const profile = await getPublicProfile(rawHandle);

  if (!profile) notFound();
  if (profile.handle !== rawHandle) permanentRedirect(`/${profile.handle}`);
  const [retainedSources, toolPages, inCommon] = await Promise.all([getPublicMailboxAggregate(profile.handle), getListedToolSlugs(profile.handle), getPagesInCommon(profile.handle)]);
  // The request's day, so a snapshot's and a price's age read the same in the server's HTML and the visitor's browser.
  const today = new Date().toISOString().slice(0, 10);
  const shelves = pageShelves(profile.cards);
  const shelfList = [{ id: "using-now", title: "Using now", cards: shelves.now }, { id: "used-before", title: "Used before", cards: shelves.before }];

  // No app/[handle]/loading.tsx and no in-page Suspense here: either one
  // around this await would stream HTTP 200 before notFound() can set 404.
  return (
    <main>
      <PublicProfileWebMcp profile={projectVisiblePublicProfile(profile)} />
      <div className="profile-context"><p>@{profile.handle} / TOOLING PAGE</p></div>

      <section className="stack" aria-labelledby="stack-heading">
        <div className={styles.head}>
          <h1 id="stack-heading" className={styles.name}><ProfileName profile={profile} /></h1>
          {profile.bio && <p className={styles.bio} dir="auto">{profile.bio}</p>}
          <ProfileLinks profile={profile} />
          <p className={styles.counts}>{shelfCounts(shelves)}</p>
          <PageTools cards={[...shelves.now, ...shelves.before]} />
          {profile.cards.length > 0 && <div className={styles.share}>
            <p>Share this page</p>
            <ShareLinks url={new URL(`/${profile.handle}`, publicSiteOrigin()).href} text={`${profile.displayName}: every tool they use, and used before.`} />
          </div>}
        </div>

        {profile.cards.length === 0 ? (
          <div className="empty-state">
            <h2>No tools here yet.</h2>
            <p>{profile.displayName} hasn’t shared any. Private ones never show on this page.</p>
          </div>
        ) : shelfList.filter(shelf => shelf.cards.length > 0).map(shelf => (
          <section key={shelf.id} className={styles.shelf} aria-labelledby={shelf.id}>
            <h2 id={shelf.id} className={styles.shelfTitle}>{shelf.title} <span>{shelf.cards.length}</span></h2>
            <div className="card-grid">
              {shelf.cards.map(({ card, index }) => (
                <div key={`${card.product.slug}-${index}`} id={cardAnchor(index)} className={styles.card}>
                  <ProductCard
                    card={card}
                    index={index}
                    goTo={card.goTo}
                    profileHandle={profile.handle}
                    today={today}
                    toolPageLink={toolPages.has(listedToolSlug(card.product) ?? "")}
                  />
                </div>
              ))}
            </div>
          </section>
        ))}
      </section>

      <RetainedMailboxAggregate sources={retainedSources} />

      <PagesInCommon pages={inCommon} cards={profile.cards} />

      <section className={styles.join} aria-labelledby="join-heading">
        <h2 id="join-heading">What do you run?</h2>
        <p>Every tool you’ve used counts. Put yours on a page of your own.</p>
        <div className={styles.joinLinks}>
          <Link className={styles.joinPrimary} href="/app/collection">Make your own page</Link>
          <Link href="/search">See what other people run</Link>
        </div>
      </section>

      <footer className={styles.foot}>
        <span>@{profile.handle}</span>
        <a href={reportHref(`Report proper-respect.com/${profile.handle}`)}>Report this page</a>
      </footer>
    </main>
  );
}
