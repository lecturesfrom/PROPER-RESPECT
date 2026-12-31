import { ToolMark } from "@/components/tool-mark";
import type { ShelvedCard } from "@/src/domain/page-shelves";
import styles from "@/app/[handle]/profile.module.css";

/** Below this many cards a visitor sees the whole page without a list of what is on it. */
const WORTH_A_LIST = 5;

export const cardAnchor = (index: number) => `tool-${index + 1}`;

/** Every tool on the page at a glance, each opening its card. */
export function PageTools({ cards }: { cards: readonly ShelvedCard[] }) {
  if (cards.length < WORTH_A_LIST) return null;
  return <nav aria-label="Tools on this page"><ul className={styles.tools}>{cards.map(({ card, index }) =>
    <li key={index}><a href={`#${cardAnchor(index)}`}><ToolMark name={card.product.name} slug={card.product.slug} domain={card.product.domain} /><span>{card.product.name}</span></a></li>)}</ul></nav>;
}
