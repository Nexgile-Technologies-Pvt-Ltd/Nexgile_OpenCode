/**
 * Corners of the page of the company map (CMP-4, docs/cloud/company-map-entries.md) on the local stack: what is very long or written from the other side, what somebody else takes away while
 * it is open, a right that is lost in the middle, a role that the organisation made itself, the keyboard alone, two tabs, and a personal space.
 */
import type { Page } from '@playwright/test'
import { approveAll, asPerson, begin, card, decide, done, entriesPath, field, hasDecided, openEntries, openEntry, openForm, ORDER, readEntry, row, rows, sendDrafts, TURNOVER } from './support/company-map.ts'
import { noMapTours, ownSpace, setCompanyMap } from './support/company-map-ask.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { seedPeople } from './support/budgets.ts'
import { platformClient } from './support/platform.ts'
import { giveRole, makeRole, ROLES_FLAG, rolesOn } from './support/roles.ts'
import { en } from './support/session-checks.ts'
import { asOwner } from './support/workspace.ts'

const SECOND = 'admin@acme.test'
const EDITOR = 'editor@acme.test'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await setCompanyMap(page, org, true)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

const word = (id: string, title: string, description = 'A word of the shop.') => ({ kind: 'word' as const, content: { id, title, description, source: { kind: 'person', ref: 'Olivia', place: id } } })

test('a formula with a mistake names its place; 60 fields, 4,000 letters and a name in Arabic fit from a large screen to 200 %', async ({ page, org }) => {
  const fields = Object.fromEntries(Array.from({ length: 60 }, (_, n) => [`field_${n + 1}`, { type: 'string', title: `Field number ${n + 1}`, agents_may: ['show'] }]))
  const wide = { ...ORDER, id: 'wide', title: 'أوامر الشراء', description: `${'Was jemand bei uns gekauft hat. '.repeat(125)}`.slice(0, 4_000).trim(), table: 'shop.wide', key: ['field_1'], fields }
  await sendDrafts(page, org, [{ kind: 'object', content: wide }, { kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER }])
  await openEntry(page, org, 'object/wide')
  await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('أوامر الشراء')
  // everything that it says is open, all 60 fields of it
  for (const closed = page.locator('main details:not([open]) > summary'); (await closed.count()) > 0;) await closed.first().click()
  await expect(page.getByRole('main')).toContainText('Field number 60')
  for (const [viewport, what] of [[{ width: 1440, height: 900 }, '1440'], [{ width: 1280, height: 720 }, '1280'], [{ width: 720, height: 450 }, '200 %']] as const) {
    await page.setViewportSize(viewport)
    expect([what, await layoutProblems(page)]).toEqual([what, []])
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEntry(page, org, 'number/turnover')
  await openForm(page, 'change').click()
  await page.locator('[data-formula-as]').click()
  await page.locator('[data-number-formula-text]').fill('sum(total) + * 2')
  // the star is the 14th sign of it
  await expect(page.locator('[data-write-tried]')).toContainText(en('studio.map.problemAt', { place: '14' }))
})

test('one letter finds, nothing found says so, and the way back is one press', async ({ page, org }) => {
  await sendDrafts(page, org, [word('takings', 'Takings'), word('deposit', 'Deposit'), word('basket', 'Basket')])
  await openEntries(page, org)
  await page.getByRole('searchbox').fill('b')
  await expect.poll(() => rows(page)).toContain('word/basket')
  await page.getByRole('searchbox').fill('warp drive')
  await expect.poll(() => rows(page)).toEqual([])
  await expect(page.getByRole('main')).toContainText(en('studio.map.empty.filter'))
  await page.getByRole('searchbox').fill('')
  await expect.poll(async () => (await rows(page)).length).toBe(3)
})

test('an entry that somebody takes out while it is open here, and two tabs of one person, say the same', async ({ page, browser, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  await sendDrafts(page, org, [word('takings', 'Takings'), word('deposit', 'Deposit')])
  await openEntry(page, org, 'word/takings')
  const tab = await page.context().newPage()
  await openEntry(tab, org, 'word/deposit')
  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'reject').click()
    await theirs.locator('[data-map-decisions="reject"] textarea').fill('Nobody says this.')
    // pressed twice: it happens once
    await decide(theirs, 'reject').dblclick()
    await expect(done(theirs)).toContainText(en('studio.map.done.reject', { title: 'Takings' }))
  })
  await expect(decide(page, 'bring_back')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => rows(tab), { timeout: 15_000 }).toEqual(['word/deposit'])
  const { decisions } = await platformClient(page.request).call('companyMap.history', { params: { orgId: org.id, kind: 'word', entryId: 'takings' }, query: {} })
  expect(decisions.filter(({ decision }) => decision === 'reject')).toHaveLength(1)
  await decide(page, 'bring_back').click()
  await expect.poll(async () => (await rows(tab)).sort(), { timeout: 15_000 }).toEqual(['word/deposit', 'word/takings'])
  await tab.close()
})

test('a right that is lost in the middle: nothing is saved, and what was typed stays; a role that the organisation made itself may write and not approve', async ({ page, browser, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  const eddie = await addMember(org, EDITOR, 'editor')
  await sendDrafts(page, org, [word('takings', 'Takings')])
  const is = (role: 'editor' | 'viewer') => asOwner(org, (client) => client.call('orgs.members.update', { params: { orgId: org.id, userId: eddie }, body: { role } }))
  await asPerson(browser, org, EDITOR, async (theirs) => {
    const mayNot = theirs.locator('[data-may-not-write]')
    await begin(theirs, org, 'word', 'Return', 'What comes back to us.')
    await is('viewer')
    await theirs.locator('[data-write-save="draft"]').click()
    await expect(theirs.locator('[data-write-problem], [role="alert"], [data-sonner-toast]').filter({ hasText: /\S/ }).first()).toBeVisible({ timeout: 20_000 })
    await expect(field(theirs, 'description')).toHaveValue('What comes back to us.')
    // the page learns it with the next change of the map that somebody else makes, and says it. The form stays
    await sendDrafts(page, org, [word('takings', 'Takings', 'All that came in.')])
    await expect(mayNot).toBeVisible({ timeout: 30_000 })
    await expect(field(theirs, 'description')).toHaveValue('What comes back to us.')
    await field(theirs, 'description').fill('What comes back to our shop.')
    // the way out is open, and a new one cannot be begun
    await theirs.getByRole('button', { name: en('common.cancel') }).click()
    await expect(field(theirs, 'description')).toHaveCount(0)
    await theirs.goto(entriesPath(org, 'page=new&make=word'))
    await expect(mayNot).toBeVisible()
    await expect(field(theirs, 'description')).toHaveCount(0)
    // the same while an entry is changed that they still see afterwards, because it is approved
    await is('editor')
    await sendDrafts(page, org, [word('deposit', 'Deposit')])
    await asPerson(browser, org, SECOND, (his) => approveAll(his, org, ['word/deposit']))
    await openEntry(theirs, org, 'word/deposit')
    await openForm(theirs, 'change').click()
    await field(theirs, 'description').fill('What somebody pays before the rest.')
    await expect(mayNot).toHaveCount(0)
    await is('viewer')
    // and somebody else works on the same entry
    const { revision } = await readEntry(page, org, 'word/deposit')
    await asOwner(org, (client) => client.call('companyMap.decide', { params: { orgId: org.id, kind: 'word', entryId: 'deposit' }, body: { decision: 'area', revision, area: 'Shop' } }))
    await expect(mayNot).toBeVisible({ timeout: 30_000 })
    await expect(field(theirs, 'description')).toHaveValue('What somebody pays before the rest.')
    await theirs.getByRole('button', { name: en('common.cancel') }).click()
    await expect(field(theirs, 'description')).toHaveCount(0)
    await expect(openForm(theirs, 'change')).toHaveCount(0)
  })
  expect(await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { state: 'all' } } as never)).toMatchObject({ entries: [{ id: 'deposit', title: 'Deposit' }, { id: 'takings', title: 'Takings' }] })
  // the same person gets a role that the organisation made: writing, and nothing else
  await rolesOn(org)
  await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags[ROLES_FLAG], { timeout: 30_000 }).toBe(true)
  await asOwner(org, async (client) => {
    const { id } = await makeRole(client, org, { name: 'Map writer', rights: ['company_map.write'] })
    await giveRole(client, org, id, [eddie], true)
  })
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await expect(openForm(theirs, 'change')).toBeVisible()
    await expect(decide(theirs, 'approve')).toHaveCount(0)
    await begin(theirs, org, 'word', 'Return', 'What comes back to us.')
    await theirs.locator('[data-write-save="draft"]').click()
    await expect(done(theirs)).toContainText(en('companyMap.write.saved', { name: 'Return' }))
  })
  // and another one: approving, and nothing else
  await asOwner(org, async (client) => giveRole(client, org, (await makeRole(client, org, { name: 'Map approver', rights: ['company_map.approve'] })).id, [eddie], true))
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await expect(openForm(theirs, 'change')).toHaveCount(0)
    await decide(theirs, 'approve').click()
    await hasDecided(theirs)
    // what this person wrote before stays theirs: somebody else approves it
    await openEntry(theirs, org, 'word/return')
    await expect(decide(theirs, 'approve')).toHaveCount(0)
  })
})

test('a question that is open is answered where it is asked: the form opens at that field, and not at its beginning', async ({ page, org }) => {
  const ask = (field: string) => ({ kind: 'question' as const, code: `about_${field.replace(/\W/g, '_')}`, field, risk: 'middle' as const, text: `What about ${field}?` })
  const { time_zone: _clock, ...questions } = ORDER.questions
  const source = { kind: 'database', ref: 'company', place: 'shop.orders' }
  const customer = { id: 'shop-customer', title: 'Shop customer', table: 'shop.customers', key: ['id'], fields: { id: { type: 'string', title: 'Number' }, state: { type: 'string', title: 'State' } } }
  await sendDrafts(page, org, [
    { kind: 'object', content: { ...ORDER, questions, source }, open: ['questions.time_zone', 'key', 'fields.total', 'table', 'questions'].map(ask) },
    { kind: 'object', content: { ...customer, source: { ...source, place: 'shop.customers' } } },
    { kind: 'number', content: { ...TURNOVER, source: { ...source, place: 'shop.orders.total' } }, open: ['formula', 'known'].map(ask) },
    { kind: 'thing', content: { id: 'buyer', title: 'Buyer', in: { crm: { object: 'shop-customer', key: 'id' }, erp: { object: 'shop-order', key: 'id' } }, source: { ...source, place: 'crm and erp' } }, open: ['in.erp', 'leading', 'leads', 'title'].map(ask) },
  ])
  const PLACES: ReadonlyArray<readonly [entry: string, field: string, there: string]> = [
    ['object/shop-order', 'questions.time_zone', '[data-object-clock]'], ['object/shop-order', 'key', '[data-change-group="key"] *'], ['object/shop-order', 'fields.total', '[data-change-column="total"] *'],
    ['object/shop-order', 'table', '[data-change-group="table"] *'], ['object/shop-order', 'questions', '[data-write="questions"] *'],
    ['number/turnover', 'formula', '[data-change-group="formula"] *'], ['number/turnover', 'known', '[data-change-group="known"] *'],
    ['thing/buyer', 'in.erp', '[data-thing-part="erp"] *'], ['thing/buyer', 'leading', '[data-thing-leading]'], ['thing/buyer', 'leads', '[data-change-group="leads"] *'], ['thing/buyer', 'title', '[data-write="title"]'],
  ]
  for (const [entry, field, there] of PLACES) {
    await openEntry(page, org, entry)
    await page.locator(`[data-answer-point="${field}"]`).first().click()
    await expect(page.locator(there).and(page.locator(':focus')), `${entry}: ${field}`).toBeInViewport()
  }
})

test('among 500 people one is found by name, and looks after the entry', async ({ page, org, browserName }) => {
  await seedPeople(org, 500)
  await sendDrafts(page, org, [word('takings', 'Takings')])
  await openEntry(page, org, 'word/takings')
  await openForm(page, 'give').click()
  const give = page.locator('[data-give-entry]')
  await give.getByRole('radio', { name: en('studio.map.give.person') }).check()
  const people = give.getByRole('combobox')
  await expect.poll(() => people.locator('option').count()).toBeGreaterThanOrEqual(500)
  const last = (await people.locator('option').last().textContent())!
  // whoever types the name on the closed list gets there. In WebKit the space in it opens the list, which has no window here
  await people.focus()
  if (browserName === 'webkit') await people.selectOption({ label: last })
  else await page.keyboard.type(last)
  await expect(people.locator('option:checked')).toHaveText(last)
  await decide(page, 'give').click()
  await expect(page.locator('main')).toContainText(en('companyMap.done.give', { title: 'Takings' }))
  const { ownerPerson } = await readEntry(page, org, 'word/takings')
  expect(ownerPerson && last.startsWith(ownerPerson.name ?? '')).toBe(true)
})

test('whoever is responsible is called by their name; when they have left, the page says so, and one press finds their entries', async ({ page, org, addMember }) => {
  const [adam, eddie] = [await addMember(org, SECOND, 'admin'), await addMember(org, EDITOR, 'editor')]
  const of = (id: string, title: string, owner: string) => { const { kind, content } = word(id, title); return { kind, content: { ...content, owner: `person:${owner}` } } }
  await sendDrafts(page, org, [of('takings', 'Takings', adam), of('deposit', 'Deposit', eddie), of('basket', 'Basket', eddie)])
  const names = async () => (await page.getByRole('combobox', { name: en('studio.map.filter.owner') }).locator('option').allTextContents()).slice(1).map((name) => name.trim()).sort()
  const called = (await Promise.all(['word/takings', 'word/deposit'].map((key) => readEntry(page, org, key)))).map(({ ownerPerson }) => ownerPerson!.name!)
  await openEntries(page, org)
  await page.locator('[data-more-filters]').click()
  await expect.poll(names).toEqual([`${called[0]} (1)`, `${called[1]} (2)`].sort())
  await expect(page.locator('[data-map-start]')).toBeVisible()
  await expect(page.locator('[data-map-gone]')).toHaveCount(0)

  for (const userId of [adam, eddie]) await asOwner(org, (client) => client.call('orgs.members.remove', { params: { orgId: org.id, userId } }))
  await openEntries(page, org)
  await page.locator('[data-more-filters]').click()
  const gone = en('companyMap.card.ownerGone')
  await expect.poll(names).toEqual([`${gone} (3)`])
  await page.getByRole('link', { name: en('companyMap.start.gone_other', { number: '3' }) }).click()
  await expect(page.getByRole('combobox', { name: en('studio.map.filter.owner') }).locator('option:checked')).toHaveText(`${gone} (3)`)
  await expect.poll(async () => (await rows(page)).sort()).toEqual(['word/basket', 'word/deposit', 'word/takings'])
  // here it does not stand once more
  await expect(page.locator('[data-map-gone]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
})

/** Tab until this has the focus, which is always seen. */
async function tabTo(page: Page, selector: string, most = 60): Promise<void> {
  for (let n = 0; n < most; n++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate((what) => document.activeElement?.matches(what) === true, selector)) return
  }
  throw new Error(`Tab does not reach ${selector}`)
}
test('with the keyboard alone: find, open, change, save, Escape, and the approval by somebody else', async ({ page, browser, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  await sendDrafts(page, org, [word('takings', 'Takings'), word('deposit', 'Deposit')])
  await openEntries(page, org)
  await tabTo(page, '[type="search"], [role="searchbox"]')
  await page.keyboard.type('deposit')
  await expect.poll(() => rows(page)).toEqual(['word/deposit'])
  await tabTo(page, '[data-map-row] a')
  await page.keyboard.press('Enter')
  await expect(card(page).getByRole('heading', { level: 2 })).toBeFocused()
  await tabTo(page, '[data-open="change"]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-write]').first()).toBeVisible()
  // the focus is in the form, and not behind it
  expect(await page.evaluate(() => document.activeElement?.closest('[data-map-decisions]') !== null)).toBe(true)
  await field(page, 'description').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('What a bottle brings back.')
  await tabTo(page, '[data-write-save="draft"]')
  await page.keyboard.press('Enter')
  // it was the only one that fits what is looked for, so the page says what happened in its place, and the focus is there
  await expect(page.getByRole('heading', { name: en('studio.map.done.change', { title: 'Deposit' }) })).toBeFocused()
  expect((await readEntry(page, org, 'word/deposit')).content.description).toBe('What a bottle brings back.')
  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'word/deposit')
    await tabTo(theirs, '[data-open="reject"]', 90)
    await theirs.keyboard.press('Enter')
    await expect(theirs.locator('[data-map-decisions="reject"] textarea')).toBeFocused()
    // Escape takes nothing away that was typed
    await theirs.keyboard.type('No')
    await theirs.keyboard.press('Escape')
    await expect(theirs.locator('[data-map-decisions="reject"] textarea')).toHaveValue('No')
    for (const _ of 'No') await theirs.keyboard.press('Backspace')
    await theirs.keyboard.press('Escape')
    await expect(openForm(theirs, 'reject')).toBeFocused()
    for (let n = 0; n < 4 && !(await decide(theirs, 'approve').evaluate((one) => one === document.activeElement)); n++) await theirs.keyboard.press('Shift+Tab')
    await expect(decide(theirs, 'approve')).toBeFocused()
    await theirs.keyboard.press('Enter')
    await hasDecided(theirs)
    await expect.poll(async () => (await readEntry(theirs, org, 'word/deposit')).state).toBe('approved')
  })
})

test('a personal space: one person writes and approves, and no word is about an organisation', async ({ browser, org }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const id = 'takings'
  const space = await ownSpace(page, org)
  const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('main').innerText(), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|somebody else/i)
  await setCompanyMap(page, space, true)
  try {
    await noMapTours(page, space)
    await begin(page, space, 'word', id, 'What comes in on one day.')
    await speaksOfNoOrganisation('the form')
    await page.locator('[data-write-save="draft"]').click()
    await expect(done(page)).toBeVisible()
    await speaksOfNoOrganisation('a draft')
    await decide(page, 'approve').click()
    await hasDecided(page)
    await openEntry(page, space, `word/${id}`)
    await speaksOfNoOrganisation('what counts')
    await expectNoSeriousViolations(page)
    await openForm(page, 'take_out').click()
    await page.locator('[data-map-decisions="take_out"] textarea').fill('For the next run.')
    await decide(page, 'take_out').click()
    // in a space that never had another entry nothing waits after it, and the same words stand in the heading of that page
    await expect(page.locator('main')).toContainText(en('companyMap.done.take_out', { title: id }))
  } finally {
    await setCompanyMap(page, space, false)
    await context.close()
  }
})
