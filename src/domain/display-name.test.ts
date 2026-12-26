import { describe, expect, it } from "vitest";
import { chosenDisplayName, isEmailAddress } from "./display-name";

describe("chosenDisplayName", () => {
  it.each(["stranger@example.com", "  stranger+tools@mail.example.co.uk  ", "STRANGER@EXAMPLE.COM"])("reads %j as no name", stored => {
    expect(isEmailAddress(stored)).toBe(true);
    expect(chosenDisplayName(stored)).toBe("");
  });
  it("reads the placeholder older accounts were given as no name", () => {
    expect(chosenDisplayName("New linker")).toBe("");
  });
  it.each(["", "   "])("reads %j as no name", stored => expect(chosenDisplayName(stored)).toBe(""));
  it.each(["Maya Chen", "@maya", "Maya @ Clay", "maya@clay", "Élodie"])("keeps %j, which its owner chose", stored => {
    expect(chosenDisplayName(stored)).toBe(stored);
  });
});
