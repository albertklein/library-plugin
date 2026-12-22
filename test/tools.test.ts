import { describe, expect, it, vi, afterEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { LibraryAccounts } from "../src/accounts.js";
import type { LibraryAdapter, Loan } from "../src/adapters/types.js";
import { LibraryError, LibraryErrorCode } from "../src/errors.js";
import { registerTools } from "../src/tools.js";

interface RegisteredTool {
  config: unknown;
  handler: (args: Record<string, unknown>) => Promise<{
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  }>;
}

function makeLoan(id: string, title: string, dueDate: string): Loan {
  return {
    id,
    title,
    author: null,
    dueDate,
    renewable: true,
    renewalStatus: null,
    library: "Stadtbibliothek Sindelfingen",
  };
}

function makeAdapter(options: { loans?: Loan[]; error?: Error | LibraryError }) {
  const state = { listCalls: 0, renews: [] as string[], batches: [] as string[][] };
  const adapter: LibraryAdapter = {
    libraryName: "Stadtbibliothek Sindelfingen",
    async login() {},
    async listLoans() {
      state.listCalls += 1;
      if (options.error) throw options.error;
      return options.loans ?? [];
    },
    async renew(copyId: string) {
      state.renews.push(copyId);
      if (options.error) throw options.error;
      const loan = options.loans?.find((item) => item.id === copyId);
      return {
        id: copyId,
        title: loan?.title ?? "Unbekannt",
        oldDueDate: loan?.dueDate ?? "2026-08-15",
        newDueDate: "2026-09-12",
        library: "Stadtbibliothek Sindelfingen",
      };
    },
    async renewBatch(copyIds: string[]) {
      state.batches.push(copyIds);
      if (options.error) throw options.error;
      return {
        library: "Stadtbibliothek Sindelfingen",
        results: copyIds.map((copyId) => {
          const loan = options.loans?.find((item) => item.id === copyId);
          return {
            id: copyId,
            title: loan?.title ?? "Unbekannt",
            oldDueDate: loan?.dueDate ?? "2026-08-15",
            newDueDate: "2026-09-12",
            library: "Stadtbibliothek Sindelfingen",
          };
        }),
      };
    },
  };
  return { adapter, state };
}

function makeServer() {
  const tools = new Map<string, RegisteredTool>();
  const server = {
    registerTool(name: string, config: unknown, handler: RegisteredTool["handler"]) {
      tools.set(name, { config, handler });
      return {} as never;
    },
  };
  return {
    server: server as unknown as McpServer,
    tool(name: string) {
      const tool = tools.get(name);
      if (!tool) throw new Error(`Tool ${name} was not registered.`);
      return tool;
    },
  };
}

function textOf(result: { content: Array<{ type: string; text: string }> }): string {
  return result.content.map((item) => item.text).join("\n");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("registerTools", () => {
  it("includes printed barcodes and internal copy ids in both listing tools", async () => {
    const loan = { ...makeLoan("1000000004", "Beispielbuch B", "2026-08-12"), barcode: "00000003" };
    const unknown = makeLoan("1001", "Barcode unbekannt", "2026-08-12");
    const adapter = makeAdapter({ loans: [loan, unknown] });
    const accounts = new LibraryAccounts([{ id: "beta", adapter: adapter.adapter }]);
    const server = makeServer();
    registerTools(server.server, accounts);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T12:00:00Z"));
    for (const name of ["list_loans", "get_due_items"]) {
      const text = textOf(await server.tool(name).handler({ account: "beta" }));
      expect(text).toContain("barcode: 00000003 · copy_id: 1000000004");
      expect(text).toContain("barcode: unbekannt · copy_id: 1001");
    }
  });

  it("aggregates and attributes mixed per-account list_loans results", async () => {
    const alpha = makeAdapter({
      loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")],
    });
    const beta = makeAdapter({
      error: new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Konto B derzeit nicht erreichbar.",
      ),
    });
    const accounts = new LibraryAccounts([
      { id: "alpha", adapter: alpha.adapter },
      { id: "beta", adapter: beta.adapter },
    ]);
    const server = makeServer();
    registerTools(server.server, accounts);

    const result = await server.tool("list_loans").handler({});
    const text = textOf(result);

    expect(text).toContain("Konto 'alpha' (Stadtbibliothek Sindelfingen): 1");
    expect(text).toContain("Beispielbuch A");
    expect(text).toContain("copy_id: a-1");
    expect(text).toContain(
      "Konto 'beta': Fehler (SITE_UNAVAILABLE): Konto B derzeit nicht erreichbar.",
    );
  });

  it("routes list_loans account queries only to the requested adapter", async () => {
    const blockedLoan = makeLoan("k-1", "Beispielbuch B", "2026-08-22");
    blockedLoan.renewable = false;
    blockedLoan.renewalStatus = "Die maximale Anzahl der Verlängerungen ist erreicht.";
    const alpha = makeAdapter({
      loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")],
    });
    const beta = makeAdapter({
      loans: [blockedLoan],
    });
    const accounts = new LibraryAccounts([
      { id: "alpha", adapter: alpha.adapter },
      { id: "beta", adapter: beta.adapter },
    ]);
    const server = makeServer();
    registerTools(server.server, accounts);

    const result = await server.tool("list_loans").handler({ account: "beta" });
    const text = textOf(result);

    expect(text).toContain("Konto 'beta' (Stadtbibliothek Sindelfingen): 1");
    expect(text).toContain("Beispielbuch B");
    expect(text).toContain("nicht verlängerbar");
    expect(text).toContain("Die maximale Anzahl der Verlängerungen ist erreicht.");
    expect(text).not.toContain("Beispielbuch A");
    expect(alpha.state.listCalls).toBe(0);
    expect(beta.state.listCalls).toBe(1);
  });

  it("aggregates and attributes get_due_items results per account", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T12:00:00Z"));

    const alpha = makeAdapter({
      loans: [
        makeLoan("a-1", "Heute faellig", "2026-08-12"),
        makeLoan("a-2", "Spaeter", "2026-08-25"),
      ],
    });
    const beta = makeAdapter({
      loans: [makeLoan("k-1", "Schon ueberfaellig", "2026-08-10")],
    });
    const accounts = new LibraryAccounts([
      { id: "alpha", adapter: alpha.adapter },
      { id: "beta", adapter: beta.adapter },
    ]);
    const server = makeServer();
    registerTools(server.server, accounts);

    const result = await server.tool("get_due_items").handler({ within_days: 3 });
    const text = textOf(result);

    expect(text).toContain("Konto 'alpha':");
    expect(text).toContain("Heute faellig");
    expect(text).not.toContain("Spaeter");
    expect(text).toContain("Konto 'beta':");
    expect(text).toContain("Schon ueberfaellig");
  });

  it("renews a loan through the renew_loan tool and renders old and new due dates", async () => {
    const alpha = makeAdapter({
      loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")],
    });
    const accounts = new LibraryAccounts([{ id: "alpha", adapter: alpha.adapter }]);
    const server = makeServer();
    registerTools(server.server, accounts);

    const result = await server.tool("renew_loan").handler({
      account: "alpha",
      copy_id: "a-1",
      confirm: true,
    });
    const text = textOf(result);

    expect(alpha.state.renews).toEqual(["a-1"]);
    expect(text).toContain("Entleihung verlängert (Stadtbibliothek Sindelfingen): 'Beispielbuch A'");
    expect(text).toContain("Neue Frist: 12.09.2026 (vorher: 20.08.2026)");
  });

  it("rejects renew_loan without an explicit confirm", async () => {
    const alpha = makeAdapter({ loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")] });
    const accounts = new LibraryAccounts([{ id: "alpha", adapter: alpha.adapter }]);
    const server = makeServer();
    registerTools(server.server, accounts);

    const tool = server.tool("renew_loan");
    expect(tool.config).toMatchObject({ inputSchema: expect.anything() });

    await expect(
      tool.handler({ account: "alpha", copy_id: "a-1", confirm: false }),
    ).rejects.toThrow();
    expect(alpha.state.renews).toEqual([]);
  });

  it("surfaces adapter errors from renew_loan", async () => {
    const alpha = makeAdapter({
      error: new LibraryError(
        LibraryErrorCode.NOT_RENEWABLE,
        "Die maximale Anzahl der Verlängerungen ist erreicht.",
      ),
    });
    const accounts = new LibraryAccounts([{ id: "alpha", adapter: alpha.adapter }]);
    const server = makeServer();
    registerTools(server.server, accounts);

    await expect(
      server.tool("renew_loan").handler({ account: "alpha", copy_id: "a-1", confirm: true }),
    ).rejects.toMatchObject({
      code: LibraryErrorCode.NOT_RENEWABLE,
    });
  });

  it("renews several loans through one renew_loans batch and renders one summary", async () => {
    const alpha = makeAdapter({
      loans: [
        makeLoan("a-1", "Beispielbuch A", "2026-08-20"),
        makeLoan("a-2", "Noch ein Buch", "2026-08-21"),
      ],
    });
    const accounts = new LibraryAccounts([{ id: "alpha", adapter: alpha.adapter }]);
    const server = makeServer();
    registerTools(server.server, accounts);

    const result = await server.tool("renew_loans").handler({
      account: "alpha",
      copy_ids: ["a-1", "a-2"],
      confirm: true,
    });
    const text = textOf(result);

    expect(alpha.state.batches).toEqual([["a-1", "a-2"]]);
    expect(alpha.state.renews).toEqual([]);
    expect(text).toContain(
      "2 Entleihung(en) gemeinsam verlängert (Stadtbibliothek Sindelfingen).",
    );
    expect(text).toContain("Beispielbuch A: 12.09.2026 (vorher: 20.08.2026)");
    expect(text).toContain("Noch ein Buch: 12.09.2026 (vorher: 21.08.2026)");
  });

  it("rejects renew_loans without an explicit confirm", async () => {
    const alpha = makeAdapter({ loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")] });
    const accounts = new LibraryAccounts([{ id: "alpha", adapter: alpha.adapter }]);
    const server = makeServer();
    registerTools(server.server, accounts);

    await expect(
      server.tool("renew_loans").handler({
        account: "alpha",
        copy_ids: ["a-1"],
        confirm: false,
      }),
    ).rejects.toThrow();
    expect(alpha.state.batches).toEqual([]);
  });
});
