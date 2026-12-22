import type {
  BatchRenewResult,
  LibraryAdapter,
  Loan,
  RenewResult,
} from "./adapters/types.js";
import { LibraryError, LibraryErrorCode } from "./errors.js";

/** A configured account together with its adapter (one adapter per account). */
export interface AccountEntry {
  id: string;
  adapter: LibraryAdapter;
}

/** Loans of one account, or the error that occurred while fetching them. */
export interface AccountResult {
  id: string;
  loans: Loan[];
  /** Set when fetching this account failed; `loans` is then empty. */
  error?: LibraryError;
}

/**
 * Coordinates multiple library accounts, one adapter each. Every adapter owns
 * its own HTTP client and cookie jar, so sessions are isolated per account.
 */
export class LibraryAccounts {
  constructor(private readonly entries: AccountEntry[]) {}

  /** Number of configured accounts. */
  get count(): number {
    return this.entries.length;
  }

  /**
   * Lists loans of one or all configured accounts.
   *
   * With `accountId` a single account is queried strictly: unknown ids and
   * adapter errors propagate to the caller. Without it every account is
   * queried and failures are collected per account, so one broken account does
   * not hide the others; the first error is thrown only when all accounts fail.
   */
  async listLoans(accountId?: string): Promise<AccountResult[]> {
    if (this.entries.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.MISSING_CREDENTIALS,
        "Es sind keine Bibliothekskonten konfiguriert (LIBRARY_SINDELFINGEN_ACCOUNTS oder LIBRARY_SINDELFINGEN_USER / LIBRARY_SINDELFINGEN_PASSWORD).",
      );
    }

    const hasExplicitAccount = accountId !== undefined;
    const targets = hasExplicitAccount
      ? this.entries.filter((entry) => entry.id === accountId)
      : this.entries;
    if (hasExplicitAccount && targets.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        `Das Bibliothekskonto '${accountId}' ist nicht konfiguriert.`,
      );
    }

    const results: AccountResult[] = new Array(targets.length);
    let next = 0;
    // Overlap independent account sessions while bounding catalogue traffic.
    await Promise.all(Array.from({ length: Math.min(2, targets.length) }, async () => {
      while (next < targets.length) {
        const index = next++;
        const entry = targets[index]!;
        try {
          results[index] = { id: entry.id, loans: await entry.adapter.listLoans() };
        } catch (err) {
          if (hasExplicitAccount) throw err;
          results[index] = {
            id: entry.id,
            loans: [],
            error:
              err instanceof LibraryError
                ? err
                : new LibraryError(
                    LibraryErrorCode.UNEXPECTED_RESPONSE,
                    err instanceof Error ? err.message : String(err),
                  ),
          };
        }
      }
    }));

    if (!hasExplicitAccount && results.length > 0 && results.every((result) => result.error)) {
      throw results[0]!.error;
    }
    return results;
  }

  /**
   * Renews a single borrowed item on the named account.
   *
   * The account must always be explicit: a copy id belongs to exactly one
   * account, so renewing across all configured accounts is not defined.
   */
  async renew(accountId: string, copyId: string): Promise<RenewResult> {
    if (this.entries.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.MISSING_CREDENTIALS,
        "Es sind keine Bibliothekskonten konfiguriert (LIBRARY_SINDELFINGEN_ACCOUNTS oder LIBRARY_SINDELFINGEN_USER / LIBRARY_SINDELFINGEN_PASSWORD).",
      );
    }
    const entry = this.entries.find((candidate) => candidate.id === accountId);
    if (!entry) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        `Das Bibliothekskonto '${accountId}' ist nicht konfiguriert.`,
      );
    }
    return entry.adapter.renew(copyId);
  }

  /** Renews several copies in one native batch on the named account. */
  async renewBatch(accountId: string, copyIds: string[]): Promise<BatchRenewResult> {
    if (this.entries.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.MISSING_CREDENTIALS,
        "Es sind keine Bibliothekskonten konfiguriert (LIBRARY_SINDELFINGEN_ACCOUNTS oder LIBRARY_SINDELFINGEN_USER / LIBRARY_SINDELFINGEN_PASSWORD).",
      );
    }
    const entry = this.entries.find((candidate) => candidate.id === accountId);
    if (!entry) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        `Das Bibliothekskonto '${accountId}' ist nicht konfiguriert.`,
      );
    }
    return entry.adapter.renewBatch(copyIds);
  }
}
