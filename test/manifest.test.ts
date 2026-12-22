import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { validators } from "./validate-manifests.mjs";

describe("Agent Plugins 1.0.0 schemas", () => {
  for (const name of ["plugin", "mcp"]) {
    it(`validates the shipped ${name}.json and rejects unknown properties`, () => {
      const file = new URL(`../${name}.json`, import.meta.url);
      const data = JSON.parse(readFileSync(file, "utf8"));
      expect(validators[name](data)).toBe(true);
      expect(validators[name]({ ...data, unknownField: true })).toBe(false);
    });
  }

  it("rejects a Cursor-only working directory in the standard manifest", () => {
    const mcp = JSON.parse(readFileSync(new URL("../mcp.json", import.meta.url), "utf8"));
    mcp.mcpServers.library.cwd = "${CURSOR_PLUGIN_ROOT}";
    expect(validators.mcp(mcp)).toBe(false);
    expect(validators.mcp.errors).toContainEqual(expect.objectContaining({
      instancePath: "/mcpServers/library/cwd", keyword: "pattern",
    }));
  });
});
