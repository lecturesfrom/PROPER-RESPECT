import { directoryEntry } from "./product-directory.ts";

const notebook = directoryEntry("notebooklm")!;
type Product = { slug: string; domain: string; name: string; logoUrl?: string };
type Link = { type: string; url: string; label: string };

// Match only the old shared catalog row. Manual products and owner text stay as saved.
export function currentNotebookProduct<T extends Product>(product: T): T {
  if (product.slug !== notebook.slug || product.domain !== "notebooklm.google.com" || product.name !== "NotebookLM") return product;
  const current = { ...product, name: notebook.name, domain: notebook.domain };
  if (current.logoUrl === "https://notebooklm.google.com/favicon.ico") delete current.logoUrl;
  return current;
}

export function currentNotebookLink<T extends Link>(product: Product, link: T): T {
  if (product.slug !== notebook.slug || product.domain !== notebook.domain || link.type !== "CANONICAL") return link;
  if (link.url !== "https://notebooklm.google.com" && link.url !== "https://notebooklm.google.com/") return link;
  if (link.label !== "Check out NotebookLM" && link.label !== "Open NotebookLM") return link;
  return { ...link, label: link.label.replace("NotebookLM", notebook.name), url: notebook.website };
}

// Apply the same presentation to the preview and public reads, not the stored publication.
export function withNotebookIdentity<T extends { product: Product; primaryLink?: Link }>(card: T): T {
  if (card.product.slug !== notebook.slug) return card;
  const product = currentNotebookProduct(card.product);
  return { ...card, product, ...(card.primaryLink ? { primaryLink: currentNotebookLink(product, card.primaryLink) } : {}) };
}
