// A GitHub plugin checkout has no dist/ or node_modules/. Build a private,
// content-addressed copy without modifying the checkout or reading its .env.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const accounts = process.env.LIBRARY_SINDELFINGEN_ACCOUNTS;
if (!accounts?.trim() || accounts.startsWith("$")) {
  throw new Error("Set LIBRARY_SINDELFINGEN_ACCOUNTS in the plugin settings.");
}
const root = import.meta.dirname;
const project = dirname(root);
const files = ["package.json", "package-lock.json", "tsconfig.json",
  "compat/domutils/package.json", "compat/domutils/index.js",
  ...readdirSync(join(project, "src"), { recursive: true })
    .filter(name => name.endsWith(".ts")).sort().map(name => join("src", name))];
const hash = createHash("sha256").update(process.version + process.platform + process.arch);
for (const file of files) hash.update(file).update(readFileSync(join(project, file)));
const cache = join(homedir(), ".cache", "library-mcp");
const target = join(cache, hash.digest("hex"));
const entry = join(target, "dist", "server.js");

if (!existsSync(entry)) {
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const cwd = mkdtempSync(join(cache, "build-"));
  try {
    for (const file of files) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      copyFileSync(join(project, file), join(cwd, file));
    }
    // Keep credentials out of build subprocesses and stdout free for JSON-RPC.
    const options = { cwd, env: { PATH: process.env.PATH, HOME: homedir() }, stdio: ["ignore", 2, 2] };
    execFileSync("npm", ["ci", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund"], options);
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json"], options);
    try {
      renameSync(cwd, target);
    } catch (error) {
      if (!existsSync(entry)) throw error; // A concurrent startup may have finished first.
    }
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}
process.chdir(target);
await import(pathToFileURL(entry).href);
