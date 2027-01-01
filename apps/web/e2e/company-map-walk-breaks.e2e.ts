/**
 * The fourth walk through the company map (PRV-6, docs/cloud/walks.md), on the local stack with a made-up ERP: something breaks, and nobody gets a wrong number.
 *
 * - Whoever looks after the ERP gives a column another name. From the same moment on the number that needs it gives no answer, the one that does not goes on, and Adam repairs it with one press.
 * - The ERP is away for a while. The answer says so, and when it is back, the same question gives the same number as before.
 * - Mia says that an answer is wrong: it counts a customer with three invoices three times. The agent finds why, the change is approved, and she gets the right number.
 *
 * Every number is held against what the ERP itself counts. Each step leaves a picture and its time in `NEXGILE_E2E_PICTURES`.
 */
import type { Locator, Page } from '@playwright/test'
import { answersWith, ask, call, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { answer, approved, box, connectErp, CUSTOMER, type Erp, inErp, INVOICE, line, numberOf, readAgain, said } from './support/company-map-changes.ts'
import { approveAll, asPerson, readEntry } from './support/company-map.ts'
import { pathOf as sourcesPath } from './support/company-sources.ts'
import { change, closeShop, inShop, setDatabases } from './support/databases.ts'
import { WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { Walk } from './walks/walk.ts'

const ADAM = 'admin@acme.test'
const MIA = 'member@acme.test'
const ABROAD = 'How many customers do we have abroad?'
const BILLED = 'How many customers did we bill?'
const counts = (number: string, of: string) => call('count_with_map', { query: `select ${number} from ${of}`, check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: null })

let erp: Erp | undefined
test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  await page.setViewportSize(WIDE)
  await addMember(org, ADAM, 'admin')
  await addMember(org, MIA, 'editor')
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (erp) await closeShop(erp.shop)
  erp = undefined
})

/** Somebody asks under Ask. What comes is a number, or no card at all. */
async function asks(page: Page, org: TestOrg, question: string): Promise<{ one: Locator; number: number | null }> {
  await openAsk(page, org)
  const one = await ask(page, question)
  await expect(one).not.toHaveAttribute('data-asked-state', 'asking', { timeout: 60_000 })
  const number = one.locator('[data-answer-number]')
  return { one, number: (await number.count()) === 0 ? null : Number((await number.textContent())!.replace(/[^\d.-]/g, '')) }
}

test('a column gets another name, a source goes away, and an answer is wrong: no wrong number, and each is repaired', { tag: '@slow' }, async ({ page, org, browser, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  consoleGuard.allow(/status of (4\d\d|503)/)
  const walk = new Walk('Something breaks')
  walk.begin()
  await useModel(org, await scriptedModel(answersWith([[ABROAD, counts('customers_abroad', 'customer')], [BILLED, counts('billed_customers', 'invoice')]])))
  erp = await connectErp(page, org)
  await change(page.request, org, erp.connectionId, { audience: { of: 'everyone', people: [] } })
  const inMap = (field: string, type: object) => ({ ...CUSTOMER.fields, [field]: type })
  await approved(page, org, [
    ['object', { ...CUSTOMER, fields: inMap('country', { ...CUSTOMER.fields.country, agents_may: ['show', 'group'] }) }], ['object', INVOICE],
    ['number', numberOf('customers-abroad', 'Customers abroad', 'customer', "count(country != 'DE')")],
    // each customer has more than one invoice, and it counts the invoices: that is the mistake of the third part
    ['number', numberOf('billed-customers', 'Billed customers', 'invoice', 'count()', { description: 'How many customers got an invoice.' })],
  ])
  await readAgain(page, org)
  const source = erp
  const byHand = async (statement: string) => Number((await inShop(source.shop, statement)).match(/\d+/)![0])
  expect((await asks(page, org, ABROAD)).number).toBe(40)

  // ── a column gets another name ──
  await walk.step({ what: 'a column of the ERP gets another name: no number, and no wrong one', task: 'CMP-8' }, async () => {
    await inErp(source, 'alter table dbo."KNA1" rename column "LAND1" to "COUNTRY"')
    // before anything has looked at the ERP
    expect((await asks(page, org, ABROAD)).number).toBeNull()
    await walk.picture('1 no number before anybody looked', page)
    await readAgain(page, org)
    const { one, number } = await asks(page, org, ABROAD)
    expect(number).toBeNull()
    await expect(one).toContainText('LAND1')
    await walk.picture('2 why there is none', page)
    expect((await asks(page, org, BILLED)).number).toBe(200)
  })
  await walk.step({ what: 'Adam hears of it and says that it is the same column', task: 'CMP-8' }, async () => {
    await asPerson(browser, org, ADAM, async (theirs) => {
      const heard = async () => (await platformClient(theirs.request).call('me.notifications.list', { query: {} })).items.filter(({ type, orgId }) => type === 'company_map.source_changed' && orgId === org.id).length
      await expect.poll(heard, { timeout: 60_000 }).toBe(1)
      await theirs.goto(sourcesPath(org))
      await expect(box(theirs)).toBeVisible({ timeout: 30_000 })
      await expect(line(theirs, 'KNA1.LAND1')).toContainText('COUNTRY')
      await walk.picture('3 what changed in the ERP', theirs)
      await answer(theirs, 'KNA1.LAND1', 'same').click()
      await expect(said(theirs)).toBeVisible()
    })
    expect((await asks(page, org, ABROAD)).number).toBe(40)
    await walk.picture('4 the number is back', page)
  })

  // ── the source goes away ──
  await walk.step({ what: 'the ERP is away: the answer says so, and is back with it', task: 'ACR-3' }, async () => {
    await inShop(source.shop, `alter role "${source.shop.user}" nologin; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${source.shop.user}'`)
    const { one, number } = await asks(page, org, ABROAD)
    expect(number).toBeNull()
    await expect(one).toContainText('ERP')
    await walk.picture('5 the ERP is away', page)
    await inShop(source.shop, `alter role "${source.shop.user}" login`)
    await expect.poll(async () => (await asks(page, org, ABROAD)).number, { timeout: 120_000, intervals: [5_000] }).toBe(40)
  })

  // ── an answer is wrong ──
  await walk.step({ what: 'Mia says that an answer is wrong, and the agent finds why', task: 'DRF-5' }, async () => {
    expect(await byHand('select count(distinct "CUSTOMER") from dbo."INVOICE_OLD"')).toBe(60)
    await asPerson(browser, org, MIA, async (hers) => {
      const { one, number } = await asks(hers, org, BILLED)
      expect(number).toBe(200)
      await one.locator('[data-this-is-wrong]').click()
      const form = hers.locator('[data-settings-dialog="map-wrong"]')
      await form.locator('[data-wrong-words]').fill('A customer with three invoices counts three times.')
      await form.locator('[data-wrong-number]').fill('60')
      await walk.picture('6 this is wrong', hers)
      await form.locator('[data-send-wrong]').click()
      await expect(one.locator('[data-answer-card] [data-wrong-state]')).toHaveAttribute('data-wrong-state', 'found', { timeout: 60_000 })
    })
  })
  await walk.step({ what: 'the change is looked at and approved, and she gets the right number', task: 'DRF-5' }, async () => {
    await page.goto(`/o/${org.slug}/map/quality`)
    const wrong = page.locator('[data-somebody-said] [data-wrong]')
    await expect(wrong).toHaveAttribute('data-wrong-state', 'found')
    await expect(wrong).toContainText('count_different(customer)')
    await walk.picture('7 what the agent found', page)
    await wrong.locator('[data-wrong-look]').click()
    await page.locator('[data-entry-part="proposals"] [data-decide="take"]').click()
    await expect.poll(async () => (await readEntry(page, org, 'number/billed-customers')).content.formula).toBe('count_different(customer)')
    await asPerson(browser, org, ADAM, (theirs) => approveAll(theirs, org, ['number/billed-customers']))
    await asPerson(browser, org, MIA, async (hers) => {
      expect((await asks(hers, org, BILLED)).number).toBe(60)
      await walk.picture('8 the right number', hers)
    })
  })
  walk.write('something-breaks')
})
