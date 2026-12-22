import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const { library } = JSON.parse(readFileSync("mcp.json", "utf8")).mcpServers;
const plugin = JSON.parse(readFileSync(".cursor-plugin/plugin.json", "utf8"));
assert.equal(library.cwd, "${CURSOR_PLUGIN_ROOT}");
assert.equal(library.type, "stdio");
assert.equal(plugin.version, JSON.parse(readFileSync("package.json", "utf8")).version);
const [key] = plugin.variables.required;
assert.equal(library.env[key], "${" + key + "}");

for (let run = 1; run <= 2; run++) {
  const client = new Client({ name: "plugin-smoke", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: library.command, args: library.args, cwd: process.cwd(),
    env: { [key]: JSON.stringify([{ id: "demo", user: "fixture", password: "fixture" }]) },
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(Object.fromEntries(tools.map(t => [t.name, t.annotations?.readOnlyHint])), {
      list_loans: true, get_due_items: true, renew_loan: false, renew_loans: false,
    });
    const result = await client.callTool({
      name: "renew_loan", arguments: { account: "demo", copy_id: "1001", confirm: false },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /confirm: true/);
    console.log("Plugin startup, tool discovery and renewal guard passed (run %d)", run);
  } finally {
    await client.close();
  }
}
