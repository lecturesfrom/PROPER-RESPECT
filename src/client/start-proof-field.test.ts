import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { searchNotice, StartProofField, type StartProofSource } from "../../components/start-proof-field";

const mailbox = { accountId: "a", generation: 1, label: "me@example.test" };
const found = { startedBy: "2023-03-02", proof: { firstBill: "2023-06", signedUp: { month: "2023-03", from: "EMAIL" as const } } };
const render = (source: Partial<StartProofSource> | undefined, startedAt = "", shown = false) => load(renderToStaticMarkup(createElement(StartProofField, {
  productName: "Clay", startedAt, shown, onShownChange: () => undefined, onUseDate: () => undefined,
  source: source && { state: { found: null, shown: false }, mailboxes: [], onFind: async () => ({ found: 0, removed: 0, whole: true }), ...source },
})));

test("it offers nothing it can't do: no proof and no mailbox means no field", () => {
  expect(render(undefined).text()).toBe("");
  expect(render({}).text()).toBe("");
});
test("with a mailbox it offers the search and says what it reads", () => {
  const $ = render({ mailboxes: [mailbox] });
  expect($("button").toArray().map(button => $(button).text().trim())).toEqual(["Find my first bill in me@example.test"]);
  expect($.text()).toContain("It never opens the message");
});
test("with proof it offers the date once, and warns when the owner's date is earlier", () => {
  expect(render({ state: { found, shown: false } }, "2024-01-01").text()).toContain("Use 2 Mar 2023 and show the proof");
  expect(render({ state: { found, shown: true } }, "2023-03-02", true).text()).not.toContain("and show the proof");
  expect(render({ state: { found, shown: true } }, "2019-01-01", true).text()).toContain("Your date is earlier than the proof");
});
test("the result of a search says where it looked and when it couldn't look at everything", () => {
  expect(searchNotice("Clay", "me@example.test", { found: 2, removed: 1, whole: true })).toBe("Found in me@example.test.");
  expect(searchNotice("Clay", "me@example.test", { found: 0, removed: 0, whole: true })).toBe("No bill or sign up email for Clay in me@example.test.");
  expect(searchNotice("Clay", "me@example.test", { found: 1, removed: 0, whole: false })).toContain("an older one may exist");
  // The email is still in the mailbox, but its owner took it out of here.
  expect(searchNotice("Clay", "me@example.test", { found: 0, removed: 1, whole: true })).toBe("You removed the email that showed it, so it stays removed.");
});
