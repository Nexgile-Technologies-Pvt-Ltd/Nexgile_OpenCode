/**
 * GRF-3: somebody decides on proposals in the graph of the company map (docs/cloud/company-map-graph.md), on the local stack with a made-up company whose customers stand in two sources.
 *
 * - What a proposal rests on stands beside the graph: how many keys agree, keys that were made up, the sentence of a document, and what speaks against it.
 * - It is approved, rejected with a reason, changed first or put off, and what belongs to it is approved with it. What was rejected does not come back with the next draft.
 * - The sure ones go with one press, after their list was there. What needs a look of its own is never among them, whoever asks.
 * - Two people at the same one, an answer that fails, who may not approve, 500 proposals, small screens, and two colours.
 */
import type { Page } from '@playwright/test'
import { box, connectHelpDesk, dialog, graphPath, middle, readEntry, rests, save, smallMap } from './support/company-map-graph.ts'
import { approveAll, sendDrafts } from './support/company-map.ts'
import { type Draft, line, lines, list, openProposals, proposal, PROPOSALS, propose, said, say, SENT, SURE, together } from './support/company-map-proposals.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { askable, noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { shot } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop } = await askable(page, org, { notes: false }))
  await connectHelpDesk(page, org, shop)
  await smallMap(page, org)
  await propose(page, org)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})
const press = (page: Page, name: string) => proposal(page).getByRole('button', { name, exact: true }).click()
const pickBox = async (page: Page, key: string): Promise<void> => {
  const { x, y } = await middle(page, key)
  await page.mouse.click(x, y)
}
const stateOf = async (page: Page, org: TestOrg, key: string): Promise<string> => (await readEntry(page, org, key)).state

test('what holds one back in another entry goes as soon as that one is decided, on its line and on its open page', async ({ page, org }) => {
  const word = (id: string, title: string, stands_for?: Record<string, string>): Draft => ({ kind: 'word', content: { id, title, description: 'As the shop says it.', ...(stands_for && { stands_for }), source: { kind: 'person', ref: 'Olivia', place: `the word ${title}` } } })
  // one means a number that waits too, and the other one gives the name of a number a second meaning. Neither of them says so itself
  await propose(page, org, [word('questions', 'Questions', { number: 'tickets' }), word('paid-back', 'Paid back')])
  const decide = async (key: string, body: Record<string, unknown>): Promise<void> => {
    const [kind, entryId] = key.split('/')
    await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind, entryId }, body: { ...body, revision: (await readEntry(page, org, key)).revision } } as never)
  }
  await decide('number/tickets', { decision: 'reject', note: 'Not now.', means: 'out' })
  await openProposals(page, org)
  await list(page).locator('[data-proposals-more]').click()
  const [waiting, twin] = [line(page, 'word/questions'), line(page, 'word/paid-back')]
  await expect(waiting.locator('[data-line-why]')).toHaveText(say('notYet'))
  await expect(twin.locator('[data-line-why="against"]')).toHaveText(say('keeps.against'))
  await expect(page.locator('[data-proposal-line^="word/"] [data-line-approve]')).toHaveCount(0)

  await expect(list(page).locator('[data-approve-sure]')).toHaveAttribute('data-approve-sure', String(SURE.length))
  await test.step('a colleague brings the number back, and its word can be approved at once', async () => {
    await decide('number/tickets', { decision: 'bring_back' })
    await expect(waiting.locator('[data-line-approve]')).toBeEnabled({ timeout: 15_000 })
    await expect(waiting.locator('[data-line-why]')).toHaveCount(0)
  })
  await test.step('while somebody has one open, a colleague takes the other meaning out', async () => {
    await twin.locator('[data-proposal-open]').click()
    const against = proposal(page, 'word/paid-back').locator('[data-evidence-part="against"]')
    await expect(against).toContainText('The map also has the number "Paid back".')
    await decide('number/refunded', { decision: 'reject', note: 'Nobody asks for it.', means: 'out' })
    await expect(line(page, 'number/refunded')).toHaveCount(0, { timeout: 15_000 })
    await expect(against).toHaveCount(0)
    await expect(twin.locator('[data-line-approve]')).toBeEnabled()
  })
  expect(await Promise.all(['word/questions', 'word/paid-back'].map((key) => stateOf(page, org, key)))).toEqual(['draft', 'draft'])
})

test('somebody goes through the proposals, and sees what each of them rests on', async ({ page, org }) => {
  await openProposals(page, org)
  await expect(list(page)).toHaveAttribute('data-proposals', String(PROPOSALS.length))
  await rests(page)
  await test.step('a thing in two sources: how sure, how many keys agree, keys that were made up, and what belongs to it', async () => {
    await pickBox(page, 'thing/customer')
    const card = proposal(page, 'thing/customer')
    await expect(card.locator('[data-sure-share]')).toHaveText(/0\.97$/)
    await expect(card.locator('[data-evidence-keys]')).toContainText('970 of 1,000')
    await expect(card.locator('[data-evidence-key]')).toHaveText(['70417', 'C-70417'])
    await expect(card.locator('[data-nothing-against]')).toBeVisible()
    await card.locator('[data-evidence-examples] summary').click()
    await expect(card.locator('[data-evidence-examples] li')).toHaveCount(3)
    // the link that nobody is sure of has to be read by itself
    await expect(card.locator('[data-belongs]')).toHaveAttribute('data-belongs', '1')
    await expect(card.locator('[data-belongs-apart]')).toHaveAttribute('data-belongs-apart', '1')
    await card.locator('[data-approve-with]').click()
    await expect(together(page).locator('[data-together-entry]')).toHaveCount(2)
    await together(page).locator('[data-approve-together]').click()
    await expect(together(page)).toBeHidden()
    await expect(said(page)).toHaveText(en('studio.map.done.together_other', { count: 2 }))
    expect(await Promise.all(['thing/customer', 'link/asked'].map((key) => stateOf(page, org, key)))).toEqual(['approved', 'approved'])
  })
  await test.step('the next one is open by itself, and its heading has the focus', async () => {
    await expect(proposal(page, 'link/given')).toBeVisible()
    await expect(page.locator('[data-map-entry] h2')).toBeFocused()
  })
  await test.step('something speaks against a guess: it is rejected with a reason', async () => {
    const card = proposal(page, 'link/given')
    await expect(card.locator('[data-evidence-part="against"]')).toContainText('3,020 parcels')
    await press(page, en('studio.map.decide.reject'))
    await card.getByRole('textbox').fill('The number of a parcel is no buyer.')
    await card.locator('[data-decide="reject"]').click()
    await expect(said(page)).toContainText(en('studio.map.done.reject', { title: 'Parcel was given to Buyer' }))
    await expect(line(page, 'link/given')).toHaveCount(0)
  })
  await test.step('put off, it comes last; approved from its line, the next line is under the hand', async () => {
    await expect(proposal(page, 'word/guest')).toBeVisible()
    await expect(proposal(page).locator('[data-evidence-part="asks"]')).toContainText('Do guests count as buyers?')
    await proposal(page).locator('[data-later]').click()
    await expect(proposal(page, 'number/tickets')).toBeVisible()
    await expect(proposal(page).locator('[data-evidence-papers]')).toContainText('We count every ticket that came in')
    await line(page, 'link/sent').locator('[data-line-approve]').click()
    await expect(line(page, 'link/sent')).toHaveCount(0)
    await expect(said(page)).toContainText(en('studio.map.done.approve', { title: 'Parcel belongs to Shop order' }))
    // what was open stays open
    await expect(proposal(page, 'number/tickets')).toBeVisible()
    await expect(page.locator('[data-proposal-line] :is([data-line-approve], [data-proposal-open]):focus')).toHaveCount(1)
  })
  await test.step('three more drafts do not bring back what was rejected', async () => {
    for (let n = 0; n < 3; n++) expect((await sendDrafts(page, org, PROPOSALS)).stayRemoved).toBe(1)
    await openProposals(page, org)
    await expect(list(page)).toHaveAttribute('data-proposals', '3')
    expect((await lines(page)).toSorted()).toEqual(['number/refunded', 'number/tickets', 'word/guest'])
  })
  await test.step('the last one is decided, and the page says that nothing is left', async () => {
    await line(page, 'number/tickets').locator('[data-line-approve]').click()
    await expect(line(page, 'number/tickets')).toHaveCount(0)
    await line(page, 'word/guest').locator('[data-line-reject]').click()
    // the line opens the entry with the form for the reason
    await proposal(page, 'word/guest').getByRole('textbox').fill('We have no guests.')
    await proposal(page).locator('[data-decide="reject"]').click()
    await expect(proposal(page, 'number/refunded')).toBeVisible()
    // whoever may ask the sources sees first what it does to the number
    await proposal(page).locator('[data-decide="approve"]').click()
    await proposal(page).locator('[data-sure] button').first().click({ timeout: 3_000 }).catch(() => undefined)
    await expect(list(page).getByRole('heading')).toHaveText(say('none'))
    await expect(list(page).getByRole('heading')).toBeFocused()
    await expect(page.locator('[data-map-entry]')).toHaveCount(0)
    expect(await Promise.all(['number/refunded', 'number/tickets', 'link/sent'].map((key) => stateOf(page, org, key)))).toEqual(['approved', 'approved', 'approved'])
  })
})

test('the sure ones go with one press after their list, and what needs a look of its own is never among them', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/409/)
  const client = platformClient(page.request)
  const sent: unknown[] = []
  page.on('request', (request) => { if (request.url().endsWith('/company-map/decisions')) sent.push(request.postDataJSON()) })
  const byHand = async (keys: readonly string[], more: object = {}) => {
    const entries = await Promise.all(keys.map(async (key) => { const { kind, id, digest: seen, revision } = await readEntry(page, org, key); return { kind, id, seen: seen!, revision } }))
    return client.call('companyMap.decideMany', { params: { orgId: org.id }, body: { decision: 'approve', entries, ...more } } as never).then(() => 'approved', (error: unknown) => JSON.stringify(error))
  }
  await test.step('by hand, each of the others is refused, and nothing of the press counts', async () => {
    for (const key of ['link/given', 'number/refunded', 'word/guest']) expect(await byHand(['link/sent', key]), key).toContain(key.split('/')[1]!)
    expect(await stateOf(page, org, 'link/sent')).toBe('draft')
  })
  await openProposals(page, org)
  await list(page).locator('[data-approve-sure]').click()
  const entries = together(page).locator('[data-together-entry]')
  await expect(entries).toHaveCount(SURE.length)
  expect((await entries.evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.togetherEntry!))).toSorted()).toEqual(SURE.toSorted())
  await expect(entries.filter({ hasText: 'was asked by' }).locator('[data-counted]')).toContainText('6,021 of 6,210')
  await test.step('one that changed since it was shown stops the press, and says so at itself', async () => {
    await sendDrafts(page, org, [{ ...SENT, content: { ...SENT.content, title: 'is for' } }])
    await together(page).locator('[data-approve-together]').click()
    await expect(together(page).locator('[data-together-why]')).toHaveText(en('studio.map.refused.changed'))
    expect(await stateOf(page, org, 'thing/customer')).toBe('draft')
  })
  await together(page).locator('[data-together-entry="number/tickets"] [data-together-out]').click()
  await expect(entries).toHaveCount(SURE.length - 1)
  await together(page).locator('[data-approve-together]').click()
  await expect(together(page)).toBeHidden()
  await expect(said(page)).toHaveText(en('studio.map.done.together_other', { count: 3 }))
  await expect(list(page)).toHaveAttribute('data-proposals', String(PROPOSALS.length - 3))
  expect(await Promise.all(SURE.toSorted().map((key) => stateOf(page, org, key)))).toEqual(['approved', 'approved', 'draft', 'approved'])
  expect(sent.length).toBe(2)
  await test.step('what was left out is in no other list for one press, and can be approved from its line', async () => {
    await expect(list(page).locator('[data-approve-sure]')).toHaveCount(0)
    await line(page, 'number/tickets').locator('[data-line-approve]').click()
    await expect.poll(() => stateOf(page, org, 'number/tickets')).toBe('approved')
  })
})

test('two people at the same one, an answer that fails, and two presses', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/409|500|Failed to load/)
  await openProposals(page, org)
  await test.step('no answer: the line says so, nothing is decided, and the next press goes through once', async () => {
    await page.route('**/company-map/entries/number/tickets', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up' } } }) : route.continue()))
    await line(page, 'number/tickets').locator('[data-line-approve]').click()
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
    expect(await stateOf(page, org, 'number/tickets')).toBe('draft')
    await page.unroute('**/company-map/entries/number/tickets')
  })
  await test.step('somebody else approved it a second ago', async () => {
    await expect(line(page, 'number/tickets').locator('[data-line-approve]')).toBeEnabled()
    // their list does not hear of it before they press
    await page.route('**/company-map/graph**', (route) => route.abort())
    await approveAll(page, org, ['number/tickets'])
    await line(page, 'number/tickets').locator('[data-line-approve]').click()
    await expect(line(page, 'number/tickets').locator('[data-line-refused]')).toBeVisible()
    await page.unroute('**/company-map/graph**')
  })
  await test.step('and the same one that is open', async () => {
    await openProposals(page, org, 'entry=link/given')
    await expect(proposal(page, 'link/given').locator('[data-decide="approve"]')).toBeVisible()
    const { revision } = await readEntry(page, org, 'link/given')
    await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'link', entryId: 'given' }, body: { decision: 'reject', revision, note: 'No.', means: 'out' } } as never)
    // on a slow machine the page hears of it before the press, and the button is gone by then
    await proposal(page).locator('[data-decide="approve"]').click({ timeout: 2_000 }).catch(() => undefined)
    await expect(page.locator('[data-map-entry]')).not.toContainText(en('studio.map.decide.approve'))
    await expect(line(page, 'link/given')).toHaveCount(0)
  })
  await test.step('a double click decides about one', async () => {
    await openProposals(page, org)
    const before = await lines(page)
    const [first, second] = before.filter((key) => SURE.includes(key))
    await line(page, first!).locator('[data-line-approve]').dblclick()
    await expect(line(page, first!)).toHaveCount(0)
    expect(await stateOf(page, org, first!)).toBe('approved')
    expect(await stateOf(page, org, second!)).toBe('draft')
    // the answer came between the two halves, and the next one stands under the same hand by then
    const next = line(page, second!).locator('[data-line-approve]')
    await expect(next).toBeEnabled()
    const third = (await lines(page)).find((key) => key !== second && SURE.includes(key))!
    // as soon as the line has gone: the browser says with the click that it is the second one at this place
    const again = page.evaluate(([gone, here]) => new Promise<void>((done) => {
      const look = new MutationObserver(() => {
        const button = document.querySelector(`[data-proposal-line="${here}"] [data-line-approve]:enabled`)
        if (!button || document.querySelector(`[data-proposal-line="${gone}"]`)) return
        look.disconnect()
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))
        done()
      })
      look.observe(document.body, { subtree: true, childList: true, attributes: true })
    }), [second!, third] as const)
    await next.click()
    await again
    await expect(line(page, second!)).toHaveCount(0)
    // a press that decides sends it at once, and the line goes
    await holds(async () => (await lines(page)).includes(third), true, 1_500, 'the line of the next one')
    expect(await stateOf(page, org, third)).toBe('draft')
  })
})

/** What has the focus. */
const isLost = (page: Page) => page.evaluate(() => document.activeElement === document.body)
test('proposals are decided with A and R, and a second press decides nothing', async ({ page, org }) => {
  let comes = () => {}
  const held = new Promise<void>((done) => { comes = done })
  await page.route('**/company-map/entries/thing/customer**', async (route) => { await held; await route.continue().catch(() => {}) })
  await openProposals(page, org)
  const { keyboard } = page
  const left = async () => Number(await list(page).getAttribute('data-proposals'))
  const all = await left()
  expect(all).toBe(PROPOSALS.length)
  const first = (await list(page).locator('[data-proposal-line]').first().getAttribute('data-proposal-line'))!
  await test.step('A at a line approves it, and the focus goes on', async () => {
    await list(page).locator('[data-proposal-open]').first().focus()
    await expect(list(page).locator('[data-line-approve]').first()).toBeEnabled()
    await keyboard.press('a')
    await keyboard.press('a')
    await expect.poll(left).toBe(all - 1)
    expect(await stateOf(page, org, first)).toBe('approved')
    expect(await isLost(page)).toBe(false)
  })
  /** The second of two presses counts only after this time, so a person who reads is never held up by it. */
  const aMoment = () => page.evaluate(() => new Promise((done) => setTimeout(done, 650)))
  await test.step('A in the picture opens it with what it rests on, and the next A approves it', async () => {
    await aMoment()
    await box(page, 'thing/customer').focus()
    // what it rests on takes long to come. Whoever presses on meanwhile, and in the moment in which it comes, has not read it
    await page.evaluate(() => {
      const press = () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }))
      new MutationObserver((_, seen) => { if (!document.querySelector('[data-proposal="thing/customer"] [data-decide="approve"]:not([disabled])')) return; seen.disconnect(); setTimeout(press, 50) }).observe(document.body, { childList: true, subtree: true, attributes: true })
    })
    await keyboard.press('a')
    await keyboard.press('a')
    await aMoment()
    await keyboard.press('a')
    await aMoment()
    comes()
    await expect(proposal(page, 'thing/customer').locator('[data-decide="approve"]')).toBeEnabled()
    await aMoment()
    expect(await stateOf(page, org, 'thing/customer')).toBe('draft')
    await keyboard.press('a')
    await expect.poll(() => stateOf(page, org, 'thing/customer')).toBe('approved')
    await expect.poll(left).toBe(all - 2)
    await expect(proposal(page)).not.toHaveAttribute('data-proposal', 'thing/customer')
    expect(await isLost(page)).toBe(false)
  })
  await test.step('what somebody decided is not told to them once more as a change in the map', async () => {
    // a second after it came it would be said
    await holds(() => page.locator('[data-said-changes]').textContent(), '', 2_000, 'what others changed')
  })
  await test.step('R asks why, and a letter in the field is a letter', async () => {
    const key = (await proposal(page).getAttribute('data-proposal'))!
    await aMoment()
    await keyboard.press('r')
    await expect(proposal(page).getByRole('textbox')).toBeFocused()
    await keyboard.type('a real lot of tries, all just alike')
    await expect(proposal(page).getByRole('textbox')).toHaveValue('a real lot of tries, all just alike')
    await page.locator('[data-decide="reject"]').focus()
    await keyboard.press('Enter')
    await expect.poll(() => stateOf(page, org, key)).toBe('removed')
    expect(await isLost(page)).toBe(false)
  })
  await test.step('what waits for no decision is left alone, and so is a shortcut of the browser', async () => {
    const open = (await proposal(page).getAttribute('data-proposal'))!
    const now = await left()
    await box(page, 'thing/customer').focus()
    await keyboard.press('a')
    await aMoment()
    await proposal(page).locator('[data-decide="approve"]').focus()
    await keyboard.press('Control+a')
    await aMoment()
    expect(await left()).toBe(now)
    expect(await stateOf(page, org, open)).toBe('draft')
  })
})

test('it is changed first, and what is not saved has to be saved before anybody decides', async ({ page, org }) => {
  await openProposals(page, org, 'entry=number/tickets')
  await proposal(page).locator('[data-open="change"]').click()
  const form = dialog(page, 'change')
  await form.locator('[data-write="title"]').fill('Tickets of the help desk')
  await form.locator('[data-write-save="draft"]').click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-proposal-unsaved]')).toBeVisible()
  await expect(proposal(page)).toHaveCount(0)
  await save(page).click()
  // they are alone in the organisation, so what they save counts
  await expect(line(page, 'number/tickets')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator('[data-proposal-unsaved], [data-proposal]')).toHaveCount(0)
  const { title, state } = await readEntry(page, org, 'number/tickets')
  expect([title, state]).toEqual(['Tickets of the help desk', 'approved'])
})

test('who wrote all of them is offered no press for the sure ones, who does not approve sees no decision, and who reads sees no proposal', async ({ page, org, browser, consoleGuard, addMember }) => {
  consoleGuard.allow(/status of 403/)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) await addMember(org, email, role)
  await test.step('the owner brought them in and is not alone any more: each line says who has to approve it', async () => {
    await openProposals(page, org)
    await expect(page.locator('[data-line-why="you_wrote"]').first()).toBeVisible()
    await expect(page.locator('[data-proposal-line]:not(:has([data-line-why="you_wrote"])), [data-approve-sure], [data-proposals-left], [data-line-approve]')).toHaveCount(0)
  })
  await test.step('the key for "approve" finds no button: it opens the entry, and then it goes to the reason, which is read out', async () => {
    await box(page, 'thing/customer').focus()
    await page.keyboard.press('a')
    await expect(proposal(page, 'thing/customer').locator('[data-entry-blocks]')).toBeVisible()
    await expect(async () => {
      await page.keyboard.press('a')
      await expect(page.locator('[data-entry-blocks~="you_wrote"]:focus')).toHaveAccessibleDescription(/Somebody else has to approve it/, { timeout: 700 })
    }).toPass({ timeout: 10_000 })
    expect((await readEntry(page, org, 'thing/customer')).state).not.toBe('approved')
  })
  const openAs = async (email: string, use: (page: Page) => Promise<void>): Promise<void> => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    try {
      const other = await context.newPage()
      await signInAs(other, email, '/account')
      await noMapTours(other, org)
      await openProposals(other, org, 'entry=link/given')
      await use(other)
    } finally { await context.close() }
  }
  await openAs('editor@acme.test', async (eddie) => {
    await expect(proposal(eddie, 'link/given').locator('[data-evidence-keys]')).toContainText('1,980 of 5,000')
    await expect(eddie.locator('[data-decide], [data-line-approve], [data-proposals]')).toHaveCount(0)
    const { revision, digest: seen } = await readEntry(eddie, org, 'link/sent')
    const refused = await platformClient(eddie.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'link', entryId: 'sent' }, body: { decision: 'approve', seen, revision, note: '' } } as never).then(() => null, (error: { status: number }) => error.status)
    expect(refused).toBe(403)
  })
  await openAs('viewer@acme.test', async (victor) => {
    await expect(victor.locator('[data-proposals], [data-proposal], [data-decide]')).toHaveCount(0)
    await expect(box(victor, 'thing/customer')).toHaveCount(0)
  })
})

test('the proposals hold on a phone, at 200 %, in the dark, and with the keyboard alone', async ({ page, org, browser }) => {
  await openProposals(page, org)
  const found: string[] = []
  const holds = async (on: Page, what: string): Promise<void> => {
    for (const { kind, text, where } of await layoutProblems(on, '[data-stop], h1')) found.push(`${what}: ${kind}, ${text} (${where})`)
    for (const colorScheme of ['dark', 'light'] as const) {
      await on.emulateMedia({ colorScheme })
      // a box of the picture is as large as somebody makes it. For a thumb there is the list, and "Fit" and "+"
      await expectNoSeriousViolations(on, { allow: [{ rule: 'target-size', selector: '[data-stop]' }] })
    }
    await shot(on, what, false)
  }
  await test.step('on a large screen', async () => {
    await holds(page, 'proposals')
    await openProposals(page, org, 'entry=thing/customer')
    await expect(proposal(page).locator('[data-evidence]')).toBeVisible()
    for (const summary of await proposal(page).locator('details summary').all()) await summary.click()
    await holds(page, 'proposals-thing')
    await openProposals(page, org, 'entry=link/given')
    await expect(proposal(page).locator('[data-evidence]')).toBeVisible()
    await holds(page, 'proposals-against')
    await proposal(page).locator('[data-open="reject"]').click()
    await expect(proposal(page).getByRole('textbox')).toBeFocused()
    await holds(page, 'proposals-reason')
    await page.keyboard.press('Escape')
    await list(page).locator('[data-approve-sure]').click()
    await expect(together(page).locator('[data-counted]')).toHaveCount(3)
    await holds(page, 'proposals-together')
    await page.keyboard.press('Escape')
    await expect(together(page)).toHaveCount(0)
    await expect(list(page).locator('[data-approve-sure]')).toBeFocused()
    await page.setViewportSize({ width: 720, height: 450 })
    await holds(page, 'proposals-200')
  })
  await test.step('on a phone, by touch', async () => {
    const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    try {
      const phone = await touch.newPage()
      await signInAs(phone, org.owner.email, '/account')
      for (const width of [390, 360]) {
        await phone.setViewportSize({ width, height: 844 })
        await openProposals(phone, org)
        await phone.locator('[data-open-proposals]').tap()
        await expect(list(phone)).toBeVisible()
        for (const [is, all] of Object.entries(await onPhone(phone))) for (const one of all as string[]) if (!one.includes('data-stop')) found.push(`list ${width}: ${is}, ${one}`)
        await holds(phone, `proposals-${width}`)
        await line(phone, 'link/given').locator('[data-proposal-open]').tap()
        await expect(proposal(phone, 'link/given').locator('[data-evidence]')).toBeVisible()
        for (const [is, all] of Object.entries(await onPhone(phone))) for (const one of all as string[]) if (!one.includes('data-stop')) found.push(`entry ${width}: ${is}, ${one}`)
        await holds(phone, `proposals-entry-${width}`)
      }
      // decided there, the next one comes, and says what was done
      await proposal(phone).locator('[data-open="reject"]').tap()
      await proposal(phone).getByRole('textbox').fill('No.')
      await proposal(phone).locator('[data-decide="reject"]').tap()
      await expect(said(phone)).toContainText(en('studio.map.done.reject', { title: 'Parcel was given to Buyer' }))
      await expect(proposal(phone, 'word/guest')).toBeVisible()
    } finally { await touch.close() }
  })
  expect(found).toEqual([])
  await test.step('with the keyboard alone', async () => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openProposals(page, org)
    // the focus goes on to what the next line can do in that moment: to its name, while what it rests on is still being read
    for (const key of ['link/sent', 'thing/customer']) await expect(line(page, key).locator('[data-line-approve]')).toBeEnabled()
    await line(page, 'link/sent').locator('[data-proposal-open]').focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(line(page, 'link/sent')).toHaveCount(0)
    await expect(line(page, 'thing/customer').locator('[data-line-approve]')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-map-entry] h2')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-map-entry]')).toHaveCount(0)
  })
})

test('@speed 1,000 entries of which 500 wait: the page is there within a second, and what a proposal rests on within a third of it', async ({ page, org, browserName }) => {
  const word = (id: string, title: string) => ({ kind: 'word' as const, content: { id, title, description: 'What we mean by it.', source: { kind: 'person', ref: `Olivia ${id}` } } })
  const hundreds = async (many: number, one: (n: number) => Draft) => {
    for (let at = 0; at < many; at += 200) await propose(page, org, Array.from({ length: Math.min(200, many - at) }, (_, n) => one(at + n)))
  }
  await hundreds(480, (n) => word(`word-${n}`, `Word ${n}`))
  await approveWords(page, org)
  // the links come first in the list, the words after them: what was read for the one after the next is not there yet for the last ones
  await hundreds(20, (n) => ({ ...SENT, content: { ...SENT.content, id: `sent-${n}`, title: `belongs to ${n}`, source: { kind: 'database', ref: 'company', place: `stock.deliveries.c${n}` } } }))
  await hundreds(480, (n) => word(n < 10 ? `late-${n}` : `new-${n}`, n < 10 ? `Zz late ${n}` : `New word ${n}`))
  const counts = browserName === 'chromium' && test.info().config.workers === 1 && (await budgetCounts(page))
  const opens: number[] = []
  for (let n = 0; n < (counts ? 20 : 3); n++) {
    await page.goto(graphPath(org))
    opens.push(await page.waitForFunction(() => document.querySelector('[data-stop]') && document.querySelector('[data-proposal-line]') && performance.now(), undefined, { polling: 'raf' }).then(async (one) => Math.round(Number(await one.jsonValue()))))
  }
  await list(page).locator('[data-proposals-more]').click()
  // somebody presses when the picture stands still: without a graphics card each new picture of 1,000 boxes takes a fifth of a second
  const atRest = () => page.evaluate(async () => {
    for (let quick = 0, last = performance.now(); quick < 5;) {
      const now = await new Promise<number>(requestAnimationFrame)
      quick = now - last < 40 ? quick + 1 : 0
      last = now
    }
  })
  const presses: number[] = []
  for (const key of (await lines(page)).slice(0, 20)) presses.push(await atRest().then(() => page.evaluate(async (name) => {
    const from = performance.now()
    document.querySelector<HTMLElement>(`[data-proposal-line="${name}"] [data-proposal-open]`)!.click()
    while (!document.querySelector(`[data-proposal="${name}"] [data-evidence-keys]`)) await new Promise(requestAnimationFrame)
    return Math.round(performance.now() - from)
  }, key)))
  // one that stands further down in the list: nothing was read for it
  const unread: number[] = []
  for (let n = 0; n < 10; n++) unread.push(await atRest().then(() => page.evaluate(async (name) => {
    const from = performance.now()
    history.pushState(null, '', `?entry=${encodeURIComponent(name)}`)
    dispatchEvent(new PopStateEvent('popstate'))
    while (!document.querySelector(`[data-proposal="${name}"] [data-decide="approve"]`)) await new Promise(requestAnimationFrame)
    return Math.round(performance.now() - from)
  }, `word/late-${n}`)))
  console.log(`[company map] 1,000 entries, 500 of them proposals: content p95 ${percentile(opens, 0.95)} ms of ${opens.length}; from a press to what it rests on p95 ${percentile(presses, 0.95)} ms of ${presses.length}, all ${presses.join(' ')}; of one that was not read ${percentile(unread, 0.95)} ms of ${unread.length}, all ${unread.join(' ')}`)
  if (!counts) return
  expect(percentile(opens, 0.95)).toBeLessThan(1_000)
  expect(percentile(presses, 0.95)).toBeLessThan(300)
  expect(percentile(unread, 0.95)).toBeLessThan(300)
})
/** All words that wait, fifty with one press. */
async function approveWords(page: Page, org: TestOrg): Promise<void> {
  const client = platformClient(page.request)
  for (;;) {
    const { entries } = await client.call('companyMap.list', { params: { orgId: org.id }, query: { kind: 'word', state: 'open', limit: 50 } } as never) as { entries: Array<{ id: string; digest: string; revision: number; keeps: string | null }> }
    const ready = entries.filter(({ keeps }) => keeps === null)
    if (ready.length === 0) return
    await client.call('companyMap.decideMany', { params: { orgId: org.id }, body: { decision: 'approve', entries: ready.map(({ id, digest: seen, revision }) => ({ kind: 'word', id, seen, revision })) } } as never)
  }
}
