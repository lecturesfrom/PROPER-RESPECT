import { expect, test } from "vitest";
import { setupSteps, type SetupProgress } from "./setup-steps";

const start: SetupProgress = { tools: 0, withoutLine: 0, counted: true, hasAddress: false, published: false, offPage: 0 };
const states = (progress: Partial<SetupProgress>) => setupSteps({ ...start, ...progress }).map(step => step.state);
const details = (progress: Partial<SetupProgress>) => setupSteps({ ...start, ...progress }).map(step => step.detail);

test("a newcomer's one step to do now moves along as each is finished", () => {
  expect(states({})).toEqual(["now", "later", "later", "later"]);
  expect(states({ tools: 4, withoutLine: 4 })).toEqual(["done", "now", "later", "later"]);
  expect(states({ tools: 4, withoutLine: 2 })).toEqual(["done", "now", "later", "later"]);
  // Three lines make a page, so nobody answers for all fifty tools before they have one. The rest come after.
  expect(states({ tools: 50, withoutLine: 47 })).toEqual(["done", "later", "now", "later"]);
  expect(states({ tools: 50, withoutLine: 47, hasAddress: true })).toEqual(["done", "later", "done", "now"]);
  expect(states({ tools: 50, withoutLine: 47, hasAddress: true, published: true })).toEqual(["done", "now", "done", "done"]);
  expect(states({ tools: 4 })).toEqual(["done", "done", "now", "later"]);
  expect(states({ tools: 4, hasAddress: true })).toEqual(["done", "done", "done", "now"]);
  expect(states({ tools: 4, hasAddress: true, published: true })).toEqual(["done", "done", "done", "done"]);
});

test("each step says where it stands in numbers the person can check", () => {
  expect(details({})).toEqual(["Search or paste a list", "One line each", "Your handle", "Preview it, then publish"]);
  expect(details({ tools: 1, withoutLine: 1 }).slice(0, 2)).toEqual(["1 tool saved", "0 of 1 done"]);
  expect(details({ tools: 25, withoutLine: 3, counted: false }).slice(0, 2)).toEqual(["25 or more tools saved", "22 of 25 done. Enough to share, the rest can wait"]);
  expect(details({ tools: 50, withoutLine: 49 })[1]).toBe("1 of 50 done. 3 are enough to share");
  expect(details({ tools: 50, withoutLine: 40, hasAddress: true, published: true })[1]).toBe("10 of 50 done");
  expect(details({ tools: 6, hasAddress: true, published: true, offPage: 2 }).at(-1)).toBe("Live. 2 tools not on it yet");
  expect(details({ tools: 6, hasAddress: true, published: true }).at(-1)).toBe("Live");
});

test("the lines step opens the walk while a line is missing, and the collection once none is", () => {
  expect(setupSteps({ ...start, tools: 2, withoutLine: 1 })[1].href).toBe("#walkthrough");
  expect(setupSteps({ ...start, tools: 2 })[1].href).toBe("#private-collection-title");
  // The first 25 have lines, but a later page could still hold one that doesn't.
  expect(setupSteps({ ...start, tools: 25, counted: false })[1]).toMatchObject({ href: "#walkthrough", state: "later" });
});
