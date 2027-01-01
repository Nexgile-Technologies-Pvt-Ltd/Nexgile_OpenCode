/**
 * A page that was opened before the Runtime was replaced goes on with the Runtime of after it, which knows more: a new kind of check, another state, one more
 * reason. A word that the page does not know stands there itself, and breaks nothing, because somebody may be writing on it. Every page that the links of an
 * area lead to, and those that only what happened in an area makes: a run, something that waits for a person, a release.
 */
import type { Page } from '@playwright/test'
import { ALL_ON, expect, test } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'
import { brokenByNewerWords, isThere, kindOf } from './support/newer.ts'

const PAGES_AT_ONCE = 4
const ROLES = ['administrator', 'operator', 'builder', 'approver', 'auditor']
/** What there is only when something has happened. Each of these pages has lists that no page above has. */
const HAPPENED = [
  'a note that somebody has seen what is worth a look', 'yes on a card in a conversation', 'yes to an approval', 'a computer that a person takes over', 'a workbench that is given back',
  'a release that is activated', 'the name of a round of judging',
]

test('a word of a newer Runtime stands there itself, on every page that the links of an area lead to, and breaks none of them', async ({ bench, browser }) => {
  test.setTimeout(900_000)
  const inTurn = async <One>(all: readonly One[], work: (page: Page, one: One) => Promise<void>): Promise<void> => {
    const left = [...all]
    await Promise.all(Array.from({ length: PAGES_AT_ONCE }, async () => {
      const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'UTC' })
      await bench.signInAs(context, 'Adam Admin', { finance: ROLES })
      for (let one = left.shift(); one !== undefined; one = left.shift()) {
        const page = await context.newPage()
        await work(page, one)
        await page.close()
      }
      await context.close()
    }))
  }
  // one page of each kind, by the links from the first one
  const start = `${bench.address}/areas/finance/`
  const pages = new Map([['overview', `${start}overview`]])
  for (let fresh = [...pages.values()]; fresh.length > 0;) {
    const before = pages.size
    await inTurn(fresh, async (page, url) => {
      await page.goto(url)
      await isThere(page)
      for (const link of await page.locator('a[href]:not([download]):not([target])').evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).href))) {
        const kind = link.startsWith(start) ? kindOf(link.slice(start.length).replace(/[?#].*$/, '')) : ''
        if (kind !== '' && !pages.has(kind)) pages.set(kind, link.replace(/#.*$/, ''))
      }
    })
    fresh = [...pages.values()].slice(before)
  }
  expect(pages.size).toBeGreaterThan(ALL_ON ? 80 : 45)

  const [tried, broken] = [new Set<string>(), [] as string[]]
  await inTurn([...pages.values()], async (page, url) => { broken.push(...await brokenByNewerWords(page, url, tried)) })
  expect(tried.size).toBeGreaterThan(ALL_ON ? 200 : 50)
  expect(broken).toEqual([])
})

test.describe('a page about something that has happened', () => {
  // a word without a text is told in the console of the browser, where the maker of the page finds it
  test.use({ isRefusal: /.*/ })
  for (const name of HAPPENED) test(`shows a word of a newer Runtime, and goes on: ${name}`, async ({ bench, context }) => {
    test.setTimeout(240_000)
    const { page } = await BUTTONS[name]!.open(bench, context)
    const url = page.url()
    for (const one of context.pages()) await one.close()
    const tried = new Set<string>()
    expect(await brokenByNewerWords(await context.newPage(), url, tried)).toEqual([])
    expect(tried.size).toBeGreaterThan(5)
  })
})
