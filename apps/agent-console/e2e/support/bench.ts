/** The real Runtime for a worker: `apps/agent-runtime/src/__tests__/bench.ts` in a program of its own, and what a test tells it. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { test as base, type Browser, type BrowserContext } from '@playwright/test'
import { composedTyping, withComposedTyping } from '@nexgile/ui/composed-typing'
import { savesSigns } from '@nexgile/ui/from-right-looks'
import { withJumps } from '@nexgile/ui/jumps'
import { lateAnswers, withLateAnswers } from '@nexgile/ui/late-answers'
import { lateDrawing, withLateDrawing } from '@nexgile/ui/late-drawing'
import { looksAtEnd } from '@nexgile/ui/looks-at-end'
import { lowWindow, withLowWindow } from '@nexgile/ui/low-window'
import { linksIn, openFirst } from '@nexgile/ui/opened-first'
import { withOpeningAgain } from '@nexgile/ui/opens-again'
import { withScrollBars } from '@nexgile/ui/scroll-bars'
import { withCloseTargets } from '@nexgile/ui/close-targets'
import { withWideText } from '@nexgile/ui/wide-text'
import { withWritingOn } from '@nexgile/ui/writes-on'
import { withWrongClock, wrongClock } from '@nexgile/ui/wrong-clock'

type Roles = Record<string, string[]>

/** The mode in which every new part is on: `NEXGILE_TEST_PARTS=all` (docs/agents/new-parts.md#tests-with-every-part-on). */
export const ALL_ON = process.env.NEXGILE_TEST_PARTS === 'all'

export class Bench {
  constructor(
    /** Where people open the Runtime, `http://127.0.0.1:…/agents`. */
    readonly address: string,
    readonly signIn: string,
    private readonly control: string,
    private readonly browser: Browser,
  ) {}

  private readonly opened = new Set<string>()

  async tell(deed: string, input: object = {}): Promise<any> {
    const response = await fetch(`${this.control}/${deed}`, { method: 'POST', body: JSON.stringify(input) })
    if (!response.ok) throw new Error(`${deed}: ${await response.text()}`)
    const answer = await response.text()
    if (process.env.NEXGILE_E2E_OPENED_FIRST) await this.openFirst(answer)
    return JSON.parse(answer)
  }

  /** With `NEXGILE_E2E_OPENED_FIRST` a mail system opens each link that the bench gives, such as those of an email, before its person does (`@nexgile/ui/opened-first`). */
  private async openFirst(answer: string): Promise<void> {
    const links = linksIn(answer, [this.address]).filter((link) => !this.opened.has(link))
    for (const link of links) this.opened.add(link)
    if (links.length > 0) await openFirst(this.browser, links)
  }

  /** Until the test is over, these areas have only the parts that the settings of the bench write, also in the mode "all on": for a test that is about a part that is off. */
  async asWritten(...areas: string[]): Promise<void> {
    await this.tell('asWritten', { areas })
  }

  /** Signs a new person in, without the way over the sign-in service. */
  async signInAs(context: BrowserContext, name: string, roles: Roles, more: { /** Of the sign-in service. */ groups?: string[]; email?: string } = {}): Promise<{ id: string }> {
    const { id, cookie } = await this.tell('person', { name, roles, ...more })
    await context.addCookies([cookie])
    return { id }
  }
}

/** What nginx answers to a request that is larger than its limit, which is 1 MB until somebody raises it. The Runtime hears nothing of it. */
export const TOO_LARGE_FOR_NGINX = { status: 413, contentType: 'text/html', body: '<html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body>\r\n<center><h1>413 Request Entity Too Large</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n' }

export const test = base.extend<{ quiet: void; everyPart: void; isRefusal: RegExp | null }, { bench: Bench }>({
  /** With `NEXGILE_E2E_LATE_DRAWING=120` the Console draws each answer that much later, as on a slow computer. With `NEXGILE_E2E_LATE_ANSWERS=900` each comes up to that much later, as over a slow line. With `NEXGILE_E2E_WRONG_CLOCK=120` the computer of the person is two hours ahead. With `NEXGILE_E2E_WIDE_TEXT=<file>` each page says what it loses with wider spaces. With `NEXGILE_E2E_SCROLL_BARS=<file>` a scroll bar takes room as on Windows, and each page says what goes wrong with it. */
  browser: [async ({ browser }, use) => use(withCloseTargets(withScrollBars(withLowWindow(withOpeningAgain(withWritingOn(withComposedTyping(withJumps(withWideText(withWrongClock(withLateAnswers(withLateDrawing(browser, lateDrawing()), lateAnswers()), wrongClock()))), composedTyping()))), lowWindow())))), { scope: 'worker' }],
  bench: [
    async ({ browser }, use) => {
      const child = spawn('bun', [resolve(import.meta.dirname, '../../../agent-runtime/src/__tests__/bench.ts')], { stdio: ['pipe', 'pipe', 'inherit'] })
      const over = new Promise<void>((done) => child.once('exit', () => done()))
      const first = await Promise.race([createInterface({ input: child.stdout })[Symbol.asyncIterator]().next(), over.then(() => null)])
      if (!first?.value) throw new Error('The Runtime for the tests did not start; its words are above')
      const { address, control, signIn } = JSON.parse(first.value) as { address: string; control: string; signIn: string }
      await use(new Bench(address, signIn, control, browser))
      child.stdin.end()
      await over
    },
    // 15 seconds on a quiet machine. One that is busy takes longer, and each start that is given up makes the next one slower
    { scope: 'worker', timeout: 180_000 },
  ],
  /** What a browser says when it refuses the page of an attack something. For all other tests there is none. */
  isRefusal: [null, { option: true }],
  /** No page may write a mistake to the console: a refused style or script would show only there. */
  quiet: [
    async ({ context, isRefusal }, use, { title }) => {
      const mistakes: string[] = []
      // An answer such as 401, a Runtime that is away, and a picture for the tab that only Firefox asks for, are no mistakes of the page; the
      // browser writes them down itself. WebKit gives some of them as errors of the page, also for a request that a click on a link ends
      const ofTheBrowser = /Failed to load resource|NetworkError|favicon\.ico|due to access control checks|Loading failed for the module|disallowed MIME type/
      // A recording of Playwright (`trace`) puts a script of its own into each frame, and one that shows a file or an email refuses every script
      const ofTheRecording = /^Blocked script execution in '[^']*' because the document's frame is sandboxed/
      const note = (text: string) => {
        if (!ofTheBrowser.test(text) && !ofTheRecording.test(text) && !isRefusal?.test(text)) mistakes.push(text)
      }
      context.on('weberror', (error) => note(String(error.error())))
      context.on('console', (message) => {
        if (message.type() === 'error') note(message.text())
      })
      context.on('request', (request) => {
        if (savesSigns(request)) mistakes.push(`${request.method()} ${request.url()} saves the signs that hold a name in its place on the screen (docs/agents/console.md, "Names from right to left")`)
      })
      await use()
      await looksAtEnd(context.pages(), title)
      // a page can ask for something in the last moment of its test, and what the test has put in between must not fail because the page is gone
      for (const one of [context, ...context.pages()]) await one.unrouteAll({ behavior: 'ignoreErrors' })
      base.expect(mistakes).toEqual([])
    },
    { auto: true },
  ],
  /** In the mode "all on" (docs/agents/new-parts.md), an area has every part from the moment a test names it, until the test is over. */
  everyPart: [
    async ({ bench }, use) => {
      await use()
      await bench.tell('over', {})
    },
    { auto: ALL_ON },
  ],
})
export const { expect } = test
