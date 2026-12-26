import { expect, test } from "vitest";
import { VENDOR_CATALOG } from "./discovery";
import { DIRECTORY_ENTRIES } from "./product-directory-entries";
import { normalizeWebsite, resolveTypedCatalogProduct } from "./typed-product";

const catalog = DIRECTORY_ENTRIES.filter(entry => VENDOR_CATALOG.some(product => product.slug === entry.slug));

test("every catalog product accepts its own home page, by name or by website alone", () => {
  expect(catalog.length).toBeGreaterThan(10);
  const resolved = catalog.map(({ name, website }) => [name, "My own name for it"].map(typed => resolveTypedCatalogProduct(typed, normalizeWebsite(website))?.product.slug));
  expect(resolved).toEqual(catalog.map(({ slug }) => [slug, slug]));
});

test("a home page still can't be paired with a different product's name", () => {
  for (const [name, website] of [["Codex", "https://claude.com/product/claude-code"], ["Claude Code", "https://openai.com/codex/"], ["Claude Code", "https://claude.com/product/other"]]) {
    expect(() => resolveTypedCatalogProduct(name, website)).toThrow("does not match the named catalog product");
  }
});
