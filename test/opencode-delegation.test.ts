import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// The wrapper deliberately runs directly in Node, without the app build or SDK.
import { MODEL, runDelegation } from "../tools/opencode-delegate.mjs";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

function git(repo: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
    cwd: repo, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@localhost", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@localhost" },
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

async function fixture(worker = "review") {
  const root = await mkdtemp(join(tmpdir(), "delegation-test-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo);
  await writeFile(join(repo, "source.txt"), "original\n");
  await writeFile(join(repo, ".env"), "PRIVATE_LIBRARY_CREDENTIAL=never-copy\n");
  await writeFile(join(repo, "opencode.json"), '{"mcp":{"private":{"enabled":true}}}');
  git(repo, "init", "--quiet", "--template=");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "baseline");
  // A real subprocess exercises cwd, config, event parsing, patch generation,
  // and error handling without spending tokens or depending on the provider.
  const bin = join(root, "fake-opencode.mjs");
  await writeFile(bin, `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
const emit = value => process.stdout.write(JSON.stringify({sessionID:'ses_test',...value})+'\\n');
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
if (config.model !== ${JSON.stringify(MODEL)} || Object.keys(config.mcp).length || process.env.LIBRARY_PASSWORD || process.env.GITHUB_TOKEN || !process.argv.includes('--pure') || process.argv.includes('--auto')) process.exit(9);
if (process.env.OPENCODE_DISABLE_PROJECT_CONFIG !== 'true' || config.permission.external_directory !== 'deny' || config.permission['*'] !== 'deny') process.exit(10);
if (!process.argv.at(-1).includes(process.cwd()+'/.delegation/files.json')) process.exit(12);
if (!readFileSync('.delegation/input.diff','utf8').includes('source.txt') && ${JSON.stringify(worker)} === 'diff') process.exit(11);
const kind = ${JSON.stringify(worker)};
if (kind === 'timeout') { setTimeout(() => {}, 60000); }
else {
  if (kind === 'implement' || kind === 'review-edit') writeFileSync('source.txt','fixed\\n');
  if (kind === 'implement') writeFileSync('new-test.txt','regression\\n');
  if (kind === 'private-edit') writeFileSync('.env','leak');
  if (kind === 'error') emit({type:'error',error:{message:'provider unavailable'}});
  const report = config.permission.edit === 'deny'
    ? {summary:'Reviewed fixture',findings:[],limitations:['Not executed']}
    : {summary:'Fixed fixture',tests:['Added new-test.txt; not executed'],limitations:['Not executed']};
  if (kind === 'multipart') {
    const text = JSON.stringify(report);
    emit({type:'text',part:{id:'first',text:text.slice(0,20)}});
    emit({type:'text',part:{id:'first',text:text.slice(0,20)}});
    emit({type:'text',part:{id:'second',text:text.slice(20)}});
  } else emit({type:'text',part:{text:kind === 'bad-report' ? 'done' : JSON.stringify(report)}});
  if (kind !== 'incomplete') emit({type:'step_finish',part:{reason:'stop',cost:0,tokens:{input:12,output:5,reasoning:7,cache:{read:20,write:0}}}});
  if (kind === 'incomplete-after-stop') emit({type:'step_start'});
}
`);
  await chmod(bin, 0o755);
  return { repo, env: { ...process.env, OPENCODE_BIN: bin, LIBRARY_PASSWORD: "never-forward", GITHUB_TOKEN: "never-forward" } };
}

describe("OpenCode delegation boundary", () => {
  it("reviews the current staged + unstaged checkout, excluding private files even from diffs", async () => {
    const { repo, env } = await fixture("diff");
    git(repo, "config", "status.showUntrackedFiles", "all");
    await writeFile(join(repo, "source.txt"), "staged\n");
    git(repo, "add", "source.txt");
    await writeFile(join(repo, "source.txt"), "working\n");
    await writeFile(join(repo, ".env"), "NEW_SECRET=must-not-leak");
    const status = git(repo, "status", "--porcelain", "--untracked-files=no");
    const result = await runDelegation({ repo, env, mode: "review", task: "Review current changes" });
    expect(result.status).toBe("completed");
    expect(result.sessionId).toBe("ses_test");
    expect(result.usage).toMatchObject({ input: 12, output: 5, reasoning: 7, cacheRead: 20, cost: 0 });
    const diff = await readFile(join(result.workspace, ".delegation/input.diff"), "utf8");
    expect(diff).toContain("+working");
    expect(diff).not.toContain("SECRET");
    expect(diff).not.toContain("opencode.json");
    await expect(readFile(join(result.workspace, ".env"))).rejects.toThrow();
    expect(await readFile(join(result.runDir, "changes.patch"), "utf8")).toBe("");
    expect(git(repo, "status", "--porcelain", "--untracked-files=no")).toBe(status);
  });

  it("preserves multiple completed text parts and deduplicates updates to a part", async () => {
    const { repo, env } = await fixture("multipart");
    const result = await runDelegation({ repo, env, mode: "review", task: "Review" });
    expect(result.status).toBe("completed");
    expect(result.report.summary).toBe("Reviewed fixture");
  });

  it("returns an applicable implementation patch including new files without changing source", async () => {
    const { repo, env } = await fixture("implement");
    const result = await runDelegation({ repo, env, mode: "implement", task: "Fix with regression tests" });
    expect(result.status).toBe("completed");
    expect(result.changedFiles).toEqual(["new-test.txt", "source.txt"]);
    expect(await readFile(join(repo, "source.txt"), "utf8")).toBe("original\n");
    git(repo, "apply", "--check", join(result.runDir, "changes.patch"));
    git(repo, "apply", join(result.runDir, "changes.patch"));
    expect(await readFile(join(repo, "new-test.txt"), "utf8")).toBe("regression\n");
    expect(await readFile(join(repo, "source.txt"), "utf8")).toBe("fixed\n");
  });

  it.each([false, true])("includes only selected untracked files and preserves deletions (staged: %s)", async staged => {
    const { repo, env } = await fixture();
    await writeFile(join(repo, "requested.txt"), "requested");
    await writeFile(join(repo, "unrequested.txt"), "private by default");
    await rm(join(repo, "source.txt"));
    if (staged) {
      git(repo, "add", "--update");
      await writeFile(join(repo, "source.txt"), "untracked recreation: do not copy");
    }
    const result = await runDelegation({ repo, env, mode: "review", task: "Review", include: ["requested.txt"], dryRun: true });
    expect(result.status).toBe("prepared");
    expect(await readFile(join(result.workspace, "requested.txt"), "utf8")).toBe("requested");
    await expect(readFile(join(result.workspace, "unrequested.txt"))).rejects.toThrow();
    await expect(readFile(join(result.workspace, "source.txt"))).rejects.toThrow();
    const diff = await readFile(join(result.workspace, ".delegation/input.diff"), "utf8");
    expect(diff).toContain("deleted file mode");
    expect(diff).not.toContain("untracked recreation");
  });

  it.each(["../outside", ".env", ".codex/config.toml", "keys/private.pem", "opencode.json", ".aws/credentials", ".npmrc", ".ssh/id_ed25519"])("rejects private/traversing include %s", async include => {
    const { repo, env } = await fixture();
    await expect(runDelegation({ repo, env, mode: "review", task: "Review", include: [include] })).rejects.toThrow();
  });

  it("rejects copying files reached through symlinked directories", async () => {
    const { repo, env } = await fixture();
    const outside = join(repo, "..", "outside");
    await mkdir(outside);
    await writeFile(join(outside, "secret.txt"), "private");
    await symlink(outside, join(repo, "linked"));
    const result = await runDelegation({ repo, env, mode: "review", task: "Review", include: ["linked/secret.txt"] });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("Symlinks");
  });

  it.each(["error", "incomplete", "incomplete-after-stop", "bad-report", "review-edit", "private-edit"])("fails closed for %s and saves diagnostics", async worker => {
    const { repo, env } = await fixture(worker);
    const result = await runDelegation({ repo, env, mode: "review", task: "Review" });
    expect(result.status).toBe("failed");
    expect(JSON.parse(await readFile(join(result.runDir, "result.json"), "utf8")).status).toBe("failed");
    expect(await readFile(join(repo, "source.txt"), "utf8")).toBe("original\n");
  });

  it("stops a hung worker and reports timeout rather than success", async () => {
    const { repo, env } = await fixture("timeout");
    const result = await runDelegation({ repo, env, mode: "review", task: "Review", timeout: 0.2 });
    expect(result.status).toBe("failed");
    expect(result.timedOut).toBe(true);
    expect(result.error).toContain("timed out");
  });
});
