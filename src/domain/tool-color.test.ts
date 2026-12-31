import { expect, it } from "vitest";
import { TOOL_COLORS, toolColor, toolInitials } from "./tool-color";

it("gives a tool one color wherever it is named, and spreads a page of tools over all of them", () => {
  expect([toolColor("Notion"), toolColor(" notion ")]).toEqual([toolColor("NOTION"), toolColor("NOTION")]);
  const names = ["Notion", "Figma", "Spotify", "Canva", "Procreate", "GarageBand", "Slack", "Zoom", "Excel", "Word", "Airtable", "Linear", "Dropbox", "HubSpot", "Zendesk", "Salesforce", "Webflow", "Framer", "OBS Studio", "CapCut", "Mailchimp", "Squarespace", "Cursor", "Premiere"];
  expect(new Set(names.map(toolColor)).size).toBe(TOOL_COLORS.length);
});

it("keeps black type readable on every one of them", () => {
  const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(part => part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
  for (const color of TOOL_COLORS) expect((light(color) + 0.05) / 0.05).toBeGreaterThan(7);
});

it("a tool with no icon shows its first letters, and an emoji is never cut in half", () => {
  expect([toolInitials("obs Studio"), toolInitials("obs Studio", 2), toolInitials("Notion", 2)]).toEqual(["O", "OS", "N"]);
  expect([toolInitials("\u{1F3B9} Piano Practice", 2), toolInitials(" 日本語メモ"), toolInitials("  ")]).toEqual(["\u{1F3B9}P", "日", "?"]);
});
