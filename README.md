# Library Loans (`library-mcp`)

A Cursor / Agent Plugin with a local MCP (Model Context Protocol) server that
reads your public library account and exposes loans and due dates as MCP tools.

Currently supports the **Stadtbibliothek Sindelfingen** (OCLC "OPEN" web
OPAC). The adapter interface makes it easy to add further libraries.

Repository: https://github.com/albertklein/library-plugin

Requires [Node.js](https://nodejs.org/) 22.13+ (22.x) or Node.js 24 LTS with npm.
Use the committed lockfile to install the tested parser versions.

## Tools

| Tool             | Description                                                    |
| ---------------- | -------------------------------------------------------------- |
| `list_loans`     | Lists all currently borrowed items with printed barcode, internal copy id, due dates and renewal status. |
| `get_due_items`  | Lists items overdue or due within `within_days` (default 7), including barcodes. |
| `renew_loan`     | Renews a single loan (`account`, `copy_id` from `list_loans`, `confirm: true`). |
| `renew_loans`    | Renews several loans in one native batch (`account`, `copy_ids`, `confirm: true`). |

`barcode` is the number printed on the item; `copy_id` is the internal identifier
used for renewals. Barcodes are read from the catalogue's copy details and matched
by borrowed status and due date. Missing, unavailable or ambiguous details are
reported as `barcode: unbekannt`. Successfully resolved barcodes are cached for
the server session; the first query makes additional catalogue requests.

## Install

### Cursor plugin

Clone this repository (or use it as a plugin repo in Cursor):

```sh
git clone https://github.com/albertklein/library-plugin.git
```

For a local Cursor install, copy or symlink the folder to
`~/.cursor/plugins/local/library-mcp`, then restart Cursor. Set
`LIBRARY_SINDELFINGEN_ACCOUNTS` under **Plugins → Configure** (or at install
time). Never put those values in the repo or in chat.

You can also point Cursor at this GitHub repository from a team marketplace
(Teams or Enterprise): [Dashboard → Plugins & MCPs](https://cursor.com/dashboard/plugins).

The [Cursor/Grok manifest](.cursor-plugin/plugin.json) selects
[`.cursor-plugin/mcp.json`](.cursor-plugin/mcp.json) via `mcpServers`.
It uses `${CURSOR_PLUGIN_ROOT}` and the account variable from the plugin
settings. See the [Plugins reference](https://docs.grok.com/build/agents-window/reference/plugins).

### Agent Plugins 1.0

Clients implementing the [Agent Plugins specification](https://agent-plugins.org/specification)
read `plugin.json` and `mcp.json` at the repository root. They start the
server in the plugin directory by default. Configure your client to pass
`LIBRARY_SINDELFINGEN_ACCOUNTS` directly to the server process through its
private environment settings. The standard leaves arbitrary placeholders
literal. If your client cannot inject secrets, use the manual stdio setup below.

The plugin checkout has no `dist/` or `node_modules/`. `tools/start-plugin.mjs`
installs locked dependencies with lifecycle scripts disabled and caches the
build under `~/.cache/library-mcp`. It ignores the checkout's `.env`. A cold
start may need network access to npm and a reconnect after the build.

### Local MCP server

```sh
npm ci
npm run build
cp .env.example .env   # then fill in LIBRARY_SINDELFINGEN_ACCOUNTS
```

Run the server on stdio (the way MCP clients launch it):

```sh
npm start
```

### Grok Bot and Grok Build

The plugin uses [Grok's stdio transport](https://docs.grok.com/grok-bot/mcp).
**Grok Bot runs the command on its cloud computer.** Your library credentials
are available to that process and loan details are returned to the bot.
The connector can be available to other bots on your account. Use a local
MCP client if these data must stay on your machine.

1. Install the repository as a plugin in a client that supports
   [Cursor plugin manifests](https://cursor.com/docs/reference/plugins).
   For a manual stdio connector, place the checkout on the bot computer,
   set the command to `node` and pass the absolute path to
   `tools/start-plugin.mjs` as its only argument.
2. In the connector settings, set `LIBRARY_SINDELFINGEN_ACCOUNTS` to the JSON
   array shown below. Keep credentials out of chat and source control.
3. Allow access to npm for the first build and to the library for account
   requests.
4. Check that four tools appear. Try “Welche Medien sind diese Woche fällig?”
   Keep approval enabled for both renewal tools. Only approve after checking
   the account and titles. The server requires `confirm: true` for renewals.

### Register with an MCP client

If you install this as a Cursor plugin, the repo already ships this `.cursor-plugin/mcp.json`
(use it as-is):

```json
{
  "mcpServers": {
    "library": {
      "type": "stdio",
      "command": "node",
      "args": ["tools/start-plugin.mjs"],
      "cwd": "${CURSOR_PLUGIN_ROOT}",
      "env": {
        "LIBRARY_SINDELFINGEN_ACCOUNTS": "${LIBRARY_SINDELFINGEN_ACCOUNTS}"
      }
    }
  }
}
```

For a manual user-level MCP config that is not loaded as a plugin, replace
`${CURSOR_PLUGIN_ROOT}` with the absolute path to your local clone, and set
`LIBRARY_SINDELFINGEN_ACCOUNTS` in that server's `env`. Do not commit real
credentials.

Example for Claude Desktop / other stdio-based MCP clients (multi-account):

```json
{
  "mcpServers": {
    "library": {
      "command": "node",
      "args": ["/path/to/library-plugin/dist/server.js"],
      "env": {
        "LIBRARY_SINDELFINGEN_ACCOUNTS": "[{\"id\":\"alpha\",\"user\":\"11111\",\"password\":\"...\"},{\"id\":\"beta\",\"user\":\"22222\",\"password\":\"...\"}]"
      }
    }
  }
}
```

Legacy single-account (still works):

```json
{
  "mcpServers": {
    "library": {
      "command": "node",
      "args": ["/path/to/library-plugin/dist/server.js"],
      "env": {
        "LIBRARY_SINDELFINGEN_USER": "your-ausweisnummer",
        "LIBRARY_SINDELFINGEN_PASSWORD": "your-kennwort"
      }
    }
  }
}
```

## Configuration

### Multi-account (recommended)

| Variable                            | Description                                     | Default                                  |
| ----------------------------------- | ----------------------------------------------- | ----------------------------------------- |
| `LIBRARY_SINDELFINGEN_ACCOUNTS`     | JSON array of accounts, each with `id`, `user`, `password`. | – (required for the plugin)              |
| `LIBRARY_SINDELFINGEN_BASE_URL`     | OPAC start page.                                | `https://bibliothek.komm.one/sindelfingen` |
| `LIBRARY_SINDELFINGEN_ACCOUNT_URL`  | "Mein Konto" page (auto-discovered normally).   | – (optional)                              |

Example `LIBRARY_SINDELFINGEN_ACCOUNTS`:

```json
[
  {"id": "alpha", "user": "11111", "password": "..."},
  {"id": "beta", "user": "22222", "password": "..."}
]
```

`id` is a short local label used by the tools (`account`). `user` is the
library card number (Ausweisnummer). `password` is the library Kennwort.

### Legacy single-account (still supported)

| Variable                            | Description                                     | Default                                  |
| ----------------------------------- | ----------------------------------------------- | ----------------------------------------- |
| `LIBRARY_SINDELFINGEN_USER`         | Library card number (Ausweisnummer).            | – (required if no `ACCOUNTS`)             |
| `LIBRARY_SINDELFINGEN_PASSWORD`     | Password (Kennwort).                            | – (required if no `ACCOUNTS`)             |
| `LIBRARY_SINDELFINGEN_BASE_URL`     | OPAC start page.                                | `https://bibliothek.komm.one/sindelfingen` |
| `LIBRARY_SINDELFINGEN_ACCOUNT_URL`  | "Mein Konto" page (auto-discovered normally).   | – (optional)                              |

Use only a trusted HTTPS library base URL. Account URLs, form submissions
and redirects must use the same host and port as the base URL. The client
rejects cookies for other domains (including parent domains) and sends
accepted cookies only to the issuing host and matching paths.

If both configuration styles are set, `LIBRARY_SINDELFINGEN_ACCOUNTS` takes precedence over the single-account credentials.

The Cursor plugin launcher reads `LIBRARY_SINDELFINGEN_ACCOUNTS` from the
connector settings and does not load a checkout `.env`.

## Privacy and data handling

- Account requests go only to the configured library host. The default is
  `https://bibliothek.komm.one/sindelfingen`. Redirects and form posts stay
  on that host.
- Library card numbers and passwords stay in local environment files or in
  the plugin / connector settings. They are sent to the library to log in
  and are never included in tool output.
- Loan titles, due dates, barcodes and copy ids are returned to the MCP
  client that started the server. On a cloud bot, that process and those
  results leave your machine.
- Renewals change due dates at the library. Both renewal tools refuse to
  run unless the caller passes `confirm: true`. Keep client approval enabled
  and confirm the account and titles before approving.
- The first plugin start may contact the npm registry to install locked
  dependencies. That install does not receive library credentials.

## Layout

```
.cursor-plugin/plugin.json       Cursor Plugin manifest (name, variables schema)
.cursor-plugin/mcp.json          Cursor and Grok Build stdio settings
.cursor-plugin/marketplace.json  Team marketplace catalog (plugin at repo root)
plugin.json                      Agent Plugins manifest (version must match package.json)
mcp.json                         stdio MCP server: node tools/start-plugin.mjs
tools/start-plugin.mjs           Plugin launcher (cached install + build)
src/                             MCP server source
```

## Development

Cheerio's selectors still import `isTag` from `domutils`. The local
`compat/domutils` package re-exports it from `domhandler` and delegates the
remaining API to the patched `domutils` package (npm alias `domutils-v4`).
Keep both files in the plugin cache inputs until the selectors support v4 directly.

```sh
npm run dev         # run via tsx
npm test            # Vitest, including offline JSON Schema validation
npm run test:plugin # validate manifests and start both stdio configurations with test credentials
npm run typecheck   # tsc --noEmit
npm run build       # compile to dist/
```

Delegate a focused review or implementation to NVIDIA Nemotron 3.5 Super VL
through OpenCode:

```sh
npm run delegate:review -- --task "Review current changes"
npm run delegate:implement -- --task "Fix ... and add regression tests"
```

The worker uses an isolated snapshot and returns a report and patch. See
[OpenCode delegation](docs/opencode-delegation.md) for setup, permissions,
untracked files and how to test and apply the result.

## How it works

1. `login()` discovers the "Mein Konto" page from the OPAC start page, GETs it
   to obtain the session cookie, parses the login form to learn its exact field
   names, then POSTs the credentials. ASP.NET hidden fields (`__VIEWSTATE`,
   `__EVENTVALIDATION`) are preserved.
2. A successful session is cached; failures (wrong credentials, unreachable
   catalog backend) are reported as tool errors without ever exposing
   credentials or cookies.
3. `listLoans()` fetches the account page and normalizes the loans table into a
   library-independent `Loan` shape (title, author, due date, renewable).

## License

MIT, copyright Albert Klein. See [LICENSE](LICENSE).
