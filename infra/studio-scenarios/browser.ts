/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/** Studio and the Console in a browser, as somebody who has signed in, and what holds for every page of them. */
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type ElementHandle, type Page } from 'playwright'
import axe from 'axe-core'
import { WEB, type Person } from './people.ts'
import { RUNTIME_URL, type Visitor } from './runtime.ts'
import { must, short } from './scenario.ts'
import { atTheEnd } from './studio.ts'

let started: Promise<Browser> | undefined
/**
 * The port at which the built web app is served (docs/test-scenarios/studio/README.md). The browser still believes it is at `WEB`, so signing in and
 * the origin of a request stay as they are. The development server loads hundreds of files for each page, which says nothing about its speed.
 */
const BUILT = process.env.NEXGILE_SCENARIOS_BUILT_WEB
const browser = () => (started ??= (async () => {
  const one = await chromium.launch(BUILT ? { args: [`--host-resolver-rules=MAP ${new URL(WEB).host} localhost:${BUILT}`] } : {})
  atTheEnd(() => one.close())
  return one
})())

export interface Window {
  context: BrowserContext
  page: Page
  /** What went wrong in the page so far: errors of its program, and answers from 500 on. */
  wrong: string[]
}
async function open(base: string, cookies: string, options: BrowserContextOptions): Promise<Window> {
  const context = await (await browser()).newContext({ baseURL: base, viewport: { width: 1280, height: 800 }, ...options })
  await context.addCookies(cookies.split('; ').filter(Boolean).map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: base })))
  const page = await context.newPage(), wrong: string[] = []
  page.setDefaultTimeout(20_000)
  page.on('pageerror', (error) => wrong.push(`error: ${short(error.message, 200)}`))
  page.on('response', (response) => { if (response.status() >= 500) wrong.push(`${response.status()} ${new URL(response.url()).pathname}`) })
  page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) wrong.push(`console: ${short(message.text(), 200)}`) })
  return { context, page, wrong }
}
/** Does `work` in a window of its own, which is closed afterwards. */
export async function inWindow<T>(who: Person | Visitor, work: (window: Window) => Promise<T>, options: BrowserContextOptions = {}): Promise<T> {
  const window = await open('memberships' in who ? WEB : RUNTIME_URL, who.cookies, options)
  try {
    return await work(window)
  } finally {
    await window.context.close()
  }
}
export async function goTo(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await settled(page)
}
/** The page has its heading, and nothing loads any more. */
export async function settled(page: Page): Promise<void> {
  const isThere = () => page.waitForFunction(() =>
    [...document.querySelectorAll('h1')].some((one) => one.checkVisibility()) && document.querySelectorAll('[aria-busy="true"], .animate-pulse').length === 0 && !/^(?:Loading|Opening)\b.*…$/m.test(document.body.innerText), null, { timeout: 25_000 }).then(() => true, () => false)
  await page.waitForLoadState('load')
  // between two pages there is a moment with neither of them
  const isStill = async () => (await isThere()) && (await page.waitForTimeout(250), await isThere())
  must(await isStill(), `the page was not there after 25 seconds: ${short(await page.evaluate(() => document.body.innerText.slice(-200)))}`)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

const LEVELS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
/** The serious and critical findings of axe, on what is on the page now. */
export async function barriers(page: Page): Promise<string[]> {
  await page.evaluate(`${axe.source}\n;void 0`)
  // colours in the middle of a change are none
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((one) => one.effect?.getTiming().iterations !== Infinity).map((one) => one.finished)))
  return page.evaluate(async (values) => {
    const found = await (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ html: string }> }> }> } }).axe.run(document, { runOnly: { type: 'tag', values }, resultTypes: ['violations'] })
    return found.violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').map(({ id, nodes }) => `${id} (${nodes.length}): ${nodes[0]!.html.slice(0, 160)}`)
  }, LEVELS)
}
/** What no page may show: words that a program forgot to write, and a page that has to be pushed sideways. */
export async function flaws(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [], text = document.body.innerText
    for (const word of [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /\{\{\w+\}\}/, /\b(?:studio|console|common|inbox|runs|agents)\.[a-z]+[A-Za-z]*\.[a-zA-Z.]+\b/]) {
      const hit = word.exec(text)
      if (hit) found.push(`it shows "${text.slice(Math.max(0, hit.index - 20), hit.index + 40).replace(/\s+/g, ' ')}"`)
    }
    const { scrollWidth, clientWidth } = document.scrollingElement!
    if (scrollWidth > clientWidth + 1) found.push(`it is ${scrollWidth - clientWidth} pixels wider than the window`)
    if (document.title.trim() === '') found.push('it has no title')
    if (![...document.querySelectorAll('h1')].some((one) => one.checkVisibility())) found.push('it has no main heading')
    if (document.documentElement.lang === '') found.push('it does not say its language')
    return found
  })
}

export interface Look { name: string; width: number; height: number; dark?: boolean }
export const LOOKS: Look[] = [{ name: 'desktop', width: 1280, height: 800 }, { name: 'phone', width: 390, height: 844, dark: true }, { name: '320 pixels', width: 320, height: 640 }]
/** Opens the page in each look, and says what is wrong with it. */
export async function looksRight(who: Person | Visitor, path: string, ready: (page: Page) => Promise<void> = async () => {}): Promise<string> {
  const all = await Promise.all(LOOKS.map(({ name, width, height, dark = false }) =>
    inWindow(who, async ({ page, wrong }) => {
      const began = performance.now()
      await goTo(page, path)
      await ready(page)
      const ms = performance.now() - began
      return { name, ms, found: [...(await flaws(page)), ...(await barriers(page)), ...wrong] }
    }, { viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', ...(width < 500 && { hasTouch: true, isMobile: true }) })))
  const bad = all.filter(({ found }) => found.length > 0)
  must(bad.length === 0, bad.map(({ name, found }) => `${name}: ${found.join('; ')}`).join(' | '))
  return all.map(({ name, ms }) => `${name} ${(ms / 1000).toFixed(1)} s`).join(', ')
}

/** Whether the address of a request is one of the service, not a file of the page. */
export const isApi = (url: URL): boolean => url.pathname.startsWith('/api/')
/** The page has fallen over, or has nothing on it. */
export async function fallen(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const text = document.body.innerText.trim()
    return [/This page stopped because of an error|Something went wrong/.exec(text)?.[0], text.length < 20 && 'the page is empty'].filter((one): one is string => !!one)
  })
}

/** Numbers that are the same each time for one seed. */
export function dice(seed: number): (below: number) => number {
  let state = seed >>> 0
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
}
const WORDS = ['', ' ', '0', '-1', '1e999', '9'.repeat(400), 'null', '<img src=x onerror="window.ran=1">', '${input.x}', '\u202Egnp.exe', '🧾👩‍👩‍👧', 'طلب', '../../etc/passwd', '%00%ff', "'; drop table x; --", '2027-02-30', '{{t}}']
const KEYS = ['Tab', 'Shift+Tab', 'Enter', 'Space', 'Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'Delete', 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'ControlOrMeta+s', 'ControlOrMeta+a', 'ControlOrMeta+c', 'ControlOrMeta+v', '/', '?']
/**
 * Presses, types and goes back without any sense for `ms`, only in the pages below `path`. What it did is in the answer, so that a finding can be done
 * again by hand.
 */
export async function nonsense(page: Page, path: string, seed: number, ms: number, within = 'main, [role=dialog], [role=menu], [role=listbox]'): Promise<{ did: string[]; broke: string[] }> {
  const roll = dice(seed), did: string[] = [], end = performance.now() + ms
  page.on('dialog', (dialog) => void (dialog.type() === 'beforeunload' || roll(2) ? dialog.accept() : dialog.dismiss()).catch(() => {}))
  await goTo(page, path)
  const home = new URL(page.url())
  while (performance.now() < end) {
    const what = roll(10)
    if (what < 6) {
      const all = await page.locator(within).locator('button, a[href], input, select, textarea, [role=tab], [role=menuitem], [role=option], [role=switch], [contenteditable=true], summary').elementHandles()
      const one = all[all.length > 0 ? roll(all.length) : 0]
      if (one) {
        const kind = await (one as ElementHandle<HTMLElement>).evaluate((element) => ({ tag: element.tagName, type: element.getAttribute('type'), name: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 40), away: element instanceof HTMLAnchorElement && (element.origin !== location.origin || element.target === '_blank' || element.hasAttribute('download')) })).catch(() => null)
        if (kind && !kind.away && kind.type !== 'file') {
          did.push(`${kind.tag.toLowerCase()} "${kind.name}"`)
          if ((kind.tag === 'INPUT' && !['checkbox', 'radio'].includes(kind.type ?? '')) || kind.tag === 'TEXTAREA') await one.fill(WORDS[roll(WORDS.length)]!, { timeout: 500 }).catch(() => {})
          else await one.click({ timeout: 500 }).catch(() => {})
        }
      }
      await Promise.all(all.map((handle) => handle.dispose().catch(() => {})))
    } else if (what < 9) {
      const key = KEYS[roll(KEYS.length)]!
      did.push(key)
      await page.keyboard.press(key).catch(() => {})
    } else {
      const text = WORDS[roll(WORDS.length)]!
      did.push(`types ${JSON.stringify(text.slice(0, 20))}`)
      await page.keyboard.insertText(text).catch(() => {})
    }
    const now = new URL(page.url()), broke = await fallen(page).catch(() => [])
    if (broke.length > 0 && !(await page.waitForTimeout(700), await fallen(page).catch(() => [])).every((one) => one === '')) return { did, broke }
    if (now.origin !== home.origin || !now.pathname.startsWith(home.pathname.split('/').slice(0, -1).join('/')) || roll(60) === 0) await goTo(page, path)
  }
  return { did, broke: [] }
}

/** Whether what has the focus looks different without it: a mark can be drawn by any part of it, and a text shows its cursor. */
async function looksOther(page: Page): Promise<boolean> {
  const one = await page.evaluateHandle(() => document.activeElement as HTMLElement)
  const box = await one.boundingBox()
  if (!box) return false
  if (await one.evaluate((element) => element.isContentEditable)) return true
  const { width, height } = page.viewportSize()!
  const x = Math.max(0, box.x - 6), y = Math.max(0, box.y - 6)
  const clip = { x, y, width: Math.max(1, Math.min(box.width + 12, width - x)), height: Math.max(1, Math.min(box.height + 12, height - y)) }
  const before = await page.screenshot({ clip, animations: 'disabled' })
  await one.evaluate((element) => element.blur())
  const after = await page.screenshot({ clip, animations: 'disabled' })
  await one.evaluate((element) => element.focus())
  return !before.equals(after)
}

export interface Stop { name: string; tag: string; isSeen: boolean; isMarked: boolean }
/** Goes through the page with Tab, and says of each stop whether it has a name, can be seen, and shows that it is the one. */
export async function stops(page: Page, most = 60): Promise<Stop[]> {
  const found: Stop[] = []
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab')
    await page.waitForTimeout(30)
    const stop = await page.evaluate(() => {
      const one = document.activeElement as HTMLElement | null
      if (!one || one === document.body) return null
      const again = one.hasAttribute('data-stop-seen')
      one.setAttribute('data-stop-seen', '')
      const labelled = (one.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
      const name = [one.getAttribute('aria-label'), labelled, (one as HTMLInputElement).labels?.[0]?.textContent, one.innerText, one.getAttribute('title'), one.getAttribute('placeholder')].find((text) => text && text.trim() !== '')?.trim() ?? ''
      const box = one.getBoundingClientRect(), style = getComputedStyle(one)
      // the mark may be on the thing itself, on what holds it, or on what is drawn over it
      const marks = [one, one.parentElement, one.parentElement?.parentElement].filter((element) => !!element).flatMap((element) => [getComputedStyle(element!), getComputedStyle(element!, '::after'), getComputedStyle(element!, '::before')])
      return { again, name: name.replace(/\s+/g, ' ').slice(0, 60), tag: one.tagName.toLowerCase(), isSeen: box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth && style.visibility !== 'hidden', isMarked: marks.some((mark) => (mark.outlineStyle !== 'none' && Number.parseFloat(mark.outlineWidth) >= 1) || (mark.boxShadow !== 'none' && mark.boxShadow !== '')) }
    })
    if (!stop) continue
    if (stop.again) break
    const { again: _, ...rest } = stop
    found.push({ ...rest, isMarked: rest.isMarked || (await looksOther(page)) })
  }
  return found
}
