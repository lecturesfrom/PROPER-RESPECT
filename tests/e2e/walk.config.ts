import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";
export default defineConfig({ ...base, testDir: ".", testMatch: "walk.spec.ts", retries: 0, reporter: "line" });
