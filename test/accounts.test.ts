import { describe, expect, it } from "vitest";
import { LibraryAccounts } from "../src/accounts.js";
import type { LibraryAdapter, Loan } from "../src/adapters/types.js";
import { LibraryError, LibraryErrorCode } from "../src/errors.js";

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
  const state = { listCalls: 0, loginCalls: 0, renewCalls: 0, batchCalls: [] as string[][] };
  const adapter: LibraryAdapter = {
    libraryName: "Stadtbibliothek Sindelfingen",
    async login() {
      state.loginCalls += 1;
    },
    async listLoans() {
      state.listCalls += 1;
      if (options.error) throw options.error;
      return options.loans ?? [];
    },
    async renew(copyId: string) {
      state.renewCalls += 1;
      if (options.error) throw options.error;
      return {
        id: copyId,
        title: options.loans?.find((l) => l.id === copyId)?.title ?? "Unbekannt",
        oldDueDate: options.loans?.find((l) => l.id === copyId)?.dueDate ?? "",
        newDueDate: "2026-09-01",
        library: "Stadtbibliothek Sindelfingen",
      };
    },
    async renewBatch(copyIds: string[]) {
      state.batchCalls.push(copyIds);
      if (options.error) throw options.error;
      return {
        library: "Stadtbibliothek Sindelfingen",
        results: copyIds.map((copyId) => ({
          id: copyId,
          title: options.loans?.find((loan) => loan.id === copyId)?.title ?? "Unbekannt",
          oldDueDate: options.loans?.find((loan) => loan.id === copyId)?.dueDate ?? "",
          newDueDate: "2026-09-01",
          library: "Stadtbibliothek Sindelfingen",
        })),
      };
    },
  };
  return { adapter, state };
}

describe("LibraryAccounts", () => {
  it("overlaps independent account queries and preserves configured output order", async () => {
    const first = makeAdapter({ loans: [] });
    const second = makeAdapter({ loans: [] });
    const started: string[] = [];
    let release!: () => void;
    first.adapter.listLoans = () => {
      started.push("first");
      return new Promise<Loan[]>((resolve) => { release = () => resolve([]); });
    };
    second.adapter.listLoans = async () => { started.push("second"); return []; };
    const accounts = new LibraryAccounts([
      { id: "first", adapter: first.adapter },
      { id: "second", adapter: second.adapter },
    ]);
    const pending = accounts.listLoans();
    try {
      expect(started).toEqual(["first", "second"]);
    } finally {
      release();
    }
    expect((await pending).map((result) => result.id)).toEqual(["first", "second"]);
  });

  it("returns successful accounts even when another account fails", async () => {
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

    const results = await accounts.listLoans();

    expect(results).toEqual([
      {
        id: "alpha",
        loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")],
      },
      {
        id: "beta",
        loans: [],
        error: expect.objectContaining({
          code: LibraryErrorCode.SITE_UNAVAILABLE,
          message: "Konto B derzeit nicht erreichbar.",
        }),
      },
    ]);
    expect(alpha.state.listCalls).toBe(1);
    expect(beta.state.listCalls).toBe(1);
  });

  it("queries only the requested account", async () => {
    const alpha = makeAdapter({
      loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")],
    });
    const beta = makeAdapter({
      loans: [makeLoan("k-1", "Beispielbuch B", "2026-08-22")],
    });
    const accounts = new LibraryAccounts([
      { id: "alpha", adapter: alpha.adapter },
      { id: "beta", adapter: beta.adapter },
    ]);

    const results = await accounts.listLoans("beta");

    expect(results).toEqual([
      {
        id: "beta",
        loans: [makeLoan("k-1", "Beispielbuch B", "2026-08-22")],
      },
    ]);
    expect(alpha.state.listCalls).toBe(0);
    expect(beta.state.listCalls).toBe(1);
  });

  it("returns a clean error for unknown account ids, including empty strings", async () => {
    const accounts = new LibraryAccounts([
      {
        id: "alpha",
        adapter: makeAdapter({ loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")] }).adapter,
      },
    ]);

    await expect(accounts.listLoans("beta")).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
      message: "Das Bibliothekskonto 'beta' ist nicht konfiguriert.",
    });
    await expect(accounts.listLoans("")).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
      message: "Das Bibliothekskonto '' ist nicht konfiguriert.",
    });
  });

  it("renews a copy on the requested account only", async () => {
    const alpha = makeAdapter({
      loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")],
    });
    const beta = makeAdapter({
      loans: [makeLoan("k-1", "Beispielbuch B", "2026-08-22")],
    });
    const accounts = new LibraryAccounts([
      { id: "alpha", adapter: alpha.adapter },
      { id: "beta", adapter: beta.adapter },
    ]);

    const result = await accounts.renew("alpha", "a-1");

    expect(result).toMatchObject({
      id: "a-1",
      title: "Beispielbuch A",
      oldDueDate: "2026-08-20",
      newDueDate: "2026-09-01",
    });
    expect(alpha.state.renewCalls).toBe(1);
    expect(beta.state.renewCalls).toBe(0);
  });

  it("refuses to renew on an unknown account", async () => {
    const accounts = new LibraryAccounts([
      {
        id: "alpha",
        adapter: makeAdapter({ loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")] }).adapter,
      },
    ]);

    await expect(accounts.renew("beta", "a-1")).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
      message: "Das Bibliothekskonto 'beta' ist nicht konfiguriert.",
    });
  });

  it("propagates adapter errors on renew", async () => {
    const adapter = makeAdapter({
      error: new LibraryError(LibraryErrorCode.NOT_RENEWABLE, "Vorbestellt."),
    });
    const accounts = new LibraryAccounts([{ id: "alpha", adapter: adapter.adapter }]);

    await expect(accounts.renew("alpha", "a-1")).rejects.toMatchObject({
      code: LibraryErrorCode.NOT_RENEWABLE,
      message: "Vorbestellt.",
    });
  });

  it("routes a native batch to the requested account only", async () => {
    const alpha = makeAdapter({
      loans: [
        makeLoan("a-1", "Beispielbuch A", "2026-08-20"),
        makeLoan("a-2", "Beispielspiel A", "2026-08-21"),
      ],
    });
    const beta = makeAdapter({ loans: [makeLoan("k-1", "Beispielbuch B", "2026-08-22")] });
    const accounts = new LibraryAccounts([
      { id: "alpha", adapter: alpha.adapter },
      { id: "beta", adapter: beta.adapter },
    ]);

    const result = await accounts.renewBatch("alpha", ["a-1", "a-2"]);

    expect(result.results).toHaveLength(2);
    expect(alpha.state.batchCalls).toEqual([["a-1", "a-2"]]);
    expect(beta.state.batchCalls).toEqual([]);
  });

  it("refuses a batch on an unknown account", async () => {
    const accounts = new LibraryAccounts([
      {
        id: "alpha",
        adapter: makeAdapter({ loans: [makeLoan("a-1", "Beispielbuch A", "2026-08-20")] })
          .adapter,
      },
    ]);

    await expect(accounts.renewBatch("beta", ["a-1"])).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
      message: "Das Bibliothekskonto 'beta' ist nicht konfiguriert.",
    });
  });
});
