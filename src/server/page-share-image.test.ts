import { expect, test } from "vitest";
import type { PublicProfile } from "@/src/domain/public-profile";
import { drawable, shareImagePath, shareImageText } from "./page-share-image";

const card = (name: string, status: "ACTIVE" | "ARCHIVED" = "ACTIVE"): PublicProfile["cards"][number] => ({
  product: { name, slug: "tool", domain: "tool.example", description: "" }, status, headline: "A line.", note: "",
});
const page = (displayName: string, cards: PublicProfile["cards"]): PublicProfile => ({ handle: "synthetic-sam", displayName, bio: "", cards });

test("a name keeps its letters without accents, and one the font can't draw falls back to the handle", () => {
  expect([drawable("Élodie Müller"), drawable("山田"), drawable("  "), drawable("Mø")]).toEqual(["Elodie Muller", undefined, undefined, undefined]);
  expect(shareImageText(page("山田", [])).name).toBe("@synthetic-sam");
});

test("the image names what is used now first, and counts what it leaves out", () => {
  const text = shareImageText(page("Synthetic Sam", [card("Old Tool", "ARCHIVED"), card("Clay"), card("日本語")]));
  expect(text).toEqual({ name: "Synthetic Sam", counts: "2 tools in use, 1 used before", tools: ["Clay", "Old Tool"], more: 1 });
  const many = shareImageText(page("Sam", Array.from({ length: 40 }, (_, index) => card(`Tool ${index}`))));
  expect([many.tools.length, many.more]).toEqual([9, 31]);
});

test("the image's address changes when what it says changes, and not otherwise", () => {
  const one = shareImagePath(page("Sam", [card("Clay")]));
  expect(one).toMatch(/^\/synthetic-sam\/share-image\.png\?v=[0-9a-f]{10}$/);
  expect(shareImagePath(page("Sam", [card("Clay")]))).toBe(one);
  expect(shareImagePath(page("Sam", [card("Clay"), card("GitHub")]))).not.toBe(one);
});
