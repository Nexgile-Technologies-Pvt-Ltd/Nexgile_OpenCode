/**
 * ONE-5 (#2445): which system leads for a field, on the local stack (docs/agents/who-counts.md): the card below the key rules with its numbers, a decision that somebody else approves, the records
 * that differ and their file. The rows are made up (support/two-clients.ts), so each number that the page shows is counted there.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { setCompanyMap } from './support/company-map-ask.ts'
import { answerOf } from './support/company-map-match.ts'
import { change, checked, closeShop, inShop, setDatabases } from './support/databases.ts'
import { dialog, inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { savedAt } from './support/downloads'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { signInEnds, STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { CLIENTS, PLANTED as P, THING, twoClients, type TwoClients } from './support/two-clients.ts'
import { asOwner } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.leading.${key}`, values)
const pathOf = (org: TestOrg, entry = `thing/${THING}`) => `/o/${org.slug}/map/entries?entry=${entry}`
const card = (page: Page) => page.locator('[data-leading-fields]')
const row = (page: Page, field: string) => page.locator(`[data-leading-field="${field}"]`)
const IN_BOTH = CLIENTS - P.onlyInCrm
const of = (differ: number, compared = IN_BOTH) => words('of', { differ, compared })
const ROUTE = '**/company-map/things/*/fields**'

let clients: TwoClients | undefined
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not'))
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (clients) await closeShop(clients.shop)
  clients = undefined
})

test('the fields with their numbers, the records and their file, a decision that somebody else approves, and the numbers of today', async ({ page, org, addMember }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  clients = await twoClients(page, org, 'editor@acme.test')
  await page.setViewportSize(WIDE)
  await signInAs(page, 'editor@acme.test', pathOf(org))

  // in the order of the picture: where it lies, and below it which system leads
  await expect(row(page, 'name')).toContainText(of(P.name))
  await expect(row(page, 'name')).toContainText(words('spelling', { number: P.spelling }))
  await expect(row(page, 'name')).toContainText(words('counts.two', { system: 'CRM' }))
  await expect(row(page, 'country')).toContainText(of(P.country, IN_BOTH - P.countryEmpty))
  await expect(row(page, 'country')).toContainText(words('empty_other', { number: P.countryEmpty + P.onlyInCrm, system: 'ERP' }))
  await expect(row(page, 'credit')).toContainText(words('only', { system: 'ERP' }))
  await expect(row(page, 'in_charge')).toContainText(words('nobody'))
  await expect(row(page, 'in_charge')).toContainText(of(P.inCharge))
  await expect(row(page, 'in_charge')).toContainText(words('both.two'))
  const [keys, leads] = await Promise.all([page.locator('[data-key-table]').boundingBox(), card(page).boundingBox()])
  expect(leads!.y).toBeGreaterThan(keys!.y + keys!.height - 1)
  await shot(page, 'card')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'which system leads')

  // the records, as they stand in the two systems now
  await inShop(clients.shop, `update firm.debtors set country = 'CH' where kunnr = '0000000200'`)
  await row(page, 'country').getByRole('button', { name: words('about', { do: words('see'), field: 'Country' }) }).click()
  const list = dialog(page, 'map-differences')
  await expect(list.locator('[data-difference]')).toHaveCount(P.country + 1)
  await expect(list.locator('[data-difference]').first()).toContainText('K-00001')
  await expect(list.locator('[data-difference]').nth(1)).toContainText(`<b>O'Hara "Größe" 🚚</b>`)
  await expect(list.locator('[data-difference]').last()).toContainText('CH')
  await shot(page, 'list', false)
  await inBothThemes(page)
  const [file] = await Promise.all([page.waitForEvent('download'), list.locator('[data-differences-save]').click()])
  expect(file.suggestedFilename()).toBe('Country that differs.csv')
  const lines = (await readFile(await savedAt(file), 'utf8')).replace('\uFEFF', '').trimEnd().split('\r\n')
  expect(lines).toHaveLength(P.country + 2)
  expect(lines[0]).toBe(`Key,Name,CRM,ERP (${words('list.counts')}),${words('list.newest')}`)
  expect(lines[1]).toBe(`K-00001,'=1+1,DE,AT,CRM`)
  await expect(list.locator('[data-differences-shown]')).toContainText(words('list.saved_other', { number: P.country + 1 }))
  await list.locator('[data-differences-of="spelling"]').click()
  await expect(list.locator('[data-differences-none]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(row(page, 'country').locator('[data-leading-list]')).toBeFocused()

  // the program proposes, and a person decides. Something else waits in the map, and it does not open by itself: there are more fields to decide here
  await platformClient(page.request).call('companyMap.create', { params: { orgId: org.id }, body: { kind: 'word', content: { title: 'Waits for somebody', means: 'Made up.' } } as never })
  await page.reload()
  await row(page, 'in_charge').locator('[data-leading-decide]').click()
  const decide = dialog(page, 'map-leads')
  await expect(decide.locator('[data-lead-choice="crm"]')).toContainText(words('dialog.proposed'))
  await expect(decide.locator('[data-lead-choice="crm"]')).toContainText(words('reason.newer', { of: P.inCharge, times: P.newerInCrm }))
  await expect(decide.locator('[data-lead-choice="crm"] input')).toBeChecked()
  await shot(page, 'decide', false)
  await inBothThemes(page)
  await expect(decide.locator('[data-lead-save="approve"]')).toHaveCount(0)
  await decide.locator('[data-lead-save="draft"]').click()
  await expect(decide).toHaveCount(0)
  // until somebody else approves it, nobody leads
  await expect(row(page, 'in_charge').locator('[data-leading-waits="crm"]')).toBeVisible()
  await expect(row(page, 'in_charge')).toContainText(words('nobody'))
  await expect(page.locator('[data-decide="approve"]')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`entry=thing(/|%2F)${THING}$`))
  await expect(row(page, 'in_charge').locator('[data-leading-decide]')).toBeFocused()
  await shot(page, 'waits')

  await signInAs(page, org.owner.email, pathOf(org))
  await expect(row(page, 'in_charge').locator('[data-leading-waits="crm"]')).toBeVisible()
  await page.locator('[data-decide="approve"]').first().click()
  await expect(page.getByText('You approved')).toBeVisible()
  await page.goto(pathOf(org))
  await expect(row(page, 'in_charge')).toHaveAttribute('data-leading-is', 'decided')
  await expect(row(page, 'in_charge')).toContainText(words('counts.two', { system: 'CRM' }))
  await expect(row(page, 'in_charge').locator('[data-leading-waits]')).toHaveCount(0)

  // the one record that somebody has changed above
  await page.locator('[data-leading-count]').click()
  await expect(row(page, 'country')).toContainText(of(P.country + 1, IN_BOTH - P.countryEmpty), { timeout: 60_000 })
})

test('who sees what: a viewer, a person who may not ask the ERP, another organisation, and nobody while the switch is off', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/Failed to load resource: the server responded with a status of 40[34]/)
  const params = { orgId: org.id, entryId: THING }
  const routes = (by = platformClient(page.request)) => Promise.all([
    answerOf(by.call('companyMap.leads.get', { params })), answerOf(by.call('companyMap.leads.count', { params, body: {} })), answerOf(by.call('companyMap.leads.list', { params: { ...params, field: 'country' }, body: {} as never })),
  ])
  expect(await routes()).toEqual(['feature_disabled', 'feature_disabled', 'feature_disabled'])
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'member@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  clients = await twoClients(page, org, 'editor@acme.test')
  // from now on the ERP is for one person, and not for Mia
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
  const editor = items.find(({ email }) => email === 'editor@acme.test')!.userId
  await change(page.request, org, clients.ids.erp, { audience: { of: 'people', people: [editor] } })

  await signInAs(page, 'member@acme.test', pathOf(org))
  await expect(page.locator('[data-key-table]')).toBeVisible()
  // with one system there is nothing to decide, and the page does not say that there is another one
  await expect(card(page)).toHaveCount(0)
  const mine = await clients.fields(page)
  expect([mine.counted, mine.fields.filter(({ numbers }) => numbers !== null), mine.systems.map(({ name }) => name)]).toEqual([null, [], ['CRM']])
  expect((await routes()).slice(1).filter((code) => code === 'ok')).toEqual([])

  await signInAs(page, 'viewer@acme.test', pathOf(org))
  await expect(page.locator('[data-company-entries]')).toBeVisible()
  await expect(card(page).locator('button')).toHaveCount(0)
  expect((await routes()).slice(1)).toEqual(['forbidden', 'forbidden'])

  await signInAs(page, 'editor@acme.test', pathOf(org))
  await expect(row(page, 'country')).toContainText(of(P.country, IN_BOTH - P.countryEmpty))
  await signInAs(page, 'owner@globex.test', '/account')
  expect(await routes()).toEqual(['not_found', 'not_found', 'not_found'])
})

test('on a phone and with the keyboard alone, with a long name, after an answer that failed or takes long, and with a source that is away', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/Failed to load resource/)
  const long = `<b>Größe</b> "Nord" 🚚 ${'עסק '.repeat(8)}${'Langername'.repeat(13)}`.slice(0, 200)
  await addMember(org, 'editor@acme.test', 'editor')
  clients = await twoClients(page, org, 'editor@acme.test', { title: long })
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await signInAs(page, 'editor@acme.test', pathOf(org))
    await expect(row(page, 'in_charge')).toContainText(of(P.inCharge))
    await expectNoSidewaysScroll(page, `the card at ${width}`)
    for (const button of await card(page).locator('button').all()) { const box = (await button.boundingBox())!; expect(Math.min(box.width, box.height), await button.innerText()).toBeGreaterThanOrEqual(24) }
  }
  await shot(page, 'phone')
  await inBothThemes(page)

  // the keyboard alone: open, choose, save
  const entryNow = () => platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind: 'thing', entryId: THING } as never })
  const before = await entryNow()
  const open = row(page, 'in_charge').locator('[data-leading-decide]')
  await open.focus()
  await page.keyboard.press('Enter')
  const decide = dialog(page, 'map-leads')
  await expect(decide).toBeVisible()
  await expectNoSidewaysScroll(page, 'the dialog on a phone')
  await shot(page, 'phone-decide', false)
  await decide.locator('[data-lead-choice="crm"] input').focus()
  await page.keyboard.press('ArrowDown')
  await expect(decide.locator('[data-lead-choice="erp"] input')).toBeChecked()
  // what was chosen is still there when the page comes back, as after a new sign-in
  await page.reload()
  await open.click()
  await expect(decide.locator('[data-lead-choice="erp"] input')).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(decide).toHaveCount(0)
  await expect(open).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(decide.locator('[data-lead-choice="crm"] input')).toBeChecked()
  await decide.locator('[data-lead-choice="crm"] input').focus()
  await page.keyboard.press('ArrowDown')
  // Enter twice: it is saved once
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(row(page, 'in_charge').locator('[data-leading-waits="erp"]')).toBeVisible()
  const entry = await entryNow()
  expect(entry.content.leads).toEqual({ name: 'crm', country: 'erp', in_charge: 'erp' })
  expect(entry.revision).toBe(before.revision + 1)

  // the server answers 500, and then slowly
  await page.setViewportSize(WIDE)
  let answer: 'no' | 'slow' | 'yes' = 'no'
  await page.route(ROUTE, async (route) => {
    if (answer === 'no') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' })
    if (answer === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.continue()
  })
  await page.goto(pathOf(org))
  await expect(card(page).getByRole('button', { name: en('common.retry') })).toBeVisible({ timeout: 30_000 })
  // the rest of the entry is there all the same
  await expect(page.locator('[data-key-table]')).toBeVisible()
  answer = 'slow'
  await card(page).getByRole('button', { name: en('common.retry') }).click()
  await expect(row(page, 'country')).toBeVisible({ timeout: 15_000 })
  await row(page, 'country').locator('[data-leading-list]').click()
  const list = dialog(page, 'map-differences')
  await expect(list.locator('[data-differences-reading]')).toBeVisible()
  await expect(list.locator('[data-difference]')).toHaveCount(P.country, { timeout: 30_000 })
  await page.keyboard.press('Escape')
  answer = 'yes'

  // the ERP refuses its table
  await inShop(clients.shop, 'revoke select on firm.debtors from public')
  await row(page, 'country').locator('[data-leading-list]').click()
  const why = list.locator('[data-differences-why]')
  await expect(why).toContainText('"ERP" gave no answer.', { timeout: 60_000 })
  await expect(list.locator('[data-difference]')).toHaveCount(0)
  await shot(page, 'away', false)
  await inBothThemes(page)
  // the source is looked at again by itself, and it is said what is missing there and who has to do something
  await expect(async () => { await list.getByRole('button', { name: en('common.retry') }).click(); await expect(why).toContainText('"ERP" shows no table "firm.debtors" now.', { timeout: 2_000 }) }).toPass({ timeout: 60_000 })
  await inShop(clients.shop, 'grant select on firm.debtors to public')
  await asOwner(org, (client) => client.call('data.check', { params: { orgId: org.id, connectionId: clients!.ids.erp } }))
  await checked(page.request, org, clients.ids.erp)
  await list.getByRole('button', { name: en('common.retry') }).click()
  await expect(list.locator('[data-difference]')).toHaveCount(P.country, { timeout: 60_000 })
})

test('a space of one person: what was chosen is there again after a sign-in that ended, one press decides, and it fits at 200 % zoom', async ({ org, browser, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/Failed to load resource: the server responded with a status of 401/)
  const context = await browser.newContext({ viewport: { width: 640, height: 400 } })
  const page = await context.newPage()
  const email = `sam@alone-${randomUUID().slice(0, 8)}.test`
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, userId: (await platformClient(page.request).call('me.get', {})).user.id, email } }
  let own: TwoClients | undefined
  const speaksOfNobodyElse = async (where: string) =>
    expect(await page.locator('[data-leading-fields], [role="dialog"]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|everybody|whoever|somebody else|who can decide/i)
  try {
    own = await twoClients(page, space, email)
    await page.goto(pathOf(space))
    await expect(row(page, 'in_charge')).toContainText(of(P.inCharge))
    await speaksOfNobodyElse('the card')
    await expectNoSidewaysScroll(page, 'the card at 200 %')
    await shot(page, 'zoom')
    await row(page, 'in_charge').locator('[data-leading-decide]').click()
    const decide = dialog(page, 'map-leads')
    await decide.locator('[data-lead-choice="erp"]').click()
    await speaksOfNobodyElse('the dialog')
    await expectNoSidewaysScroll(page, 'the dialog at 200 %')
    await shot(page, 'zoom-decide', false)
    const entry = () => platformClient(page.request).call('companyMap.get', { params: { orgId: space.id, kind: 'thing', entryId: THING } as never })
    const before = await entry()

    await signInEnds(page, decide.locator('[data-lead-save="approve"]'))
    await signInAs(page, email, pathOf(space))
    expect((await entry()).revision).toBe(before.revision)
    await row(page, 'in_charge').locator('[data-leading-decide]').click()
    await expect(decide.locator('[data-lead-choice="erp"] input')).toBeChecked()

    await decide.locator('[data-lead-save="approve"]').click()
    await expect(page.getByText('You approved')).toBeVisible()
    await page.goto(pathOf(space))
    await expect(row(page, 'in_charge')).toHaveAttribute('data-leading-is', 'decided')
    await expect(row(page, 'in_charge').locator('[data-leading-waits]')).toHaveCount(0)
    expect((await entry()).content.leads).toEqual({ name: 'crm', country: 'erp', in_charge: 'erp' })
  } finally {
    if (own) {
      const client = platformClient(page.request)
      await signInAs(page, email, '/account')
      for (const connectionId of Object.values(own.ids)) await client.call('data.delete', { params: { orgId: space.id, connectionId } })
      await closeShop(own.shop)
    }
    await Promise.all([setDatabases(page.request, space, false), setCompanyMap(page, space, false)])
    await context.close()
  }
})
