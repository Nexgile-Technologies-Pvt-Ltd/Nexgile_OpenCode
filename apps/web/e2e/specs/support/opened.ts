/**
 * Presses everything that can be pressed on a page, for a test that looks at what opens then: a menu, a window, a tab, a form, and what opens inside
 * of it. A page is opened anew before each press, and nothing that is pressed is kept: what would change something does not reach the server.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { steady } from '../../support/waits.ts'

const PRESSES = 'button, [role="button"], [role="menuitem"], [role="tab"], [role="radio"], summary'
/** What stands on every page: a page of its own shows it. */
const ELSEWHERE = '[inert], .shell-header, [data-project-menu], [data-rights-note], [data-sonner-toaster], [data-spec-editor-content]'
const LOADS = '[aria-busy="true"], .animate-pulse, [data-skeleton], [data-loading]'
/** Questions that only read. */
const READS = /\/(flags|evaluate|check|search|seen|presence)\b/
/** So many things are pressed inside of what opened. */
const INSIDE = 25
/** The windows and menus over a page. */
export const WINDOWS = 'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
/** What lies over the rest now, and can be pressed: a mark of `whatIsOver`. */
export const OVER = '[data-is-over]'

/** Whether something lies over the page, such as a window or what a button of a bar opened. The last one of them gets the mark `OVER`. */
export const whatIsOver = (page: Page): Promise<boolean> =>
  page.evaluate((windows) => {
    for (const one of document.querySelectorAll('[data-is-over]')) one.removeAttribute('data-is-over')
    const floats = [...document.querySelectorAll('details[open] > :not(summary)')].filter((one) => /absolute|fixed/.test(getComputedStyle(one).position))
    const over = [...document.querySelectorAll(windows), ...floats].filter((one) => one.checkVisibility() && !one.parentElement?.closest(windows)).at(-1)
    over?.setAttribute('data-is-over', '')
    return over !== undefined
  }, WINDOWS)

/** The names of what can be pressed, each once, and of the rows of a list only the first. Each gets its name as a mark. */
const buttonsOf = (page: Page): Promise<string[]> =>
  page.evaluate(({ presses, elsewhere }) => {
    const seen = new Set<string>()
    const rows = new Set<string>()
    return [...document.querySelectorAll<HTMLElement>(presses)].flatMap((one) => {
      if (!one.checkVisibility({ visibilityProperty: true }) || one.closest(elsewhere) || one.matches(':disabled, [aria-disabled="true"]')) return []
      const name = (one.getAttribute('aria-label') ?? (one.innerText || one.title)).trim().replace(/\s+/g, ' ').replace(/\d+/g, '0').slice(0, 80)
      const around = [one, one.parentElement, one.parentElement?.parentElement].map((part) => `${part?.tagName}.${part?.getAttribute('class')}`)
      const row = [...around, [...(one.parentElement?.children ?? [])].indexOf(one)].join('/')
      const isNew = name !== '' && !seen.has(name) && !rows.has(row)
      rows.add(row)
      if (!isNew) return []
      seen.add(name)
      one.setAttribute('data-button-is', name)
      return [name]
    })
  }, { presses: PRESSES, elsewhere: ELSEWHERE })

/** A page on which something can be pressed without an end. */
export class Opened {
  /** Names that were pressed on a page before. */
  private readonly pressed = new Set<string>()
  private isPressing = false
  private readonly asked = new Set<unknown>()

  private constructor(private readonly page: Page) {}

  static async on(context: BrowserContext): Promise<Opened> {
    const page = await context.newPage()
    const opened = new Opened(page)
    page.on('dialog', (dialog) => void dialog.accept().catch(() => {}))
    page.on('request', (request) => { if (request.url().includes('/api/') && !request.headers().accept?.includes('event-stream')) opened.asked.add(request) })
    for (const end of ['requestfinished', 'requestfailed'] as const) page.on(end as 'requestfinished', (request) => void opened.asked.delete(request))
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) opened.asked.clear() })
    await context.route('**/api/**', (route) => {
      const request = route.request()
      return opened.isPressing && request.method() !== 'GET' && !READS.test(request.url()) ? route.abort('internetdisconnected') : route.fallback()
    })
    return opened
  }

  /** What is written there, when nothing is asked for and nothing loads. A page that never comes to rest is looked at as it is. */
  private async settled(quiet: number, timeout: number): Promise<void> {
    await steady(async () => {
      const [text, loads] = await this.page.evaluate((what) => [document.body.innerText, [...document.querySelectorAll(what)].some((one) => one.checkVisibility())] as const, LOADS).catch(() => ['', true] as const)
      return loads || this.asked.size > 0 ? Symbol('loads') : text
    }, quiet, { timeout }).catch(() => {})
  }

  private async enter(address: string): Promise<void> {
    this.isPressing = false
    await this.page.evaluate(() => { localStorage.clear(); sessionStorage.clear() }).catch(() => {})
    await this.page.goto(address, { waitUntil: 'domcontentloaded' })
    await this.page.locator('#main :is(h1, h2)').filter({ visible: true }).first().waitFor({ timeout: 20_000 })
    await this.settled(500, 15_000)
  }

  private async press(names: readonly string[]): Promise<boolean> {
    this.isPressing = true
    for (const name of names) {
      await buttonsOf(this.page)
      if (!(await this.page.locator(`[data-button-is=${JSON.stringify(name)}]`).first().click({ timeout: 1_500 }).then(() => true, () => false))) return false
      await this.settled(300, 6_000)
    }
    return true
  }

  /**
   * Opens all of a page, one after the other, and calls `look` each time. Returns how often something opened. On several pages of one `group`, each name is
   * pressed once. What opened shows much of the same on all of them: a name inside of it is pressed once, wherever it is.
   */
  async all(address: string, look: (page: Page, pressed: readonly string[]) => Promise<void>, group = address): Promise<number> {
    await this.enter(address)
    const { pathname } = new URL(this.page.url())
    const buttons = await buttonsOf(this.page)
    const isNew = (name: string) => !this.pressed.has(name) && this.pressed.add(name) !== null
    const left = buttons.filter((name) => isNew(`${group} ${name}`)).map((name) => [name])
    let times = 0
    for (let names = left.shift(); names; names = left.shift()) {
      await this.enter(address)
      const before = await this.page.evaluate(() => document.body.innerHTML.length)
      if (!(await this.press(names)) || new URL(this.page.url()).pathname !== pathname) continue
      if ((await this.page.evaluate(() => document.body.innerHTML.length)) === before) continue
      times++
      const [first] = names
      const inside = names.length === 1 ? (await buttonsOf(this.page)).filter((name) => !buttons.includes(name) && isNew(name)).slice(0, INSIDE) : []
      left.push(...inside.map((name) => [first!, name]))
      await look(this.page, names)
    }
    return times
  }
}
