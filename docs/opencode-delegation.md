# Delegating to OpenCode

This repository can delegate focused reviews and implementation tasks to
`openrouter/nvidia/nemotron-3.5-super-vl:free`. This is an external CLI worker;
Codex remains responsible for inspecting the result, testing it and integrating
the patch.

## Requirements

Use Node.js 22+, Git, and an OpenCode OpenRouter login (`opencode auth login`),
or an `OPENROUTER_API_KEY` environment variable. The wrapper uses `opencode` on
`PATH`, or falls back to `npx --yes opencode-ai@1.19.4`. To select an existing
installation without installing anything:

```sh
export OPENCODE_BIN=/absolute/path/to/opencode
```

The integration was tested with OpenCode 1.19.4. The fallback is pinned to that
version; other installations must support `run --pure --format json --agent`.
First-time `npx` use needs npm registry access. Model runs need OpenRouter access.

## Review

From the repository root:

```sh
npm run delegate:review -- --task "Review current changes for correctness and regression coverage"
npm run delegate:review -- --base origin/main --task "Review this branch"
```

The snapshot contains the current contents of tracked files, including staged
and unstaged changes. `.delegation/input.diff` compares that checkout with
`HEAD` (or `--base`). With an empty diff, name the files or behavior to review in
the task. Untracked files are excluded unless explicitly selected:

```sh
npm run delegate:review -- --include tools/new-tool.mjs --task "Review tools/new-tool.mjs"
```

`--include` selects one file at a time and is repeatable. Files are still checked
against private-path exclusions. Deletions of tracked files are preserved.
Symlinks, including files beneath symlinked directories, are rejected.

## Implementation

```sh
npm run delegate:implement -- --task "Fix the described bug and add regression tests: ..."
# Long tasks can come from a UTF-8 file:
npm run delegate:implement -- --task-file /tmp/implementation-task.txt --timeout 900
```

Both modes use a standalone Git snapshot in `.opencode-runs/`, with an independent
baseline. They never modify the original checkout or its index. Implementation
has file editing tools; review is read-only. Both have read/glob/grep/list tools,
with shell, MCP, web tools, subagents, skills, LSP and formatters disabled. The
worker cannot install dependencies or execute tests; the report must describe
tests as unexecuted. Codex/the caller reviews the patch and executes the checks.

The snapshot excludes `.env*`, private keys, `auth.json`, `credentials.json`,
OpenCode configuration, `.codex`, `.agents`, `.claude`, `.opencode`, generated
output and dependencies. SSH/cloud credential directories, `.npmrc`, `.netrc`
and common SSH key names are excluded too, including from the input diff.
This is a path filter, not a secret scanner: do not commit credentials in source
files or put sensitive information in the task text. Selected code and tasks
are sent to OpenRouter/NVIDIA. OpenCode tool permissions are not an OS sandbox.

Each worker uses isolated configuration and home directories, `--pure`, and a
small environment allowlist. OpenCode's existing data directory remains shared
for provider authentication and session storage. The source repo's MCP setup is
not loaded, and unrelated library/cloud/GitHub/email environment credentials are
not forwarded. Administrator-managed OpenCode policy may override configuration.
Package/model caches are also shared to avoid repeated downloads. Isolation is
enforced by tool permissions and the snapshot; these shared directories are not
a security sandbox.

## Results and integration

Stdout is a compact JSON result; verbose events stay in the ignored run folder:

| Artifact | Purpose |
| --- | --- |
| `result.json` | Completion/failure, model, session ID, timing, usage, tool errors, changed files and report |
| `report.json` | Validated model report: summary, findings or proposed tests, and limitations |
| `changes.patch` | Binary-capable patch against the exact starting snapshot, including new files |
| `workspace/` | Complete isolated implementation for inspection/testing |
| `events.jsonl`, `stderr.log`, `answer.txt` | Detailed diagnostics, including failed runs |
| `config.json`, `prompt.txt` | Effective requested configuration and task |

Review findings carry priority (0–3), relative file path, line, title and body.
An empty findings array means no actionable issues were reported, not proof of
correctness. Test statements in implementation reports are model claims, not
verified test results. Usage fields are sums reported by OpenCode's step-finish
events: input, output, reasoning, cache reads/writes and recorded cost. They do
not include Codex usage or guarantee the provider's final bill.

Exit code 0 means a completed, structurally valid report (or a prepared dry run).
Exit code 1 means failure. Provider error events fail even when OpenCode exits
zero. Missing completion, invalid reports, unexpected review edits and private
path changes fail closed. Partial patches from failed runs are diagnostic only.
There are no automatic retries or automatic patch application.

Inspect `report.json` and `changes.patch`. To check/test an implementation, use
the returned workspace path, review its manifests/scripts, then run:

```sh
cd /absolute/path/from/result/workspace
npm ci --ignore-scripts
npm test
npm run typecheck
npm run build
```

To integrate an inspected patch, return to the original repository and use its
absolute artifact path:

```sh
git apply --check /absolute/path/to/changes.patch
git apply /absolute/path/to/changes.patch
npm test
npm run typecheck
```

If the checkout changed during delegation, `git apply --check` may fail. Resolve
that difference explicitly; do not force the patch. Nothing commits or pushes.
Runs default to a 600-second limit (maximum 3600); SIGINT/SIGTERM and timeouts
terminate the worker process group on macOS/Linux. Windows falls back to stopping
the direct worker process; process-tree cleanup there is not verified. Each task starts a fresh OpenCode session;
the stored session ID is for diagnosis rather than implicit continuation.

The repository's Vitest configuration excludes `.opencode-runs/` so ordinary
`npm test` runs never discover copied tests or unreviewed worker tests there.

Use `--dry-run` to inspect the selected files, diff, prompt and configuration
without making a model request. Delete obsolete `.opencode-runs/<run>/` folders
to clean up; their contents may contain source code and model reasoning.

Official references: [OpenCode CLI](https://opencode.ai/docs/cli/),
[configuration](https://opencode.ai/docs/config/), and
[permissions](https://opencode.ai/docs/permissions/).
