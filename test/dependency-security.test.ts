import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Reads the real project lockfile without side effects, covering every
// hoisted and nested node_modules copy of tinypool.
const lockfile = JSON.parse(
  readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"),
) as { packages?: Record<string, { version?: string; name?: string; link?: boolean; resolved?: string }> };

const packages = lockfile.packages ?? {};

const tinypoolEntries = Object.entries(packages).filter(
  ([key]) =>
    key === "node_modules/tinypool" || key.endsWith("/node_modules/tinypool"),
);

// Strict stable semver: major.minor.patch, nothing else. Missing, malformed,
// and prerelease versions are treated as unsafe (fail closed).
// Advisory coverage:
//   GHSA-5gmw-xhrv-c9v3 (tinypool <=2.1.0, fixed 2.1.1):
//     https://github.com/advisories/GHSA-5gmw-xhrv-c9v3
//   GHSA-85c8-ppgw-ccpr (tinypool <2.1.2, fixed 2.1.2):
//     https://github.com/advisories/GHSA-85c8-ppgw-ccpr
const STABLE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

function versionComponents(version: string): [number, number, number] | null {
  const match = STABLE_VERSION.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isBelowOrUnsafe(version: string | undefined): boolean {
  const components = version === undefined ? null : versionComponents(version);
  if (components === null) return true; // missing, malformed, or prerelease
  const [major, minor, patch] = components;
  if (major !== 2) return major < 2;
  if (minor !== 1) return minor < 1;
  return patch < 2;
}

describe("locked tinypool dependency", () => {
  it("allows tinypool to be absent or only >=2.1.2; rejects 1.x/2.1.0/2.1.1 and malformed/prerelease copies in any layer", () => {
    const vulnerable: string[] = [];
    for (const [lockedPath, pkg] of tinypoolEntries) {
      const version = pkg.version;
      if (isBelowOrUnsafe(version)) {
        vulnerable.push(`${lockedPath}@${version ?? "missing"}`);
      }
    }

    expect(vulnerable, `vulnerable tinypool copies locked: ${vulnerable.join(", ")}`).toEqual([]);
  });
});

it("requires domutils >=4.1.0, including npm aliases and nested copies", () => {
  const copies = Object.entries(packages).filter(([path, pkg]) => {
    if (pkg.link && pkg.resolved === "compat/domutils") return false;
    return pkg.name === "domutils" || /(^|\/)node_modules\/domutils$/.test(path);
  });
  expect(copies.length).toBeGreaterThan(0);
  for (const [path, pkg] of copies) {
    const [major, minor] = versionComponents(pkg.version ?? "") ?? [0, 0];
    expect(major > 4 || (major === 4 && minor >= 1), `${path}@${pkg.version}`).toBe(true);
  }
});
