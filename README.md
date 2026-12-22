# library-mcp

Local MCP (Model Context Protocol) server that reads your public library
account and exposes loans and due dates as MCP tools.

Currently supports the **Stadtbibliothek Sindelfingen** (OCLC "OPEN" web
OPAC). The adapter interface makes it easy to add further libraries.

## Tools

| Tool             | Description                                                    |
| ---------------- | -------------------------------------------------------------- |
| `list_loans`     | Lists all currently borrowed items with printed barcode, internal copy id, due dates and renewal status. |
| `get_due_items`  | Lists items overdue or due within `within_days` (default 7), including barcodes. |
| `renew_loan`     | Renews a single loan (`account`, `copy_id` from `list_loans`, `confirm: true`). |
| `renew_loans`    | Renews several loans in one native batch (`account`, `copy_ids`, `confirm: true`). |

Credentials are read from the environment (or a `.env` file); they are only
ever sent to the library server and are never included in tool output.

`barcode` is the number printed on the item; `copy_id` is the internal identifier
used for renewals. Barcodes are read from the catalogue's copy details and matched
by borrowed status and due date. Missing, unavailable or ambiguous details are
reported as `barcode: unbekannt`. Successfully resolved barcodes are cached for
the server session; the first query makes additional catalogue requests.

## Setup

Use Node.js 22.13+ (22.x) or Node.js 24 LTS with npm. Use the committed
lockfile to install the tested parser versions.

```sh
npm ci
npm run build
cp .env.example .env   # then fill in your Ausweisnummer and Kennwort
```

## Usage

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
   requests. The launcher installs locked dependencies with lifecycle scripts
   disabled and caches the build under `~/.cache/library-mcp`. It ignores the
   checkout's `.env`. A cold start may require reconnecting after the build.
4. Check that four tools appear. Try “Welche Medien sind diese Woche fällig?”
   Keep approval enabled for both renewal tools. Only approve after checking
   the account and titles. The server requires `confirm: true` for renewals.

### Register with an MCP client

Example for Claude Desktop / other stdio-based MCP clients (multi-account):

```json
{
  "mcpServers": {
    "library": {
      "command": "node",
      "args": ["/path/to/library-mcp/dist/server.js"],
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
      "args": ["/path/to/library-mcp/dist/server.js"],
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
| `LIBRARY_SINDELFINGEN_ACCOUNTS`     | JSON array of accounts, each with `id`, `user`, `password`. | – (required if not using legacy)         |
| `LIBRARY_SINDELFINGEN_BASE_URL`     | OPAC start page.                                | `https://bibliothek.komm.one/sindelfingen` |
| `LIBRARY_SINDELFINGEN_ACCOUNT_URL`  | "Mein Konto" page (auto-discovered normally).   | – (optional)                              |

Example `LIBRARY_SINDELFINGEN_ACCOUNTS`:
```json
[
  {"id": "alpha", "user": "11111", "password": "..."},
  {"id": "beta", "user": "22222", "password": "..."}
]
```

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

## Development

```sh
npm run dev        # run via tsx
npm test           # vitest
npm run test:plugin # stdio smoke test with synthetic credentials
npm run typecheck  # tsc --noEmit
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
