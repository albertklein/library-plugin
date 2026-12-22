/**
 * Library-independent representation of a borrowed item.
 *
 * This is the only shape that is exposed through the MCP tools. Backend
 * specific values (cookies, session tokens, raw HTML) never appear here.
 */
export interface Loan {
  /** Stable identifier of the borrowed copy inside the library system. */
  id: string;
  /** Printed copy barcode, when the catalogue identifies it unambiguously. */
  barcode?: string | null;
  /** Title of the borrowed item. */
  title: string;
  /** Author or contributor, when known. */
  author: string | null;
  /**
   * Media type / format of the item (e.g. `Buch`, `CD - Kinder`, `DVD`,
   * `Nintendo Switch`), when known. Optional for backward compatibility.
   */
  mediaType?: string | null;
  /** Due date in `YYYY-MM-DD` format. */
  dueDate: string;
  /**
   * Whether the library currently allows the item to be renewed.
   * `null` means the library did not report the information.
   */
  renewable: boolean | null;
  /** Library-provided explanation of the current renewal state, when available. */
  renewalStatus: string | null;
  /** Human readable name of the library that provided the data. */
  library: string;
}

/** Outcome of renewing a single borrowed item. */
export interface RenewResult {
  /** Stable identifier of the renewed copy inside the library system. */
  id: string;
  /** Title of the renewed item. */
  title: string;
  /** Due date before the renewal in `YYYY-MM-DD` (empty when unknown). */
  oldDueDate: string;
  /** Due date after the renewal in `YYYY-MM-DD` (empty when unknown). */
  newDueDate: string;
  /** Human readable name of the library that provided the data. */
  library: string;
}

/** Outcome of renewing multiple borrowed items in one library transaction. */
export interface BatchRenewResult {
  /** One result for every copy included in the native batch renewal. */
  results: RenewResult[];
  /** Human readable name of the library that processed the batch. */
  library: string;
}

/**
 * Common interface for library adapters.
 *
 * Implementations keep all library-specific authentication and HTML/API
 * handling behind this interface so that additional libraries can be added
 * without changing the MCP tools.
 */
export interface LibraryAdapter {
  /**
   * Authenticates against the library account. Safe to call repeatedly; a
   * successful login is cached for the lifetime of the adapter.
   */
  login(): Promise<void>;

  /**
   * Returns the currently borrowed items, normalized into a library
   * independent representation. Requires a successful {@link login}.
   */
  listLoans(): Promise<Loan[]>;

  /**
   * Renews a single borrowed item identified by its {@link Loan.id}.
   *
   * Must refuse (throw) items that the library reports as not renewable.
   * Requires a successful {@link login}.
   */
  renew(copyId: string): Promise<RenewResult>;

  /**
   * Renews multiple borrowed items in one native library batch transaction.
   *
   * Must refuse the complete batch before submission when a requested item is
   * missing or reported as not renewable. Requires a successful {@link login}.
   */
  renewBatch(copyIds: string[]): Promise<BatchRenewResult>;

  /** Human readable name of the library, included in every {@link Loan}. */
  readonly libraryName: string;
}
