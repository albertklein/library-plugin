import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const mcp = JSON.parse(readFileSync("mcp.json", "utf8"));
const { library } = mcp.mcpServers;
const plugin = JSON.parse(readFileSync(".cursor-plugin/plugin.json", "utf8"));
const marketplace = JSON.parse(readFileSync(".cursor-plugin/marketplace.json", "utf8"));
const agentPlugin = JSON.parse(readFileSync("plugin.json", "utf8"));
const repo = "https://github.com/albertklein/library-plugin";

assert.equal(mcp.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
assert.equal(library.cwd, "${CURSOR_PLUGIN_ROOT}");
assert.equal(library.type, "stdio");
assert.equal(plugin.name, "library-mcp");
assert.equal(plugin.displayName, "Library Loans");
assert.equal(plugin.version, pkg.version);
assert.equal(plugin.license, "MIT");
assert.equal(plugin.author?.name, "Albert Klein");
assert.equal(plugin.homepage, repo);
assert.equal(plugin.repository, repo);
assert.equal(plugin.variables?.type, "object");
assert.ok(Array.isArray(plugin.keywords) && plugin.keywords.length > 0);
assert.equal(agentPlugin.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
assert.equal(agentPlugin.name, plugin.name);
assert.equal(agentPlugin.version, pkg.version);
assert.equal(agentPlugin.description, plugin.description);
assert.equal(agentPlugin.author?.name, "Albert Klein");
assert.equal(agentPlugin.license, "MIT");
assert.equal(agentPlugin.homepage, repo);
assert.equal(agentPlugin.repository, repo);
assert.deepEqual(agentPlugin.keywords, plugin.keywords);
assert.equal(marketplace.name, plugin.name);
assert.equal(marketplace.owner?.name, "Albert Klein");
assert.equal(marketplace.metadata?.version, pkg.version);
assert.equal(marketplace.plugins?.[0]?.name, plugin.name);
assert.equal(marketplace.plugins?.[0]?.source, ".");
assert.equal(marketplace.plugins?.[0]?.version, pkg.version);
assert.equal(marketplace.plugins?.[0]?.description, plugin.description);
assert.equal(marketplace.plugins?.[0]?.homepage, repo);
assert.equal(marketplace.plugins?.[0]?.repository, repo);
const [key] = plugin.variables.required;
assert.equal(key, "LIBRARY_SINDELFINGEN_ACCOUNTS");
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
