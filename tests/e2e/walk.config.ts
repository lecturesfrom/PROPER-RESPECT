import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";
import { BACKEND_PORT, SITE } from "./new-people.ports";

// New people sign up, publish and leave: the real collection page over the repository's own Convex functions, and the real
// site serving what they published. One worker, because every person shares one backend, as they do in production.
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "walk.spec.ts",
  outputDir: "../../test-results/walk",
  fullyParallel: false,
  workers: 1,
  timeout: 240_000, retries: 0, reporter: "line",
  use: { ...base.use, baseURL: SITE },
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${new URL(SITE).port}`,
    url: SITE,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "",
      CLERK_SECRET_KEY: "",
      NEXT_PUBLIC_CONVEX_URL: `http://127.0.0.1:${BACKEND_PORT}`,
      NEXT_PUBLIC_POSTHOG_KEY: "",
      PUBLIC_SITE_ORIGIN: SITE,
    },
  },
});
