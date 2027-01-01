import type { Browser } from '@playwright/test'

/**
 * Firefox's launch options for both web suites (`playwright.config.ts`, `dev-runner/playwright.config.ts`).
 *
 * The app's `Cross-Origin-Opener-Policy` (WEB-10) moves a tab to a new browsing context group, and
 * Playwright's Firefox driver then often loses the navigation: `page.goto` waits for a `load` the
 * page has already fired (`readyState` complete, the page's own `load` event seen). Measured against
 * the built app's sign-in page with a fresh context each time: 25 to 28 of 100 navigations never
 * resolved with the header, 0 of 200 with it removed by a proxy, and 0 of 160 with the header kept
 * and this preference set. The preference turns off only Firefox's handling of that header, in
 * test browsers; Chromium and WebKit still run every test with it, and the header tests
 * (`build/__tests__/security-headers.test.ts`, `scripts/__tests__/serve-dist.test.ts`) check that it is sent.
 */
export const FIREFOX_LAUNCH_OPTIONS = {
  firefoxUserPrefs: { 'browser.tabs.remote.useCrossOriginOpenerPolicy': false },
}

/** Runs in the page before its own scripts. */
function logErrorsInWords(): void {
  const { error } = console
  const inWords = (one: unknown): unknown => {
    if (one instanceof Event) return `${one.type} event of ${Object.prototype.toString.call(one.target)}`
    // also what came over a line and is only like an error
    return one instanceof Error || (typeof one === 'object' && typeof (one as Error | null)?.message === 'string') ? `${(one as Error).name}: ${(one as Error).message}` : one
  }
  console.error = (...said: unknown[]) => error.apply(console, said.map(inWords))
}

/**
 * The same browser. Of an `Error` that a page logs, Playwright gets only the word "Error" from Firefox (or
 * "JSHandle@object"), so the console guard could not tell a part of the app that a navigation cut off, which React logs
 * and `DEFAULT_CONSOLE_ALLOW` (`guards.ts`) lets through, from one that broke. Its pages write the words themselves.
 */
export function withErrorsInWords(browser: Browser): Browser {
  if (browser.browserType().name() !== 'firefox') return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(logErrorsInWords)
    return context
  }
  return browser
}

/**
 * The same browser. A phone in Firefox is its size and a finger: Playwright's Firefox has no `isMobile` and refuses a context that asks for
 * it. A page finds the finger with `pointer: coarse` there as in the other two.
 */
export function withPhones(browser: Browser): Browser {
  if (browser.browserType().name() !== 'firefox') return browser
  const { newContext } = browser
  browser.newContext = (options) => newContext.call(browser, options && { ...options, isMobile: undefined })
  return browser
}

/** Runs in the page before its own scripts. A recording that may begin goes on without its sound. */
function playMuted(): void {
  const { play } = HTMLMediaElement.prototype
  HTMLMediaElement.prototype.play = function () {
    // only now: a muted one may begin where the browser stops one with sound
    const going = play.call(this)
    this.muted = true
    return going
  }
  // one that begins by itself (`autoplay`)
  addEventListener('play', ({ target }) => void ((target as HTMLMediaElement).muted = true), true)
}

/**
 * The same browser. A machine of the pipeline has no sound card. There Firefox ends a recording that has only sound with an error when it
 * begins (`NS_ERROR_DOM_MEDIA_MEDIASINK_ERR`), and plays a muted one; the other two browsers play both.
 */
export function withoutSound(browser: Browser): Browser {
  if (browser.browserType().name() !== 'firefox') return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(playMuted)
    return context
  }
  return browser
}

/** Runs in the page before its own scripts. A paste finds the types that the last Copy or Cut of the same words gave beside the text and the page. */
function keepOwnTypes(): void {
  const KEPT = 'e2e:own-clipboard-types'
  const proto = DataTransfer.prototype
  const { getData } = proto
  const typesOf = Object.getOwnPropertyDescriptor(proto, 'types')!.get as () => readonly string[]
  // of the paste that is read now
  let own: Record<string, string> | null = null
  proto.getData = function (type) {
    return getData.call(this, type) || own?.[type] || ''
  }
  Object.defineProperty(proto, 'types', {
    configurable: true,
    enumerable: true,
    get(this: DataTransfer) {
      const types = typesOf.call(this)
      return own ? [...new Set([...Object.keys(own), ...types])] : types
    },
  })
  // on the window: after the page wrote what is copied, and before it reads what is pasted
  for (const type of ['copy', 'cut']) {
    addEventListener(type, (event) => {
      const { clipboardData: data, isTrusted } = event as ClipboardEvent
      if (!data || !isTrusted) return
      const lost = typesOf.call(data).filter(one => !['text/plain', 'text/html', 'text/uri-list', 'Files'].includes(one))
      if (lost.length === 0) localStorage.removeItem(KEPT)
      else localStorage.setItem(KEPT, JSON.stringify({ text: getData.call(data, 'text/plain'), own: Object.fromEntries(lost.map(one => [one, getData.call(data, one)])) }))
    })
  }
  addEventListener('paste', (event) => {
    const { clipboardData: data, isTrusted } = event as ClipboardEvent
    const kept = data && isTrusted && JSON.parse(localStorage.getItem(KEPT) ?? 'null') as { text: string; own: Record<string, string> } | null
    if (!kept || kept.text !== getData.call(data, 'text/plain')) return
    own = kept.own
    setTimeout(() => { own = null })
  }, true)
}

/**
 * The same browser. Firefox without a window, as the tests run it, has a clipboard of its own that keeps the text and the page of a copy
 * and loses a type of the app (`application/x-nexgile-document`, a copied part of a document as it was). With a window Firefox keeps it,
 * as the other two browsers do (measured in Firefox 155, on the same page and after a load).
 */
export function withOwnTypes(browser: Browser): Browser {
  if (browser.browserType().name() !== 'firefox') return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(keepOwnTypes)
    return context
  }
  return browser
}
