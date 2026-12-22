import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("uses defaults when no variables are set", () => {
    const config = loadConfig({});
    expect(config.sindelfingenBaseUrl).toBe("https://bibliothek.komm.one/sindelfingen");
    expect(config.sindelfingenAccountUrl).toBeUndefined();
    expect(config.accounts).toEqual([]);
  });

  it("reads legacy credentials as the default account", () => {
    const config = loadConfig({
      LIBRARY_SINDELFINGEN_USER: "12345",
      LIBRARY_SINDELFINGEN_PASSWORD: "geheim",
    });
    expect(config.accounts).toEqual([{ id: "default", user: "12345", password: "geheim" }]);
  });

  it("parses multiple accounts from the JSON variable", () => {
    const config = loadConfig({
      LIBRARY_SINDELFINGEN_ACCOUNTS: JSON.stringify([
        { id: "alpha", user: "11111", password: "a" },
        { id: "beta", user: "22222", password: "b" },
      ]),
    });
    expect(config.accounts).toEqual([
      { id: "alpha", user: "11111", password: "a" },
      { id: "beta", user: "22222", password: "b" },
    ]);
  });

  it("prefers the JSON accounts over the legacy variables", () => {
    const config = loadConfig({
      LIBRARY_SINDELFINGEN_USER: "legacy",
      LIBRARY_SINDELFINGEN_PASSWORD: "x",
      LIBRARY_SINDELFINGEN_ACCOUNTS: JSON.stringify([{ id: "alpha", user: "11111", password: "a" }]),
    });
    expect(config.accounts).toHaveLength(1);
    expect(config.accounts[0]).toEqual({ id: "alpha", user: "11111", password: "a" });
  });

  it("treats empty optional URLs as unset", () => {
    const config = loadConfig({
      LIBRARY_SINDELFINGEN_BASE_URL: "",
      LIBRARY_SINDELFINGEN_ACCOUNT_URL: "   ",
    });
    expect(config.sindelfingenBaseUrl).toBe("https://bibliothek.komm.one/sindelfingen");
    expect(config.sindelfingenAccountUrl).toBeUndefined();
  });

  it("honours a custom base and account URL", () => {
    const config = loadConfig({
      LIBRARY_SINDELFINGEN_BASE_URL: "https://opac.example.org/bib/",
      LIBRARY_SINDELFINGEN_ACCOUNT_URL: "https://opac.example.org/bib/Mein-Konto",
    });
    expect(config.sindelfingenBaseUrl).toBe("https://opac.example.org/bib");
    expect(config.sindelfingenAccountUrl).toBe("https://opac.example.org/bib/Mein-Konto");
  });

  it("throws on malformed JSON", () => {
    expect(() => loadConfig({ LIBRARY_SINDELFINGEN_ACCOUNTS: "not json" })).toThrowError(
      /not valid JSON/,
    );
  });

  it("throws when the JSON list is empty", () => {
    expect(() => loadConfig({ LIBRARY_SINDELFINGEN_ACCOUNTS: "[]" })).toThrowError(
      /at least one account/,
    );
  });

  it("throws on duplicate account ids", () => {
    expect(() =>
      loadConfig({
        LIBRARY_SINDELFINGEN_ACCOUNTS: JSON.stringify([
          { id: "a", user: "1", password: "x" },
          { id: "a", user: "2", password: "y" },
        ]),
      }),
    ).toThrowError(/more than once/);
  });
});
