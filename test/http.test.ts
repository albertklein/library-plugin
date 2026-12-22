import { describe, expect, it } from "vitest";
import { CookieJar, HttpClient } from "../src/lib/http.js";

function fakeFetch(handler: (url: string, init?: RequestInit) => Response): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return handler(url, init);
  }) as typeof fetch;
}

describe("CookieJar", () => {
  it("stores and replays cookies for the same domain", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url, init) => {
        if (url.includes("/first")) {
          return new Response("ok", {
            headers: { "Set-Cookie": "sid=abc; Path=/; Max-Age=3600" },
          });
        }
        const cookie = new Headers(init?.headers).get("cookie") ?? "";
        return new Response(cookie);
      }),
    );
    await client.get("https://example.com/first");
    const replay = await client.get("https://example.com/other");
    expect(await replay.text()).toContain("sid=abc");
  });

  it("does not leak cookies across domains", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url) => {
        if (url.includes("example.com")) {
          return new Response("ok", { headers: { "Set-Cookie": "sid=abc; Path=/" } });
        }
        return new Response("ok");
      }),
    );
    await client.get("https://example.com/");
    expect(client.jar.headerFor("https://other.com/")).toBe("");
  });

  it("does not send secure cookies over http", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url) =>
        url.startsWith("https:")
          ? new Response("ok", { headers: { "Set-Cookie": "sid=abc; Secure; Path=/" } })
          : new Response("ok"),
      ),
    );
    await client.get("https://example.com/");
    expect(client.jar.headerFor("https://example.com/")).toContain("sid=abc");
    expect(client.jar.headerFor("http://example.com/")).toBe("");
  });

  it("respects the Path attribute", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url) =>
        url.endsWith("/login")
          ? new Response("ok", { headers: { "Set-Cookie": "sid=abc; Path=/cgi-bin" } })
          : new Response("ok"),
      ),
    );
    await client.get("https://example.com/login");
    expect(client.jar.headerFor("https://example.com/cgi-bin/x")).toContain("sid=abc");
    expect(client.jar.headerFor("https://example.com/other")).toBe("");
  });

  it("drops expired cookies", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url) =>
        url.includes("/set")
          ? new Response("ok", { headers: { "Set-Cookie": "sid=abc; Path=/; Max-Age=0" } })
          : new Response("ok"),
      ),
    );
    await client.get("https://example.com/set");
    expect(client.jar.headerFor("https://example.com/")).toBe("");
  });

  it("sends the User-Agent header", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url, init) => {
        const agent = new Headers(init?.headers).get("user-agent") ?? "";
        return new Response(agent);
      }),
    );
    const res = await client.get("https://example.com/");
    expect(await res.text()).toContain("library-mcp");
  });
});

describe("HttpClient post", () => {
  it("sends a urlencoded body and content type", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url, init) => {
        expect(new Headers(init?.headers).get("content-type")).toBe(
          "application/x-www-form-urlencoded",
        );
        expect(init?.body).toBe("a=1&b=2");
        return new Response("ok");
      }),
    );
    await client.post("https://example.com/", "a=1&b=2", "application/x-www-form-urlencoded");
  });
});

describe("HttpClient redirects", () => {
  it("captures cookies from a 302 response and replays them on the redirect", async () => {
    const requests: { url: string; method: string; cookie: string }[] = [];
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url, init) => {
        const cookie = new Headers(init?.headers).get("cookie") ?? "";
        requests.push({ url, method: init?.method ?? "GET", cookie });
        if (url.includes("/login")) {
          return new Response(null, {
            status: 302,
            headers: { Location: "/account", "Set-Cookie": "COPAUTH=session; Path=/; HttpOnly" },
          });
        }
        if (url.includes("/account")) {
          return new Response(`cookie=${cookie}`);
        }
        return new Response("unexpected");
      }),
    );

    const res = await client.post(
      "https://example.com/login",
      "u=1",
      "application/x-www-form-urlencoded",
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toContain("cookie=COPAUTH=session");
    expect(client.jar.headerFor("https://example.com/account")).toContain("COPAUTH=session");
    // The 302 downgraded the POST to a GET for the follow-up request.
    expect(requests.map((r) => r.method)).toEqual(["POST", "GET"]);
    expect(requests[1]?.cookie).toContain("COPAUTH=session");
  });

  it("preserves method and body on 307 redirects", async () => {
    const requests: { method: string; body: string | undefined }[] = [];
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url, init) => {
        requests.push({
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? init.body : undefined,
        });
        if (url.includes("/start")) {
          return new Response(null, { status: 307, headers: { Location: "/end" } });
        }
        return new Response("done");
      }),
    );

    const res = await client.post("https://example.com/start", "a=1", "text/plain");

    expect(await res.text()).toBe("done");
    expect(requests.map((r) => r.method)).toEqual(["POST", "POST"]);
    expect(requests[1]?.body).toBe("a=1");
  });

  it("detects redirect loops", async () => {
    const client = new HttpClient(
      "https://example.com",
      fakeFetch((url) => {
        if (url.includes("/a")) {
          return new Response(null, { status: 302, headers: { Location: "/b" } });
        }
        return new Response(null, { status: 302, headers: { Location: "/a" } });
      }),
    );

    await expect(client.get("https://example.com/a")).rejects.toThrow("Redirect loop");
  });

  it("stops after too many redirects", async () => {
    let hops = 0;
    const client = new HttpClient(
      "https://example.com",
      fakeFetch(() => {
        hops += 1;
        return new Response(null, { status: 302, headers: { Location: `/hop/${hops}` } });
      }),
    );

    await expect(client.get("https://example.com/start")).rejects.toThrow("Too many redirects");
  });
});

describe("OPAC request boundaries", () => {
  it.each(["http://example.com", "https://user:fixture@example.com", "invalid"])(
    "rejects an unsafe base URL (%s)", (base) => {
      expect(() => new HttpClient(base)).toThrow("HTTPS library origin");
    },
  );

  it("allows an equivalent HTTPS origin with a normalized host and port", async () => {
    const requests: string[] = [];
    const client = new HttpClient("https://example.com/catalogue", fakeFetch((url) => {
      requests.push(url);
      if (requests.length === 1) {
        return new Response(null, { status: 308, headers: { Location: "https://EXAMPLE.COM:443/end" } });
      }
      return new Response("done");
    }));
    expect(await (await client.get("https://example.com/start")).text()).toBe("done");
    expect(requests).toEqual(["https://example.com/start", "https://example.com/end"]);
  });

  it.each([301, 302, 303, 307, 308])("stops a cross-origin %i before the next request", async (status) => {
    const requests: string[] = [];
    const client = new HttpClient("https://example.com", fakeFetch((url) => {
      requests.push(url);
      return new Response(null, { status, headers: { Location: "//other.example/login" } });
    }));
    await expect(client.post("https://example.com/login", "fixture", "text/plain"))
      .rejects.toThrow("origin");
    expect(requests).toEqual(["https://example.com/login"]);
  });

  it.each(["http://example.com/", "https://example.com:8443/", "https://user@example.com/"])(
    "checks every hop including %s", async (target) => {
      const requests: string[] = [];
      const client = new HttpClient("https://example.com", fakeFetch((url) => {
        requests.push(url);
        return new Response(null, {
          status: 307, headers: { Location: requests.length === 1 ? "/step" : target },
        });
      }));
      await expect(client.get("https://example.com/start")).rejects.toThrow("origin");
      expect(requests).toEqual(["https://example.com/start", "https://example.com/step"]);
    },
  );
});

describe("library cookie scope", () => {
  const source = "https://opac.example.org/account/login";
  function jarWith(attributes: string) {
    const jar = new CookieJar();
    jar.storeFromHeaders(new Headers({ "Set-Cookie": "sid=fixture" + attributes }), source);
    return jar;
  }

  it.each(["", "; Domain=.OPAC.EXAMPLE.ORG"])("keeps cookies on the issuing host (%s)", (attrs) => {
    const jar = jarWith(attrs);
    expect(jar.headerFor(source)).toBe("sid=fixture");
    expect(jar.headerFor("https://child.opac.example.org/account/login")).toBe("");
  });

  it.each(["other.example", "example.org", "org", "opac.example.org.evil.example"])(
    "rejects a Domain other than the issuing host (%s)", (domain) => {
      const jar = jarWith("; Domain=" + domain);
      expect(jar.headerFor(source)).toBe("");
      expect(jar.headerFor("https://" + domain + "/account/login")).toBe("");
    },
  );

  it.each(["", "; Path=/account", "; Path=invalid"])("matches directory boundaries (%s)", (attrs) => {
    const jar = jarWith(attrs);
    expect(jar.headerFor("https://opac.example.org/account")).toBe("sid=fixture");
    expect(jar.headerFor("https://opac.example.org/account/items")).toBe("sid=fixture");
    expect(jar.headerFor("https://opac.example.org/accounts")).toBe("");
    expect(jar.headerFor("https://opac.example.org/")).toBe("");
  });
});
