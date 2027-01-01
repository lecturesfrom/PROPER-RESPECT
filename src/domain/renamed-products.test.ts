import { describe, expect, it } from "vitest";
import { resolveCatalogProduct, resolveCatalogProductWebsite } from "./discovery";
import { directoryAddress, directoryDomainOwner, directoryEntry, directoryNamed, parseDirectory, searchDirectory } from "./product-directory";
import { officialProductIcon } from "./product-icons";
import { defaultPrimaryLink } from "./review";
import { currentLink, currentListedName, homeAddress, namesOf, RENAMED_PRODUCTS, renamedSlugsMatching, sameProductName, withCurrentCardNames, withCurrentName } from "./renamed-products";
import { classifyStartMail } from "./start-evidence";
import { ownerLine } from "./system-lines";

const notebook = { slug: "notebooklm", name: "NotebookLM", domain: "notebooklm.google.com" };

describe("Gemini Notebook, which was NotebookLM", () => {
  it("is listed under its new name and home page, and keeps the identity its cards were saved under", () => {
    expect(directoryEntry("notebooklm")).toMatchObject({ name: "Gemini Notebook", website: "https://notebook.google.com", domain: "notebooklm.google.com" });
    expect(officialProductIcon(directoryEntry("notebooklm")!)?.path).toBe("/product-assets/notebooklm/2026-09-22/app-icon.png");
  });

  it.each(["Gemini Notebook", "gemini notebook", "NotebookLM", "Notebook LM", "Google NotebookLM"])("is found by typing %s", name => {
    expect(directoryNamed(name)?.slug).toBe("notebooklm");
    expect(searchDirectory(name)[0]?.slug).toBe("notebooklm");
  });

  it.each(["https://notebook.google.com", "https://notebook.google.com/", "https://notebooklm.google.com"])("is found by its address %s", address => {
    expect(directoryAddress(address)?.slug).toBe("notebooklm");
    expect(resolveCatalogProductWebsite(address)?.product.slug).toBe("notebooklm");
  });

  it("is the product of mail and files from either name or host", () => {
    const expected = { product: { slug: "notebooklm", name: "Gemini Notebook", domain: "notebooklm.google.com" }, canonicalUrl: "https://notebook.google.com" };
    for (const signal of [{ vendor: "NotebookLM" }, { vendor: "Gemini Notebook" }, { url: "https://notebooklm.google" }, { url: "https://notebook.google" }]) {
      expect(resolveCatalogProduct(signal)).toMatchObject(expected);
    }
  });

  it("owns both of its hosts and none of Google's", () => {
    expect(directoryDomainOwner("notebooklm.google.com")?.slug).toBe("notebooklm");
    expect(directoryDomainOwner("notebook.google.com")?.slug).toBe("notebooklm");
    expect(directoryDomainOwner("google.com")?.slug).not.toBe("notebooklm");
  });

  it("counts a bill that says either name, and a line the app wrote under either name is still not the owner's", () => {
    for (const product of [notebook, { ...notebook, name: "Gemini Notebook" }]) for (const name of ["NotebookLM", "Gemini Notebook"]) {
      expect(classifyStartMail(product, { from: "Stripe <receipts@stripe.com>", subject: `Your receipt from ${name}` })).toBe("BILL");
      expect(ownerLine(`${name} is in my stack.`, product.name)).toBe("");
    }
    expect(ownerLine("NotebookLM reads my papers.", "Gemini Notebook")).toBe("NotebookLM reads my papers.");
  });
});

it("every rename agrees with the directory", () => {
  for (const { slug, former, name, home, formerHome } of RENAMED_PRODUCTS) {
    expect(directoryEntry(slug)).toMatchObject({ name, website: home });
    expect(directoryAddress(formerHome)?.slug).toBe(slug);
    expect(directoryNamed(former)?.slug).toBe(slug);
  }
});

it("only the former name of that one product changes", () => {
  expect(withCurrentName(notebook)).toEqual({ ...notebook, name: "Gemini Notebook" });
  const typed = { ...notebook, slug: "manual-notebooklm-existing" };
  expect(withCurrentName(typed)).toBe(typed);
  const other = { slug: "notion", name: "NotebookLM" };
  expect(withCurrentName(other)).toBe(other);
});

it("a card's link the app wrote follows the product to its new name and home, and the owner's own link stays theirs", () => {
  const former = { url: "https://notebooklm.google.com/", label: "Check out NotebookLM" };
  const current = { url: "https://notebook.google.com", label: "Check out Gemini Notebook" };
  expect(withCurrentCardNames({ product: notebook, primaryLink: former })).toEqual({ product: { ...notebook, name: "Gemini Notebook" }, primaryLink: current });
  const own = { url: "https://notebooklm.google.com", label: "My reading shelf" };
  expect(currentLink("notebooklm", own)).toBe(own);
  const deeper = "https://notebooklm.google.com/notebook/shared";
  expect(currentLink("notebooklm", { url: deeper, label: "Open NotebookLM" })).toEqual({ url: deeper, label: "Open Gemini Notebook" });
  expect(currentLink("notion", former)).toBe(former);
  const other = { product: { slug: "notion", name: "Notion" }, primaryLink: { url: "https://notion.so", label: "Open Notion" } };
  expect(withCurrentCardNames(other)).toBe(other);
});

it("two names match only when they are one product's", () => {
  expect(namesOf("NotebookLM")).toEqual(["NotebookLM", "Gemini Notebook"]);
  expect(namesOf("Notion")).toEqual(["Notion"]);
  expect(sameProductName("NotebookLM", "Gemini Notebook")).toBe(true);
  expect(sameProductName(undefined, undefined)).toBe(true);
  expect(sameProductName(undefined, "Gemini Notebook")).toBe(false);
  expect(sameProductName("Notion", "Gemini Notebook")).toBe(false);
  expect(currentListedName("NotebookLM")).toBe("Gemini Notebook");
  expect(currentListedName("Notion")).toBe("Notion");
});

it("a search for part of the new name finds the tool, and a part from the middle of a word doesn't", () => {
  expect(renamedSlugsMatching("gemini note")).toEqual(["notebooklm"]);
  expect(renamedSlugsMatching("Notebook")).toEqual(["notebooklm"]);
  expect(renamedSlugsMatching("Gemini-Notebook")).toEqual(["notebooklm"]);
  expect(renamedSlugsMatching("book")).toEqual([]);
  expect(renamedSlugsMatching(" ")).toEqual([]);
});

it("only an entry marked as moved may have its home page on another host, and then both hosts are its own", () => {
  const entry = { slug: "old", name: "Old", domain: "old.example.com", website: "https://new.example.com", description: "", aliases: [], category: "AI" as const };
  expect(() => parseDirectory([entry])).toThrow("website is not on old.example.com");
  const directory = parseDirectory([{ ...entry, moved: true }]);
  expect(directory.domainOwner("old.example.com")?.slug).toBe("old");
  expect(directory.domainOwner("new.example.com")?.slug).toBe("old");
});

it("a card with no link of its own opens the product's home page where it is now", () => {
  expect(homeAddress("notebooklm.google.com")).toBe("https://notebook.google.com");
  expect(homeAddress("clay.com")).toBe("https://clay.com");
  expect(defaultPrimaryLink(undefined, "notebooklm.google.com")?.link.url).toBe("https://notebook.google.com");
});
