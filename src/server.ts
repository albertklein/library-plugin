#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { LibraryAccounts } from "./accounts.js";
import { SindelfingenAdapter } from "./adapters/sindelfingen.js";
import { loadConfig } from "./config.js";
import { registerTools } from "./tools.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const accounts = new LibraryAccounts(
    config.accounts.map((account) => ({
      id: account.id,
      adapter: new SindelfingenAdapter(account, config),
    })),
  );
  const server = new McpServer({
    name: "library-mcp",
    version: "0.1.0",
  });
  registerTools(server, accounts);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(`library-mcp: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
