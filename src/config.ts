import "dotenv/config";
import { z } from "zod";

/**
 * A single library account. `id` identifies the account in the MCP tools'
 * `account` argument and in the output, so it must be unique per library.
 */
export interface AccountConfig {
  id: string;
  /** Library card number (Ausweisnummer). */
  user: string;
  /** Password (Kennwort). */
  password: string;
}

export interface AppConfig {
  /** Start page of the web OPAC. */
  sindelfingenBaseUrl: string;
  /**
   * URL of the "Mein Konto" account page. When empty, it is discovered from
   * a login link on the start page.
   */
  sindelfingenAccountUrl: string | undefined;
  /** All configured library accounts (at least one is required to use the tools). */
  accounts: AccountConfig[];
}

const DEFAULT_SINDELFINGEN_BASE_URL = "https://bibliothek.komm.one/sindelfingen";

const accountSchema = z.object({
  id: z.string().min(1, "account id must not be empty"),
  user: z.string().min(1, "account user must not be empty"),
  password: z.string(),
});

const accountsSchema = z
  .array(accountSchema)
  .min(1, "at least one account is required")
  .superRefine((accounts, ctx) => {
    const seen = new Set<string>();
    for (const account of accounts) {
      if (seen.has(account.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `account id '${account.id}' is configured more than once`,
        });
      }
      seen.add(account.id);
    }
  });

/**
 * Parses the `LIBRARY_SINDELFINGEN_ACCOUNTS` JSON list. Falls back to the
 * legacy single-account variables (`LIBRARY_SINDELFINGEN_USER` /
 * `LIBRARY_SINDELFINGEN_PASSWORD`) which become the `default` account.
 *
 * Throws when `LIBRARY_SINDELFINGEN_ACCOUNTS` is set but not a valid list of
 * accounts, so that a broken configuration fails fast at startup.
 */
function parseAccounts(env: NodeJS.ProcessEnv): AccountConfig[] {
  const raw = env.LIBRARY_SINDELFINGEN_ACCOUNTS?.trim();
  if (raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(
        "LIBRARY_SINDELFINGEN_ACCOUNTS is not valid JSON. Expected a JSON array " +
          'like [{"id":"alpha","user":"...","password":"..."}].',
      );
    }
    const result = accountsSchema.safeParse(parsed);
    if (!result.success) {
      const issues = result.error.issues.map((i) => i.message).join("; ");
      throw new Error(`LIBRARY_SINDELFINGEN_ACCOUNTS is invalid: ${issues}`);
    }
    return result.data;
  }

  const user = env.LIBRARY_SINDELFINGEN_USER?.trim() ?? "";
  const password = env.LIBRARY_SINDELFINGEN_PASSWORD ?? "";
  if (!user && !password) return [];
  return [{ id: "default", user, password }];
}

/**
 * Returns `fallback` when the environment value is empty or whitespace, so
 * that an empty optional variable in `.env` does not shadow the default.
 */
function optionalValue(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  return (trimmed || fallback).replace(/\/+$/, "");
}

/**
 * Loads the application configuration from environment variables.
 *
 * `dotenv/config` (imported at the top) already loads `.env` from the working
 * directory into `process.env`. This function only picks the values we need,
 * so it is easy to test with a custom `env` object.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const baseUrl = optionalValue(env.LIBRARY_SINDELFINGEN_BASE_URL, DEFAULT_SINDELFINGEN_BASE_URL);

  return {
    sindelfingenBaseUrl: baseUrl,
    sindelfingenAccountUrl: env.LIBRARY_SINDELFINGEN_ACCOUNT_URL?.trim() || undefined,
    accounts: parseAccounts(env),
  };
}
