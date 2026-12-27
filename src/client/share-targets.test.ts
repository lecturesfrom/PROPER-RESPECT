import { expect, test } from "vitest";
import { shareTargets } from "./share-targets";

test("each target opens its own composer with the page's link", () => {
  expect(shareTargets("https://proper-respect.com/dana", "Every tool I've used & why")).toEqual([
    { name: "LinkedIn", href: "https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fproper-respect.com%2Fdana" },
    { name: "X", href: "https://x.com/intent/post?text=Every%20tool%20I've%20used%20%26%20why&url=https%3A%2F%2Fproper-respect.com%2Fdana" },
  ]);
});

test.each(["javascript:alert(1)", "data:text/html,x", "ftp://files.example", "https://user:pass@example.com"])("%s is never offered for sharing", url => {
  expect(shareTargets(url, "x")).toEqual([]);
});
