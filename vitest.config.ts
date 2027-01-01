import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    reporters: "default",
    coverage: {
      // Screens that unit tests mount only to check behaviour; their coverage comes from tests/browser.
      exclude: [
        ...(configDefaults.coverage.exclude ?? []),
        "src/ui/{App,FirstRun,ListenPanel,NoteHighway,PracticeControls}.tsx",
      ],
    },
  },
});
