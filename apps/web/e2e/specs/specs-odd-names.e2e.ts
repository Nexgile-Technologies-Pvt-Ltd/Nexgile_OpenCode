/**
 * Names with everything in them that means something to a browser, an address or Markdown (SHL-6, #1883): a tag that runs a script, `&amp;`,
 * `50%`, `#`, `?`, quotes, a slash, asterisks and an emoji; and names in Arabic with a number and a bracket. On each page of a project:
 *
 * - the name stands there as somebody wrote it, and nothing of it is run or drawn; the title of the window has it too;
 * - a name written from right to left is, what stands before and behind it stays in its place, and one that is cut loses its end.
 */
import type { Browser, Page } from '@playwright/test'
import { steady } from '../support/waits.ts'
import { ADA, giveNames, placesOf, type Names } from './support/named-project.ts'
import { expect, openShown, test } from './support/specs-fixtures.ts'

const WHAT = ['organisation', 'person', 'project', 'specFolder', 'spec', 'feature', 'design', 'item', 'theme', 'file', 'folder', 'automation', 'message'] as const
/** Each name has a word of its own, which says in a finding whose it is; none is longer than the shortest that the app takes (80 characters). */
const named = (nameOf: (what: string, i: number) => string) => Object.fromEntries(WHAT.map((what, i) => [what, nameOf(what, i)])) as Names
const SIGNS = {
  ...named((what) => `${what} <img src=x onerror=wasRun=1> &amp; 50% #1 ?a=b/c "it's" *all* 🧺`),
  // a file and its folder are not called so on a disk
  ...Object.fromEntries((['file', 'folder'] as const).map((what) => [what, `${what} &amp; 50% #1 [a](b) 'it' _all_ 🧺`])),
}
const ARABIC = named((_, i) => `سلة التسوق (${i + 10}) جديدة للعملاء في المتجر الإلكتروني الكبير`)

/** Where the window's title says whose page it is. */
const TITLED: Partial<Record<string, keyof Names>> = {
  spec: 'spec', feature: 'feature', 'design document': 'design', 'work item': 'item', 'knowledge file': 'file', message: 'message', theme: 'theme', automation: 'automation',
}

/** An element in a finding: its words, and the marks and classes that lead to its place in the code. */
const called = `(el) => {
  const marked = (el) => el === null ? '' : [...el.attributes].map((a) => a.name).find((name) => name.startsWith('data-')) ?? marked(el.parentElement)
  return el.tagName.toLowerCase() + ' "' + (el.textContent ?? '').trim().replace(/\\s+/g, ' ').slice(0, 60) + '" (' + marked(el) + ' .' + (el.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.') + ')'
}`

/** What of the names with signs is run, drawn, left out or written another way. (The map of a design cuts a name into lines itself.) */
const wrongSigns = (page: Page, names: Names): Promise<string[]> =>
  page.evaluate(({ names, called }) => {
    const say = eval(called) as (el: Element) => string
    const wrong: string[] = []
    if ('wasRun' in window) wrong.push('a name was run as a script')
    for (const el of document.querySelectorAll('img[src="x"]')) wrong.push(`a name was drawn: ${say(el.parentElement!)}`)
    for (const el of document.body.querySelectorAll('*')) {
      if (el.closest('script, style, svg')) continue
      const own = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('')
      for (const [where, words] of [['', own], ...['title', 'aria-label', 'placeholder'].map((name) => [` (${name})`, el.getAttribute(name) ?? ''])] as [string, string][]) {
        if (/&amp;amp;|&lt;img|%3Cimg|\\[*<]/i.test(words)) wrong.push(`written another way${where}: ${say(el)}`)
        for (const [what, name] of Object.entries(names)) {
          const at = words.search(new RegExp(`\\b${what} (<img|&|50%)`))
          if (at < 0 || words.includes(name)) continue
          const rest = words.slice(at).trimEnd()
          if (!(rest.endsWith('…') && name.startsWith(rest.slice(0, -1).trimEnd()))) wrong.push(`not the whole ${what}${where}: ${rest.slice(0, 90)}`)
        }
      }
    }
    return [...new Set(wrong)]
  }, { names, called })

/** Which Arabic names are not written from right to left, or change the order of what stands around them. */
const wrongArabic = (page: Page, names: Names): Promise<string[]> =>
  page.evaluate(({ names, called }) => {
    const say = eval(called) as (el: Element) => string
    const wrong: string[] = []
    const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('.sr-only')
    const all = Object.entries(names)
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const text = node.textContent ?? ''
      const el = node.parentElement!
      const found = all.find(([, name]) => text.includes(name))
      if (!found || !seen(el) || el.closest('option, script, style, svg')) continue
      const [what, name] = found
      if (text.trim() === name) {
        // `plaintext`: each line goes by its own first letter, whatever the box says
        if (getComputedStyle(el).direction !== 'rtl' && getComputedStyle(el).unicodeBidi !== 'plaintext') wrong.push(`from left to right, the ${what}: ${say(el)}`)
        // the line that is cut begins at the left for everybody else: such a name would lose its beginning
        for (let box: Element | null = el; box && box !== document.body; box = box.parentElement) {
          const style = getComputedStyle(box)
          if (style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap' && box.scrollWidth > box.clientWidth + 1 && style.direction !== 'rtl') wrong.push(`cut at its beginning, the ${what}: ${say(el)}`)
        }
      } else if (!text.includes(`\u2068${name}\u2069`) && getComputedStyle(el).unicodeBidi !== 'plaintext') wrong.push(`not kept apart, the ${what}: ${say(el)}`)
    }
    for (const el of document.querySelectorAll('input, textarea')) {
      const found = all.find(([, name]) => (el as HTMLInputElement).value === name)
      if (found && seen(el) && getComputedStyle(el).direction !== 'rtl') wrong.push(`from left to right in its field, the ${found[0]}: ${el.getAttribute('aria-label') ?? el.id}`)
    }
    return [...new Set(wrong)]
  }, { names, called })

for (const [kind, names, wrongWith] of [['signs that mean something to a browser, an address or Markdown', SIGNS, wrongSigns], ['Arabic', ARABIC, wrongArabic]] as const)
  test(`names with ${kind}, on every page of a project`, async ({ browser, bigProject }) => {
    test.setTimeout(300_000)
    const shop = await bigProject({ isAlone: true, members: [{ email: ADA, orgRole: 'admin', role: 'admin' }] })
    const places = Object.entries(placesOf(shop, await giveNames(shop, names), names))
    const state = await shop.team.people[ADA]!.context.storageState()
    const wrong: string[] = []
    const look = async (browser: Browser, mine: typeof places) => {
      const context = await browser.newContext({ storageState: state, viewport: { width: 1440, height: 900 } })
      try {
        const page = await context.newPage()
        for (const [name, place] of mine) {
          try {
            await openShown(page, {}, place.path, page.locator(place.shows).filter({ visible: true }).first())
            await place.opens?.(page)
            await steady(() => page.evaluate(() => `${document.querySelectorAll('*').length} ${document.body.innerText.length}`), 600, { timeout: 20_000 })
            wrong.push(...(await wrongWith(page, names)).map((one) => `${name}: ${one}`))
            const titled = TITLED[name]
            if (titled && !(await page.title()).includes(names[titled])) wrong.push(`${name}: the title of the window is "${await page.title()}"`)
          } catch (error) {
            // The other pages are looked at all the same
            wrong.push(`${name}: did not open: ${String(error).split('\n')[0]}`)
          }
        }
      } finally {
        await context.close()
      }
    }
    await Promise.all([0, 1, 2].map((part) => look(browser, places.filter((_, i) => i % 3 === part))))
    expect(wrong.sort().join('\n')).toBe('')
  })
