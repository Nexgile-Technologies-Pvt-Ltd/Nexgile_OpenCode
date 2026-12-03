/**
 * The page-health line (BRW-06). The cases and their expected lines are the Nexgile Coding Agent's
 * own (`src/shared/__tests__/browserPageHealth.spec.ts`), so the line reads the same in both apps.
 */
import { describe, it, expect } from 'bun:test'

import type { BrowserDiagnosticFacts } from '../browser-diagnostics'
import {
  PAGE_HEALTH_LABEL,
  PAGE_HEALTH_MAX_CHARS,
  PAGE_SPEED_MAX_CHARS,
  PAGE_SPEED_NOTE,
  PageHealthTally,
  PageSpeedTally,
  formatPageSpeedMetric,
  isPageSpeedMetric,
  pageSpeedRating,
  emptyPageHealth,
  formatPageHealth,
  isAppAddress,
  isBrowserFaviconRequest,
  isPageHealthClean,
  pageHealthRequest,
  pageHealthUrl,
  type PageHealthSummary,
  formatPageHealthNotRead,
} from '../browser-page-health'

const PAGE = "http://127.0.0.1:4780/broken"

const consoleLine = (text: string, level: "error" | "warning" = "error"): BrowserDiagnosticFacts => ({
  level,
  kind: "console",
  text,
  pageUrl: PAGE,
})
const pageError = (text: string): BrowserDiagnosticFacts => ({
  level: "error",
  kind: "page-error",
  text,
  pageUrl: PAGE,
})
const failed = (url: string, status: number, method = "GET"): BrowserDiagnosticFacts => ({
  level: "error",
  kind: "request",
  text: `Failed to load resource: the server responded with a status of ${status} (Whatever)`,
  url,
  method,
  status,
  pageUrl: PAGE,
})
const blocked = (url: string): BrowserDiagnosticFacts => ({
  level: "blocked",
  kind: "blocked",
  text: "Blocked: https://ads.example.com",
  url,
  pageUrl: PAGE,
})

/** The fixture's /broken page, as the browser process reports it. */
function brokenPage(tally: PageHealthTally): void {
  tally.note(consoleLine("Fixture: console error on load"))
  tally.note(pageError("Fixture: uncaught error on load"))
  tally.note(failed("http://127.0.0.1:4780/missing.js", 404))
  tally.note(failed("http://127.0.0.1:4780/api/items?fail=1", 500))
}

describe("formatPageHealth", () => {
  it("says no errors when nothing went wrong", () => {
    expect(formatPageHealth(emptyPageHealth())).toBe("Page health since the last step: no errors.")
  })

  it("counts the /broken page's console error, page error and two failed requests, naming them", () => {
    const tally = new PageHealthTally()
    brokenPage(tally)

    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500).",
    )
  })

  it("uses plurals and leaves out what did not happen", () => {
    const tally = new PageHealthTally()
    tally.note(consoleLine("a"))
    tally.note(consoleLine("b"))
    tally.note(pageError("c"))
    tally.note(pageError("d"))
    tally.note(pageError("e"))

    expect(formatPageHealth(tally.take())).toBe("Page health since the last step: 2 console errors, 3 page errors.")

    tally.note(failed("http://127.0.0.1:4780/x.css", 404))
    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: 1 failed request (GET /x.css 404).",
    )
  })

  it("names blocked requests apart, never as failed requests", () => {
    const tally = new PageHealthTally()
    tally.note(consoleLine("Fixture: console error on load"))
    tally.note(blocked("https://ads.example.com/x.js"))

    const summary = tally.take()
    expect(summary.failedRequests).toBe(0)
    expect(summary.blockedRequests).toBe(1)
    expect(formatPageHealth(summary)).toBe(
      "Page health since the last step: 1 console error, 1 request blocked by the site rules (https://ads.example.com/x.js).",
    )
  })

  it("says no errors before the blocked requests when they are all there is", () => {
    const tally = new PageHealthTally()
    tally.note(blocked("https://ads.example.com/x.js"))
    tally.note(blocked("https://ads.example.com/y.js"))

    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: no errors, 2 requests blocked by the site rules (https://ads.example.com/x.js, https://ads.example.com/y.js).",
    )
  })

  it("does not count console warnings", () => {
    const tally = new PageHealthTally()
    tally.note(consoleLine("deprecated", "warning"))

    expect(formatPageHealth(tally.take())).toBe("Page health since the last step: no errors.")
  })

  it("lists at most five requests, then and N more", () => {
    const tally = new PageHealthTally()

    for (let index = 1; index <= 8; index++) {
      tally.note(failed(`http://127.0.0.1:4780/img/${index}.png`, 404))
    }

    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: 8 failed requests (GET /img/1.png 404, GET /img/2.png 404, GET /img/3.png 404, GET /img/4.png 404, GET /img/5.png 404 and 3 more).",
    )
  })

  it("counts every request even past the ones it remembers by name", () => {
    const tally = new PageHealthTally()

    for (let index = 0; index < 120; index++) {
      tally.note(failed(`http://127.0.0.1:4780/${index}`, 500))
    }

    const summary = tally.take()
    expect(summary.failedRequests).toBe(120)
    expect(summary.failed.length).toBeLessThan(120)
    expect(formatPageHealth(summary)).toContain("120 failed requests (")
    expect(formatPageHealth(summary)).toContain(" and 115 more).")
  })

  it("names a network failure by Chrome's error, and a request of another origin in full", () => {
    const tally = new PageHealthTally()
    tally.note({
      level: "error",
      kind: "request",
      text: "Failed to load resource: net::ERR_CONNECTION_REFUSED",
      url: "http://127.0.0.1:9/api",
      method: "POST",
      failure: "net::ERR_CONNECTION_REFUSED",
      pageUrl: PAGE,
    })

    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: 1 failed request (POST http://127.0.0.1:9/api net::ERR_CONNECTION_REFUSED).",
    )
  })

  it("reads the status from Chrome's line when the request was not matched", () => {
    const tally = new PageHealthTally()
    tally.note({
      level: "error",
      kind: "request",
      text: "Failed to load resource: the server responded with a status of 502 (Bad Gateway)",
      url: "http://127.0.0.1:4780/api/orders",
      pageUrl: PAGE,
    })

    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: 1 failed request (/api/orders 502).",
    )
  })

  it("keeps the line within 600 characters by naming fewer requests", () => {
    const summary: PageHealthSummary = {
      ...emptyPageHealth(),
      consoleErrors: 3,
      failedRequests: 5,
      failed: Array.from({ length: 5 }, (_, index) => ({
        method: "GET",
        url: `https://cdn.example.com/${"a".repeat(200)}/${index}.js`,
        status: 404,
        pageUrl: PAGE,
      })),
      blockedRequests: 5,
      blocked: Array.from({ length: 5 }, (_, index) => ({
        url: `https://ads.example.com/${"b".repeat(200)}/${index}.js`,
        pageUrl: PAGE,
      })),
    }

    const line = formatPageHealth(summary)
    expect(line.length).toBeLessThanOrEqual(PAGE_HEALTH_MAX_CHARS)
    expect(line).toMatch(
      /^Page health since the last step: 3 console errors, 5 failed requests \(GET https:\/\/cdn/,
    )
    expect(line).toContain("more")
    expect(line.endsWith(".")).toBe(true)
  })

  it("takes another label for a rerun's journeys", () => {
    expect(formatPageHealth(emptyPageHealth(), "Page health of home.spec.ts")).toBe(
      "Page health of home.spec.ts: no errors.",
    )
  })
})

describe("PageHealthTally", () => {
  it("starts again after each take", () => {
    const tally = new PageHealthTally()
    brokenPage(tally)

    expect(isPageHealthClean(tally.take())).toBe(false)
    expect(isPageHealthClean(tally.take())).toBe(true)
    expect(formatPageHealth(tally.take())).toBe("Page health since the last step: no errors.")
  })

  it("peek keeps the tally", () => {
    const tally = new PageHealthTally()
    tally.note(pageError("x"))

    expect(tally.peek().pageErrors).toBe(1)
    expect(tally.take().pageErrors).toBe(1)
  })

  it("counts a diagnostic without a kind by its level, as the panel does", () => {
    const tally = new PageHealthTally()
    tally.note({ level: "error", text: "old host line" })
    tally.note({ level: "blocked", text: "Blocked: https://x.example", url: "https://x.example/a" })

    const summary = tally.take()
    expect(summary.consoleErrors).toBe(1)
    expect(summary.blockedRequests).toBe(1)
  })
})

describe("what the session did itself (BT-14, #954)", () => {
  it("lists a response its mock gave, or a failure while offline, marked after the outcome and never counted", () => {
    const tally = new PageHealthTally()
    tally.note({ ...failed("http://127.0.0.1:4780/api/items", 500), answeredBy: "mock" })
    tally.note({
      level: "error",
      kind: "request",
      text: "Failed to load resource: net::ERR_INTERNET_DISCONNECTED",
      url: "http://127.0.0.1:4780/api/items",
      method: "GET",
      failure: "net::ERR_INTERNET_DISCONNECTED",
      pageUrl: "http://127.0.0.1:4780/items",
      answeredBy: "offline",
    })

    const summary = tally.take()
    expect(summary.failedRequests).toBe(0)
    expect(summary.answeredRequests).toBe(2)
    expect(isPageHealthClean(summary)).toBe(false)
    expect(formatPageHealth(summary)).toBe(
      "Page health since the last step: no errors, 2 requests not counted (GET /api/items 500 (mocked), GET /api/items net::ERR_INTERNET_DISCONNECTED (offline)).",
    )
  })

  it("keeps the app's own failures counted beside them", () => {
    const tally = new PageHealthTally()
    tally.note(failed("http://127.0.0.1:4780/missing.js", 404))
    tally.note({ ...failed("http://127.0.0.1:4780/api/items", 500), answeredBy: "mock" })

    expect(formatPageHealth(tally.take())).toBe(
      "Page health since the last step: 1 failed request (GET /missing.js 404), 1 request not counted (GET /api/items 500 (mocked)).",
    )
  })

  it("names fewer of the session's own requests first when the line is too long", () => {
    const tally = new PageHealthTally()

    for (let index = 0; index < 5; index++) {
      tally.note(failed(`http://127.0.0.1:4780/${"x".repeat(100)}/${index}.js`, 404))
      tally.note({ ...failed(`http://127.0.0.1:4780/${"y".repeat(100)}/${index}`, 500), answeredBy: "mock" })
    }

    const line = formatPageHealth(tally.take())
    expect(line.length).toBeLessThanOrEqual(PAGE_HEALTH_MAX_CHARS)
    expect(line).toContain("5 failed requests (GET /xxx")
    expect(line).toContain("5 requests not counted")
  })

  it("a line read from a journey's trace, which knows no marks, still formats", () => {
    const { answeredRequests: _count, answered: _list, ...withoutMarks } = emptyPageHealth()
    expect(formatPageHealth(withoutMarks as PageHealthSummary)).toBe("Page health since the last step: no errors.")
  })
})

describe("pageHealthUrl / pageHealthRequest", () => {
  it("shows path and query on the page's own origin, the full URL elsewhere, no fragment", () => {
    expect(pageHealthUrl("http://127.0.0.1:4780/api/items?fail=1#x", PAGE)).toBe("/api/items?fail=1")
    expect(pageHealthUrl("http://127.0.0.1:4781/api/items", PAGE)).toBe("http://127.0.0.1:4781/api/items")
    expect(pageHealthUrl("https://ads.example.com/x.js")).toBe("https://ads.example.com/x.js")
  })

  it("cuts a URL to 120 characters", () => {
    const shown = pageHealthUrl(`/${"z".repeat(300)}`)
    expect(shown).toHaveLength(120)
    expect(shown.endsWith("…")).toBe(true)
  })

  it("leaves out what it does not know", () => {
    expect(pageHealthRequest({ url: "http://127.0.0.1:4780/a", pageUrl: PAGE })).toBe("/a")
    expect(pageHealthRequest({ url: "http://127.0.0.1:4780/a", method: "PUT", status: 409, pageUrl: PAGE })).toBe(
      "PUT /a 409",
    )
  })
})

describe("formatPageHealthNotRead", () => {
  it("says why nothing was counted, never a number (a rerun journey's unknown trace, BT-2)", () => {
    expect(formatPageHealthNotRead("trace format not recognised", "Page health")).toBe(
      "Page health: not read (trace format not recognised).",
    )
    expect(formatPageHealthNotRead("the trace could not be read")).toBe(
      "Page health since the last step: not read (the trace could not be read).",
    )
  })
})

describe("isBrowserFaviconRequest", () => {
  it("is the root /favicon.ico of any web origin, without a query", () => {
    expect(isBrowserFaviconRequest("http://127.0.0.1:4780/favicon.ico")).toBe(true)
    expect(isBrowserFaviconRequest("https://shop.example.com/favicon.ico")).toBe(true)
    expect(isBrowserFaviconRequest("http://localhost:5173/favicon.ico#x")).toBe(true)
  })

  it("is no other address", () => {
    expect(isBrowserFaviconRequest("http://127.0.0.1:4780/favicon.ico?v=2")).toBe(false)
    expect(isBrowserFaviconRequest("http://127.0.0.1:4780/static/favicon.ico")).toBe(false)
    expect(isBrowserFaviconRequest("http://127.0.0.1:4780/favicon.png")).toBe(false)
    expect(isBrowserFaviconRequest("http://127.0.0.1:4780/missing.js")).toBe(false)
    expect(isBrowserFaviconRequest("file:///favicon.ico")).toBe(false)
    expect(isBrowserFaviconRequest("favicon.ico")).toBe(false)
    expect(isBrowserFaviconRequest("")).toBe(false)
  })
})

describe("isAppAddress (BT-3, #942)", () => {
  const page = "http://127.0.0.1:4780/other-origin"

  it("is the page's own origin", () => {
    expect(isAppAddress("http://127.0.0.1:4780/api/items?fail=1", page)).toBe(true)
    expect(isAppAddress("https://shop.example.com/api/cart", "https://shop.example.com/cart")).toBe(true)
  })

  it("is any loopback address on any port, another origin than the page's included", () => {
    // The fixture's /other-origin: the page on 127.0.0.1 calls localhost, a different origin.
    expect(isAppAddress("http://localhost:4780/api/items?fail=1", page)).toBe(true)
    expect(isAppAddress("http://localhost:8080/api/items", "http://localhost:5173/")).toBe(true)
    expect(isAppAddress("http://127.0.0.2:3000/x", page)).toBe(true)
    expect(isAppAddress("http://[::1]:8080/api", page)).toBe(true)
    expect(isAppAddress("http://app.localhost:3000/api", page)).toBe(true)
    expect(isAppAddress("http://localhost:8080/api")).toBe(true)
  })

  it("is the project's environments", () => {
    expect(
      isAppAddress("https://api.staging.shop.example/cart", "https://staging.shop.example/", [
        "https://api.staging.shop.example",
      ]),
    ).toBe(true)
    expect(isAppAddress("https://api.staging.shop.example/cart", undefined, ["not a url", ""])).toBe(false)
  })

  it("is never another site, or what is not a web address", () => {
    expect(isAppAddress("https://ads.example.com/x.js", page)).toBe(false)
    expect(isAppAddress("https://shop.example.com:8443/api", "https://shop.example.com/")).toBe(false)
    expect(isAppAddress("http://192.168.1.10:8080/api", page)).toBe(false)
    expect(isAppAddress("http://localhost.example.com/api", page)).toBe(false)
    expect(isAppAddress("file:///tmp/x.json", page)).toBe(false)
    expect(isAppAddress("/api/items", page)).toBe(false)
  })
})

describe("page speed (BT-17, #959)", () => {
  const SLOW = "http://127.0.0.1:4780/slow"

  it("rates each metric by web-vitals' own thresholds, the edges included", () => {
    expect(pageSpeedRating("LCP", 2500)).toBe("good")
    expect(pageSpeedRating("LCP", 2501)).toBe("needs-improvement")
    expect(pageSpeedRating("LCP", 4000)).toBe("needs-improvement")
    expect(pageSpeedRating("LCP", 4540)).toBe("poor")
    expect(pageSpeedRating("CLS", 0.1)).toBe("good")
    expect(pageSpeedRating("CLS", 0.25)).toBe("needs-improvement")
    expect(pageSpeedRating("CLS", 0.267)).toBe("poor")
    expect(pageSpeedRating("INP", 200)).toBe("good")
    expect(pageSpeedRating("INP", 500)).toBe("needs-improvement")
    expect(pageSpeedRating("INP", 608)).toBe("poor")
  })

  it("writes LCP in seconds with one decimal, CLS with two, INP in whole milliseconds", () => {
    expect(formatPageSpeedMetric("LCP", 4540, "poor")).toBe("LCP 4.5 s (poor)")
    expect(formatPageSpeedMetric("CLS", 0.2667, "poor")).toBe("CLS 0.27 (poor)")
    expect(formatPageSpeedMetric("INP", 607.6, "poor")).toBe("INP 608 ms (poor)")
    expect(formatPageSpeedMetric("LCP", 3100, "needs-improvement")).toBe("LCP 3.1 s (needs improvement)")
  })

  it("knows only LCP, CLS and INP", () => {
    expect(["LCP", "CLS", "INP"].every(isPageSpeedMetric)).toBe(true)
    expect(["TTFB", "FCP", "FID", "", 1, undefined].some(isPageSpeedMetric)).toBe(false)
  })

  it("says nothing while every metric is good", () => {
    const tally = new PageSpeedTally<string>()
    tally.note("p", "load-1", SLOW, "LCP", 900)
    tally.note("p", "load-1", SLOW, "CLS", 0.02)
    tally.note("p", "load-1", SLOW, "INP", 48)

    expect(tally.take()).toBe("")
  })

  it("names the metrics that left good, the first sentence of a session with how they were measured", () => {
    const tally = new PageSpeedTally<string>()
    tally.note("p", "load-1", SLOW, "LCP", 120)
    tally.note("p", "load-1", SLOW, "CLS", 0.2667)
    tally.note("p", "load-1", SLOW, "LCP", 4540)

    expect(tally.take()).toBe(
      `Page speed of /slow (${PAGE_SPEED_NOTE}): LCP 4.5 s (poor), CLS 0.27 (poor).`,
    )
    // Nothing new: nothing said.
    expect(tally.take()).toBe("")

    // A new metric of the same load: only it, and no note now.
    tally.note("p", "load-1", SLOW, "INP", 608)
    expect(tally.take()).toBe("Page speed of /slow: INP 608 ms (poor).")
  })

  it("says a metric again only when its rating changes, keeping the latest value", () => {
    const tally = new PageSpeedTally<string>()
    tally.note("p", "load-1", SLOW, "CLS", 0.15)
    expect(tally.take()).toContain("CLS 0.15 (needs improvement)")

    // Worse, but the same rating: not said again.
    tally.note("p", "load-1", SLOW, "CLS", 0.2)
    expect(tally.take()).toBe("")

    // Now poor: said, with the latest value.
    tally.note("p", "load-1", SLOW, "CLS", 0.3)
    tally.note("p", "load-1", SLOW, "CLS", 0.31)
    expect(tally.take()).toBe("Page speed of /slow: CLS 0.31 (poor).")
  })

  it("starts afresh on a new load of the page, and drops a late report of an earlier one", () => {
    const tally = new PageSpeedTally<string>()
    tally.note("p", "load-1", SLOW, "LCP", 4540)
    expect(tally.take()).toContain("LCP 4.5 s (poor)")

    tally.note("p", "load-2", SLOW, "LCP", 4610)
    expect(tally.take()).toBe("Page speed of /slow: LCP 4.6 s (poor).")

    // A report the first load sent late changes nothing.
    tally.note("p", "load-1", SLOW, "CLS", 0.5)
    expect(tally.take()).toBe("")

    // A good new load says nothing, and the old load's poor value is gone with it.
    tally.note("p", "load-3", "http://127.0.0.1:4780/", "LCP", 300)
    expect(tally.take()).toBe("")
  })

  it("keeps pages apart, and forgets a page that closed", () => {
    const tally = new PageSpeedTally<string>()
    tally.note("a", "a-1", SLOW, "LCP", 4540)
    tally.note("b", "b-1", "http://127.0.0.1:4780/items", "INP", 320)

    expect(tally.take()).toBe(
      `Page speed of /slow (${PAGE_SPEED_NOTE}): LCP 4.5 s (poor). Page speed of /items: INP 320 ms (needs improvement).`,
    )

    tally.note("a", "a-1", SLOW, "CLS", 0.4)
    tally.forget("a")
    expect(tally.take()).toBe("")
  })

  it("ignores a report it cannot use", () => {
    const tally = new PageSpeedTally<string>()
    tally.note("p", "", SLOW, "LCP", 4540)
    tally.note("p", "load-1", SLOW, "LCP", Number.NaN)
    tally.note("p", "load-1", SLOW, "LCP", -1)
    tally.note("p", "load-1", SLOW, "LCP", Number.POSITIVE_INFINITY)

    expect(tally.take()).toBe("")
  })

  it("leaves a page that does not fit for the next line, saying nothing of it now", () => {
    const tally = new PageSpeedTally<string>()
    const long = (n: number) => `http://127.0.0.1:4780/${String(n).repeat(60)}`

    for (let n = 1; n <= 5; n++) {
      tally.note(`p${n}`, `load-${n}`, long(n), "LCP", 4540)
    }

    const first = tally.take()
    expect(first.length).toBeLessThanOrEqual(PAGE_SPEED_MAX_CHARS)
    const said = first.match(/Page speed of /g)?.length ?? 0
    expect(said).toBeGreaterThan(0)
    expect(said).toBeLessThan(5)

    // The rest come in the next line.
    const second = tally.take()
    expect((second.match(/Page speed of /g)?.length ?? 0) + said).toBeLessThanOrEqual(5)
    expect(second).not.toBe("")
  })

  it("ends the page-health line with the speed, after the counts, and never cuts it", () => {
    const speed = "Page speed of /slow: LCP 4.5 s (poor), CLS 0.27 (poor)."

    expect(formatPageHealth(emptyPageHealth(), PAGE_HEALTH_LABEL, speed)).toBe(
      `${PAGE_HEALTH_LABEL}: no errors. ${speed}`,
    )
    expect(formatPageHealth(emptyPageHealth())).toBe(`${PAGE_HEALTH_LABEL}: no errors.`)

    // A long list of failed requests is shortened; the speed is whole.
    const summary: PageHealthSummary = {
      ...emptyPageHealth(),
      failedRequests: 30,
      failed: Array.from({ length: 30 }, (_, n) => ({
        method: "GET",
        url: `http://127.0.0.1:4780/api/item/${n}/with/a/long/path`,
        pageUrl: SLOW,
        status: 500,
      })),
    }
    const line = formatPageHealth(summary, PAGE_HEALTH_LABEL, speed)
    expect(line).toContain("30 failed requests")
    expect(line.endsWith(` ${speed}`)).toBe(true)
    expect(line.length).toBeLessThanOrEqual(PAGE_HEALTH_MAX_CHARS)
  })
})
