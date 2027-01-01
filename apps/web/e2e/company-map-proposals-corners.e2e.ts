/**
 * GRF-3: what a decision in the graph of the company map has to stand (docs/cloud/company-map-graph.md), on the local stack with a made-up company.
 *
 * - Names as somebody typed them: 200 characters, other scripts, `<b>`; texts that are 40 % longer, narrow pages and a phone.
 * - More proposals come in while somebody writes a reason. What an entry needs was rejected a second ago.
 * - Every answer takes long, one fails, the sign-in ends in the middle, Back and Forward, two tabs.
 * - Nothing waits, and one waits. A personal space: no word is about an organisation.
 */
import type { Page } from '@playwright/test'
import { connectHelpDesk, graphPath, readEntry, smallMap } from './support/company-map-graph.ts'
import { ASKED, guess, line, lines, list, openProposals, proposal, PROPOSALS, propose, REFUNDED, said, say, SENT, TICKETS, together, WRONG, type Draft } from './support/company-map-proposals.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { askable, noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, openEntry } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { shot } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { setLanguages } from './support/languages.ts'
import { layoutProblems, longer, withLongerTexts } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop } = await askable(page, org, { notes: false }))
  await connectHelpDesk(page, org, shop)
  await smallMap(page, org)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})
const reasonOf = (page: Page) => proposal(page).getByRole('textbox')
const stateOf = async (page: Page, org: TestOrg, key: string): Promise<string> => (await readEntry(page, org, key)).state

const LONG = `Kundinnen-und-Kunden-${'ßäöü'.repeat(44)}end`
const HTML = '<b>Öl & Söhne</b> 🏭 "x" <img src=x onerror=alert(1)>'
const RIGHT_TO_LEFT = 'عدد العملاء الذين سألوا'
const ODD: readonly Draft[] = [
  { ...SENT, content: { ...SENT.content, title: LONG } },
  { ...WRONG, content: { ...WRONG.content, title: HTML }, open: [guess('guessed_link', `Does ${HTML} hold it?`, 0.62, [1980, 5000], [['<b>1</b>', '<b>1</b>', '1'], ['ع-12', '12', '12'], ['x'.repeat(60), 'x'.repeat(60), 'x'.repeat(60)]])] },
  { ...TICKETS, content: { ...TICKETS.content, title: RIGHT_TO_LEFT, source: { kind: 'document', ref: `${LONG}.pdf`, place: 'صفحة 3', quote: HTML } } },
]

test('names as somebody typed them, and texts that are 40 % longer: nothing is cut and nothing is a tag', async ({ page, org, browser }) => {
  expect(LONG.length).toBe(200)
  await propose(page, org, ODD)
  const found: string[] = []
  const holds = async (on: Page, what: string): Promise<void> => {
    // a name of 200 letters without a gap goes on in the next line: there is no other way to show all of it
    for (const { kind, text, where } of await layoutProblems(on, '[data-stop], h1')) if (kind !== 'broken word' || !/ßäöü|x{26}/.test(text)) found.push(`${what}: ${kind}, ${text} (${where})`)
    // the longer words on a button are not those that are read out for it: that they are the same is looked at where the texts are real
    if (!what.endsWith('longer')) await expectNoSeriousViolations(on, { allow: [{ rule: 'target-size', selector: '[data-stop]' }] })
    await shot(on, `odd-${what}`, false)
  }
  const look = async (on: Page, at: string): Promise<void> => {
    await openProposals(on, org)
    if (await on.locator('[data-open-proposals]').isVisible()) await on.locator('[data-open-proposals]').click()
    await expect(line(on, 'link/given')).toContainText(HTML)
    await expect(line(on, 'number/tickets')).toContainText(RIGHT_TO_LEFT)
    await expect(line(on, 'link/sent')).toContainText(LONG)
    await holds(on, `list-${at}`)
    for (const key of ['link/sent', 'link/given', 'number/tickets']) {
      await openProposals(on, org, `entry=${key}`)
      await expect(proposal(on, key).locator('[data-evidence]')).toBeVisible()
      for (const summary of await proposal(on, key).locator('details summary').all()) await summary.click()
      await holds(on, `${key.replace('/', '-')}-${at}`)
    }
    expect(await on.locator('[data-proposals] b, [data-proposal] b, [data-proposal] img, [data-proposals] img').count()).toBe(0)
  }
  await look(page, '1440')
  const other = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: true })
  try {
    const on = await other.newPage()
    await withLongerTexts(on)
    await signInAs(on, org.owner.email, '/account')
    // the longer texts stand where the German ones would
    await setLanguages(on.request, org, true)
    await platformClient(on.request).call('me.update', { body: { language: 'de' } })
    await look(on, '1280-longer')
    await expect(proposal(on).locator('[data-decide="approve"]')).toHaveText(longer(en('studio.map.decide.approve')))
    await on.setViewportSize({ width: 360, height: 780 })
    await look(on, '360-longer')
    for (const [is, all] of Object.entries(await onPhone(on))) for (const one of all as string[]) if (!one.includes('data-stop')) found.push(`360: ${is}, ${one}`)
    await platformClient(on.request).call('me.update', { body: { language: null } })
    await setLanguages(on.request, org, false)
  } finally { await other.close() }
  expect(found).toEqual([])
  // on its own page the sentence begins with a name in other letters, and is in the language of the page all the same
  await openEntry(page, org, 'number/tickets')
  const sentence = page.locator('[data-entry-plain]')
  await expect(sentence).toHaveText(new RegExp(`^.?${RIGHT_TO_LEFT}`))
  await expect(sentence).toHaveCSS('direction', 'ltr')
  // what was decided says it with the whole name, and the words of a list too
  await openProposals(page, org)
  await list(page).locator('[data-approve-sure]').click()
  await expect(together(page)).toContainText(LONG)
  await together(page).locator('[data-approve-together]').click()
  await expect(line(page, 'link/sent')).toHaveCount(0)
  await line(page, 'link/given').locator('[data-line-reject]').click()
  await reasonOf(page).fill(HTML)
  await proposal(page).locator('[data-decide="reject"]').click()
  await expect(said(page)).toContainText(HTML)
})

test('more comes in while somebody writes a reason, and what an entry needs was rejected a second ago', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/409|Failed to load/)
  await propose(page, org, [WRONG, SENT])
  await test.step('the next part of the draft: the list grows, and the words and the focus stay', async () => {
    await openProposals(page, org, 'entry=link/given')
    await proposal(page).locator('[data-open="reject"]').click()
    await reasonOf(page).pressSequentially('Both only count')
    await propose(page, org, [ASKED, TICKETS, REFUNDED])
    await expect(page.locator('[data-proposals]')).toHaveAttribute('data-proposals', '5', { timeout: 30_000 })
    await expect(reasonOf(page)).toBeFocused()
    await reasonOf(page).pressSequentially(' up.')
    await expect(reasonOf(page)).toHaveValue('Both only count up.')
    await proposal(page).locator('[data-decide="reject"]').click()
    await expect(said(page)).toContainText('was given to')
    expect(await stateOf(page, org, 'link/given')).toBe('removed')
  })
  await test.step('a number over a table that was rejected a second ago is refused, and the page says why', async () => {
    const clients: Draft = { kind: 'object', content: { id: 'agent', title: 'Agent of the help desk', table: 'help.tickets', key: ['id'], questions: { connection: 'support', rows: [], time_zone: 'Europe/Berlin' }, fields: { id: { type: 'string', title: 'Number', agents_may: ['show'] } }, source: { kind: 'database', ref: 'support', place: 'help.agents' } } }
    const many: Draft = { kind: 'number', content: { id: 'agents', title: 'Number of agents', description: 'Who answers.', object: 'agent', formula: 'count()', unit: 'people', source: { kind: 'database', ref: 'support', place: 'help.agents' } } }
    await propose(page, org, [clients, many])
    await openProposals(page, org, 'entry=number/agents')
    const press = proposal(page, 'number/agents').locator('[data-decide="approve"]')
    await expect(press).toBeEnabled()
    // their page does not hear of it before they press
    await page.route('**/company-map/graph**', (route) => route.abort())
    const { revision } = await readEntry(page, org, 'object/agent')
    await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'object', entryId: 'agent' }, body: { decision: 'reject', revision, note: 'No.', means: 'out' } } as never)
    await press.click()
    await expect(proposal(page).locator('[data-proposal-problems]')).toBeVisible()
    await expect(proposal(page).locator('[data-decide="approve"]')).toHaveCount(0)
    await shot(page, 'proposals-needs-gone', false)
    expect(await stateOf(page, org, 'number/agents')).toBe('draft')
    await page.unroute('**/company-map/graph**')
  })
})

test('every answer takes long, one fails, and the sign-in ends in the middle', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/401|500|Failed to load/)
  await propose(page, org)
  const entry = (key: string) => `**/company-map/entries/${key}**`
  await test.step('what an entry rests on takes five seconds: the page says that it is on its way', async () => {
    await page.route(entry('word/guest'), async (route) => { await new Promise((done) => setTimeout(done, 5000)); await route.continue().catch(() => {}) })
    await openProposals(page, org, 'entry=word/guest')
    await expect(page.locator('[data-map-entry]').getByText(en('companyMap.loading'))).toBeVisible()
    await expect(proposal(page, 'word/guest')).toBeVisible({ timeout: 15_000 })
    // a decision on its way: no second one can be sent, and the page moves on when it is through
    const press = proposal(page).locator('[data-decide="approve"]')
    await press.click()
    await expect(press).toBeDisabled()
    await expect(line(page, 'number/tickets').locator('[data-line-approve]')).toBeVisible()
    await expect(line(page, 'word/guest')).toHaveCount(0, { timeout: 15_000 })
    expect(await stateOf(page, org, 'word/guest')).toBe('approved')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
  await test.step('it cannot be read: one sentence and Try again, and its line can be pressed afterwards', async () => {
    await page.route(entry('number/tickets'), (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up' } } }))
    await openProposals(page, org, 'entry=number/tickets')
    const again = page.locator('[data-map-entry]').getByRole('button', { name: en('common.retry') })
    await expect(again).toBeVisible()
    // from its line nobody approves what could not be read: the press opens it, and there it says so
    await openProposals(page, org)
    await line(page, 'number/tickets').locator('[data-line-approve]').click()
    await expect(again).toBeVisible()
    expect(await stateOf(page, org, 'number/tickets')).toBe('draft')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await again.click()
    await expect(proposal(page, 'number/tickets').locator('[data-evidence]')).toBeVisible()
    // and its line has heard of it
    await line(page, 'number/tickets').locator('[data-line-approve]').click()
    await expect(line(page, 'number/tickets')).toHaveCount(0)
    expect(await stateOf(page, org, 'number/tickets')).toBe('approved')
  })
  await test.step('the sign-in ends: nothing is decided, and the reason is there again after it', async () => {
    await openProposals(page, org, 'entry=link/given')
    await proposal(page).locator('[data-open="reject"]').click()
    await reasonOf(page).fill('Both columns only count up.')
    const address = new URL(page.url()).pathname + new URL(page.url()).search
    await page.context().clearCookies()
    await proposal(page).locator('[data-decide="reject"]').click()
    await expect(page.locator('input[type="email"]')).toBeVisible({ timeout: 20_000 })
    await signInAs(page, org.owner.email, address)
    await expect(reasonOf(page)).toHaveValue('Both columns only count up.', { timeout: 30_000 })
    expect(await stateOf(page, org, 'link/given')).toBe('draft')
  })
  await test.step('Back and Forward go over what was open, and a reload keeps it', async () => {
    await openProposals(page, org)
    await line(page, 'link/sent').locator('[data-proposal-open]').click()
    await expect(proposal(page, 'link/sent')).toBeVisible()
    await page.goBack()
    await expect(proposal(page)).toHaveCount(0)
    await page.goForward()
    await expect(proposal(page, 'link/sent')).toBeVisible()
    await page.reload()
    await expect(proposal(page, 'link/sent')).toBeVisible({ timeout: 30_000 })
  })
  await test.step('two tabs show the same', async () => {
    const other = await page.context().newPage()
    await openProposals(other, org)
    await expect(line(other, 'link/sent')).toBeVisible()
    await proposal(page).locator('[data-decide="approve"]').click()
    await expect(line(other, 'link/sent')).toHaveCount(0, { timeout: 30_000 })
    await other.close()
  })
})

test('nothing waits, and one waits', async ({ page, org }) => {
  await openProposals(page, org)
  await expect(page.locator('[data-proposals], [data-open-proposals]')).toHaveCount(0)
  await propose(page, org, [TICKETS])
  await expect(list(page)).toHaveAttribute('data-proposals', '1', { timeout: 30_000 })
  await expect(list(page).getByRole('heading')).toHaveText(say('title_one', { number: '1' }))
  expect(await lines(page)).toEqual(['number/tickets'])
  await approveAll(page, org, ['number/tickets'])
  await expect(page.locator('[data-proposal-line]')).toHaveCount(0, { timeout: 30_000 })
  // what waits and is no proposal is named, so that nobody looks for it here
  const { revision } = await readEntry(page, org, 'number/tickets')
  await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'number', entryId: 'tickets' }, body: { decision: 'stop', revision, note: 'Nobody is sure any more.' } })
  const elsewhere = page.locator('[data-proposals-in-entries]')
  await expect(elsewhere).toContainText(say('inEntries_one', { number: '1' }), { timeout: 30_000 })
  await expect(list(page).getByRole('heading')).toHaveText(say('none'))
  await expectNoSeriousViolations(page)
  await shot(page, 'proposals-in-entries', false)
  await elsewhere.getByRole('link').click()
  await expect(page).toHaveURL(/\/map\/entries\?.*state=open/)
  await expect(page.locator('[data-map-row="number/tickets"]')).toBeVisible()
})

test('a personal space: one person decides, and no word is about an organisation', async ({ browser, org }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email, '/account')
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('main').innerText(), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|somebody else/i)
  await setCompanyMap(page, space, true)
  // this space outlives the test
  const run = Date.now().toString(36)
  const word = (id: string, more: Partial<Draft> = {}): Draft => ({ kind: 'word', content: { id: `${id}-${run}`, title: `${id} ${run}`, description: 'What I mean by it.', source: { kind: 'person', ref: `me ${id} ${run}` } }, ...more })
  try {
    await noMapTours(page, space)
    await propose(page, space, [word('one'), word('two'), word('three'), word('four', { open: [{ kind: 'question', code: 'meaning', risk: 'middle', text: 'Is it the same on Sundays?' }] })])
    await openProposals(page, space)
    await speaksOfNoOrganisation('the list')
    await list(page).locator('[data-approve-sure]').click()
    await expect(together(page)).toBeVisible()
    await speaksOfNoOrganisation('the list for one press')
    expect(await together(page).innerText()).not.toMatch(/organisation|colleague|somebody else/i)
    await page.keyboard.press('Escape')
    await line(page, `word/four-${run}`).locator('[data-proposal-open]').click()
    await expect(proposal(page).locator('[data-decide="approve"]')).toBeEnabled()
    await speaksOfNoOrganisation('a proposal')
    await proposal(page).locator('[data-decide="approve"]').click()
    await expect(said(page)).toContainText(`four ${run}`)
    await speaksOfNoOrganisation('what was decided')
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    for (const id of ['one', 'two', 'three', 'four']) {
      const key = `word/${id}-${run}`
      const { revision } = await readEntry(page, space, key)
      await platformClient(page.request).call('companyMap.decide', { params: { orgId: space.id, kind: 'word', entryId: `${id}-${run}` }, body: { decision: id === 'four' ? 'take_out' : 'reject', revision, note: 'For the next run.', ...(id !== 'four' && { means: 'out' }) } } as never)
    }
    await setCompanyMap(page, space, false)
    await context.close()
  }
})
