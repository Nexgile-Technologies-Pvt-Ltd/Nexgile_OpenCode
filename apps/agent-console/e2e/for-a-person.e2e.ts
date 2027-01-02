/** "I have written three times. Please let a person answer me": the page "Requests of people" has it until somebody says that a person has answered, and an answer of an agent waits (#2215, docs/agents/for-a-person.md). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [AREA, OTHERS, SMALL, INBOX] = ['behest', 'beseech', 'clamour', 'outcry'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', deviceScaleFactor: process.env.PICTURES ? 2 : 1 } as const
const main = (page: Page): Locator => page.getByRole('main')
const wanted = (page: Page, name = 'They want an answer from a person'): Locator => main(page).getByRole('region', { name })
const voiceOf = async (page: Page): Promise<string> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join(' | ')
const SENTENCE = 'I have written three times, please let a real person answer me and no robot.'
const LETTER = `Hello,\n\nmy lamp flickers again. ${SENTENCE}\n\nAnna Muster`
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/person-${name}.png`, fullPage: true })
}
async function as(bench: Bench, context: BrowserContext, name: string, area: string, ...roles: string[]): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/requests`)
  return page
}

test('each letter that wants a person stands there, and one press says that it has its answer', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.tell('letterCame', { area: AREA, daysAgo: 2, name: 'Anna Muster', contact: 'anna@muster.test', text: LETTER })
  await bench.tell('letterCame', { area: AREA, daysAgo: 1, name: 'Tom Beispiel', contact: 'tom@beispiel.test', text: 'No more automated replies, please. Please delete all my data.' })
  const page = await as(bench, context, 'Max Bauer', AREA, 'operator')
  const rows = wanted(page).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('A letter of Anna Muster')
  await expect(rows.nth(0)).toContainText(`“${SENTENCE}”`)
  await expect(rows.nth(0)).toContainText('Anna Muster (anna@muster.test) · By email')
  await expect(wanted(page)).not.toContainText('Answer by')
  // what stands in the same letter about their data has a place of its own
  await expect(main(page).getByRole('region', { name: 'Somebody may have asked this' }).getByRole('listitem')).toHaveCount(1)
  await settled(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    await picture(page, `list-${colorScheme}`)
  }
  await fits(page)

  // a second press of a double click takes nothing back
  const done = rows.nth(0).getByRole('button', { name: 'A person has answered: A letter of Anna Muster' })
  await done.dblclick()
  await expect(rows.nth(0)).toContainText('A person has answered.')
  await expect.poll(() => voiceOf(page)).toContain('A person has answered.')
  await settled(page)
  const undo = rows.nth(0).getByRole('button', { name: /^Undo/ })
  await expect(undo).toBeFocused()
  await undo.press('Enter')
  await expect(done).toBeFocused()
  await settled(page)
  await done.press('Enter')
  await expect(rows.nth(0)).toContainText('A person has answered.')
  await settled(page)
  await rows.nth(1).getByRole('button', { name: 'No person is needed: A letter of Tom Beispiel' }).click()
  await expect(rows.nth(1)).toContainText('No person has to answer here.')
  await page.reload()
  await expect(main(page).getByRole('region', { name: 'Somebody may have asked this' })).toBeVisible()
  await expect(wanted(page)).toHaveCount(0)
  await context.close()
})

test('a colleague was faster, and an auditor only reads', async ({ browser, bench }) => {
  const contexts = [await browser.newContext(ENGLISH), await browser.newContext(ENGLISH)] as const
  const { id } = (await bench.tell('letterCame', { area: OTHERS, name: null, contact: 'anna@muster.test', by: 'page', text: LETTER })) as { id: string }
  const [max, lea] = [await as(bench, contexts[0], 'Max Bauer', OTHERS, 'operator'), await as(bench, contexts[1], 'Lea Berg', OTHERS, 'auditor')]
  await expect(wanted(lea).getByRole('listitem')).toContainText('A letter')
  await expect(wanted(lea).getByRole('button')).toHaveCount(0)
  const button = wanted(max).getByRole('button', { name: /^A person has answered/ })
  await expect(button).toBeVisible()
  await settled(max)
  // somebody else says so meanwhile, and this page has not heard it yet
  await max.evaluate(async (url) => {
    await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: 'noted' }) })
  }, `${bench.address}/api/v1/areas/${OTHERS}/person-asks/${id}/state`)
  if (await button.isVisible()) await button.click()
  await expect(button).toHaveCount(0)
  await expect(main(max)).not.toContainText('Something went wrong')
  // the form for a request leads back to where this stands
  await max.goto(`${bench.address}/areas/${OTHERS}/requests/new?ask=${id}`)
  await expect(main(max).getByRole('link', { name: 'They want an answer from a person' })).toHaveAttribute('href', new RegExp(`/areas/${OTHERS}/requests$`))
  for (const context of contexts) await context.close()
})

test('whoever decides about an answer of the agent reads the sentence first, and finds where it is said that a person has answered', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  await bench.tell('letterCame', { area: INBOX, daysAgo: 1, name: 'Anna Muster', contact: 'anna@muster.test', text: LETTER })
  const role = `answers-${crypto.randomUUID().slice(0, 8)}`
  const input = { to: 'anna@muster.test', text: 'Hello Anna Muster,\n\nwe are sorry that the lamp flickers. Please switch it off and on again.\n\nKind regards\nYour lamp shop' }
  const { id } = await bench.tell('ask', {
    area: INBOX, role, amount: null, limits: [], agent: 'desk', askedBy: 'reach-check', because: null, caseKey: 'L-9001', title: 'Write to Anna Muster', input,
    askedOtherwise: { wishes: [{ what: 'person', sentence: SENTENCE, isForGood: false, hours: null }], more: 0, isTheirs: false, time: null },
  })
  await bench.signInAs(context, 'Mia Meyer', { [INBOX]: ['approver', role, 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${INBOX}/inbox/${id}`)
  const title = main(page).getByText('They want an answer from a person', { exact: true })
  await expect(title).toBeVisible()
  await expect(main(page).locator('blockquote').filter({ hasText: SENTENCE })).toBeVisible()
  await expect(main(page).getByText('An agent has written this.', { exact: true })).toBeVisible()
  await expect(main(page).getByText('An event from outside started')).toBeVisible()
  expect((await title.boundingBox())!.y).toBeLessThan((await main(page).getByRole('button', { name: 'Write to Anna Muster' }).boundingBox())!.y)
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'approval')
  await main(page).getByRole('link', { name: 'Say it on the page “Requests of people”' }).click()
  await expect(wanted(page)).toContainText('A letter of Anna Muster')
  await context.close()
})

test('on a phone, in German and in the dark, with the longest name', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await bench.tell('letterCame', { area: SMALL, daysAgo: 2, name: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe Anna Muster', contact: `${'anna.'.repeat(11)}muster@donaudampfschifffahrtsgesellschaft.test`, text: 'Ich habe dreimal geschrieben. Bitte lassen Sie mir einen echten Menschen antworten!' })
  const page = await as(bench, context, 'Max Bauer', SMALL, 'operator')
  const row = wanted(page, 'Hier soll ein Mensch antworten').getByRole('listitem')
  await expect(row).toContainText('„Bitte lassen Sie mir einen echten Menschen antworten!“')
  const inside = await row.evaluate((item) => [...item.querySelectorAll('h3, p')].every((one) => one.scrollWidth <= one.clientWidth && one.getBoundingClientRect().right <= item.getBoundingClientRect().right + 1))
  expect(inside).toBe(true)
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'phone')
  await row.getByRole('button', { name: /^Ein Mensch hat geantwortet/ }).click()
  await expect(row).toContainText('Ein Mensch hat geantwortet.')
  await context.close()
})
