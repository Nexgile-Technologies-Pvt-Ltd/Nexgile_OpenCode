/**
 * DRF-5 (#2450): "This is wrong" becomes a better map (docs/cloud/company-map-wrong-answers.md), on the local stack with one company in two systems and a scripted model:
 *
 * - A member says it of an answer with the right number. The agent finds the mistake that was planted in the map, the change waits on the page Quality with what it does to the known questions, the
 *   owner puts it beside its entry and approves it, and the member hears it and gets the right number.
 * - An answer that was right is explained, and nothing of the map changes. What the agent does not find is looked at by people, who say no, let it look once more, or write the question down.
 * - The button stands at each answer: in Ask, over several sources, at a kept answer and in the chat of Cowork. Without the switch there is none.
 * - Light, dark, 390 pixels, the keyboard alone, refusals, a line that is gone.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { answersWith, ask as askIt, asked, call, ended, openAsk, pathOf, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, asPerson, readEntry, sendDrafts } from './support/company-map.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { change, keep, setDatabases } from './support/databases.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { CUSTOMERS, twoSources, type TwoSources } from './support/two-sources.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.wrong.${key}`, values)
const EDITOR = 'editor@acme.test'
const BILLED = 'How many customers did we bill?'
const INVOICES = 'How many invoices did we send?'
const ALL_INVOICES = CUSTOMERS * 3
const source = { kind: 'database', ref: 'erp', place: 'sales.invoices' }
/** Each customer has three invoices, and the number counts the invoices: that is the mistake. */
const WRONG = { kind: 'number', content: { source, id: 'billed-customers', title: 'Billed customers', description: 'How many customers got an invoice.', object: 'invoice', formula: 'count()', day: 'sent_on' } } as const
const RIGHT = { kind: 'number', content: { source, id: 'invoices', title: 'Invoices', description: 'How many invoices were sent.', object: 'invoice', formula: 'count()', day: 'sent_on' } } as const
const counts = (query: string) => call('count_with_map', { query, row: 'last', no_check: 'There is only one table of them.' })
const ANSWERS = [[BILLED, counts('SELECT billed_customers FROM invoice')], [INVOICES, counts('SELECT invoices FROM invoice')]] as const

let sources: TwoSources | undefined
test.beforeEach(async ({ page, org, addMember, browser }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.setTimeout(300_000)
  sources = await twoSources(page, org)
  await addMember(org, EDITOR, 'editor')
  for (const id of [sources.support, sources.erp]) await change(page.request, org, id, { audience: { of: 'everyone', people: [] } })
  await asPerson(browser, org, EDITOR, async (editor) => { expect(await sendDrafts(editor, org, [WRONG, RIGHT])).toMatchObject({ added: 2 }) })
  await approveAll(page, org, ['number/billed-customers', 'number/invoices'])
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

const openQuality = async (page: Page, org: TestOrg, search = ''): Promise<void> => {
  await page.goto(`/o/${org.slug}/map/quality${search}`)
  await expect(page.locator('[data-quality-page]')).toBeVisible({ timeout: 60_000 })
}
/** A question that was asked before, opened again. */
async function openBefore(page: Page, org: TestOrg, id: string): Promise<Locator> {
  await page.goto(pathOf(org, id))
  const one = asked(page).first()
  await ended(one, 'card')
  return one
}
const button = (one: Locator) => one.locator('[data-this-is-wrong]')
const became = (one: Locator) => one.locator('[data-answer-card] [data-wrong-state]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="map-wrong"]')
const wrongs = (page: Page) => page.locator('[data-somebody-said] [data-wrong]')
const sourceKey = async (page: Page, org: TestOrg, name: string): Promise<string> => (await platformClient(page.request).call('companySources.list', { params: { orgId: org.id }, query: {} })).items.find((one) => one.name === name)!.key
const known = async (page: Page, org: TestOrg, question: string, is: number): Promise<void> => {
  await platformClient(page.request).call('companyMap.quality.add', { params: { orgId: org.id }, body: { id: randomUUID(), question, known: { kind: 'number', is: String(is), also: [] }, sources: [await sourceKey(page, org, 'ERP')] } })
}
/** Somebody asks, and says what is right. */
async function say(page: Page, org: TestOrg, { question = BILLED, said = '', right = '' }: { question?: string; said?: string; right?: string }): Promise<Locator> {
  await openAsk(page, org)
  const one = await askIt(page, question)
  await ended(one, 'card')
  await button(one).click()
  if (said) await dialog(page).locator('[data-wrong-words]').fill(said)
  if (right) await dialog(page).locator('[data-wrong-number]').fill(right)
  await dialog(page).locator('[data-send-wrong]').click()
  await expect(dialog(page)).toHaveCount(0)
  return one
}

test('a planted mistake is said, found, shown with what it does, approved, and whoever said it gets the right number', async ({ page, org, browser, scriptedModel }) => {
  await useModel(org, await scriptedModel(answersWith(ANSWERS)))
  await known(page, org, INVOICES, ALL_INVOICES)
  await known(page, org, BILLED, CUSTOMERS)
  await openQuality(page, org)
  await expect(page.locator('[data-nobody-said]')).toHaveText(words('card.none'))
  await page.locator('[data-measure-now]').click()
  await expect(page.locator('[data-tile="answers"] dd')).toHaveText('1 of 2', { timeout: 90_000 })
  await shot(page, 'wrong-nobody')
  let id = ''

  await asPerson(browser, org, EDITOR, async (editor) => {
    await openAsk(editor, org)
    const one = await askIt(editor, BILLED)
    await ended(one, 'card')
    await expect(one.locator('[data-answer-number]')).toContainText('1,200')
    id = (await one.getAttribute('data-asked'))!

    // the keyboard alone; what is missing is said, and the button has the focus again
    await button(one).focus()
    await editor.keyboard.press('Enter')
    await expect(dialog(editor).locator('[data-wrong-words]')).toBeFocused()
    await expect(dialog(editor).locator('[data-wrong-question]')).toHaveText(BILLED)
    await dialog(editor).locator('[data-send-wrong]').click()
    await expect(dialog(editor).getByRole('alert')).toHaveText(words('dialog.noWords'))
    await dialog(editor).locator('[data-wrong-number]').fill('12,3,4')
    await dialog(editor).locator('[data-send-wrong]').click()
    await expect(dialog(editor).getByText(en('companyMap.quality.dialog.noNumber'))).toBeVisible()
    await dialog(editor).locator('[data-wrong-words]').fill('A customer with three invoices counts three times.')
    await dialog(editor).locator('[data-wrong-number]').fill(String(CUSTOMERS))
    await expect(dialog(editor).locator('[data-understood]')).toContainText(String(CUSTOMERS))
    await shot(editor, 'wrong-dialog')
    await inBothThemes(editor)
    await expectNoSeriousViolations(editor)
    await dialog(editor).locator('[data-wrong-number]').press('Enter')
    await expect(dialog(editor)).toHaveCount(0)
    await expect(button(one)).toBeFocused()
    await expect(became(one)).toHaveAttribute('data-wrong-state', 'found', { timeout: 60_000 })
    await expect(became(one)).toContainText(words('state.found'))
    await shot(editor, 'wrong-found-answer')

    // the way to it, as an editor sees it: they may put it beside its entry, and a no is for whoever approves
    await became(one).locator('[data-wrong-more]').click()
    await expect(wrongs(editor)).toHaveAttribute('data-wrong-state', 'found')
    await expect(wrongs(editor)).toBeFocused()
    await expect(wrongs(editor).locator('[data-wrong-look]')).toBeVisible()
    await expect(wrongs(editor).locator('[data-wrong-no]')).toHaveCount(0)
  })

  // the message leads the owner to it
  const inbox = await platformClient(page.request).call('me.notifications.list', { query: { orgId: org.id } })
  const told = inbox.items.filter(({ type }) => type === 'company_map.wrong_found')
  expect(told.map(({ payload }) => payload.what)).toEqual(['found'])
  await openQuality(page, org, `?wrong=${String(told[0]!.payload.wrongId)}`)
  const one = wrongs(page)
  await expect(one).toHaveCount(1)
  await expect(one).toBeFocused()
  await expect(one.locator('[data-wrong-voice]')).toContainText('A customer with three invoices counts three times.')
  await expect(one.locator('[data-wrong-voice]')).toContainText(words('right', { number: CUSTOMERS }))
  await expect(one.locator('[data-wrong-entry-changes="number/billed-customers"]')).toContainText('count_different(customer_no)')
  await expect(one.locator('[data-wrong-entry-changes="number/billed-customers"]')).toContainText('different values of customer_no')
  await expect(one.locator('[data-wrong-known-tried]')).toHaveText(words('card.known', { after: 2, all: 2, before: 1 }))
  await expect(one.locator('[data-wrong-fits="true"]')).toBeVisible()
  // that question is one of the known ones already
  await expect(one.locator('[data-wrong-known]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await shot(page, 'wrong-page')
  await inBothThemes(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'wrong-page-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'what somebody called wrong, on a phone')
  await shot(page, 'wrong-page-phone')
  await page.setViewportSize(WIDE)
  expect((await readEntry(page, org, 'number/billed-customers')).content.formula).toBe('count()')

  // it goes beside its entry, and counts only after a yes
  await one.locator('[data-wrong-look]').click()
  await expect(page).toHaveURL(/entry=number%2Fbilled-customers/)
  const waits = page.locator('[data-entry-part="proposals"]')
  await expect(waits).toBeFocused()
  await expect(waits).toBeInViewport({ ratio: 0.9 })
  await expect(waits).toContainText('different values of customer_no')
  await shot(page, 'wrong-entry')
  await openQuality(page, org)
  await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'in_map')
  await shot(page, 'wrong-in-map')
  await wrongs(page).locator('[data-wrong-entry]').click()
  await expect(waits).toBeFocused()
  // who takes it over has written it, as with everything in the map: that is the editor here, and the owner approves it
  await asPerson(browser, org, EDITOR, async (editor) => {
    await editor.goto(`/o/${org.slug}/map?entry=number%2Fbilled-customers#proposals`)
    await editor.locator('[data-entry-part="proposals"] [data-decide="take"]').click()
    await expect.poll(async () => (await readEntry(editor, org, 'number/billed-customers')).content.formula).toBe('count_different(customer_no)')
  })
  await approveAll(page, org, ['number/billed-customers'])
  await asPerson(browser, org, EDITOR, async (editor) => {
    const heard = async () => (await platformClient(editor.request).call('me.notifications.list', { query: { orgId: org.id } })).items.filter(({ type }) => type === 'company_map.wrong_answered').map(({ payload }) => payload.what)
    await expect.poll(heard, { timeout: 150_000 }).toEqual(['better'])
    await expect(became(await openBefore(editor, org, id))).toContainText(words('state.better'))
    await shot(editor, 'wrong-better')
    await openAsk(editor, org)
    const again = await askIt(editor, BILLED)
    await ended(again, 'card')
    await expect(again.locator('[data-answer-number]')).toContainText(String(CUSTOMERS))
  })
  await openQuality(page, org)
  await expect(page.locator('[data-nobody-said]')).toBeVisible()
  await page.locator('[data-wrong-only]').click()
  await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'better')
})

test('a right answer is explained; what the agent does not find is for people: no, once more, and a known question', async ({ page, org, browser, scriptedModel }) => {
  await useModel(org, await scriptedModel((body) => (questionOf(body).startsWith('The question was: ') ? call('finish', { verdict: 'unknown' }) : answersWith(ANSWERS)(body))))
  let id = ''
  const before = JSON.stringify((await readEntry(page, org, 'number/billed-customers')).content)
  await asPerson(browser, org, EDITOR, async (editor) => {
    // the number that they write is the one that stands there
    const right = await say(editor, org, { question: INVOICES, right: '1,200' })
    await expect(became(right)).toHaveAttribute('data-wrong-state', 'right', { timeout: 60_000 })
    await expect(became(right)).toContainText(words('reason.same_now'))
    await shot(editor, 'wrong-was-right')
    const unsure = await say(editor, org, { said: 'This cannot be: we have 371 of them.', right: '371' })
    await expect(became(unsure)).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
    await expect(became(unsure)).toContainText(words('reason.nothing'))
    id = (await unsure.getAttribute('data-asked'))!
  })
  await openQuality(page, org)
  const one = wrongs(page)
  await expect(one).toHaveCount(1)
  await expect(one.locator('[data-wrong-told]')).toContainText(words('card.state.unsure'))
  await expect(one.locator('[data-wrong-look]')).toHaveCount(0)
  await shot(page, 'wrong-unsure')
  await expectNoSeriousViolations(page)

  // once more, in the name of whoever said it
  await one.locator('[data-wrong-again]').click()
  await expect(one.locator('[data-wrong-told]')).toBeFocused()
  await expect(one).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })

  // it is written down as a known question, with what was said in its fields
  await one.locator('[data-wrong-add]').click()
  const question = page.locator('[data-settings-dialog="map-question"]')
  await expect(question.locator('[data-question-text]')).toHaveValue(BILLED)
  await expect(question.locator('[data-known-number]')).toHaveValue('371')
  await expect(question.locator('[data-known-source]:checked')).toHaveCount(1)
  await question.locator('[data-known-number]').fill(String(CUSTOMERS))
  await shot(page, 'wrong-add')
  await question.locator('[data-save-question]').click()
  await expect(question).toHaveCount(0)
  await expect(one.locator('[data-wrong-known]')).toHaveText(words('card.added'))
  await expect(page.locator('[data-question]').filter({ hasText: BILLED })).toBeVisible()

  await one.locator('[data-wrong-no]').click()
  await expect(one.locator('[data-wrong-told]')).toHaveText(words('card.state.refused'))
  await expect(one.locator('[data-wrong-told]')).toBeFocused()
  await expect(one.locator('[data-wrong-no], [data-wrong-again]')).toHaveCount(0)
  await openQuality(page, org)
  await expect(page.locator('[data-nobody-said]')).toBeVisible()
  expect(JSON.stringify((await readEntry(page, org, 'number/billed-customers')).content)).toBe(before)
  await asPerson(browser, org, EDITOR, async (editor) => {
    await expect(became(await openBefore(editor, org, id))).toContainText(words('state.refused'))
  })
})

test('the button stands at each answer, what was said can be changed and taken back, and without the switch there is none', async ({ page, org, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_FAILED/)
  await useModel(org, await scriptedModel((body) => (questionOf(body).startsWith('The question was: ') ? call('finish', { verdict: 'unknown' }) : answersWith([...ANSWERS, ['by region', call('count_with_map', {
    query: 'SELECT c.region, count(*) AS n FROM complaint t JOIN customer c ON c.account_no = t.account_no GROUP BY c.region ORDER BY c.region', row: 'all', value_column: 'n', label_column: 'region', no_check: 'There is only one table of them.',
  })]])(body))))
  // one row of several: which one is asked, and has to be said
  await openAsk(page, org)
  const regions = await askIt(page, 'How many complaints by region?')
  await ended(regions, 'card')
  await button(regions).click()
  await dialog(page).locator('[data-wrong-number]').fill('7')
  await dialog(page).locator('[data-wrong-row]').selectOption('West')
  await shot(page, 'wrong-dialog-rows')
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'the window on a phone')
  await shot(page, 'wrong-dialog-phone')
  await page.setViewportSize(WIDE)

  // the line is gone: nothing that was written is lost, and the same press sends it later
  await page.route('**/company-map/wrong-answers', (route) => route.abort())
  await dialog(page).locator('[data-send-wrong]').click()
  await expect(dialog(page).locator('[data-refused]')).toBeVisible()
  await expect(dialog(page).locator('[data-wrong-number]')).toHaveValue('7')
  await page.unroute('**/company-map/wrong-answers')
  await dialog(page).locator('[data-send-wrong]').click()
  await expect(became(regions)).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })

  // said once more, it stands with what was said before
  await button(regions).click()
  await expect(dialog(page).locator('[data-wrong-row]')).toHaveValue('West')
  await expect(dialog(page).locator('[data-wrong-number]')).toHaveValue('7')
  await page.keyboard.press('Escape')
  await expect(button(regions)).toBeFocused()
  await became(regions).locator('[data-wrong-take-back]').click()
  await expect(became(regions)).toHaveCount(0)

  // a kept answer of one source
  const { id } = await keep(page.request, org, sources!.erp, { title: 'Invoices by hand', statement: 'select count(*) as n from sales.invoices' })
  await page.goto(`/o/${org.slug}/agents/data/${id}`)
  await page.locator('[data-page-answer="now"] [data-this-is-wrong="page"]').click()
  await dialog(page).locator('[data-wrong-words]').fill('The invoices of our own company do not count.')
  await dialog(page).locator('[data-send-wrong]').click()
  await expect(page.locator('[data-page-answer] [data-wrong-state]')).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  await shot(page, 'wrong-kept')

  await setCompanyMap(page, org, false)
  await page.goto(`/o/${org.slug}/agents/data/${id}`)
  await expect(page.locator('[data-page-answer="now"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-this-is-wrong], [data-wrong-state]')).toHaveCount(0)
})
