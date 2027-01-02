/**
 * The sign-in ends while somebody writes (#2215), on every page that the links of an area lead to: the window "You are signed out" comes over the page, the person signs in again in another
 * tab, and everything that they had typed stands there as before. What a button sends at that moment: "the session is over" in buttons.e2e.ts, which compares the fields too.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { inFields } from './support/fields.ts'
import { isThere, kindOf } from './support/newer.ts'

const PAGES_AT_ONCE = 4
const OF_ONE_SORT = 8
/** What an address says of the form that is open. */
const FORMS = ['kind', 'list', 'new', 'show']
const ROLES = ['administrator', 'operator', 'builder', 'approver', 'auditor']
/** The area with every part on, the one with the most forms for connections, and the pages for employees: in an area that has two agents and the forms in other tests too, because they stay. */
const WALKS = [
  { area: 'panorama', at: 'areas', first: 'overview', roles: ROLES, least: 20 }, { area: 'keybox', at: 'areas', first: 'overview', roles: ROLES, least: 15 },
  { area: 'desk-three', at: 'work', first: 'forms', roles: ['employee'], least: 2 },
]
const ANSWER = { status: 401, json: { error: { code: 'not_signed_in', message: 'Sign in first.', requestId: 'r-1' } } }

/** Opens what is folded and writes something into every field that is empty. */
async function writeEverywhere(page: Page): Promise<number> {
  await page.evaluate(() => { for (const one of document.querySelectorAll<HTMLDetailsElement>('main details:not([open])')) one.open = true })
  const fields = page.locator('main').locator('textarea, input:not([type=checkbox], [type=radio], [type=file], [type=range], [type=color], [type=hidden], [type=submit], [type=button]), [contenteditable=true]')
  let written = 0
  for (const field of await fields.all()) {
    if (!(await field.isVisible()) || !(await field.isEditable())) continue
    const { type, mode, most, value } = await field.evaluate((one: HTMLInputElement) => ({ type: one.type, mode: one.inputMode, most: one.maxLength, value: one.value ?? one.textContent }))
    if (value) continue
    const text = { date: '2027-02-03', time: '09:30', month: '2027-02', 'datetime-local': '2027-02-03T09:30', number: '7', url: 'https://typed.example.test/', email: 'typed@example.test' }[type] ?? (mode === 'decimal' || mode === 'numeric' ? '7' : 'Typed by hand')
    await field.fill(most > 0 ? text.slice(0, most) : text)
    written += 1
  }
  return written
}

for (const { area, at, first, roles, least } of WALKS)
  test(`what is typed stays when the sign-in ends, on every page of ${at}/${area}`, async ({ bench, browser }) => {
    test.setTimeout(600_000)
    if (at === 'work') await bench.tell('helpDesk', { area, isTwo: true, withForms: true, invoices: {} })
    const inTurn = async <One>(all: readonly One[], work: (page: Page, one: One) => Promise<void>): Promise<void> => {
      const left = [...all]
      await Promise.all(Array.from({ length: PAGES_AT_ONCE }, async () => {
        const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'UTC' })
        await context.clock.install()
        await bench.signInAs(context, 'Adam Admin', { [area]: roles })
        for (let one = left.shift(); one !== undefined; one = left.shift()) {
          const page = await context.newPage()
          await work(page, one)
          await page.close()
        }
        await context.close()
      }))
    }
    // one page of each kind, by the links from the first one. `?new=yes` opens another form
    const start = `${bench.address}/${at}/${area}/`
    const pages = new Map([[first, `${start}${first}`]])
    const written = new Map<string, number>()
    const lost: string[] = []
    const kindWith = (link: string): string => {
      const { pathname, searchParams } = new URL(link)
      return [kindOf(pathname.slice(new URL(start).pathname.length)), ...[...searchParams].map(([name, value]) => (FORMS.includes(name) ? `${name}=${value}` : name)).sort()].join(' ')
    }
    /** Of many of one sort, such as the page of each ready connection, a few are enough. */
    const isNew = (link: string): boolean => {
      const kind = kindWith(link)
      const sort = `${kind.split(' ')[0]!.split('/').slice(0, 2).join('/')}/`
      return !pages.has(kind) && [...pages.keys()].filter((one) => one.startsWith(sort)).length < OF_ONE_SORT
    }
    for (let fresh = [...pages.entries()]; fresh.length > 0;) {
      const before = pages.size
      await inTurn(fresh, async (page, [kind, url]) => {
        await page.goto(url)
        await isThere(page)
        for (const link of await page.locator('a[href]:not([download]):not([target])').evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).href))) {
          if (link.startsWith(start) && isNew(link)) pages.set(kindWith(link), link.replace(/#.*$/, ''))
        }
        const count = await writeEverywhere(page)
        written.set(kind, count)
        if (count === 0) return
        // what a field asks for by itself while somebody types
        await page.waitForTimeout(400)
        const typed = await inFields(page)
        const asked = (route: { fulfill(answer: typeof ANSWER): Promise<void> }) => route.fulfill(ANSWER)
        await page.route(/\/api\//, asked)
        const dialog = page.getByRole('dialog', { name: 'You are signed out' })
        for (let times = 0; times < 4 && !(await dialog.isVisible()); times++) {
          await page.clock.fastForward(times < 2 ? 31_000 : 3_601_000)
          await dialog.waitFor({ timeout: 1_500 }).catch(() => {})
        }
        if (!(await dialog.isVisible())) return void lost.push(`${kind}: the window does not come`)
        await page.unroute(/\/api\//, asked)
        for (let times = 0; times < 5 && (await dialog.isVisible()); times++) {
          await page.clock.fastForward(31_000)
          await dialog.waitFor({ state: 'hidden', timeout: 1_500 }).catch(() => {})
        }
        if (await dialog.isVisible()) return void lost.push(`${kind}: the window stays`)
        await page.waitForTimeout(600)
        const now = await inFields(page)
        if (JSON.stringify(now) !== JSON.stringify(typed)) lost.push(`${kind}: ${typed.filter((one) => !now.includes(one)).join(' | ')} -> ${now.filter((one) => !typed.includes(one)).join(' | ')}`)
      })
      fresh = [...pages.entries()].slice(before)
    }
    expect(lost).toEqual([])
    const withFields = [...written].filter(([, count]) => count > 0).map(([kind, count]) => `${kind}: ${count}`)
    expect(withFields.length, withFields.join(', ')).toBeGreaterThanOrEqual(least)
  })
