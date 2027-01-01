/**
 * Long names of everything at once (SHL-6, #1883): the organisation, the project, a spec, its folder, a feature, a design, a work item, a
 * theme, a file of Knowledge with its folder, an automation and the person whose work it all is. Each name is as long as the app takes it, and
 * its last part is one word without a place to break. On a small phone, a phone, a laptop and a very wide screen:
 *
 * - no page is wider than the window, and no button, link or field reaches past its edge;
 * - a name that is cut off is there whole, as the tip of its element or as the name that a screen reader says;
 * - no name lies over a button or a link.
 */
import type { Browser, Page } from '@playwright/test'
import { sideways } from '../support/sideways.ts'
import { steady } from '../support/waits.ts'
import { ADA, giveNames, placesOf } from './support/named-project.ts'
import { expect, openShown, test } from './support/specs-fixtures.ts'

const WORD = 'Rücksendekostenerstattungsantragsformularbearbeitungsrichtlinien'
/** `what`, then as many words as there is room for before the long one, so that the name has `chars` characters. */
function longName(what: string, chars: number): string {
  const words = `${what} for customers who send a parcel back from abroad and wait for their money since the end of the holidays, `
  const room = chars - WORD.length
  return (words.repeat(Math.ceil(room / words.length)).slice(0, room - 1).trimEnd() + ' ').padEnd(room, 'x') + WORD
}

const NAMES = {
  organisation: longName('Parcels', 80),
  person: longName('Ada', 80),
  project: longName('Returns', 120),
  specFolder: longName('Rules', 120),
  spec: longName('Refunds', 200),
  feature: longName('Refund', 200),
  design: longName('Service', 200),
  item: longName('Pay back', 300),
  theme: longName('Waiting', 200),
  file: longName('Talk', 200),
  folder: longName('Interviews', 100),
  automation: longName('Tell everybody', 100),
  message: longName('It takes long', 200),
}
/** The names on the page that are cut off and nowhere whole, the controls that reach past what they stand in, and those with something over them. */
const wrongWith = (page: Page, names: readonly string[]): Promise<string[]> =>
  page.evaluate((names) => {
    const wrong: string[] = []
    const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1
    const called = (el: Element) => `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (.${(el.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.')})`
    const clips = (style: CSSStyleDeclaration) => style.overflowX === 'hidden' || style.overflowX === 'clip'
    const main = document.body

    for (const el of main.querySelectorAll('*')) {
      const own = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim()
      const name = own.length < 12 ? undefined : names.find((name) => own.includes(name.slice(0, 24)) || (own.endsWith('…') && name.startsWith(own.slice(0, -1))))
      if (!name || !seen(el)) continue
      let isCut = !own.includes(name)
      const letters = document.createRange()
      letters.selectNodeContents(el)
      const { right, bottom } = letters.getBoundingClientRect()
      for (let up: Element | null = el; !isCut && up && up !== main; up = up.parentElement) {
        const style = getComputedStyle(up)
        if (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowY === 'auto' || style.overflowY === 'scroll') break
        const box = up.getBoundingClientRect()
        // the lowest line reaches a little below a box that is as high as its text
        if (clips(style) && (right > box.right + 1 || bottom > box.bottom + 4)) isCut = true
      }
      if (!isCut) continue
      // The row of a list gives its tip when the pointer comes
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      let isWhole = false
      for (let up: Element | null = el, steps = 0; !isWhole && up && steps < 6; up = up.parentElement, steps++) isWhole = [up.getAttribute('title'), up.getAttribute('aria-label')].some((words) => words?.includes(name))
      if (!isWhole) wrong.push(`cut off and nowhere whole: ${called(el)}`)
    }

    // the messages in the corner go by themselves
    const messages = [...document.querySelectorAll<HTMLElement>('[data-sonner-toaster]')]
    for (const one of messages) one.style.visibility = 'hidden'
    // An open menu lies over the page
    const menu = document.querySelector('[role="menu"]')
    for (const el of (menu ?? main).querySelectorAll<HTMLElement>('button, a[href], select, textarea, input:not([type="file"], [type="hidden"]), [role^="menuitem"]')) {
      if (!seen(el) || el.closest('[inert], [aria-hidden="true"], .sr-only') || getComputedStyle(el).display === 'inline') continue
      const box = el.getBoundingClientRect()
      for (let up = el.parentElement; up; up = up.parentElement) {
        const style = getComputedStyle(up)
        if (style.overflowX === 'auto' || style.overflowX === 'scroll') break
        const edge = up.getBoundingClientRect()
        if (up !== document.documentElement && !clips(style)) continue
        const right = up === document.documentElement ? window.innerWidth : edge.right
        if (box.right > right + 1 || box.left < edge.left - 1) wrong.push(`reaches past its edge by ${Math.round(Math.max(box.right - right, edge.left - box.left))} px: ${called(el)}`)
        break
      }
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const now = el.getBoundingClientRect()
      const [x, y] = [now.left + now.width / 2, now.top + now.height / 2]
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const over = document.elementFromPoint(x, y)
      if (over && !el.contains(over) && !over.contains(el) && !(el instanceof HTMLInputElement && [...(el.labels ?? [])].some((label) => label.contains(over)))) wrong.push(`${called(over)} lies over ${called(el)}`)
    }
    for (const one of messages) one.style.visibility = ''
    return [...new Set(wrong)]
  }, names)

/** A phone and a desk in each: all four together needed more than seven minutes in Firefox on GitHub. */
const WIDTHS = [[320, 1280], [390, 2560]] as const

for (const widths of WIDTHS) test(`names as long as they may be, at ${widths.join(' and ')} px: nothing is wider than the window, every name can be read, and nothing lies over a button`, async ({ browser, bigProject }) => {
  test.setTimeout(420_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: ADA, orgRole: 'admin', role: 'admin' }] })
  const message = await giveNames(shop, NAMES)
  const ada = shop.team.people[ADA]!
  const places = placesOf(shop, message, NAMES)
  const only = process.env.NEXGILE_LONG_NAMES?.split(',')
  const wrong: string[] = []
  const look = async (browser: Browser, width: number) => {
    const context = await browser.newContext({ storageState: await ada.context.storageState(), viewport: { width, height: width < 600 ? 844 : 900 }, ...(width < 600 ? { hasTouch: true, isMobile: true } : {}) })
    try {
      const page = await context.newPage()
      for (const [name, place] of Object.entries(places)) {
        if (only && !only.includes(name)) continue
        try {
          await openShown(page, {}, place.path, page.locator(place.shows).filter({ visible: true }).first())
          await place.opens?.(page)
          await steady(() => page.evaluate(() => `${document.querySelectorAll('*').length} ${document.body.innerText.length}`), 600, { timeout: 20_000 })
          const found = [...(await sideways(page)), ...(await wrongWith(page, Object.values(NAMES)))]
          wrong.push(...found.map((one) => `${name}, ${width}: ${one}`))
        } catch (error) {
          // The other pages are looked at all the same
          wrong.push(`${name}, ${width}: did not open: ${String(error).split('\n')[0]}`)
        }
      }
    } finally {
      await context.close()
    }
  }
  await Promise.all(widths.map((width) => look(browser, width)))
  expect(wrong.sort().join('\n')).toBe('')
})
