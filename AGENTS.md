# OpenCode delegation

When the user requests delegation to OpenCode/Super VL, use this repository's
wrapper instead of building an ad-hoc CLI invocation:

- Review: `npm run delegate:review -- --task "..."`
- Implementation: `npm run delegate:implement -- --task "..."`

See `docs/opencode-delegation.md` for selection, artifacts, permissions and
integration. Include relevant untracked files explicitly with repeated
`--include PATH`. Keep tasks focused and use the returned compact report rather
than streaming raw tool/reasoning logs into the parent context.

The worker edits only its snapshot and cannot execute tests. Inspect its patch
and test changes, run appropriate checks, then apply an accepted patch with
`git apply --check` followed by `git apply`. Never claim the model executed tests.
Do not use partial patches from failed runs without diagnosing the failure.
