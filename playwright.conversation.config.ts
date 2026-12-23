// Not run by this repository's CI: every test spends model tokens and API quota (see README, "Conversation end-to-end test").
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: "conversation.spec.ts",
  // A retry is one more paid model run, and the model's answer is what the test measures.
  retries: 0,
  // One model run, then the map drawn once per host profile.
  timeout: 300_000,
});
