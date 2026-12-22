import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sdkRequire = createRequire(require.resolve("@modelcontextprotocol/sdk/server/mcp.js"));
const expressRequire = createRequire(sdkRequire.resolve("express"));
const proxyaddr = expressRequire("proxy-addr");

type Trust = string | string[];

function requestWithPeer(remoteAddress: string, xForwardedFor?: string) {
  return {
    socket: { remoteAddress },
    headers: xForwardedFor === undefined ? {} : { "x-forwarded-for": xForwardedFor },
  };
}

describe("proxy-addr trust resolution (CVE-2026-90711 / GHSA-jqcg-44mw-7w3h)", () => {
  const isTrusted = (trust: Trust, ip: string): boolean =>
    Boolean(proxyaddr.compile(trust)(ip));

  describe("compile(['::ffff:10.0.0.0/8']) (short mapped prefix)", () => {
    it.each([
      ["203.0.113.9", false],
      ["::ffff:203.0.113.9", false],
      ["2001:db8::1", false],
    ])("rejects %s", (ip, expected) => {
      expect(isTrusted("::ffff:10.0.0.0/8", ip)).toBe(expected);
    });
  });

  describe("compile(['::/1'])", () => {
    it.each([
      ["10.0.0.1", false],
      ["203.0.113.9", false],
      ["::ffff:10.0.0.1", false],
      ["::ffff:203.0.113.9", false],
      ["2001:db8::1", true],
      ["8000::1", false],
    ])("%s => %s", (ip, expected) => {
      expect(isTrusted("::/1", ip)).toBe(expected);
    });
  });

  describe("compile(['::ffff:10.0.0.0/8', '10.0.0.0/8'])", () => {
    const trust = ["::ffff:10.0.0.0/8", "10.0.0.0/8"];

    it.each([
      ["203.0.113.9", false],
      ["::ffff:203.0.113.9", false],
      ["2001:db8::1", false],
      ["10.0.0.1", true],
      ["::ffff:10.0.0.1", true],
    ])("%s => %s", (ip, expected) => {
      expect(isTrusted(trust, ip)).toBe(expected);
    });
  });

  describe("positive controls", () => {
    it.each([
      ["10.0.0.0/8", "10.0.0.1", true],
      ["10.0.0.0/8", "::ffff:10.0.0.1", true],
      ["10.0.0.0/8", "203.0.113.9", false],
      ["10.0.0.0/8", "::ffff:203.0.113.9", false],
      ["10.0.0.0/8", "2001:db8::1", false],
      ["::ffff:10.0.0.0/104", "10.0.0.1", true],
      ["::ffff:10.0.0.0/104", "::ffff:10.0.0.1", true],
      ["::ffff:10.0.0.0/104", "203.0.113.9", false],
      ["::ffff:10.0.0.0/104", "::ffff:203.0.113.9", false],
      ["::ffff:10.0.0.0/104", "2001:db8::1", false],
    ])("range %s: %s => %s", (trust, ip, expected) => {
      expect(isTrusted(trust, ip)).toBe(expected);
    });
  });

  describe("proxyaddr(request, trust)", () => {
    it.each([
      ["203.0.113.9"],
      ["::ffff:203.0.113.9"],
    ])("untrusted peer %s is returned as-is; forged x-forwarded-for is ignored", (peer) => {
      const req = requestWithPeer(peer, "198.51.100.123");
      expect(proxyaddr(req, ["::ffff:10.0.0.0/8"])).toBe(peer);
    });

    it("returns the forwarded client address from a legitimate trusted proxy", () => {
      const req = requestWithPeer("10.0.0.1", "198.51.100.123");
      expect(proxyaddr(req, "10.0.0.0/8")).toBe("198.51.100.123");
    });
  });
});
