/** What stands above the list of the changes of an area (SEE-6, #2199): the numbers of a time, what is worth a look, the seal, and the paper of it. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { phone } from './support/phone.ts'

const [AREA, SMALL, QUIET] = ['lookout', 'watchtower', 'crowsnest'] as const
const WIDE = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/changes-${name}.png`, fullPage: true })
}
const main = (page: Page): Locator => page.getByRole('main')
const number = (page: Page, id: string): Locator => main(page).locator(`[data-number="${id}"]`)
/** The number alone, and how it differs from the time before. */
const value = (page: Page, id: string): Locator => number(page, id).locator('dd').first()
const chart = (page: Page, id: string): Locator => main(page).locator(`[data-chart="${id}"]`)
const looks = (page: Page): Locator => main(page).getByRole('region', { name: 'Worth a look' })
const seal = (page: Page): Locator => main(page).getByRole('region', { name: 'The seal' })
const entries = (page: Page): Locator => main(page).locator('section[aria-labelledby="changes-all"]').getByRole('listitem')

const happened = new Map<string, Promise<{ ada: string; max: string }>>()
/** What happened in an area, once for all tests of this file. */
const fill = (bench: Bench, area: string): Promise<{ ada: string; max: string }> => {
  const known = happened.get(area) ?? (async () => {
    const person = async (name: string, role: string): Promise<string> => (await bench.tell('person', { name, roles: { [area]: [role] } })).id
    const [ada, max, omar] = [await person('Ada Okoro', 'administrator'), await person('Max Bauer', 'administrator'), await person('Omar Pahl', 'operator')]
    const change = (name: string, value: unknown, by: string, daysAgo: number, reason: string, more: object = {}) => ({ name, value, by, daysAgo, reason, ...more })
    await bench.tell('pastChanges', {
      area, days: 200,
      changes: [
        change('observationDays', 80, ada, 150, 'We need less'), change('observationDays', 70, ada, 40, 'Less again'), change('observationDays', 60, ada, 20, 'As the works council asked'),
        change('fileDays', 20, max, 12, 'Files go sooner'), change('observationDays', 70, max, 5, 'Too short', { approvedBy: ada, backTo: 2 }), change('fileDays', null, ada, 4, 'As in the file', { backTo: 0 }),
      ],
      ended: [
        { name: 'observationDays', value: 90, by: ada, refusedBy: max, daysAgo: 3, reason: 'Longer' }, { name: 'observationDays', value: 88, by: ada, refusedBy: max, daysAgo: 3, reason: 'A little longer' },
        { name: 'observationDays', value: 85, by: ada, refusedBy: max, daysAgo: 3, reason: 'Please' }, { name: 'fileDays', value: 25, by: max, daysAgo: 6, reason: 'A little less' },
      ],
    })
    await bench.tell('areaEvents', {
      area,
      events: [
        { type: 'webhook.switched_off', hoursAgo: 30, details: { webhook: 7, address: 'https://hooks.example.com/in?key=nobody-reads-this', why: 'failures' } },
        { type: 'role.given', by: ada, hoursAgo: 20, details: { person: omar, role: 'approver', source: 'hand', reason: 'Stands in for Lea' } },
      ],
    })
    return { ada, max }
  })()
  happened.set(area, known)
  return known
}
async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Lea Sommer', role = 'auditor', query = '' } = {}): Promise<{ page: Page; id: string }> {
  await fill(bench, AREA)
  const { id } = await bench.signInAs(context, name, { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/changes${query}`)
  await expect(main(page).locator('[data-seal], [data-not-yet]').first()).toBeAttached()
  await expect(main(page).locator('[data-seal]')).toBeVisible()
  return { page, id }
}

test('an auditor sees the numbers of thirty days beside those before, and a press on a part asks for its changes here and in the list', async ({ browser, bench }) => {
  const context = await browser.newContext(WIDE)
  const { page } = await open(bench, context, AREA)
  // eight in thirty days: four that were done and four that were not; one in the thirty days before
  await expect(value(page, 'all')).toContainText(/^8\s*\+700\s?%/)
  await expect(number(page, 'all')).toContainText('changes')
  await expect(value(page, 'done')).toContainText('50%')
  await expect(value(page, 'done')).toContainText('−50 points')
  await expect(value(page, 'notDone')).toContainText(/^4\s*\+4/)
  await expect(value(page, 'people')).toContainText(/^2\s*\+1/)
  await expect(value(page, 'settings')).toContainText(/^2\s*\+1/)
  await expect(chart(page, 'times').getByRole('button')).toHaveCount(30)
  await expect(chart(page, 'names').getByRole('button')).toHaveText([/^Days that measurements.*62\.5%$/s, /37\.5%$/])
  await expect(entries(page)).toHaveCount(4)
  await expect(main(page)).toContainText('4 more were not made:')
  await looksRight(page)
  await picture(page, 'wide')

  // what became of them: the refused ones, with who refused them and why
  await number(page, 'notDone').getByRole('button', { name: '3 refused' }).click()
  await expect(page).toHaveURL(/changes\?days=30&result=refused$/)
  await expect(value(page, 'all')).toContainText(/^3/)
  await expect(entries(page)).toHaveCount(3)
  await expect(entries(page).first()).toContainText('Max Bauer refused it')
  await expect(entries(page).first()).toContainText('Not now')
  await expect(main(page).getByRole('heading', { name: 'Changes that another administrator refused' })).toBeVisible()
  await expectAccessible(page)
  // the same press once more shows everything again, and the finger did not lose the button
  await expect(number(page, 'notDone').getByRole('button', { name: '3 refused' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/changes$/)
  await expect(entries(page)).toHaveCount(4)

  // a setting and a day by the keyboard alone: one stop for the bars, and the arrows go from one to the next
  await chart(page, 'names').getByRole('button').nth(1).press('Enter')
  await expect(value(page, 'all')).toContainText(/^3/)
  await expect(entries(page)).toHaveCount(2)
  await expect(main(page).locator('[data-filters]').getByRole('button')).toHaveCount(2)
  await main(page).getByRole('button', { name: 'Show everything' }).click()
  await expect(value(page, 'all')).toContainText(/^8/)
  await chart(page, 'times').getByRole('button').last().focus()
  for (let n = 0; n < 5; n++) await page.keyboard.press('ArrowLeft')
  await expect(page.locator(':focus')).toHaveAttribute('data-count', '1')
  await expect(page.locator(':focus')).toHaveAttribute('aria-label', /: 1 change, 0 not made$/)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/changes\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/)
  await expect(chart(page, 'times').getByRole('button')).toHaveCount(1)
  await expect(entries(page)).toHaveCount(1)
  await expect(entries(page).first()).toContainText('Too short')
  await page.goBack()
  await expect(entries(page)).toHaveCount(4)

  // a longer time, and one of one's own
  await page.getByRole('combobox', { name: 'Time' }).selectOption('The whole time')
  await expect(value(page, 'all')).toContainText(/^10/)
  await expect(main(page)).toContainText('There is nothing to compare with: the area is younger than that.')
  await expect(chart(page, 'times').getByRole('heading')).toHaveText('By month')
  await expect(entries(page)).toHaveCount(6)
  await page.getByRole('combobox', { name: 'Time' }).selectOption('From day to day')
  await page.getByLabel('From', { exact: true }).fill('2020-01-01')
  await page.getByLabel('To', { exact: true }).fill('2020-01-31')
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(value(page, 'all')).toContainText(/^0/)
  await expect(chart(page, 'times')).toHaveCount(0)
  await expect(main(page)).toContainText('Nobody changed a setting in this time.')
  await expect(looks(page)).toContainText('Nothing unusual in this time.')
  await expectAccessible(page)
  // the search of the list and the numbers are one
  await page.goto(`${bench.address}/areas/${AREA}/changes?search=works+council`)
  await expect(page.getByRole('combobox', { name: 'Time' })).toHaveValue('all')
  await expect(value(page, 'all')).toContainText(/^1/)
  await expect(entries(page)).toHaveCount(1)
  await context.close()
})

test('a name of 200 characters leaves the button beside it in sight, and no two dates under the bars touch', async ({ browser, bench }) => {
  const context = await browser.newContext({ ...WIDE, viewport: { width: 1280, height: 900 } })
  const { page } = await open(bench, context, AREA)
  const dates = await chart(page, 'times').locator('button > span:last-child').evaluateAll((spans) => spans.filter((span) => span.textContent !== '').map((span) => {
    const words = document.createRange()
    words.selectNodeContents(span)
    return [words.getBoundingClientRect().left, words.getBoundingClientRect().right] as const
  }))
  expect(dates.length).toBeGreaterThan(4)
  for (const [at, [left]] of dates.entries()) if (at > 0) expect(left - dates[at - 1]![1]).toBeGreaterThan(4)

  const long = `Ada ${'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenfabrik_ohne_eine_einzige_Lücke'.repeat(2)} Okoro`
  await page.route(/\/changes\/looks/, async (route) => {
    const response = await route.fetch()
    return route.fulfill({ response, body: (await response.text()).replaceAll('Ada Okoro', long) })
  })
  await page.reload()
  const line = looks(page).getByRole('row').filter({ hasText: 'Omar Pahl' })
  await expect(line).toContainText(long)
  const table = (await looks(page).getByRole('table').locator('..').boundingBox())!
  const button = (await line.getByRole('button', { name: /^Seen …/ }).boundingBox())!
  expect(button.x + button.width).toBeLessThanOrEqual(table.x + table.width)
  await fits(page)
  await context.close()
})

test('worth a look: each line says why, one person has seen it with a note, and whoever wrote it takes it back', async ({ browser, bench }) => {
  const [context, other] = [await browser.newContext(WIDE), await browser.newContext(WIDE)]
  const { page } = await open(bench, context, AREA)
  const lines = looks(page).getByRole('row')
  const line = (words: string | RegExp) => lines.filter({ hasText: words })
  await expect(line('The webhook to hooks.example.com is switched off')).toContainText(/since \d+ \w+ \d{4}/)
  await expect(line('Omar Pahl has the role Approver now')).toContainText('a right was widened by Ada Okoro')
  await expect(line(/^3 changes that Ada Okoro wanted were refused/)).toContainText('by other administrators')
  await expect(page.locator('body')).not.toContainText('nobody-reads-this')

  // to the changes that a line is about
  await line(/^3 changes that/).getByRole('link', { name: /^Show in the list/ }).click()
  await expect(entries(page)).toHaveCount(3)
  await expect(page.locator(':focus')).toHaveText('Changes that another administrator refused')
  await page.goBack()

  await line('Omar Pahl').getByRole('button', { name: /^Seen …/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Omar Pahl has the role Approver now')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toContainText('Write a reason first.')
  await dialog.getByLabel('What did you find out?').fill('Planned: Lea is away until Monday <b>🏖️</b>')
  await picture(page, 'seen')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(line('Omar Pahl')).toContainText('seen by Lea Sommer: Planned: Lea is away until Monday <b>🏖️</b>')
  await expect(looks(page).getByRole('heading', { name: 'Worth a look' })).toBeFocused()

  // another auditor reads it and cannot take it back; an administrator can
  await bench.signInAs(other, 'Pia Paul', { [AREA]: ['auditor'] })
  const second = await other.newPage()
  await second.goto(`${bench.address}/areas/${AREA}/changes`)
  await expect(looks(second).getByRole('row').filter({ hasText: 'Omar Pahl' })).toContainText('seen by Lea Sommer')
  await expect(looks(second).getByRole('button', { name: /^Take back/ })).toHaveCount(0)
  await line('Omar Pahl').getByRole('button', { name: /^Take back/ }).click()
  await expect(line('Omar Pahl').getByRole('button', { name: /^Seen …/ })).toBeVisible()

  // both have the page open, and one of them was faster: nothing that was written is lost
  await second.reload()
  await line('Omar Pahl').getByRole('button', { name: /^Seen …/ }).click()
  await dialog.getByLabel('What did you find out?').fill('Mine')
  await looks(second).getByRole('row').filter({ hasText: 'Omar Pahl' }).getByRole('button', { name: /^Seen …/ }).click()
  await second.getByRole('dialog').getByLabel('What did you find out?').fill('Hers')
  await second.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(second.getByRole('dialog')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toContainText('Somebody else was faster and has seen it already. Your note was not saved.')
  await expect(dialog.getByLabel('What did you find out?')).toHaveValue('Mine')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(line('Omar Pahl')).toContainText('seen by Pia Paul: Hers')
  await context.close()
  await other.close()
})

test('the seal says that nobody changed a line, and which one it is when somebody did; the paper has the same words', async ({ browser, bench }) => {
  const context = await browser.newContext(WIDE)
  const { page, id } = await open(bench, context, QUIET, { name: 'Ida Island', role: 'administrator' })
  await expect(main(page)).toContainText('Nobody changed a setting in this time.')
  await expect(looks(page)).toContainText('Nothing unusual in this time.')
  await expect(seal(page)).toContainText(/Whole until today, \d\d:\d\d/)
  await expect(seal(page)).toContainText('Nobody has changed or taken out a line.')
  await picture(page, 'nothing')
  await bench.tell('areaEvents', { area: QUIET, events: ['Ada', 'Max', 'Lea'].map((reason) => ({ type: 'stop.set', by: id, details: { covers: 'area', reason } })) })
  await bench.tell('breakRecord', { area: QUIET, number: 2 })
  // the answer gets lost: what was known stays, and the page says that nothing new is known
  await page.route('**/changes/seal', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
  await seal(page).getByRole('button', { name: 'Prove it now' }).click()
  await expect(seal(page).getByRole('alert')).toHaveText('The Runtime did not answer, so nothing was checked.')
  await expect(seal(page)).toContainText('Whole until')
  await page.unroute('**/changes/seal')
  await seal(page).getByRole('button', { name: 'Prove it now' }).click()
  await expect(seal(page)).toContainText('Broken at event 2 of the record')
  await expect(seal(page)).toContainText('Save this page as PDF now')
  await expectAccessible(page)
  await picture(page, 'broken')
  await seal(page).getByRole('button', { name: 'Open the list' }).click()
  await expect(page.locator(':focus')).toHaveText('All changes')

  await main(page).getByRole('link', { name: 'Save as PDF' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${QUIET}/changes/print$`))
  await expect(main(page)).toContainText('Broken at event 2 of the record')
  await context.close()
})

test('the paper: who made it, when, for which area, time and filters, and every number in words', async ({ browser, bench }) => {
  const context = await browser.newContext(WIDE)
  const { page } = await open(bench, context, AREA, { query: '?days=30&name=observationDays' })
  await main(page).getByRole('link', { name: 'Save as PDF' }).click()
  const paper = main(page).locator('[data-paper]')
  await expect(paper).toContainText('Lookout')
  await expect(paper).toContainText('time zone Asia/Tokyo')
  await expect(paper).toContainText('Only changes with these filters: Days that measurements of runs are kept')
  await expect(paper).toContainText(/Written down for Lea Sommer on \d+ \w+ \d{4}/)
  await expect(paper.getByRole('row', { name: /^changes 5 1$/ })).toBeVisible()
  await expect(paper.getByRole('row', { name: /^Refused 3 60%$/ })).toBeVisible()
  await expect(paper.getByRole('listitem').filter({ hasText: 'The webhook to hooks.example.com is switched off' })).toContainText(/Why: since .*Seen: Nobody yet$/)
  await expect(paper).toContainText('Nobody has changed or taken out a line.')
  await looksRight(page)
  // on paper there is the page alone: no navigation, no button
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeHidden()
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await picture(page, 'paper')
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => Object.assign(window, { print: () => Object.assign(window, { wasPrinted: true }) }))
  await main(page).getByRole('button', { name: 'Print or save as PDF' }).click()
  expect(await page.evaluate(() => (window as { wasPrinted?: boolean }).wasPrinted)).toBe(true)
  await main(page).getByRole('link', { name: 'Back to the page' }).click()
  await expect(value(page, 'all')).toContainText(/^5/)
  await context.close()
})

test('the paper says that the Runtime does not answer, and is there as soon as it does', async ({ browser, bench }) => {
  const context = await browser.newContext(WIDE)
  const { page } = await open(bench, context, AREA)
  await page.route(/\/api\/v1\/.*\/changes/, (route) => route.abort('connectionrefused'))
  await page.goto(`${bench.address}/areas/${AREA}/changes/print`)
  await expect(main(page)).toContainText('Nothing came yet. It goes on when the Runtime answers.')
  await expect(main(page).getByRole('button', { name: 'Print or save as PDF' })).toBeDisabled()
  await page.unroute(/\/api\/v1\/.*\/changes/)
  await expect(main(page).locator('[data-paper]')).toContainText('Nobody has changed or taken out a line.', { timeout: 45_000 })
  await context.close()
})

test('on a phone, in German and in the dark, everything is there and has room', async ({ browser, bench, browserName }) => {
  await fill(bench, SMALL)
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  const { page } = await open(bench, context, SMALL, { role: 'administrator' })
  await expect(number(page, 'notDone')).toContainText('abgelehnt oder überholt')
  await expect(main(page).getByRole('region', { name: 'Einen Blick wert' })).toContainText('Omar Pahl hat jetzt die Rolle Freigabe')
  await expect(main(page).getByRole('region', { name: 'Das Siegel' })).toContainText(/Unversehrt bis heute, \d\d:\d\d/)
  // thirty days have no room: today is there first, and not the oldest day
  const days = main(page).getByRole('group', { name: 'Nach Tag' })
  expect(await days.evaluate(({ scrollLeft, clientWidth, scrollWidth }) => [scrollWidth > clientWidth, scrollWidth - clientWidth - scrollLeft < 2])).toEqual([true, true])
  await fits(page)
  await expectAccessible(page)
  await picture(page, 'phone')
  await number(page, 'notDone').getByRole('button', { name: '1 überholt' }).tap()
  await expect(entries(page)).toHaveCount(1)
  await expect(entries(page).first()).toContainText('Die Einstellung wurde geändert, bevor ein zweiter Administrator entschieden hatte.')
  await fits(page)
  await context.close()
})

test('an area without the part has the page as it was', async ({ browser, bench }) => {
  await bench.asWritten('atelier')
  const context = await browser.newContext(WIDE)
  await bench.signInAs(context, 'Adam Admin', { atelier: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/atelier/changes`)
  await expect(main(page).getByRole('region', { name: 'All changes' })).toBeVisible()
  await expect(main(page).locator('[data-overview]')).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: 'Save as PDF' })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/atelier/changes/print`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'There is no such page' })).toBeVisible()
  await context.close()
})
