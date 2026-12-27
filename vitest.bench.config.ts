import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: process.env.PIANO_REFERENCE_BENCH === "1" ? ["tests/reference.test.ts"] : ["tests/bench/**/*.test.ts"],
    reporters: "default",
    testTimeout: 600_000,
  },
});
