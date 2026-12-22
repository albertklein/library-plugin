/**
 * Error codes raised by library adapters and mapped to MCP errors by the
 * server. Messages passed to users must never contain credentials, passwords
 * or session tokens.
 */
export enum LibraryErrorCode {
  /** Required credentials are missing from the configuration / environment. */
  MISSING_CREDENTIALS = "MISSING_CREDENTIALS",
  /** Login against the library account was rejected. */
  AUTHENTICATION_FAILED = "AUTHENTICATION_FAILED",
  /** The library website could not be reached. */
  SITE_UNAVAILABLE = "SITE_UNAVAILABLE",
  /** The response did not match the expected page structure. */
  UNEXPECTED_RESPONSE = "UNEXPECTED_RESPONSE",
  /** The library refuses to renew the requested item. */
  NOT_RENEWABLE = "NOT_RENEWABLE",
  /** The renewal request itself failed (transient, retryable). */
  RENEWAL_FAILED = "RENEWAL_FAILED",
}

export class LibraryError extends Error {
  readonly code: LibraryErrorCode;
  readonly cause?: unknown;

  constructor(code: LibraryErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "LibraryError";
    this.code = code;
    this.cause = cause;
  }
}
