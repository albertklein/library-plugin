import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BatchRenewResult, Loan, RenewResult } from "./adapters/types.js";
import { LibraryAccounts, type AccountResult } from "./accounts.js";
import { LibraryErrorCode } from "./errors.js";
import { classifyDue, formatGermanDate, isDueSoon, todayLocal } from "./lib/due.js";

/**
 * Registers all MCP tools on the server. Errors thrown by the adapter are
 * surfaced by the SDK as tool errors (`isError: true`) with the message text.
 *
 * Both tools accept an optional `account` id; when omitted, all configured
 * accounts are queried and their results are aggregated.
 */
export function registerTools(server: McpServer, accounts: LibraryAccounts): void {
  server.registerTool(
    "list_loans",
    {
      annotations: { readOnlyHint: true },
      title: "Liste der aktuellen Entleihungen",
      description:
        "Lists all currently borrowed items (loans) of the configured library account(s), " +
        "including printed barcodes, internal copy_ids, due dates and whether they can be renewed. " +
        "Accepts an optional `account` id to restrict the query to one account (default: all accounts).",
      inputSchema: { account: z.string().optional() },
    },
    async (args) => {
      const requested = args.account;
      const results = await accounts.listLoans(requested);
      return { content: [{ type: "text", text: renderLoansResults(results, requested) }] };
    },
  );

  server.registerTool(
    "get_due_items",
    {
      annotations: { readOnlyHint: true },
      title: "Fällige und bald fällige Entleihungen",
      description:
        "Lists borrowed items that are overdue or due within the given number of days, including printed barcodes. " +
        "Accepts an optional `within_days` argument (default 7) and an optional `account` id " +
        "to restrict the query to one account (default: all accounts).",
      inputSchema: { within_days: z.number().int().min(0).max(365).optional(), account: z.string().optional() },
    },
    async (args) => {
      const within = args.within_days ?? 7;
      const requested = args.account;
      const results = await accounts.listLoans(requested);
      return {
        content: [
          { type: "text", text: renderDueResults(results, within, todayLocal(), requested) },
        ],
      };
    },
  );

  server.registerTool(
    "renew_loan",
    {
      annotations: { readOnlyHint: false },
      title: "Entleihung verlängern",
      description:
        "Renews a single borrowed item of one account. " +
        "Requires the `account` id and the `copy_id` of the loan (from `list_loans`). " +
        "Renewing changes the due date of the item at the library, so the caller must " +
        "pass `confirm: true` explicitly to proceed; items the library reports as not " +
        "renewable are refused.",
      inputSchema: {
        account: z.string().min(1),
        copy_id: z.string().min(1),
        confirm: z.boolean(),
      },
    },
    async (args) => {
      if (args.confirm !== true) {
        throw new Error(
          "Die Verlängerung wurde nicht durchgeführt: Der Aufruf erfordert 'confirm: true'.",
        );
      }
      const result = await accounts.renew(args.account, args.copy_id);
      return { content: [{ type: "text", text: renderRenewResult(result) }] };
    },
  );

  server.registerTool(
    "renew_loans",
    {
      annotations: { readOnlyHint: false },
      title: "Mehrere Entleihungen gemeinsam verlängern",
      description:
        "Renews multiple borrowed items of one account through the library's native batch-renewal flow. " +
        "Requires the `account` id and one or more `copy_ids` from `list_loans`. " +
        "The complete batch is refused before submission if any requested item is missing or explicitly " +
        "not renewable. Renewing changes due dates at the library, so `confirm: true` is required.",
      inputSchema: {
        account: z.string().min(1),
        copy_ids: z.array(z.string().min(1)).min(1).max(100),
        confirm: z.boolean(),
      },
    },
    async (args) => {
      if (args.confirm !== true) {
        throw new Error(
          "Die Sammelverlängerung wurde nicht durchgeführt: Der Aufruf erfordert 'confirm: true'.",
        );
      }
      const result = await accounts.renewBatch(args.account, args.copy_ids);
      return { content: [{ type: "text", text: renderBatchRenewResult(result) }] };
    },
  );
}

/** Human readable status of a single loan's due date. */
function dueLabel(dueDate: string, today: string): string {
  if (!dueDate) return "Fälligkeit unbekannt";
  const { overdue, daysUntilDue } = classifyDue(dueDate, today);
  if (overdue) {
    return `überfällig seit ${Math.abs(daysUntilDue)} Tag(en) (${formatGermanDate(dueDate)})`;
  }
  if (daysUntilDue === 0) return `heute fällig (${formatGermanDate(dueDate)})`;
  return `in ${daysUntilDue} Tag(en) (${formatGermanDate(dueDate)})`;
}

function renewableLabel(renewable: boolean | null): string {
  if (renewable === null) return "";
  return renewable ? " · verlängerbar" : " · nicht verlängerbar";
}

function formatLoan(loan: Loan, today: string): string {
  const author = loan.author ? ` · ${loan.author}` : "";
  const mediaType = loan.mediaType ? ` · Medientyp: ${loan.mediaType}` : "";
  const renewalStatus = loan.renewalStatus ? ` · ${loan.renewalStatus}` : "";
  return `- ${loan.title}${author}${mediaType} · ${dueLabel(loan.dueDate, today)}${renewableLabel(loan.renewable)}${renewalStatus} · barcode: ${loan.barcode ?? "unbekannt"} · copy_id: ${loan.id}`;
}

function renderSingleLoans(loans: Loan[], today: string): string {
  if (loans.length === 0) return "Keine aktiven Entleihungen.";
  const library = loans[0]?.library ?? "Bibliothek";
  const lines = loans.map((loan) => formatLoan(loan, today));
  return `Entleihungen (${library}): ${loans.length}\n${lines.join("\n")}`;
}

function renderSingleDue(loans: Loan[], within: number, today: string): string {
  const relevant = loans.filter((loan) => loan.dueDate && isDueSoon(loan.dueDate, today, within));
  if (relevant.length === 0) {
    return `Keine Entleihungen in den nächsten ${within} Tagen fällig oder überfällig.`;
  }
  const overdue = relevant.filter((loan) => classifyDue(loan.dueDate, today).overdue).length;
  const lines = relevant.map((loan) => formatLoan(loan, today));
  const summary =
    `${relevant.length} von ${loans.length} Entleihung(en) fällig oder überfällig ` +
    `(innerhalb ${within} Tagen${overdue > 0 ? `, davon ${overdue} überfällig` : ""}).`;
  return `${summary}\n${lines.join("\n")}`;
}

function renderAccountError(result: AccountResult): string {
  const code = result.error?.code ?? LibraryErrorCode.UNEXPECTED_RESPONSE;
  const message = result.error?.message ?? "Unbekannter Fehler.";
  return `Konto '${result.id}': Fehler (${code}): ${message}`;
}

function renderAccountLoans(result: AccountResult, today: string): string {
  const header = `Konto '${result.id}' (${result.loans[0]?.library ?? "Bibliothek"}): ${result.loans.length}`;
  if (result.loans.length === 0) return `${header}\nKeine aktiven Entleihungen.`;
  const lines = result.loans.map((loan) => formatLoan(loan, today));
  return `${header}\n${lines.join("\n")}`;
}

/**
 * Renders the result of a `list_loans` call. A single result without an
 * explicit `account` argument keeps the previous single-account format;
 * multiple accounts (or an explicit account) get per-account headings.
 */
export function renderLoansResults(
  results: AccountResult[],
  requestedAccount?: string,
  today: string = todayLocal(),
): string {
  if (results.length === 1 && !requestedAccount && !results[0]!.error) {
    return renderSingleLoans(results[0]!.loans, today);
  }
  const lines = results.map((result) =>
    result.error ? renderAccountError(result) : renderAccountLoans(result, today),
  );
  return lines.join("\n\n");
}

/**
 * Renders the result of a `get_due_items` call with the same heading rules as
 * {@link renderLoansResults}.
 */
export function renderDueResults(
  results: AccountResult[],
  within: number,
  today: string,
  requestedAccount?: string,
): string {
  if (results.length === 1 && !requestedAccount && !results[0]!.error) {
    return renderSingleDue(results[0]!.loans, within, today);
  }
  const lines = results.map((result) =>
    result.error
      ? renderAccountError(result)
      : `Konto '${result.id}':\n${renderSingleDue(result.loans, within, today)}`,
  );
  return lines.join("\n\n");
}

/** Renders the outcome of a `renew_loan` call. */
export function renderRenewResult(result: RenewResult): string {
  const oldDate = result.oldDueDate ? formatGermanDate(result.oldDueDate) : "unbekannt";
  const newDate = result.newDueDate ? formatGermanDate(result.newDueDate) : "unbekannt";
  return (
    `Entleihung verlängert (${result.library}): '${result.title}'\n` +
    `Neue Frist: ${newDate} (vorher: ${oldDate})`
  );
}

/** Renders the consolidated outcome of a native batch renewal. */
export function renderBatchRenewResult(result: BatchRenewResult): string {
  const lines = result.results.map((item) => {
    const oldDate = item.oldDueDate ? formatGermanDate(item.oldDueDate) : "unbekannt";
    const newDate = item.newDueDate ? formatGermanDate(item.newDueDate) : "unbekannt";
    return `- ${item.title}: ${newDate} (vorher: ${oldDate})`;
  });
  return (
    `${result.results.length} Entleihung(en) gemeinsam verlängert (${result.library}).\n` +
    lines.join("\n")
  );
}
