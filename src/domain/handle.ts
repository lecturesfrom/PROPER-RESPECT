import { z } from "zod";

export const handleSchema = z
  .string()
  .trim()
  .min(1)
  .max(39)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);

// Handles no one can claim. An account that already holds one keeps it.
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  // The site's own routes answer at these paths.
  "api",
  "admin",
  "icon",
  "apple-icon",
  "evidence-fixture",
  "agents",
  "auth",
  "index",
  "onboarding",
  "sign-in",
  "sign-up",
  "app",
  "about",
  // Held for pages that are planned: search, a page per tool, and browsing people.
  "search",
  "tools",
  "people",
  "explore",
  // A page here would read as the site speaking: its help, its sign-in or its owner.
  "help",
  "support",
  "security",
  "official",
  "staff",
  "team",
  "login",
  "signup",
  "settings",
  "terms",
  "proper-respect",
  "properrespect",
]);
