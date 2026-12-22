import * as cheerio from "cheerio";
import type { Element } from "domhandler";
import { LibraryError, LibraryErrorCode } from "../errors.js";
import { HttpClient, type FetchFn } from "../lib/http.js";
import type { BatchRenewResult, LibraryAdapter, Loan, RenewResult } from "./types.js";
import type { AccountConfig, AppConfig } from "../config.js";

type CheerioAPI = cheerio.CheerioAPI;
type Cheerio<T> = cheerio.Cheerio<T>;
type DomElement = Element;

const USER_FIELD_CANDIDATES = [
  "ausweis",
  "barcode",
  "benutzernr",
  "kennung",
  "login",
  "user",
  "nr",
];

const DUE_HEADER_RE = /fällig|faellig|rückgabetermin|rueckgabetermin|rückgabe|rueckgabe|frist|due/i;
const TITLE_HEADER_RE = /titel|title|medium|bestand/i;
const AUTHOR_HEADER_RE = /autor|verfasser|author/i;
const MEDIA_HEADER_RE = /mediengruppe|medientyp|medienart|medienformat/i;
const RENEW_HEADER_RE = /verlänger|verlaenger|renew|retour/i;
const BARCODE_HEADER_RE = /^(?:barcode|mediennummer|exemplarnummer)\s*:?\s*$/i;
const NO_LOANS_RE =
  /keine entliehenen|nichts entliehen|keine ausleihe|keine medien entliehen|noch nichts entliehen|0 medien/i;
const CATALOG_UNAVAILABLE_RE =
  /keine verbindung zum bibliotheksserver|bibliothekskatalog ist momentan nicht erreichbar|der katalog ist momentan nicht erreichbar/i;
const RENEWAL_SERVICE_PATH =
  "DesktopModules/OCLC.OPEN.PL.DNN.PatronAccountModule/PatronAccountService.asmx/IsCatalogueCopyExtendable";
const RENEWAL_RESOURCE_FILE =
  "~/DesktopModules/OCLC.OPEN.PL.DNN.PatronAccountModule/App_LocalResources/PatronAccountModule.resx";
const SINDELFINGEN_PORTAL_ID = "1";
/** Matches the ASP.NET postback target embedded in the "Verlängern" link href. */
const RENEWAL_TARGET_RE =
  /(?:WebForm_PostBackOptions\("([^"]+)"|__doPostBack\('([^']+)')/i;
/** Text shown after the postback when the renewal really succeeded. */
const RENEWAL_SUCCESS_RE = /erfolgreich verlängert|erfolgreich verlaengert/i;
/** Text shown when the library rejects the renewal for a stated reason. */
const RENEWAL_BLOCKED_RE =
  /maximale anzahl der verlängerungen ist erreicht|maximale anzahl der verlaengerungen ist erreicht|nicht (?:mehr )?verlängert werden|nicht (?:mehr )?verlaengert werden|vorbestellt/i;

interface LoginForm {
  action: string;
  userFieldName: string;
  passwordFieldName: string;
  submitFieldName: string | null;
  submitValue: string | null;
  hiddenFields: Record<string, string>;
}

interface RenewalStatus {
  renewable: boolean;
  message: string | null;
}

/** Parses a German `DD.MM.YYYY` / `DD.MM.YY` date into ISO `YYYY-MM-DD`. */
function parseGermanDate(text: string): string | null {
  const dmy = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(text);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    const month = Number(dmy[2]);
    const day = Number(dmy[1]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  return iso ? iso[0] : null;
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Label prefixes used by OCLC OPEN for the media type column/row text. */
const MEDIA_LABEL_RE = /^(?:mediengruppe|medientyp|medienart|medienformat)\s*:\s*/i;

/**
 * Strips a leading `Mediengruppe:` / `Medientyp:` style label from a dedicated
 * table cell. Returns `null` when nothing remains (e.g. cell only held the
 * label or was empty), keeping the field backward compatible.
 */
function extractMediaType(cellText: string): string | null {
  const stripped = cellText.replace(MEDIA_LABEL_RE, "").trim();
  return stripped || null;
}

/**
 * Fallback for tables without a dedicated media-type column: searches the
 * whole row text for `Mediengruppe: <value>` (or `Medientyp:` / `Medienart:` /
 * `Medienformat:` variants) and stops before the next known label.
 */
function extractMediaTypeFromRowText(rowText: string): string | null {
  const match =
    /(?:mediengruppe|medientyp|medienart|medienformat)\s*:\s*(.+?)(?=\s*(?:aktuelle frist|verlängerbar|nicht verlängerbar|verfasser|autor|fällig|frist|titel)\s*:|$)/i.exec(
      rowText,
    );
  const value = match?.[1]?.trim();
  return value || null;
}

/**
 * Adapter for the OCLC "OPEN" web OPAC used by the Stadtbibliothek
 * Sindelfingen (https://bibliothek.komm.one/sindelfingen).
 *
 * Login flow: GET the login script (establishes the `SESS*` cookie), parse the
 * login form to learn its exact field names, then POST the credentials. The
 * session is cached for the lifetime of the adapter.
 */
export class SindelfingenAdapter implements LibraryAdapter {
  readonly libraryName = "Stadtbibliothek Sindelfingen";

  readonly accountId: string;

  private readonly user: string;
  private readonly password: string;
  private readonly baseUrl: string;
  private readonly accountUrlOverride: string | undefined;
  private readonly http: HttpClient;
  private accountUrl: string | undefined;
  private sessionEstablished = false;
  private readonly barcodes = new Map<string, string>();

  constructor(account: AccountConfig, config: AppConfig, fetchFn?: FetchFn) {
    this.accountId = account.id;
    this.user = account.user.trim();
    this.password = account.password;
    this.baseUrl = config.sindelfingenBaseUrl;
    this.accountUrlOverride = config.sindelfingenAccountUrl;
    this.http = new HttpClient(this.baseUrl, fetchFn);
  }

  /**
   * URL of the "Mein Konto" page. Uses the configured override, otherwise the
   * login/account link discovered on the start page.
   */
  private async getAccountUrl(): Promise<string> {
    if (this.accountUrl) return this.accountUrl;
    if (this.accountUrlOverride) {
      this.accountUrl = this.accountUrlOverride;
      return this.accountUrl;
    }

    const page = await this.fetchText(this.baseUrl);
    const $ = cheerio.load(page.html);
    const link = $("a[href]")
      .filter((_, a) => {
        const text = cleanText($(a).text()).toLowerCase();
        return text.includes("mein konto") || text === "konto" || text === "meine entleihungen";
      })
      .first();
    const href = link.attr("href");
    if (!href) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Der Link zur Kontoseite ('Mein Konto') wurde auf der Startseite nicht gefunden.",
      );
    }
    this.accountUrl = new URL(href, this.baseUrl).href;
    return this.accountUrl;
  }

  async login(): Promise<void> {
    if (this.sessionEstablished) return;

    if (!this.user || !this.password) {
      throw new LibraryError(
        LibraryErrorCode.MISSING_CREDENTIALS,
        "Benutzernummer oder Kennwort fehlen in der Konfiguration (LIBRARY_SINDELFINGEN_USER / LIBRARY_SINDELFINGEN_PASSWORD).",
      );
    }

    const accountUrl = await this.getAccountUrl();

    let accountPage;
    try {
      accountPage = await this.http.get(accountUrl);
    } catch (err) {
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver ist nicht erreichbar.",
        err,
      );
    }
    this.mapAccountResponse(accountPage);

    const form = this.extractLoginForm(await accountPage.text(), accountUrl);

    const params = new URLSearchParams();
    params.set(form.userFieldName, this.user);
    params.set(form.passwordFieldName, this.password);
    if (form.submitFieldName) params.set(form.submitFieldName, form.submitValue ?? "");
    for (const [name, value] of Object.entries(form.hiddenFields)) {
      if (!params.has(name)) params.set(name, value);
    }

    let result;
    try {
      result = await this.http.post(form.action, params.toString(), "application/x-www-form-urlencoded");
    } catch (err) {
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver ist nicht erreichbar.",
        err,
      );
    }
    this.mapAccountResponse(result);
    await result.text();

    await this.verifySession();
    this.sessionEstablished = true;
  }

  /**
   * Loads the account page and verifies that the session is authenticated. Used
   * to detect failed logins (the page then shows the login form again).
   */
  private async verifySession(): Promise<void> {
    const $ = cheerio.load(await this.fetchAccountText());
    this.assertAuthenticated($);
  }

  /**
   * Throws when the page does not show an authenticated account. Distinguishes
   * between a failed login and an unreachable library catalog backend.
   */
  private assertAuthenticated($: CheerioAPI): void {
    if (!this.looksLikeLoginPage($)) return;
    if (this.hasActiveCatalogOutage($)) {
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliothekskatalog ist momentan nicht erreichbar. Bitte später erneut versuchen.",
      );
    }
    throw new LibraryError(
      LibraryErrorCode.AUTHENTICATION_FAILED,
      "Die Anmeldung wurde zurückgewiesen (Benutzernummer oder Kennwort falsch, Konto gesperrt oder Sitzung abgelaufen).",
    );
  }

  /**
   * True when the account page renders an *active* catalog-outage notice.
   *
   * OCLC OPEN ships the message inside a `#NoConnectionInfo` element that is
   * hidden (`display: none`) unless the catalog backend is genuinely
   * unreachable. Scanning the whole document for the message text therefore
   * misclassifies pages that merely show a login form (e.g. rejected login)
   * as a catalog outage, because the hidden notice is always present.
   */
  private hasActiveCatalogOutage($: CheerioAPI): boolean {
    const $notice = $('[id="NoConnectionInfo"], .oclc-InfoModule-NoConnectionInfo').first();
    if ($notice.length === 0) return false;
    const style = ($notice.attr("style") ?? "").replace(/\s+/g, "").toLowerCase();
    if (style.includes("display:none")) return false;
    return CATALOG_UNAVAILABLE_RE.test(cleanText($notice.text()));
  }

  async listLoans(): Promise<Loan[]> {
    await this.login();
    const { $ } = await this.fetchAuthenticatedPage();

    this.assertAuthenticated($);

    const table = this.findLoansTable($);
    if (!table) {
      if (NO_LOANS_RE.test($.root().text())) return [];
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Die Liste der Entleihungen konnte nicht gefunden werden.",
      );
    }
    const loans = this.parseLoansTable($, table);
    const [withStatuses, withBarcodes] = await Promise.all([
      this.addRenewalStatuses($, loans),
      this.addBarcodes($, table, loans),
    ]);
    return withStatuses.map((loan, index) => ({ ...loan, barcode: withBarcodes[index]?.barcode ?? null }));
  }

  /**
   * Renews a single borrowed item through the ASP.NET postback that the
   * "Verlängern" link triggers.
   *
   * The items renewability is checked against the authoritative service first;
   * items the library reports as not renewable are refused. The renewal itself
   * is a form postback to the account page (`__EVENTTARGET` naming the item's
   * extend button), whose response confirms the renewal when it succeeded.
   */
  async renew(copyId: string): Promise<RenewResult> {
    await this.login();
    const { $ } = await this.fetchAuthenticatedPage();
    this.assertAuthenticated($);

    const table = this.findLoansTable($);
    if (!table) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Die Liste der Entleihungen konnte nicht gefunden werden.",
      );
    }
    let loans = this.parseLoansTable($, table);
    loans = await this.addRenewalStatuses($, loans);
    const loan = loans.find((item) => item.id === copyId);
    if (!loan) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        `Die Entleihung '${copyId}' wurde nicht gefunden.`,
      );
    }
    if (loan.renewable === false) {
      throw new LibraryError(
        LibraryErrorCode.NOT_RENEWABLE,
        loan.renewalStatus ?? "Das Medium kann derzeit nicht verlängert werden.",
      );
    }

    const target = this.renewalEventTarget($, copyId);
    if (!target) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Der Verlängerungslink für diese Entleihung wurde nicht gefunden.",
      );
    }

    const $form = $("form").first();
    if ($form.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Das Formular zum Verlängern wurde nicht gefunden.",
      );
    }
    const accountUrl = await this.getAccountUrl();
    const action = new URL($form.attr("action") || accountUrl, accountUrl).href;

    const params = new URLSearchParams();
    params.set("__EVENTTARGET", target);
    params.set("__EVENTARGUMENT", "");
    $form.find('input[type="hidden"]').each((_, el) => {
      const name = $(el).attr("name");
      if (name && !params.has(name)) params.set(name, $(el).attr("value") ?? "");
    });
    $form.find("select").each((_, el) => {
      const name = $(el).attr("name");
      const value = $(el).val();
      if (name && value) params.set(name, String(value));
    });

    let response: Response;
    try {
      response = await this.http.post(
        action,
        params.toString(),
        "application/x-www-form-urlencoded",
      );
    } catch (err) {
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver ist nicht erreichbar.",
        err,
      );
    }
    this.mapAccountResponse(response);
    const body = await response.text();
    const $after = cheerio.load(body);

    if (!cleanText($after('[id$="LblExtensionSuccessful"]').first().text())) {
      const blocked = RENEWAL_BLOCKED_RE.exec(body);
      if (blocked) {
        throw new LibraryError(
          LibraryErrorCode.NOT_RENEWABLE,
          `Die Verlängerung wurde abgelehnt: ${blocked[0]}.`,
        );
      }
      throw new LibraryError(
        LibraryErrorCode.RENEWAL_FAILED,
        "Die Verlängerung wurde vom Bibliothekssystem nicht bestätigt.",
      );
    }

    const afterTable = this.findLoansTable($after);
    if (afterTable) {
      const renewed =
        this.parseLoansTable($after, afterTable).find((item) => item.id === copyId) ??
        this.parseLoansTable($after, afterTable).find(
          (item) => item.title === loan.title && item.dueDate !== loan.dueDate,
        );
      if (renewed?.dueDate) {
        return {
          id: copyId,
          title: loan.title,
          oldDueDate: loan.dueDate,
          newDueDate: renewed.dueDate,
          library: this.libraryName,
        };
      }
    }

    const afterLoans = await this.listLoans();
    const renewed =
      afterLoans.find((item) => item.id === copyId) ??
      afterLoans.find((item) => item.title === loan.title && item.dueDate !== loan.dueDate);
    return {
      id: copyId,
      title: loan.title,
      oldDueDate: loan.dueDate,
      newDueDate: renewed?.dueDate ?? "",
      library: this.libraryName,
    };
  }

  /**
   * Renews several selected loans through OCLC OPEN's native two-step batch
   * flow: submit the selected table rows, then submit the single confirmation
   * popup returned by the library.
   */
  async renewBatch(copyIds: string[]): Promise<BatchRenewResult> {
    const requestedIds = [...new Set(copyIds.map((id) => id.trim()).filter(Boolean))];
    if (requestedIds.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Für die Sammelverlängerung wurden keine Entleihungen ausgewählt.",
      );
    }

    await this.login();
    const { $ } = await this.fetchAuthenticatedPage();
    this.assertAuthenticated($);

    const table = this.findLoansTable($);
    if (!table) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Die Liste der Entleihungen konnte nicht gefunden werden.",
      );
    }
    const loans = await this.addRenewalStatuses($, this.parseLoansTable($, table));
    const requestedLoans = requestedIds.map((copyId) => {
      const loan = loans.find((item) => item.id === copyId);
      if (!loan) {
        throw new LibraryError(
          LibraryErrorCode.UNEXPECTED_RESPONSE,
          `Die Entleihung '${copyId}' wurde nicht gefunden.`,
        );
      }
      return loan;
    });

    const blocked = requestedLoans.filter((loan) => loan.renewable === false);
    if (blocked.length > 0) {
      const details = blocked
        .map((loan) => `${loan.title}: ${loan.renewalStatus ?? "nicht verlängerbar"}`)
        .join("; ");
      throw new LibraryError(
        LibraryErrorCode.NOT_RENEWABLE,
        `Die Sammelverlängerung wurde nicht gestartet. Nicht verlängerbar: ${details}`,
      );
    }

    let $form = table.closest("form").first() as Cheerio<DomElement>;
    if ($form.length === 0) {
      // An unrelated form may precede the loans table: fall back to the form
      // that actually carries the batch submit button.
      $form = $('form:has(input[type="submit"][name$="BtnExtendMediums"])').first() as Cheerio<DomElement>;
      if ($form.length === 0) {
        throw new LibraryError(
          LibraryErrorCode.UNEXPECTED_RESPONSE,
          "Das Formular zur Sammelverlängerung wurde nicht gefunden.",
        );
      }
    }
    const params = this.successfulFormControls($, $form);
    // Drop any pre-selected loans from the page: only the requested copies
    // may be submitted, otherwise an unrelated loan would be renewed without
    // validation and without appearing in the result.
    for (const name of [...params.keys()]) {
      if (name.endsWith("chkSelect")) params.delete(name);
    }
    for (const copyId of requestedIds) {
      const checkbox = this.batchSelectionCheckbox($, copyId);
      if (!checkbox) {
        throw new LibraryError(
          LibraryErrorCode.UNEXPECTED_RESPONSE,
          `Das Auswahlfeld für die Entleihung '${copyId}' wurde nicht gefunden.`,
        );
      }
      params.set(checkbox.name, checkbox.value);
    }

    const batchButton = $form
      .find('input[type="submit"][name$="BtnExtendMediums"]')
      .first();
    const batchButtonName = batchButton.attr("name");
    if (!batchButtonName) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Die Schaltfläche zur Sammelverlängerung wurde nicht gefunden.",
      );
    }
    params.set(batchButtonName, batchButton.attr("value") ?? "Medien verlängern");

    const selectionBody = await this.submitAccountForm($form, params);
    const $confirm = cheerio.load(selectionBody);
    this.assertAuthenticated($confirm);
    const confirmButton = $confirm(
      'input[type="submit"][name*="loansExtensionPopup"][name$="btnDefault"]',
    ).first();
    const $confirmForm = confirmButton.closest("form").first() as Cheerio<DomElement>;
    const confirmButtonName = confirmButton.attr("name");
    if ($confirmForm.length === 0 || !confirmButtonName) {
      const blockedMessage = RENEWAL_BLOCKED_RE.exec(selectionBody);
      if (blockedMessage) {
        throw new LibraryError(
          LibraryErrorCode.NOT_RENEWABLE,
          `Die Sammelverlängerung wurde abgelehnt: ${blockedMessage[0]}.`,
        );
      }
      throw new LibraryError(
        LibraryErrorCode.RENEWAL_FAILED,
        "Die Bestätigung der Sammelverlängerung wurde vom Bibliothekssystem nicht angeboten.",
      );
    }

    const confirmParams = this.successfulFormControls($confirm, $confirmForm);
    confirmParams.set(
      confirmButtonName,
      confirmButton.attr("value") ?? "Verlängerung durchführen",
    );
    const resultBody = await this.submitAccountForm($confirmForm, confirmParams);
    const $after = cheerio.load(resultBody);
    this.assertAuthenticated($after);
    if (!cleanText($after('[id$="LblExtensionSuccessful"]').first().text())) {
      const blockedMessage = RENEWAL_BLOCKED_RE.exec(resultBody);
      if (blockedMessage) {
        throw new LibraryError(
          LibraryErrorCode.NOT_RENEWABLE,
          `Die Sammelverlängerung wurde abgelehnt: ${blockedMessage[0]}.`,
        );
      }
      throw new LibraryError(
        LibraryErrorCode.RENEWAL_FAILED,
        "Die Sammelverlängerung wurde vom Bibliothekssystem nicht bestätigt.",
      );
    }

    const afterTable = this.findLoansTable($after);
    let renewedLoans = afterTable ? this.parseLoansTable($after, afterTable) : [];
    // The response table may omit a requested copy (or its CopyId control);
    // re-read the account so such items still resolve their new due date
    // instead of reporting success with an empty date.
    const unresolved = requestedLoans.filter(
      (loan) => !renewedLoans.find((item) => item.id === loan.id)?.dueDate,
    );
    if (!afterTable || unresolved.length > 0) {
      const freshLoans = await this.listLoans();
      const merged = new Map(renewedLoans.map((item) => [item.id, item]));
      for (const item of freshLoans) merged.set(item.id, item);
      renewedLoans = [...merged.values()];
    }
    return {
      library: this.libraryName,
      results: requestedLoans.map((loan) => ({
        id: loan.id,
        title: loan.title,
        oldDueDate: loan.dueDate,
        newDueDate: renewedLoans.find((item) => item.id === loan.id)?.dueDate ?? "",
        library: this.libraryName,
      })),
    };
  }

  /** Finds the named row checkbox used by OCLC OPEN's native batch action. */
  private batchSelectionCheckbox(
    $: CheerioAPI,
    copyId: string,
  ): { name: string; value: string } | null {
    const region = $(".extendableRegion")
      .filter(
        (_, candidate) =>
          $(candidate).find('input[name$="CopyId"]').first().attr("value") === copyId,
      )
      .first();
    const checkbox = region
      .closest("tr")
      .find('input[type="checkbox"][name$="chkSelect"]')
      .first();
    const name = checkbox.attr("name");
    return name ? { name, value: checkbox.attr("value") ?? "on" } : null;
  }

  /** Collects the controls a browser would submit, excluding submit buttons. */
  private successfulFormControls(
    $: CheerioAPI,
    $form: Cheerio<DomElement>,
  ): URLSearchParams {
    const params = new URLSearchParams();
    $form.find('input[type="hidden"]').each((_, element) => {
      const input = $(element);
      const name = input.attr("name");
      if (name) params.append(name, input.attr("value") ?? "");
    });
    $form.find('input[type="checkbox"]:checked, input[type="radio"]:checked').each((_, element) => {
      const input = $(element);
      const name = input.attr("name");
      if (name && input.attr("disabled") === undefined) {
        params.append(name, input.attr("value") ?? "on");
      }
    });
    $form.find("select").each((_, element) => {
      const select = $(element);
      const name = select.attr("name");
      const value = select.val();
      if (!name || value === undefined || value === null) return;
      for (const item of Array.isArray(value) ? value : [value]) {
        params.append(name, String(item));
      }
    });
    return params;
  }

  /** Posts an authenticated account form and returns its response body. */
  private async submitAccountForm(
    $form: Cheerio<DomElement>,
    params: URLSearchParams,
  ): Promise<string> {
    const accountUrl = await this.getAccountUrl();
    const action = new URL($form.attr("action") || accountUrl, accountUrl).href;
    let response: Response;
    try {
      response = await this.http.post(
        action,
        params.toString(),
        "application/x-www-form-urlencoded",
      );
    } catch (err) {
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver ist nicht erreichbar.",
        err,
      );
    }
    this.mapAccountResponse(response);
    return response.text();
  }

  /**
   * Extracts the ASP.NET postback target (`__EVENTTARGET`, e.g. `dnn$...$ctl02$BtnExtendThis`)
   * from the "Verlängern" link of the given item, or `null` when the item has
   * no renewal link on the page.
   */
  private renewalEventTarget($: CheerioAPI, copyId: string): string | null {
    const region = $(".extendableRegion")
      .filter(
        (_, region) =>
          $(region).find('input[name$="CopyId"]').first().attr("value") === copyId,
      )
      .first();
    if (region.length === 0) return null;
    const href = region.find('a[id*="BtnExtendThis"]').first().attr("href") ?? "";
    const match = RENEWAL_TARGET_RE.exec(href);
    return match?.[1] ?? match?.[2] ?? null;
  }

  /**
   * Fetches the authenticated account page. When the cached session has been
   * rejected server-side (the page shows the login form again), reauthenticates
   * exactly once and retries, so a session that expired between calls does not
   * surface as a hard authentication error.
   */
  private async fetchAuthenticatedPage(): Promise<{ html: string; $: CheerioAPI }> {
    let html = await this.fetchAccountText();
    let $ = cheerio.load(html);
    if (this.looksLikeLoginPage($)) {
      this.sessionEstablished = false;
      await this.login();
      html = await this.fetchAccountText();
      $ = cheerio.load(html);
    }
    return { html, $ };
  }

  /**
   * Returns true when the page still shows the login form, i.e. the session
   * was not (or no longer is) authenticated. Recognizes both the OCLC legacy
   * CGI login form and the DNN `Login_COP` panel.
   */
  private looksLikeLoginPage($: CheerioAPI): boolean {
    return $("form").toArray().some((form) => {
      const $form = $(form);
      const action = $form.attr("action") ?? "";
      const password = $form.find('input[type="password"]');
      if (password.length === 0) return false;
      if (/auth-ausleihe/i.test(action)) return true;
      const username = $form.find('input[type="text"], input:not([type])');
      const hasLoginUsername = username.toArray().some((el) =>
        /txtusername$/i.test($(el).attr("name") ?? ""),
      );
      return hasLoginUsername;
    });
  }

  private extractLoginForm(html: string, pageUrl: string): LoginForm {
    const $ = cheerio.load(html);
    const $form = $("form").filter((_, f) => $(f).find('input[type="password"]').length > 0).first();
    if ($form.length === 0) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Das Anmeldeformular konnte nicht gefunden werden.",
      );
    }

    const action = new URL($form.attr("action") ?? pageUrl, pageUrl).href;

    const passwordInputs = $form.find('input[type="password"]').toArray();
    const passwordInput =
      passwordInputs.find((el) => /txtpassword$/i.test($(el).attr("name") ?? "")) ??
      passwordInputs[0];
    if (!passwordInput) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Das Passwortfeld im Anmeldeformular wurde nicht gefunden.",
      );
    }
    const passwordFieldName = $(passwordInput).attr("name") ?? "password";

    const textInputs = $form.find('input[type="text"], input:not([type])').toArray();
    const allInputs = $form
      .find('input[type="text"], input:not([type]), input[type="password"]')
      .toArray();
    const passwordIndex = allInputs.indexOf(passwordInput);

    let userFieldName: string | null = null;
    for (const el of textInputs) {
      const name = $(el).attr("name") ?? "";
      if (/txtusername$/i.test(name)) {
        userFieldName = name;
        break;
      }
    }
    if (!userFieldName) {
      // Legacy CGI forms: candidate-based.
      for (const el of textInputs) {
        const name = $(el).attr("name");
        if (!name) continue;
        const lower = name.toLowerCase();
        if (USER_FIELD_CANDIDATES.some((c) => lower.includes(c))) userFieldName = name;
      }
    }
    if (!userFieldName) {
      // Nearest preceding non-password input.
      const nearest = allInputs
        .slice(0, passwordIndex)
        .reverse()
        .find((el) => {
          const type = el.attribs?.type ?? "";
          return type !== "password" && Boolean($(el).attr("name"));
        });
      userFieldName = nearest ? ($(nearest).attr("name") ?? null) : null;
    }
    if (!userFieldName) userFieldName = "barcode";

    const submits = $form.find('input[type="submit"], button[type="submit"]').toArray();
    const submit =
      submits.find((el) => /cmdlogin/i.test($(el).attr("name") ?? "")) ??
      submits.find((el) => /anmeld|login/i.test($(el).attr("value") ?? "")) ??
      submits[0];
    const submitFieldName = submit ? ($(submit).attr("name") ?? null) : null;
    const submitValue = submit ? ($(submit).attr("value") ?? null) : null;

    const hiddenFields: Record<string, string> = {};
    $form.find('input[type="hidden"]').each((_, el) => {
      const name = $(el).attr("name");
      if (name) hiddenFields[name] = $(el).attr("value") ?? "";
    });

    return { action, userFieldName, passwordFieldName, submitFieldName, submitValue, hiddenFields };
  }

  /**
   * Throws on non-2xx account responses, mapping them to distinct error codes:
   * 401/403 are authentication failures, everything else (429, 5xx, ...) is
   * treated as the site being unavailable.
   */
  private mapAccountResponse(page: Response): Response {
    if (page.ok) return page;
    if (page.status === 401 || page.status === 403) {
      throw new LibraryError(
        LibraryErrorCode.AUTHENTICATION_FAILED,
        "Die Anmeldung wurde zurückgewiesen (Benutzernummer oder Kennwort falsch).",
      );
    }
    if (page.status === 429) {
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver meldet zu viele Anfragen (HTTP 429). Bitte später erneut versuchen.",
      );
    }
    throw new LibraryError(
      LibraryErrorCode.SITE_UNAVAILABLE,
      `Der Bibliotheksserver lieferte einen Fehler (HTTP ${page.status}).`,
    );
  }

  private async fetchAccountPage(): Promise<Response> {
    try {
      return this.mapAccountResponse(await this.http.get(await this.getAccountUrl()));
    } catch (err) {
      if (err instanceof LibraryError) throw err;
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver ist nicht erreichbar.",
        err,
      );
    }
  }

  /** Body text of the account page, mapping HTTP and network errors cleanly. */
  private async fetchAccountText(): Promise<string> {
    const page = await this.fetchAccountPage();
    return page.text();
  }

  /** GETs a URL and returns body text, mapping network failures cleanly. */
  private async fetchText(url: string): Promise<{ html: string; status: number }> {
    try {
      const page = await this.http.get(url);
      if (!page.ok) {
        throw new LibraryError(
          LibraryErrorCode.SITE_UNAVAILABLE,
          `Der Bibliotheksserver lieferte einen Fehler (HTTP ${page.status}).`,
        );
      }
      return { html: await page.text(), status: page.status };
    } catch (err) {
      if (err instanceof LibraryError) throw err;
      throw new LibraryError(
        LibraryErrorCode.SITE_UNAVAILABLE,
        "Der Bibliotheksserver ist nicht erreichbar.",
        err,
      );
    }
  }

  private findLoansTable($: CheerioAPI): Cheerio<DomElement> | null {
    let best: Cheerio<DomElement> | null = null;
    let bestScore = 0;
    $("table").each((_, table) => {
      const $t = $(table);
      const headerText = this.headerTextOf($, $t).toLowerCase();
      let score = 0;
      if (DUE_HEADER_RE.test(headerText)) score += 3;
      if (TITLE_HEADER_RE.test(headerText)) score += 1;
      if (AUTHOR_HEADER_RE.test(headerText)) score += 1;
      if (RENEW_HEADER_RE.test(headerText)) score += 1;
      if (score > bestScore) {
        best = $t;
        bestScore = score;
      }
    });
    if (!best || bestScore < 3) return null;
    return best;
  }

  /** Header text of a table: first `th` row, or the first `td` row if no `th`. */
  private headerTextOf($: CheerioAPI, $t: Cheerio<DomElement>): string {
    const thRow = $t.find("tr").filter((_, tr) => $(tr).find("th").length > 0).first();
    if (thRow.length > 0) return cleanText(thRow.text());
    const firstRow = $t.find("tr").first();
    return cleanText(firstRow.text());
  }

  private parseLoansTable($: CheerioAPI, table: Cheerio<DomElement>): Loan[] {
    const rows = table.find("tr").toArray();
    if (rows.length === 0) return [];

    let headerCells: DomElement[] | null = null;
    let headerRowIndex = -1;
    for (let i = 0; i < rows.length; i++) {
      const ths = $(rows[i]!).find("th").toArray();
      if (ths.length > 0) {
        // OPEN uses a td for the selection header beside the th labels.
        // Keep every column so header indices still align with data cells.
        headerCells = $(rows[i]!).children("th, td").toArray();
        headerRowIndex = i;
        break;
      }
    }
    if (!headerCells) {
      const tds = $(rows[0]!).find("td").toArray();
      if (tds.length > 0) {
        headerCells = tds;
        headerRowIndex = 0;
      }
    }
    if (!headerCells) return [];

    const headers = headerCells.map((cell) => cleanText($(cell).text()).toLowerCase());
    const dueIdx = headers.findIndex((h) => DUE_HEADER_RE.test(h));
    const titleIdx = headers.findIndex((h) => TITLE_HEADER_RE.test(h));
    const authorIdx = headers.findIndex((h) => AUTHOR_HEADER_RE.test(h));
    const mediaIdx = headers.findIndex((h) => MEDIA_HEADER_RE.test(h));
    const renewIdx = headers.findIndex((h) => RENEW_HEADER_RE.test(h));
    const barcodeIdx = headers.findIndex((h) => BARCODE_HEADER_RE.test(h));

    const loans: Loan[] = [];
    for (let i = headerRowIndex + 1; i < rows.length; i++) {
      const cells = $(rows[i]!).find("td").toArray();
      if (cells.length === 0) continue;
      if (cells.length === 1) {
        const colspan = Number($(cells[0]!).attr("colspan") ?? "1");
        if (colspan > 1 && cleanText($(cells[0]!).text()) === "") continue;
      }

      const cellAt = (idx: number) => (idx >= 0 ? cells[idx] : undefined);
      const titleCell = cellAt(titleIdx);
      const title = titleCell ? cleanText($(titleCell).text()) : "";
      if (!title) continue;

      const authorCell = cellAt(authorIdx);
      const author = authorCell ? cleanText($(authorCell).text()) : "";
      const dueCell = cellAt(dueIdx);
      const dueText = dueCell ? cleanText($(dueCell).text()) : "";
      const dueDate = parseGermanDate(dueText) ?? "";
      const mediaCell = cellAt(mediaIdx);
      const mediaCellText = mediaCell ? cleanText($(mediaCell).text()) : "";
      const mediaType =
        extractMediaType(mediaCellText) ??
        extractMediaTypeFromRowText(cleanText($(rows[i]!).text()));
      const renewCell = cellAt(renewIdx);
      const copyId = this.extractCopyId($, rows[i]!, renewCell);
      const id = copyId ?? `${title}|${dueDate}`;

      loans.push({
        id,
        barcode: this.barcodeCellText($, cellAt(barcodeIdx)),
        title,
        author: author || null,
        mediaType,
        dueDate,
        renewable: null,
        renewalStatus: null,
        library: this.libraryName,
      });
    }
    if (loans.length === 0 && table.find('.extendableRegion input[name$="CopyId"]').length > 0) {
      throw new LibraryError(
        LibraryErrorCode.UNEXPECTED_RESPONSE,
        "Die Entleihungen sind vorhanden, konnten aber nicht gelesen werden. Die Tabellenstruktur hat sich möglicherweise geändert.",
      );
    }
    return loans;
  }

  private barcodeCellText($: CheerioAPI, cell: DomElement | undefined): string | null {
    if (!cell) return null;
    const value = cleanText($(cell).text()).replace(/^(?:barcode|mediennummer|exemplarnummer)\s*:\s*/i, "");
    return value || null;
  }

  /** The account table omits barcodes; enrich from the linked catalogue copy table. */
  private async addBarcodes(
    $: CheerioAPI,
    table: Cheerio<DomElement>,
    loans: Loan[],
  ): Promise<Loan[]> {
    const urls = new Map<string, string>();
    table.find("tr").each((_, row) => {
      const copyId = this.extractCopyId($, row, undefined);
      if (!copyId) return;
      for (const link of $(row).find("a[href]").toArray()) {
        try {
          const url = new URL($(link).attr("href")!, this.baseUrl);
          if (
            url.origin === new URL(this.baseUrl).origin &&
            /\/(?:Mediensuche\/(?:Einfache|Erweiterte)-Suche|Permalink\.aspx)$/i.test(url.pathname) &&
            url.searchParams.get("id")
          ) {
            urls.set(copyId, url.href);
            break;
          }
        } catch {
          // Ignore malformed catalogue links.
        }
      }
    });

    // Fetch each title once per call and bound concurrent requests to the catalogue.
    const pending = [...new Set(loans
      .filter((loan) => !loan.barcode && !this.barcodes.has(loan.id))
      .map((loan) => urls.get(loan.id))
      .filter((url): url is string => Boolean(url)))];
    const pages = new Map<string, CheerioAPI>();
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
      while (next < pending.length) {
        const url = pending[next++]!;
        try {
          const { html } = await this.fetchText(url);
          pages.set(url, cheerio.load(html));
        } catch {
          // Optional metadata must not prevent listing or renewing loans.
        }
      }
    }));

    return loans.map((loan) => {
      const url = urls.get(loan.id);
      const page = url ? pages.get(url) : undefined;
      const uniqueLoan = loans.filter((item) => urls.get(item.id) === url && item.dueDate === loan.dueDate).length === 1;
      const barcode = loan.barcode ?? this.barcodes.get(loan.id) ??
        (page && uniqueLoan ? this.catalogueBarcode(page, loan) : null);
      if (barcode) this.barcodes.set(loan.id, barcode);
      return { ...loan, barcode };
    });
  }

  /** Never guess from copy order: catalogue tables may sort copies differently. */
  private catalogueBarcode($: CheerioAPI, loan: Loan): string | null {
    if (!loan.dueDate) return null;
    const matches: Array<string | null> = [];
    $("table").each((_, table) => {
      const headers = $(table).find("th").map((_, cell) => cleanText($(cell).text())).get();
      const barcodeIdx = headers.findIndex((header) => BARCODE_HEADER_RE.test(header));
      const statusIdx = headers.findIndex((header) => /^status$/i.test(header));
      const dueIdx = headers.findIndex((header) => DUE_HEADER_RE.test(header));
      if (barcodeIdx < 0 || statusIdx < 0 || dueIdx < 0) return;
      $(table).find("tr").each((_, row) => {
        const cells = $(row).find("td").toArray();
        if (cells.length <= Math.max(barcodeIdx, statusIdx, dueIdx)) return;
        const status = cleanText($(cells[statusIdx]!).text()).replace(/^status\s*:\s*/i, "");
        if (!/^entliehen$/i.test(status)) return;
        if (parseGermanDate($(cells[dueIdx]!).text()) !== loan.dueDate) return;
        matches.push(this.barcodeCellText($, cells[barcodeIdx]));
      });
    });
    return matches.length === 1 ? matches[0]! : null;
  }

  private extractCopyId(
    $: CheerioAPI,
    row: DomElement,
    renewCell: DomElement | undefined,
  ): string | null {
    const hiddenCopyId = $(row).find('.extendableRegion input[name$="CopyId"]').first().attr("value");
    if (hiddenCopyId) return hiddenCopyId;

    const scope = renewCell ? $(renewCell) : $(row);
    const checkboxValue = scope.find('input[type="checkbox"][value]').first().attr("value");
    if (checkboxValue) return checkboxValue;
    const href = scope.find("a[href]").first().attr("href");
    if (href) {
      try {
        const url = new URL(href, this.baseUrl);
        const id = url.searchParams.get("id");
        if (id) return id;
      } catch {
        // fall through to returning the raw href
      }
      return href;
    }
    return null;
  }

  /**
   * Loads the authoritative renewal state calculated by the OCLC account
   * service. The static table only contains placeholders and checkboxes, so it
   * cannot be used to decide whether an item is actually renewable.
   *
   * Renewal metadata is optional enrichment: if the service is unavailable or
   * omits an item, that loan remains `renewable: null` rather than being
   * optimistically marked as renewable.
   */
  private async addRenewalStatuses($: CheerioAPI, loans: Loan[]): Promise<Loan[]> {
    const copyIds = $(".extendableRegion")
      .map((_, region) => $(region).find('input[name$="CopyId"]').first().attr("value"))
      .get()
      .filter((value): value is string => Boolean(value));
    const culture = $('.cultureRegion input[name$="Culture"]').first().attr("value") ?? "";
    const userRndId = $('[id$="DivPatronAccountView"] [name$="PatronRndId"]')
      .first()
      .attr("value") ?? "";

    if (loans.length === 0 || copyIds.length === 0 || !culture || !userRndId) return loans;

    const statuses = await this.fetchRenewalStatuses(copyIds, culture, userRndId);
    return loans.map((loan) => {
      const status = statuses.get(loan.id);
      if (!status) return loan;
      return {
        ...loan,
        renewable: status.renewable,
        renewalStatus: status.message,
      };
    });
  }

  private async fetchRenewalStatuses(
    copyIds: string[],
    culture: string,
    userRndId: string,
  ): Promise<Map<string, RenewalStatus>> {
    try {
      const accountUrl = await this.getAccountUrl();
      const serviceUrl = new URL(RENEWAL_SERVICE_PATH, accountUrl).href;
      const response = await this.http.post(
        serviceUrl,
        JSON.stringify({
          portalId: SINDELFINGEN_PORTAL_ID,
          userName: userRndId,
          copyIds: copyIds.join(","),
          culture,
          localResourceFile: RENEWAL_RESOURCE_FILE,
        }),
        "application/json",
      );
      if (!response.ok) return new Map();

      const envelope: unknown = await response.json();
      if (!envelope || typeof envelope !== "object" || !("d" in envelope)) return new Map();
      const results = (envelope as { d?: unknown }).d;
      if (!Array.isArray(results)) return new Map();

      const statuses = new Map<string, RenewalStatus>();
      for (const result of results) {
        if (!result || typeof result !== "object") continue;
        const record = result as Record<string, unknown>;
        const copyId = typeof record.CopyId === "string" ? record.CopyId : "";
        if (!copyId || typeof record.IsExtendable !== "boolean") continue;
        const message =
          typeof record.StatusMessages === "string" && cleanText(record.StatusMessages)
            ? cleanText(record.StatusMessages)
            : null;
        statuses.set(copyId, { renewable: record.IsExtendable, message });
      }
      return statuses;
    } catch {
      return new Map();
    }
  }
}
