import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Delegation snapshots contain their own copies of test/. Never execute
    // unreviewed worker output as part of the source checkout's test run.
    exclude: [...configDefaults.exclude, "**/.opencode-runs/**"],
  },
});
