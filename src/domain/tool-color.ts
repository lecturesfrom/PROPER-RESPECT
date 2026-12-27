/**
 * The square behind a tool's initial when it has no reviewed icon. Our own colors, not the product's: a page of tools
 * should not be a column of the same green square, and a tool should look the same wherever it is named. Each one is
 * bright enough for black type.
 */
export const TOOL_COLORS = ["#d8ff3e", "#ffe600", "#ff9ec4", "#8fd8ff", "#ffb066", "#7ff0c0", "#cbb8ff"] as const;

/** The same color for the same name, however it is capitalized. */
export function toolColor(name: string): string {
  const sum = [...name.trim().toLowerCase()].reduce((total, letter) => (total * 31 + letter.codePointAt(0)!) % 9973, 7);
  return TOOL_COLORS[sum % TOOL_COLORS.length];
}

/** The letters on that square: the first of the name, or of each of its first words. An emoji counts as one, never half. */
export function toolInitials(name: string, words = 1): string {
  return name.trim().split(/\s+/).slice(0, words).map(word => [...word][0] ?? "").join("").toUpperCase() || "?";
}
