// Sign-up never asks for a name, so before 26 Dec 2026 an account made with an email address alone took that address as
// its display name, and one with neither took a placeholder. Neither is a name its owner chose, so neither is shown.

const PLACEHOLDER_NAME = "New linker";
// The whole text is one address with a dotted domain: matches "maya@example.com", rejects "@maya", "maya@clay" and "Maya @ Clay".
// https://regex101.com/?regex=%5E%5B%5E%5Cs%40%5D%2B%40%5B%5E%5Cs%40%5D%2B%5C.%5B%5E%5Cs%40%5D%2B%24&testString=maya%40example.com
const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EMAIL_AS_NAME = "That's an email address, and your display name is public. Use the name you want people to see.";

export function isEmailAddress(text: string): boolean {
  return EMAIL_ADDRESS.test(text.trim());
}

/** The stored name when its owner chose one, or nothing for an email address or the old placeholder. */
export function chosenDisplayName(stored: string): string {
  const name = stored.trim();
  return !name || name === PLACEHOLDER_NAME || isEmailAddress(name) ? "" : stored;
}
