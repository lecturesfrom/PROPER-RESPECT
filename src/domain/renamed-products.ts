/**
 * Listed products whose maker renamed them. A product keeps the slug and domain it was stored under, so its cards,
 * tool page and icon stay where they are. Only the name people see changes, and it changes when a saved row or a
 * published card is read, so nothing stored is rewritten. An upload, an import or a bill from before still says the
 * former name, so both names count as the product's.
 */
type Rename = Readonly<{ slug: string; former: string; name: string; formerHome: string; home: string }>;

export const RENAMED_PRODUCTS: readonly Rename[] = [
  // Google, July 16, 2026: https://blog.google/innovation-and-ai/products/gemini-notebook/notebooklm-gemini-notebook/
  { slug: "notebooklm", former: "NotebookLM", name: "Gemini Notebook", formerHome: "https://notebooklm.google.com", home: "https://notebook.google.com" },
];

const plain = (name: string) => name.trim().toLowerCase();
const renameOf = (slug: string) => RENAMED_PRODUCTS.find(rename => rename.slug === slug);

/** The product under the name its maker uses now. Any other name, and any other product, comes back as it was. */
export function withCurrentName<Product extends { slug: string; name: string }>(product: Product): Product {
  const rename = renameOf(product.slug);
  return rename && plain(product.name) === plain(rename.former) ? { ...product, name: rename.name } : product;
}

/**
 * A link the app wrote ("Open NotebookLM" to its home page) under the current name, and to the current home page. A link
 * with the owner's own label is theirs and stays as it is, and so does any address other than the former home page.
 */
export function currentLink<Link extends { url: string; label: string }>(slug: string, link: Link): Link {
  const rename = renameOf(slug);
  const verb = rename && ["Open", "Check out", "Visit"].find(start => link.label === `${start} ${rename.former}`);
  if (!rename || !verb) return link;
  return { ...link, label: `${verb} ${rename.name}`, ...(link.url.replace(/\/$/, "") === rename.formerHome ? { url: rename.home } : {}) };
}

/** The address a card opens when it has no link of its own: the product's domain, or its home page since it moved. */
export function homeAddress(domain: string): string {
  const address = `https://${domain}`;
  return RENAMED_PRODUCTS.find(({ formerHome }) => formerHome === address)?.home ?? address;
}

/**
 * How someone could have added the product by its current name while the list only knew the former one: with its
 * current website, or by name alone.
 */
export function typedBeforeListed(slug: string): readonly Readonly<{ name: string; domain: string }>[] {
  const rename = renameOf(slug);
  return rename ? [new URL(rename.home).hostname, ""].map(domain => ({ name: rename.name, domain })) : [];
}

/** A published card's product and link as the page shows them now. The stored card keeps what its owner approved. */
export function withCurrentCardNames<Card extends { product: { slug: string; name: string }; primaryLink?: { url: string; label: string } }>(card: Card): Card {
  const product = withCurrentName(card.product);
  const primaryLink = card.primaryLink && currentLink(product.slug, card.primaryLink);
  return product === card.product && primaryLink === card.primaryLink ? card : { ...card, product, ...(primaryLink ? { primaryLink } : {}) };
}

/** This name and the other one the same product has gone by, this one first. */
export function namesOf(name: string): readonly string[] {
  const rename = RENAMED_PRODUCTS.find(known => [known.former, known.name].some(other => plain(other) === plain(name)));
  return rename ? [name, ...[rename.name, rename.former].filter(other => plain(other) !== plain(name))] : [name];
}

/** Whether two saved names are one product's: the same name, or the two sides of a rename. */
export function sameProductName(a: string | undefined, b: string | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && namesOf(a).includes(b));
}

/** Renamed products whose current name holds these words, for a search over rows still listed under the former name. */
export function renamedSlugsMatching(text: string): readonly string[] {
  const query = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return query ? RENAMED_PRODUCTS.filter(({ name }) => plain(name).startsWith(query) || plain(name).includes(` ${query}`)).map(({ slug }) => slug) : [];
}

/** The name for a saved list that holds tool names alone, with no product beside them. */
export function currentListedName(name: string): string {
  return RENAMED_PRODUCTS.find(({ former }) => former === name)?.name ?? name;
}
