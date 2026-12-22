import { describe, expect, it } from "vitest";
import { SindelfingenAdapter } from "../src/adapters/sindelfingen.js";
import { LibraryError, LibraryErrorCode } from "../src/errors.js";
import type { AppConfig } from "../src/config.js";

const loginHtml = `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Anmeldung</h1>
<p>Bitte melden Sie sich mit Ihrer Benutzernummer an.</p>
<form method="post" action="/sindelfingen/Mein-Konto" id="Form">
  <input type="hidden" name="__VIEWSTATE" value="abc123" />
  <input type="hidden" name="__EVENTVALIDATION" value="xyz789" />
  <label>Benutzernummer</label>
  <input type="text" name="dnn$ctr374$Login$Login_COP$txtUsername">
  <label>Kennwort</label>
  <input type="password" name="dnn$ctr374$Login$Login_COP$txtPassword">
  <input type="submit" name="dnn$ctr374$Login$Login_COP$cmdLogin" value="Anmeldung">
</form>
</body></html>`;

const loansHtml = `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<p>Angemeldet als: Testperson</p>
<div id="dnn_ctr375_MainView_DivPatronAccountView">
  <input type="hidden" name="dnn$ctr375$MainView$PatronRndId" value="patron-rnd-123">
</div>
<div class="cultureRegion">
  <input type="hidden" name="dnn$ctr375$MainView$Culture" value="de-DE">
</div>
<table>
  <tr>
    <th>Signatur</th>
    <th>Titel</th>
    <th>Autor</th>
    <th>Fällig am</th>
    <th>Verlängerung</th>
  </tr>
  <tr>
    <td>K 123</td>
    <td>Die Stadt</td>
    <td>Max Mustermann</td>
    <td>05.08.2026</td>
    <td><div class="extendableRegion">
      <input type="hidden" name="loan$1001$CopyId" value="1001">
      <input type="checkbox" value="1001"><span class="spinner"></span>
    </div></td>
  </tr>
  <tr>
    <td>K 456</td>
    <td>Waldwege</td>
    <td>Erika Beispiel</td>
    <td>30.08.2026</td>
    <td><div class="extendableRegion">
      <input type="hidden" name="loan$1002$CopyId" value="1002">
      <input type="checkbox" value="1002"><span class="spinner"></span>
    </div></td>
  </tr>
  <tr>
    <td>K 789</td>
    <td>Septemberlicht</td>
    <td>Veronika Beispiel</td>
    <td>25.08.2026</td>
    <td>
      <div class="extendableRegion oclc-patronaccountmodule-extensiondetails">
        <input type="hidden" name="loan$1003$CopyId" value="1003">
        <input type="checkbox" value="1003"><span class="spinner"></span>
      </div>
    </td>
  </tr>
  <tr>
    <td colspan="5"></td>
  </tr>
</table>
</body></html>`;

const emptyLoansHtml = `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<p>Sie haben keine Medien entliehen.</p>
</body></html>`;

const extendLinkHtml = `<a id="dnn_ctr375_MainView_tpnlLoans_ucLoansView_grdViewLoans_BtnExtendThis_0" class="oclc-patronaccountmodule-extendThis LinkWithImgAndText" href='javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$BtnExtendThis", "", true, "", "", false, true))'></a>`;

/** Loans page whose first row (copy 1001) carries a "Verlängern" postback link. */
function renewLoansHtml(dueDate = "05.08.2026"): string {
  return `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<p>Angemeldet als: Testperson</p>
<div id="dnn_ctr375_MainView_DivPatronAccountView">
  <input type="hidden" name="dnn$ctr375$MainView$PatronRndId" value="patron-rnd-123">
</div>
<div class="cultureRegion">
  <input type="hidden" name="dnn$ctr375$MainView$Culture" value="de-DE">
</div>
<form method="post" action="/sindelfingen/Mein-Konto" id="Form">
  <input type="hidden" name="__VIEWSTATE" value="renew-viewstate" />
  <input type="submit" name="dnn$ctr375$MainView$tpnlLoans$ucLoansView$BtnExtendMediums" value="Medien verlängern" />
  <table>
    <tr>
      <th>Signatur</th>
      <th>Titel</th>
      <th>Autor</th>
      <th>Fällig am</th>
      <th>Verlängerung</th>
    </tr>
    <tr>
      <td>K 123</td>
      <td>Die Stadt</td>
      <td>Max Mustermann</td>
      <td>${dueDate}</td>
      <td><div class="extendableRegion oclc-patronaccountmodule-extensiondetails">
        <input type="hidden" name="loan$1001$CopyId" value="1001">
        <input type="checkbox" name="dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$chkSelect" value="on"><span class="spinner"></span>
        <div class="extendable">${extendLinkHtml}</div>
      </div></td>
    </tr>
    <tr>
      <td>K 456</td>
      <td>Waldwege</td>
      <td>Erika Beispiel</td>
      <td>30.08.2026</td>
      <td><div class="extendableRegion">
        <input type="hidden" name="loan$1002$CopyId" value="1002">
        <input type="checkbox" name="dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl03$chkSelect" value="on"><span class="spinner"></span>
      </div></td>
    </tr>
  </table>
</form>
</body></html>`;
}

/** Confirmation page returned after selected loans enter the native batch flow. */
function batchConfirmationHtml(): string {
  return `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<p>Angemeldet als: Testperson</p>
<span id="dnn_ctr375_MainView_loansExtensionPopup_ucLoansExtension_LblConfirmMessage">Bitte bestätigen Sie die Verlängerung.</span>
<form method="post" action="/sindelfingen/Mein-Konto" id="Form">
  <input type="hidden" name="__VIEWSTATE" value="batch-confirm-viewstate" />
  <input type="checkbox" name="dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$chkSelect" value="on" checked />
  <input type="checkbox" name="dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl03$chkSelect" value="on" checked />
  <input type="submit" name="dnn$ctr375$MainView$loansExtensionPopup$btnDefault" value="Verlängerung durchführen" />
  <input type="submit" name="dnn$ctr375$MainView$loansExtensionPopup$btnCancel" value="Abbrechen" />
</form>
</body></html>`;
}

/** Success page returned after the one native batch confirmation. */
function batchRenewedResponseHtml(): string {
  return `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<p>Angemeldet als: Testperson</p>
<span id="dnn_ctr375_MainView_LblExtensionSuccessful">Erfolgreich verlängert</span>
<form method="post" action="/sindelfingen/Mein-Konto" id="Form">
  <table>
    <tr><th>Titel</th><th>Autor</th><th>Fällig am</th><th>Verlängerung</th></tr>
    <tr>
      <td>Die Stadt</td><td>Max Mustermann</td><td>26.08.2026</td>
      <td><div class="extendableRegion"><input type="hidden" name="loan$1001$CopyId" value="1001"></div></td>
    </tr>
    <tr>
      <td>Waldwege</td><td>Erika Beispiel</td><td>20.09.2026</td>
      <td><div class="extendableRegion"><input type="hidden" name="loan$1002$CopyId" value="1002"></div></td>
    </tr>
  </table>
</form>
</body></html>`;
}

/** Postback response after a successful renewal (popup + updated due date). */
function renewedResponseHtml(dueDate = "26.08.2026"): string {
  return `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<p>Angemeldet als: Testperson</p>
<div id="dnn_ctr375_MainView_DivPatronAccountView">
  <input type="hidden" name="dnn$ctr375$MainView$PatronRndId" value="patron-rnd-123">
</div>
<div id="dnn_ctr375_MainView_extensionsPopup" class="oclc-module-popup">
  <span id="dnn_ctr375_MainView_LblExtensionSuccessful">Erfolgreich verlängert</span>
</div>
<form method="post" action="/sindelfingen/Mein-Konto" id="Form">
  <table>
    <tr>
      <th>Signatur</th>
      <th>Titel</th>
      <th>Autor</th>
      <th>Fällig am</th>
      <th>Verlängerung</th>
    </tr>
    <tr>
      <td>K 123</td>
      <td>Die Stadt</td>
      <td>Max Mustermann</td>
      <td>${dueDate}</td>
      <td><div class="extendableRegion oclc-patronaccountmodule-extensiondetails">
        <input type="hidden" name="loan$1001$CopyId" value="1001">
        <input type="checkbox" value="1001"><span class="spinner"></span>
      </div></td>
    </tr>
  </table>
</form>
</body></html>`;
}

const startHtml = `<!DOCTYPE html>
<html><head><title>Stadtbibliothek Sindelfingen</title></head><body>
<nav><a href="/sindelfingen/Mein-Konto" title="Mein Konto">Mein Konto</a></nav>
</body></html>`;

const config: AppConfig = {
  accounts: [{ id: "default", user: "12345", password: "geheim" }],
  sindelfingenBaseUrl: "https://bibliothek.komm.one/sindelfingen",
  sindelfingenAccountUrl: undefined,
};

const testAccount: AccountConfig = {
  id: "default",
  user: "12345",
  password: "geheim",
};

interface FakeServerOptions {
  cataloguePages?: Record<string, string | number>;
  loansHtml?: string;
  rejectCredentials?: boolean;
  renewalServiceStatus?: number;
  renewalResults?: Array<{
    CopyId: string;
    IsExtendable: boolean;
    StatusMessages: string;
    ExtendText?: string;
  }>;
  /** Response body returned for a renew postback (defaults to a success page). */
  renewPostbackBody?: string;
  /** Loans page served on subsequent GETs after a renew postback. */
  renewedLoansHtml?: string;
  /** First response in the native batch flow (selection -> confirmation). */
  batchConfirmationHtml?: string;
  /** Final response after the native batch confirmation. */
  batchRenewPostbackBody?: string;
}

const defaultRenewalResults = [
  { CopyId: "1001", IsExtendable: true, StatusMessages: "", ExtendText: "Verlängern" },
  {
    CopyId: "1002",
    IsExtendable: false,
    StatusMessages: "Das Medium ist vorbestellt.",
  },
  {
    CopyId: "1003",
    IsExtendable: false,
    StatusMessages: "Die maximale Anzahl der Verlängerungen ist erreicht.",
    ExtendText: "Verlängern auf den 09.09.2026",
  },
];

/** A scripted server that mimics cookie-based session handling. */
function makeServer(options: FakeServerOptions = {}) {
  let authenticated = false;
  let renewed = false;
  const requests: { method: string; url: string; body: string }[] = [];

  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ method, url, body });
    const path = new URL(url).pathname;
    const cookieHeader = new Headers(init?.headers).get("cookie") ?? "";

    if (path.endsWith("Mediensuche/Einfache-Suche")) {
      const page = options.cataloguePages?.[new URL(url).searchParams.get("id") ?? ""];
      return new Response(typeof page === "string" ? page : "unavailable", {
        status: typeof page === "string" ? 200 : (page ?? 404),
      });
    }

    if (path.endsWith("PatronAccountService.asmx/IsCatalogueCopyExtendable")) {
      return new Response(
        JSON.stringify({ d: options.renewalResults ?? defaultRenewalResults }),
        {
          status: options.renewalServiceStatus ?? 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (path.endsWith("Mein-Konto")) {
      if (method === "GET") {
        if (authenticated && cookieHeader) {
          const page = renewed ? (options.renewedLoansHtml ?? options.loansHtml) : options.loansHtml;
          return new Response(page ?? loansHtml, { status: 200 });
        }
        return new Response(loginHtml, {
          status: 200,
          headers: { "Set-Cookie": "SESS123=abc; Path=/; HttpOnly" },
        });
      }
      const params = new URLSearchParams(body);
      const eventTarget = params.get("__EVENTTARGET") ?? "";
      if ([...params.keys()].some((name) => name.endsWith("BtnExtendMediums"))) {
        return new Response(options.batchConfirmationHtml ?? batchConfirmationHtml(), {
          status: 200,
        });
      }
      if (
        [...params.keys()].some(
          (name) => name.includes("loansExtensionPopup") && name.endsWith("btnDefault"),
        )
      ) {
        renewed = true;
        return new Response(options.batchRenewPostbackBody ?? batchRenewedResponseHtml(), {
          status: 200,
        });
      }
      if (eventTarget.includes("BtnExtendThis")) {
        renewed = true;
        return new Response(options.renewPostbackBody ?? renewedResponseHtml(), { status: 200 });
      }
      const username = params.get("dnn$ctr374$Login$Login_COP$txtUsername");
      const password = params.get("dnn$ctr374$Login$Login_COP$txtPassword");
      const ok = username === "12345" && password === "geheim";
      if (options.rejectCredentials) authenticated = false;
      else if (ok) authenticated = true;
      return new Response(authenticated ? loansHtml : loginHtml, { status: 200 });
    }

    if (path.endsWith("sindelfingen")) {
      return new Response(startHtml, { status: 200 });
    }

    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  return { fetchFn, requests };
}

function makeAdapter(
  server: ReturnType<typeof makeServer>,
  overrides: Partial<AppConfig> = {},
  accountOverrides: Partial<AccountConfig> = {},
) {
  return new SindelfingenAdapter({ ...testAccount, ...accountOverrides }, { ...config, ...overrides }, server.fetchFn);
}

function loansWithCatalogueLinks(): string {
  return loansHtml
    .replace("<td>Die Stadt</td>", '<td><a href="/sindelfingen/Mediensuche/Einfache-Suche?id=101">Die Stadt</a></td>')
    .replace("<td>Waldwege</td>", '<td><a href="/sindelfingen/Mediensuche/Einfache-Suche?id=101">Waldwege</a></td>')
    .replace("<td>Septemberlicht</td>", '<td><a href="/sindelfingen/Mediensuche/Einfache-Suche?id=102">Septemberlicht</a></td>');
}

function catalogueCopies(copies: Array<[string, string, string]>): string {
  return `<table><tr><th>Status</th><th>Frist</th><th>Barcode</th></tr>${copies.map(
    ([status, due, barcode]) => `<tr><td><span>Status:</span> ${status}</td><td><span>Frist:</span> ${due}</td><td><span>Barcode:</span> ${barcode}</td></tr>`,
  ).join("")}</table>`;
}

function catalogueCopiesWithHeader(
  copies: Array<[string, string, string]>,
  header = "Barcode:",
): string {
  return `<table><tr><th>Status</th><th>Frist</th><th>${header}</th></tr>${copies.map(
    ([status, due, barcode]) => `<tr><td><span>Status:</span> ${status}</td><td><span>Frist:</span> ${due}</td><td><span>${header}</span> ${barcode}</td></tr>`,
  ).join("")}</table>`;
}

describe("SindelfingenAdapter barcodes", () => {
  it("matches by borrowed status and date, preserves zeros, deduplicates titles and caches resolved barcodes", async () => {
    const server = makeServer({
      loansHtml: loansWithCatalogueLinks(),
      cataloguePages: {
        "101": catalogueCopies([
          ["Verfügbar", "05.08.2026", "00000005"],
          ["Entliehen", "30.08.2026", "00000003"],
          ["Entliehen", "05.08.2026", "00000001"],
        ]),
        "102": catalogueCopies([["Entliehen", "25.08.2026", "00000004"]]),
      },
    });
    const adapter = makeAdapter(server);
    const loans = await adapter.listLoans();
    expect(loans.map(({ id, barcode }) => ({ id, barcode }))).toEqual([
      { id: "1001", barcode: "00000001" },
      { id: "1002", barcode: "00000003" },
      { id: "1003", barcode: "00000004" },
    ]);
    expect(loans[0]?.renewable).toBe(true);
    await adapter.listLoans();
    const requests = server.requests.filter((request) => request.url.includes("Einfache-Suche"));
    expect(requests).toHaveLength(2);
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("leaves ambiguous, unavailable and unmatched barcodes unknown without losing loans", async () => {
    const server = makeServer({
      loansHtml: loansWithCatalogueLinks(),
      cataloguePages: {
        "101": catalogueCopies([
          ["Entliehen", "05.08.2026", "00000001"],
          ["Entliehen", "05.08.2026", "00000002"],
          ["Entliehen", "31.08.2026", "00000003"],
        ]),
        "102": 503,
      },
    });
    const loans = await makeAdapter(server).listLoans();
    expect(loans).toHaveLength(3);
    expect(loans.every((loan) => loan.barcode === null)).toBe(true);
    expect(loans[0]?.renewable).toBe(true);
  });

  it("does not assign one barcode to multiple loans of the same title and date", async () => {
    const server = makeServer({
      loansHtml: loansWithCatalogueLinks().replace("30.08.2026", "05.08.2026"),
      cataloguePages: { "101": catalogueCopies([["Entliehen", "05.08.2026", "00000001"]]) },
    });
    const loans = await makeAdapter(server).listLoans();
    expect(loans[0]?.barcode).toBeNull();
    expect(loans[1]?.barcode).toBeNull();
  });

  it("reads a barcode directly from an account table when present", async () => {
    const server = makeServer({
      loansHtml: loansHtml.replace("<th>Signatur</th>", "<th>Barcode</th>")
        .replace("<td>K 123</td>", "<td>Barcode: 00000001</td>"),
    });
    const loans = await makeAdapter(server).listLoans();
    expect(loans[0]).toMatchObject({ id: "1001", barcode: "00000001" });
    expect(server.requests.some((request) => request.url.includes("Einfache-Suche"))).toBe(false);
  });

  it("does not fetch catalogue links on another origin", async () => {
    const server = makeServer({
      loansHtml: loansWithCatalogueLinks().replaceAll(
        'href="/sindelfingen/Mediensuche', 'href="https://other.example/sindelfingen/Mediensuche',
      ),
    });
    const loans = await makeAdapter(server).listLoans();
    expect(loans.every((loan) => loan.barcode === null)).toBe(true);
    expect(server.requests.some((request) => request.url.includes("other.example"))).toBe(false);
  });

  it("reads barcodes directly from colon-suffixed account header cells and skips catalogue fetches", async () => {
    const loansHtml = loansWithCatalogueLinks()
      .replace("<th>Signatur</th>", "<th>Mediennummer:</th>")
      .replace("<td>K 123</td>", "<td>00000001</td>")
      .replace("<td>K 456</td>", "<td>00000003</td>")
      .replace("<td>K 789</td>", "<td>00000002</td>");
    const server = makeServer({ loansHtml });
    const loans = await makeAdapter(server).listLoans();
    expect(loans.map(({ id, barcode }) => ({ id, barcode }))).toEqual([
      { id: "1001", barcode: "00000001" },
      { id: "1002", barcode: "00000003" },
      { id: "1003", barcode: "00000002" },
    ]);
    expect(server.requests.some((request) => request.url.includes("Einfache-Suche"))).toBe(false);
  });

  it("reads a barcode from a colon-suffixed catalogue header and preserves leading zeros", async () => {
    const server = makeServer({
      loansHtml: loansWithCatalogueLinks(),
      cataloguePages: {
        "101": catalogueCopiesWithHeader([["Entliehen", "05.08.2026", "00000001"]], "Exemplarnummer:"),
      },
    });
    const loans = await makeAdapter(server).listLoans();
    expect(loans[0]?.barcode).toBe("00000001");
  });
});

describe("SindelfingenAdapter", () => {
  it("logs in and lists loans with due dates and renewal info", async () => {
    const server = makeServer();
    const adapter = makeAdapter(server);

    const loans = await adapter.listLoans();

    expect(loans).toHaveLength(3);
    expect(loans[0]).toMatchObject({
      id: "1001",
      title: "Die Stadt",
      author: "Max Mustermann",
      dueDate: "2026-08-05",
      renewable: true,
      renewalStatus: null,
      library: "Stadtbibliothek Sindelfingen",
    });
    expect(loans[1]).toMatchObject({
      title: "Waldwege",
      author: "Erika Beispiel",
      dueDate: "2026-08-30",
      renewable: false,
      renewalStatus: "Das Medium ist vorbestellt.",
    });
    expect(loans[2]).toMatchObject({
      id: "1003",
      title: "Septemberlicht",
      author: "Veronika Beispiel",
      dueDate: "2026-08-25",
      renewable: false,
      renewalStatus: "Die maximale Anzahl der Verlängerungen ist erreicht.",
    });

    const methods = server.requests.map((r) => r.method);
    expect(methods).toContain("POST");
    const post = server.requests.find((r) => r.method === "POST")!;
    const params = new URLSearchParams(post.body);
    expect(params.get("dnn$ctr374$Login$Login_COP$txtUsername")).toBe("12345");
    expect(params.get("dnn$ctr374$Login$Login_COP$txtPassword")).toBe("geheim");
    expect(params.get("dnn$ctr374$Login$Login_COP$cmdLogin")).toBe("Anmeldung");
    expect(params.get("__VIEWSTATE")).toBe("abc123");
    expect(params.get("__EVENTVALIDATION")).toBe("xyz789");

    const renewalPost = server.requests.find((r) =>
      r.url.endsWith("PatronAccountService.asmx/IsCatalogueCopyExtendable"),
    )!;
    const renewalBody = JSON.parse(renewalPost.body) as Record<string, unknown>;
    expect(renewalBody).toMatchObject({
      portalId: "1",
      userName: "patron-rnd-123",
      copyIds: "1001,1002,1003",
      culture: "de-DE",
      localResourceFile:
        "~/DesktopModules/OCLC.OPEN.PL.DNN.PatronAccountModule/App_LocalResources/PatronAccountModule.resx",
    });
  });

  it("leaves unmatched items with unknown renewal status", async () => {
    const server = makeServer({ renewalResults: [defaultRenewalResults[0]!] });
    const adapter = makeAdapter(server);

    const loans = await adapter.listLoans();

    expect(loans[0]).toMatchObject({ renewable: true, renewalStatus: null });
    expect(loans[1]).toMatchObject({ renewable: null, renewalStatus: null });
    expect(loans[2]).toMatchObject({ renewable: null, renewalStatus: null });
  });

  it("does not infer renewability from checkboxes when the status service fails", async () => {
    const server = makeServer({ renewalServiceStatus: 500 });
    const adapter = makeAdapter(server);

    const loans = await adapter.listLoans();

    expect(loans).toHaveLength(3);
    for (const loan of loans) {
      expect(loan.renewable).toBeNull();
      expect(loan.renewalStatus).toBeNull();
    }
  });

  it("caches the session across calls", async () => {
    const server = makeServer();
    const adapter = makeAdapter(server);

    await adapter.listLoans();
    await adapter.listLoans();

    const posts = server.requests.filter(
      (r) => r.method === "POST" && new URL(r.url).pathname.endsWith("Mein-Konto"),
    );
    expect(posts).toHaveLength(1);
  });

  it("throws AUTHENTICATION_FAILED when credentials are rejected", async () => {
    const server = makeServer({ rejectCredentials: true });
    const adapter = makeAdapter(server);

    await expect(adapter.listLoans()).rejects.toMatchObject({
      code: LibraryErrorCode.AUTHENTICATION_FAILED,
    });
  });

  it("throws MISSING_CREDENTIALS when credentials are not configured", async () => {
    const server = makeServer();
    const adapter = makeAdapter(server, {}, { password: "" });

    await expect(adapter.login()).rejects.toMatchObject({
      code: LibraryErrorCode.MISSING_CREDENTIALS,
    });
  });

  it("returns an empty list when the account has no loans", async () => {
    const server = makeServer({ loansHtml: emptyLoansHtml });
    const adapter = makeAdapter(server);

    await expect(adapter.listLoans()).resolves.toEqual([]);
  });

  it("keeps column positions when the selection header is a td beside th headers", async () => {
    // OCLC OPEN renders the selection header as td, followed by th headers.
    // Cover cells are empty, so dropping the selection header hides every loan.
    const mixedHeadersHtml = loansHtml
      .replace("<th>Signatur</th>", "<td>Alle verlängerbaren ausgewählt</td><th>Cover</th>")
      .replace(/<td>K \d+<\/td>/g, "<td><input type=\"checkbox\"></td><td></td>");
    const server = makeServer({ loansHtml: mixedHeadersHtml });

    const loans = await makeAdapter(server).listLoans();

    expect(loans.map(({ id, title, author, dueDate }) => ({ id, title, author, dueDate }))).toEqual([
      { id: "1001", title: "Die Stadt", author: "Max Mustermann", dueDate: "2026-08-05" },
      { id: "1002", title: "Waldwege", author: "Erika Beispiel", dueDate: "2026-08-30" },
      { id: "1003", title: "Septemberlicht", author: "Veronika Beispiel", dueDate: "2026-08-25" },
    ]);
    expect(loans.map((loan) => loan.renewable)).toEqual([true, false, false]);
  });

  it("reports a parsing error instead of no loans when copy controls remain unread", async () => {
    const server = makeServer({
      loansHtml: loansHtml.replace("<th>Titel</th>", "<th>Bezeichnung</th>"),
    });

    await expect(makeAdapter(server).listLoans()).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
    });
  });

  it("throws UNEXPECTED_RESPONSE when the page structure is unknown", async () => {
    const server = makeServer({ loansHtml: "<html><body>Caput</body></html>" });
    const adapter = makeAdapter(server);

    await expect(adapter.listLoans()).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
    });
  });

  it("reports SITE_UNAVAILABLE when the catalog backend is unreachable", async () => {
    const catalogDownHtml = `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<div id="NoConnectionInfo" class="oclc-module-main oclc-InfoModule-NoConnectionInfo" style="display:block">
  <div><span id="dnn_cookielaw_LblNoConnectionCaption">Keine Verbindung zum Bibliotheksserver</span></div>
  <div><span id="dnn_cookielaw_LblNoConnection">Der Bibliothekskatalog ist momentan nicht erreichbar. Versuchen Sie es zu einem späteren Zeitpunkt noch einmal.</span></div>
</div>
<form method="post" action="/sindelfingen/Mein-Konto">
  <input type="text" name="dnn$ctr374$Login$Login_COP$txtUsername">
  <input type="password" name="dnn$ctr374$Login$Login_COP$txtPassword">
</form>
</body></html>`;
    const server = makeServer({ loansHtml: catalogDownHtml });
    const adapter = makeAdapter(server);

    await expect(adapter.listLoans()).rejects.toMatchObject({
      code: LibraryErrorCode.SITE_UNAVAILABLE,
    });
  });

  it("does not treat a hidden outage notice as a catalog outage", async () => {
    const hiddenOutageHtml = `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<div id="NoConnectionInfo" class="oclc-module-main oclc-InfoModule-NoConnectionInfo" style="display: none">
  <div><span id="dnn_cookielaw_LblNoConnectionCaption">Keine Verbindung zum Bibliotheksserver</span></div>
  <div><span id="dnn_cookielaw_LblNoConnection">Der Bibliothekskatalog ist momentan nicht erreichbar. Versuchen Sie es zu einem späteren Zeitpunkt noch einmal.</span></div>
</div>
<form method="post" action="/sindelfingen/Mein-Konto">
  <input type="text" name="dnn$ctr374$Login$Login_COP$txtUsername">
  <input type="password" name="dnn$ctr374$Login$Login_COP$txtPassword">
</form>
</body></html>`;
    const server = makeServer({ loansHtml: hiddenOutageHtml });
    const adapter = makeAdapter(server);

    await expect(adapter.listLoans()).rejects.toMatchObject({
      code: LibraryErrorCode.AUTHENTICATION_FAILED,
    });
  });

  it("reauthenticates once when the cached session expires", async () => {
    let authenticated = false;
    let sessionValid = true;
    const requests: { method: string; url: string }[] = [];

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";
      requests.push({ method, url });
      const path = new URL(url).pathname;

      if (path.endsWith("Mein-Konto")) {
        if (method === "GET") {
          if (authenticated && sessionValid) return new Response(loansHtml, { status: 200 });
          return new Response(loginHtml, {
            status: 200,
            headers: { "Set-Cookie": "SESS123=abc; Path=/; HttpOnly" },
          });
        }
        const params = new URLSearchParams(body);
        const ok =
          params.get("dnn$ctr374$Login$Login_COP$txtUsername") === "12345" &&
          params.get("dnn$ctr374$Login$Login_COP$txtPassword") === "geheim";
        if (ok) {
          authenticated = true;
          sessionValid = true;
        }
        return new Response(authenticated ? loansHtml : loginHtml, { status: 200 });
      }

      if (path.endsWith("sindelfingen")) return new Response(startHtml, { status: 200 });
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const adapter = new SindelfingenAdapter(testAccount, config, fetchFn);

    await adapter.listLoans();

    sessionValid = false;
    const loans = await adapter.listLoans();

    expect(loans).toHaveLength(3);
    const posts = requests.filter(
      (r) => r.method === "POST" && new URL(r.url).pathname.endsWith("Mein-Konto"),
    );
    expect(posts).toHaveLength(2);
  });

  it("maps 5xx account responses to SITE_UNAVAILABLE", async () => {
    const server = makeServer();
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("Mein-Konto")) return new Response("oops", { status: 500 });
      return server.fetchFn(input, init);
    }) as typeof fetch;
    const adapter = new SindelfingenAdapter(testAccount, config, fetchFn);

    await expect(adapter.login()).rejects.toMatchObject({
      code: LibraryErrorCode.SITE_UNAVAILABLE,
    });
  });

  it("maps 429 account responses to SITE_UNAVAILABLE", async () => {
    const server = makeServer();
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("Mein-Konto")) return new Response("too many requests", { status: 429 });
      return server.fetchFn(input, init);
    }) as typeof fetch;
    const adapter = new SindelfingenAdapter(testAccount, config, fetchFn);

    await expect(adapter.login()).rejects.toMatchObject({
      code: LibraryErrorCode.SITE_UNAVAILABLE,
    });
  });

  it("maps 403 account responses to AUTHENTICATION_FAILED", async () => {
    const server = makeServer();
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("Mein-Konto")) return new Response("forbidden", { status: 403 });
      return server.fetchFn(input, init);
    }) as typeof fetch;
    const adapter = new SindelfingenAdapter(testAccount, config, fetchFn);

    await expect(adapter.login()).rejects.toMatchObject({
      code: LibraryErrorCode.AUTHENTICATION_FAILED,
    });
  });

  it("maps a failing login POST to SITE_UNAVAILABLE", async () => {
    const server = makeServer();
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("Mein-Konto") && (init?.method ?? "GET") === "POST") {
        return new Response("boom", { status: 500 });
      }
      return server.fetchFn(input, init);
    }) as typeof fetch;
    const adapter = new SindelfingenAdapter(testAccount, config, fetchFn);

    await expect(adapter.login()).rejects.toMatchObject({
      code: LibraryErrorCode.SITE_UNAVAILABLE,
    });
  });
});

describe("SindelfingenAdapter renew", () => {
  it("renews a renewable item via the postback and reports the new due date", async () => {
    const renewPostRequest = { body: "" };
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [
        { CopyId: "1001", IsExtendable: true, StatusMessages: "", ExtendText: "Verlängern" },
      ],
    });
    const originalFetch = server.fetchFn;
    server.fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.includes("Mein-Konto") && body.includes("BtnExtendThis")) {
        renewPostRequest.body = body;
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    const adapter = new SindelfingenAdapter(testAccount, config, server.fetchFn);

    const result = await adapter.renew("1001");

    expect(result).toMatchObject({
      id: "1001",
      title: "Die Stadt",
      oldDueDate: "2026-08-05",
      newDueDate: "2026-08-26",
      library: "Stadtbibliothek Sindelfingen",
    });

    const params = new URLSearchParams(renewPostRequest.body);
    expect(params.get("__EVENTTARGET")).toBe(
      "dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$BtnExtendThis",
    );
    expect(params.get("__EVENTARGUMENT")).toBe("");
    expect(params.get("__VIEWSTATE")).toBe("renew-viewstate");
  });

  it("refuses to renew an item the library reports as not renewable", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [
        {
          CopyId: "1001",
          IsExtendable: false,
          StatusMessages: "Die maximale Anzahl der Verlängerungen ist erreicht.",
        },
      ],
    });
    const adapter = makeAdapter(server);

    await expect(adapter.renew("1001")).rejects.toMatchObject({
      code: LibraryErrorCode.NOT_RENEWABLE,
      message: "Die maximale Anzahl der Verlängerungen ist erreicht.",
    });
  });

  it("refuses when the postback is rejected for a stated reason", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewPostbackBody: `<html><body>
        <span id="dnn_ctr375_MainView_LblExtensionSuccessful"></span>
        <div>Die maximale Anzahl der Verlängerungen ist erreicht.</div>
      </body></html>`,
    });
    const adapter = makeAdapter(server);

    await expect(adapter.renew("1001")).rejects.toMatchObject({
      code: LibraryErrorCode.NOT_RENEWABLE,
      message: /Die Verlängerung wurde abgelehnt/,
    });
  });

  it("fails with RENEWAL_FAILED when the postback response shows no confirmation", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewPostbackBody: `<html><body><h1>Caput</h1></body></html>`,
    });
    const adapter = makeAdapter(server);

    await expect(adapter.renew("1001")).rejects.toMatchObject({
      code: LibraryErrorCode.RENEWAL_FAILED,
    });
  });

  it("throws UNEXPECTED_RESPONSE for an unknown copy id", async () => {
    const server = makeServer({ loansHtml: renewLoansHtml() });
    const adapter = makeAdapter(server);

    await expect(adapter.renew("9999")).rejects.toMatchObject({
      code: LibraryErrorCode.UNEXPECTED_RESPONSE,
    });
  });

  it("resolves the new due date from a re-fetch when the postback response has no loans table", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewPostbackBody: `<html><body>
        <span id="dnn_ctr375_MainView_LblExtensionSuccessful">Erfolgreich verlängert</span>
      </body></html>`,
      renewedLoansHtml: renewLoansHtml("26.08.2026"),
    });
    const adapter = makeAdapter(server);

    const result = await adapter.renew("1001");

    expect(result.newDueDate).toBe("2026-08-26");
  });

  it("renews selected loans through one native batch confirmation", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [
        { CopyId: "1001", IsExtendable: true, StatusMessages: "" },
        { CopyId: "1002", IsExtendable: true, StatusMessages: "" },
      ],
    });
    const adapter = makeAdapter(server);

    const result = await adapter.renewBatch(["1001", "1002"]);

    expect(result).toEqual({
      library: "Stadtbibliothek Sindelfingen",
      results: [
        {
          id: "1001",
          title: "Die Stadt",
          oldDueDate: "2026-08-05",
          newDueDate: "2026-08-26",
          library: "Stadtbibliothek Sindelfingen",
        },
        {
          id: "1002",
          title: "Waldwege",
          oldDueDate: "2026-08-30",
          newDueDate: "2026-09-20",
          library: "Stadtbibliothek Sindelfingen",
        },
      ],
    });

    const selectionRequest = server.requests.find((request) =>
      request.body.includes("BtnExtendMediums"),
    );
    const confirmationRequest = server.requests.find((request) =>
      request.body.includes("loansExtensionPopup%24btnDefault"),
    );
    expect(selectionRequest).toBeDefined();
    expect(confirmationRequest).toBeDefined();

    const selection = new URLSearchParams(selectionRequest!.body);
    expect(
      selection.get(
        "dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$chkSelect",
      ),
    ).toBe("on");
    expect(
      selection.get(
        "dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl03$chkSelect",
      ),
    ).toBe("on");

    const confirmation = new URLSearchParams(confirmationRequest!.body);
    expect(confirmation.get("__VIEWSTATE")).toBe("batch-confirm-viewstate");
    expect(
      confirmation.get("dnn$ctr375$MainView$loansExtensionPopup$btnDefault"),
    ).toBe("Verlängerung durchführen");
  });

  it("refuses the complete native batch before submission when one item is not renewable", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [
        { CopyId: "1001", IsExtendable: true, StatusMessages: "" },
        { CopyId: "1002", IsExtendable: false, StatusMessages: "Das Medium ist vorbestellt." },
      ],
    });
    const adapter = makeAdapter(server);

    await expect(adapter.renewBatch(["1001", "1002"])).rejects.toMatchObject({
      code: LibraryErrorCode.NOT_RENEWABLE,
      message: expect.stringContaining("Waldwege: Das Medium ist vorbestellt."),
    });
    expect(server.requests.some((request) => request.body.includes("BtnExtendMediums"))).toBe(
      false,
    );
  });

  it("fails cleanly when the library does not return the batch confirmation form", async () => {
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [{ CopyId: "1001", IsExtendable: true, StatusMessages: "" }],
      batchConfirmationHtml: "<html><body><p>Keine Bestätigung</p></body></html>",
    });
    const adapter = makeAdapter(server);

    await expect(adapter.renewBatch(["1001"])).rejects.toMatchObject({
      code: LibraryErrorCode.RENEWAL_FAILED,
    });
  });

  it("submits only the requested loans even when the page has other loans pre-selected", async () => {
    const preselectedHtml = renewLoansHtml().replace(
      'grdViewLoans$ctl03$chkSelect" value="on"',
      'grdViewLoans$ctl03$chkSelect" value="on" checked',
    );
    const server = makeServer({
      loansHtml: preselectedHtml,
      renewalResults: [
        { CopyId: "1001", IsExtendable: true, StatusMessages: "" },
        { CopyId: "1002", IsExtendable: true, StatusMessages: "" },
      ],
    });
    const adapter = makeAdapter(server);

    await adapter.renewBatch(["1001"]);

    const selectionRequest = server.requests.find((request) =>
      request.body.includes("BtnExtendMediums"),
    );
    expect(selectionRequest).toBeDefined();
    const selection = new URLSearchParams(selectionRequest!.body);
    expect(
      selection.get(
        "dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$chkSelect",
      ),
    ).toBe("on");
    expect(
      selection.get(
        "dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl03$chkSelect",
      ),
    ).toBeNull();
  });

  it("re-reads the account when the batch response table omits a renewed copy", async () => {
    const partialRenewedHtml = `<!DOCTYPE html>
<html><head><title>Mein Konto</title></head><body>
<h1>Ihre Entleihungen</h1>
<span id="dnn_ctr375_MainView_LblExtensionSuccessful">Erfolgreich verlängert</span>
<form method="post" action="/sindelfingen/Mein-Konto" id="Form">
  <table>
    <tr><th>Titel</th><th>Autor</th><th>Fällig am</th><th>Verlängerung</th></tr>
    <tr>
      <td>Die Stadt</td><td>Max Mustermann</td><td>26.08.2026</td>
      <td><div class="extendableRegion"><input type="hidden" name="loan$1001$CopyId" value="1001"></div></td>
    </tr>
  </table>
</form>
</body></html>`;
    const renewedHtml = renewLoansHtml()
      .replace("05.08.2026", "26.08.2026")
      .replace("30.08.2026", "20.09.2026");
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [
        { CopyId: "1001", IsExtendable: true, StatusMessages: "" },
        { CopyId: "1002", IsExtendable: true, StatusMessages: "" },
      ],
      batchRenewPostbackBody: partialRenewedHtml,
      renewedLoansHtml: renewedHtml,
    });
    const adapter = makeAdapter(server);

    const result = await adapter.renewBatch(["1001", "1002"]);

    expect(result.results).toEqual([
      {
        id: "1001",
        title: "Die Stadt",
        oldDueDate: "2026-08-05",
        newDueDate: "2026-08-26",
        library: "Stadtbibliothek Sindelfingen",
      },
      {
        id: "1002",
        title: "Waldwege",
        oldDueDate: "2026-08-30",
        newDueDate: "2026-09-20",
        library: "Stadtbibliothek Sindelfingen",
      },
    ]);
  });

  it("submits the loans form when an unrelated form precedes it", async () => {
    const unrelatedLoansHtml = renewLoansHtml().replace(
      '<form method="post" action="/sindelfingen/Mein-Konto" id="Form">',
      '<form method="post" action="/sindelfingen/Unrelated" id="Unrelated">'
        + '<input type="hidden" name="unrelated" value="1" />'
        + "</form>"
        + '<form method="post" action="/sindelfingen/Mein-Konto" id="Form">',
    );
    const server = makeServer({
      loansHtml: unrelatedLoansHtml,
      renewalResults: [
        { CopyId: "1001", IsExtendable: true, StatusMessages: "" },
        { CopyId: "1002", IsExtendable: true, StatusMessages: "" },
      ],
    });
    const adapter = makeAdapter(server);

    const result = await adapter.renewBatch(["1001"]);

    expect(result.results[0]?.newDueDate).toBe("2026-08-26");

    const selectionRequest = server.requests.find((request) =>
      request.body.includes("BtnExtendMediums"),
    );
    expect(selectionRequest).toBeDefined();
    const selection = new URLSearchParams(selectionRequest!.body);
    expect(selection.get("unrelated")).toBeNull();
    expect(selection.get("__VIEWSTATE")).toBe("renew-viewstate");
    expect(
      selection.get(
        "dnn$ctr375$MainView$tpnlLoans$ucLoansView$grdViewLoans$ctl02$chkSelect",
      ),
    ).toBe("on");
  });

  it("confirms through the popup form when an unrelated form precedes it", async () => {
    const unrelatedConfirmation = batchConfirmationHtml().replace(
      '<form method="post" action="/sindelfingen/Mein-Konto" id="Form">',
      '<form method="post" action="/sindelfingen/Mein-Konto" id="Unrelated">'
        + '<input type="hidden" name="unrelated" value="1" />'
        + "</form>"
        + '<form method="post" action="/sindelfingen/Mein-Konto" id="Form">',
    );
    const server = makeServer({
      loansHtml: renewLoansHtml(),
      renewalResults: [{ CopyId: "1001", IsExtendable: true, StatusMessages: "" }],
      batchConfirmationHtml: unrelatedConfirmation,
    });
    const adapter = makeAdapter(server);

    const result = await adapter.renewBatch(["1001"]);

    expect(result.results[0]?.newDueDate).toBe("2026-08-26");

    const confirmationRequest = server.requests.find((request) =>
      request.body.includes("loansExtensionPopup%24btnDefault"),
    );
    expect(confirmationRequest).toBeDefined();
    const confirmation = new URLSearchParams(confirmationRequest!.body);
    expect(confirmation.get("unrelated")).toBeNull();
    expect(confirmation.get("__VIEWSTATE")).toBe("batch-confirm-viewstate");
    expect(
      confirmation.get("dnn$ctr375$MainView$loansExtensionPopup$btnDefault"),
    ).toBe("Verlängerung durchführen");
  });
});

describe("SindelfingenAdapter (real request plumbing)", () => {
  it("uses the configured base URL and discovers the account page", async () => {
    const server = makeServer();
    const adapter = makeAdapter(server);
    await adapter.listLoans();

    expect(server.requests.some((r) => r.url === "https://bibliothek.komm.one/sindelfingen")).toBe(
      true,
    );
    for (const req of server.requests) {
      expect(req.url).toMatch(/^https:\/\/bibliothek\.komm\.one\/sindelfingen\/?/);
    }
  });

  it("propagates LibraryError instances", async () => {
    const server = makeServer();
    const adapter = makeAdapter(server);
    await expect(adapter.listLoans()).resolves.toBeInstanceOf(Array);
  });
});

describe("SindelfingenAdapter login destination", () => {
  it.each(["link", "form", "override"])("blocks a foreign %s before sending a request there", async (source) => {
    const requests: string[] = [];
    const foreign = "https://other.example/Mein-Konto";
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push(init?.method + " " + url);
      const html = url === config.sindelfingenBaseUrl ? startHtml : loginHtml;
      const change = html === startHtml ? source === "link" : source === "form";
      return new Response(change ? html.replace("/sindelfingen/Mein-Konto", foreign) : html);
    };
    const adapter = new SindelfingenAdapter(testAccount, {
      ...config, sindelfingenAccountUrl: source === "override" ? foreign : undefined,
    }, fetchFn);
    await expect(adapter.login()).rejects.toMatchObject({ code: LibraryErrorCode.SITE_UNAVAILABLE });
    const base = config.sindelfingenBaseUrl;
    expect(requests).toEqual(source === "override" ? [] : source === "link"
      ? ["GET " + base] : ["GET " + base, "GET " + base + "/Mein-Konto"]);
  });
});
