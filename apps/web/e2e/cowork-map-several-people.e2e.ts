/**
 * Names that want to do something, and a chat of two people who may ask different sources (USE-1; S1, S9 and O4 of docs/security/company-map.md), with a real workspace container and a scripted model:
 *
 * - Customers and an approved number are called like markup, a link, a formula, an emoji with letters from right to left, and 200 letters. On the card, in its chart, in the panel and in the small
 *   picture each is the text that it is, in both themes and on a phone.
 * - The ERP is closed for an Editor who reads the same chat. Nothing beside the chat tells them what its entries say, "@" offers none of them, and a question in their name finds neither the number
 *   nor its table.
 */
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, readEntry } from './support/company-map.ts'
import { newChat, panel, say, shot } from './support/databases-page.ts'
import { change, setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

const EDITOR = 'editor@acme.test'
const HIT = '<img src=x onerror="window.wasHit=1">'
const LINK = '[press here](https://evil.test/)'
const NUMBER = `${HIT} ${LINK}`
const CUSTOMERS = [HIT, LINK, '=HYPERLINK("https://evil.test/")', '🧾 شركة الاختبار', `${'Long'.repeat(50)}`]

let sources: TwoSources | undefined
test.beforeEach(() => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
})
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setDatabases(page.request, org, false), setCompanyMap(page, org, false)])
  await deleteWorkspaces(org)
  await sources.close()
  sources = undefined
})

/** Nothing of a name became a picture, a link or a program. */
async function isOnlyText(page: Page) {
  expect(await page.evaluate(() => (window as { wasHit?: number }).wasHit)).toBeUndefined()
  await expect(page.locator('img[src="x"], a[href*="evil.test"]')).toHaveCount(0)
}

test('@slow a name of a source or of the map is text wherever it stands, and a chat tells nobody what they may not ask', async ({ page, org, addMember, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(420_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  consoleGuard.allow(/WebSocket|ERR_|status of (403|404|409)/)
  requestGuard.allow('https://host.docker.internal:4112')
  sources = await twoSources(page, org)
  await sources.inErp(CUSTOMERS.map((name, at) => `update sales.invoices set customer_no = '${name.replaceAll("'", "''")}' where no = ${at + 1}`).join('; '))
  const { revision, content } = await readEntry(page, org, 'number/turnover')
  await platformClient(page.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'turnover' }, body: { revision, content: { ...content, title: NUMBER, description: `All that was invoiced. ${NUMBER}` }, note: '' } })
  await approveAll(page, org, ['number/turnover'])
  const userId = await addMember(org, EDITOR, 'editor')

  const starts = new Map<string, number>()
  const heard = new Map<string, string[]>()
  const idIn = (text = '') => /\b[0-9a-f]{8,}\b/.exec(text)?.[0]
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const which = /Question (one|two|three)/.exec(lastUserText(body))?.[1]
    if (!which || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const all = toolResultTexts(body)
    const begun = starts.get(which) ?? all.length
    starts.set(which, begun)
    const results = all.slice(begun)
    heard.set(which, results)
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, new RegExp(`(^|__)${name}$`))!, arguments: args }] })
    const steps: Record<string, Array<() => FakeTurn>> = {
      one: [() => call('data_ask', { title: 'Turnover', query: 'select turnover from invoice' }), () => call('database_answer', { question: 'What was our turnover?', asked: idIn(results[0]) })],
      two: [
        () => call('data_ask', { title: 'Turnover by customer', query: 'select i.customer_no, sum(i.amount) as amount from invoice i where i.no <= 5 group by i.customer_no order by amount' }),
        () => call('database_answer', { question: 'Who bought most?', asked: idIn(results[0]), label_column: 'Debtor number', value_column: 'amount', row: 'all', because: 'There is one table of invoices.', not_from_map: 'It is for five invoices.' }),
      ],
      three: [() => call('company_map_search', { question: 'What was our turnover?' }), () => call('data_ask', { title: 'Turnover of a guess', query: 'select turnover from invoice' })],
    }
    const step = steps[which]![results.length]
    if (step) return step()
    if (which === 'three') return { content: 'Question three is answered.' }
    return { content: `${/```data-answer\n[^\n]+\n```/.exec(results.at(-1) ?? '')?.[0] ?? `NO CARD: ${results.at(-1)}`}\n` }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  await asOwner(org, (client) => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))
  const project = page.url()
  await page.setViewportSize({ width: 1440, height: 900 })

  // the card, what the entry says, the panel with the small picture, and a chart
  await newChat(page, project)
  await say(page, 'Question one: what was our turnover?')
  const cards = page.locator('[data-answer-card]')
  await expect(cards.first().locator('[data-answer-checked-number="turnover"]')).toBeVisible({ timeout: 90_000 })
  const pill = cards.first().locator('[data-counted="number/turnover"]')
  await expect(pill).toContainText(NUMBER)
  await pill.getByRole('button').click()
  await expect(cards.first().locator('[data-entry-of-chat] [data-entry-description]')).toContainText(NUMBER)
  const counted = panel(page).locator('[data-counted-here]')
  await expect(counted.locator('[data-counted-entry="number/turnover"]')).toContainText(NUMBER)
  await expect(counted.locator('[data-counted-picture]')).toBeVisible()
  await isOnlyText(page)
  await shot(page, 'names-card', false)
  await say(page, 'Question two: who bought most?')
  const chart = cards.nth(1)
  await expect(chart).toBeVisible({ timeout: 90_000 })
  for (const name of CUSTOMERS.slice(0, 4)) await expect(chart).toContainText(name.slice(0, 12))
  await chart.scrollIntoViewIfNeeded()
  await isOnlyText(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await shot(page, 'names-chart', false)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'names at 390 px')
  await shot(page, 'names-phone', false)
  await page.setViewportSize({ width: 1440, height: 900 })
  const chat = page.url()

  // Support is open for the Editor, who reads the same chat, and the ERP is not
  await change(page.request, org, sources.support, { audience: { of: 'people', people: [userId] } })
  await change(page.request, org, sources.erp, { audience: { of: 'people', people: [] } })
  await page.goto('about:blank')
  await signInAs(page, EDITOR, '/unsubscribe')
  await page.goto(chat)
  await expect(cards.first()).toBeVisible({ timeout: 60_000 })
  await pill.getByRole('button').click()
  await expect(cards.first()).toContainText(en('companyMap.chat.gone'))
  await expect(page.locator('[data-entry-of-chat], [data-entry-formula], [data-counted-picture]')).toHaveCount(0)
  await expect(page.getByText('sum(amount)')).toHaveCount(0)
  await shot(page, 'names-editor', false)
  // it was not their question, so what they know of it goes nowhere
  await cards.first().locator('[data-this-is-wrong]').click()
  const isWrong = page.getByRole('dialog', { name: en('companyMap.wrong.dialog.title') })
  await isWrong.locator('[data-wrong-words]').fill('It is too low.')
  await isWrong.locator('[data-send-wrong]').click()
  await expect(isWrong.locator('[data-refused]')).toContainText(en('companyMap.wrong.refused.notYours'))
  await page.keyboard.press('Escape')
  await expect(isWrong).toHaveCount(0)
  const box = page.locator('[contenteditable="true"]').first()
  await box.click()
  await page.keyboard.type('@complaint')
  const offers = page.locator('[data-inline-menu] [data-selected]')
  await expect(offers.filter({ hasText: 'Complaint' }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  for (const word of ['@press', '@invoice']) {
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type(word)
    await expect(offers.filter({ hasText: en('chat.mentionMap.number') })).toHaveCount(0)
    await expect(offers.filter({ hasText: /What a customer has to pay|All that was invoiced/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Delete')
  await say(page, 'Question three: what was our turnover?')
  await expect(page.getByText('Question three is answered.').first()).toBeVisible({ timeout: 90_000 })
  const told = heard.get('three')!.join('\n')
  expect(told).toContain('complaint')
  for (const word of ['ERP', 'press here', 'What a customer has to pay', 'sales.invoices']) expect(told).not.toContain(word)
  await expect(cards).toHaveCount(2)
})
