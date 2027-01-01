/**
 * The third walk through the company map (PRV-6, docs/cloud/walks.md), on the local stack with the made-up shop: turnover gets another meaning.
 *
 * Olivia asks for the turnover under Ask, and a report of Mia reads it every night with a token. Eddie writes that only what was paid counts. Until Adam has approved it, nobody gets another number.
 * Adam sees what it was, what it will be, and that Mia's report uses it. From then on each place says the new number, Mia hears of it, and Olivia goes back with one press.
 *
 * Every number is held against what the shop itself counts. Each step leaves a picture and its time in `NEXGILE_E2E_PICTURES`.
 */
import type { Browser, Page } from '@playwright/test'
import { ask, askable, call, ended, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, asPerson, card, decide, hasDecided, openEntry, ORDER, readEntry, sendDrafts, TURNOVER } from './support/company-map.ts'
import { ask as askShop, closeShop, setDatabases, type Shop } from './support/databases.ts'
import { WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { Walk } from './walks/walk.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
/** The clock waits until the map has rested for two minutes, and looks once a minute. */
const HEARS_WITHIN_MS = 4 * 60_000

let shop: Shop | undefined
let connectionId = ''
test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  ;({ shop, connectionId } = await askable(page, org, { notes: false }))
  await page.setViewportSize(WIDE)
  for (const [email, role] of [[ADAM, 'admin'], [EDDIE, 'editor'], [MIA, 'editor']] as const) await addMember(org, email, role)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop).catch(() => {})
  shop = undefined
})

/** What the shop itself counts. */
const byHand = async (page: Page, org: TestOrg, where: string): Promise<number> => Number((await askShop(page.request, org, connectionId, 'Counted by hand', `select sum(total)::text as sum from shop.orders where ${where}`)).rows[0]![0])
/** Somebody asks under Ask, and reads the number on the card. */
async function asksFor(page: Page, org: TestOrg, question: string): Promise<number> {
  await openAsk(page, org)
  const one = await ask(page, question)
  await ended(one, 'card')
  return Number((await one.locator('[data-answer-number]').textContent())!.replace(/[^\d.-]/g, ''))
}
/** What the report gets with its token, and nothing of a browser. */
async function reads(org: TestOrg, token: string): Promise<number | string> {
  const answer = await fetch(`${stack.web}/api/v1/orgs/${org.id}/company-map/numbers/turnover/value`, { headers: { authorization: `Bearer ${token}` } })
  const body = await answer.json() as { value?: string; error?: { details: { reason: string } } }
  return answer.ok ? Number(body.value) : body.error!.details.reason
}
/** Mia makes the token of her report on her page. */
const reportOf = async (browser: Browser, org: TestOrg): Promise<string> => {
  let token = ''
  await asPerson(browser, org, MIA, async (hers) => {
    await hers.goto(`/account/api-tokens?org=${org.id}`)
    await hers.locator('[data-api-tokens-create]').click()
    const form = hers.locator('dialog[data-settings-dialog="create-token"]')
    await form.getByLabel(en('web.apiTokens.create.name'), { exact: true }).fill('Report of the night')
    await form.locator('[data-create-token-scope="company_map:ask"] input[type="checkbox"]').check()
    await hers.locator('[data-token-number="turnover"] [data-token-number-box]').check({ timeout: 30_000 })
    await form.getByRole('button', { name: en('web.apiTokens.create.submit'), exact: true }).click()
    token = await hers.locator('[data-token-reveal-value]').inputValue()
  })
  return token
}

test('turnover gets another meaning: nobody gets it before it is approved, who uses it hears of it, and one press goes back', { tag: '@slow' }, async ({ page, org, browser, scriptedModel }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  const walk = new Walk('Turnover gets another meaning')
  walk.begin()
  await useModel(org, await scriptedModel(() => call('count_with_map', { query: 'select turnover from shop_order', check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: 'EUR' })))
  const [all, paid] = await Promise.all([byHand(page, org, 'true'), byHand(page, org, `state = 'paid'`)])
  expect(all).toBeGreaterThan(paid)
  let report = ''
  const says = async (how: string): Promise<(number | string)[]> => [await asksFor(page, org, `What is our turnover ${how}?`), await reads(org, report)]

  await walk.step({ what: 'turnover counts, and two places use it', task: 'ACR-3' }, async () => {
    await asPerson(browser, org, EDDIE, async (his) => {
      await sendDrafts(his, org, [{ kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER }])
      await asPerson(browser, org, ADAM, (theirs) => approveAll(theirs, org, ['object/shop-order', 'number/turnover']))
    })
    report = await reportOf(browser, org)
    expect(await says('so far')).toEqual([all, all])
    await walk.picture('1 the turnover of all orders', page)
  })
  await walk.step({ what: 'Eddie writes another meaning, and nothing is different yet', task: 'CMP-3' }, async () => {
    await asPerson(browser, org, EDDIE, async (his) => {
      const { revision, content } = await readEntry(his, org, 'number/turnover')
      await platformClient(his.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'turnover' }, body: { revision, content: { ...content, description: 'The totals of the orders that were paid.', where: 'state == "paid"' }, note: 'As agreed with the auditor' } })
    })
    expect(await says('while a change waits')).toEqual([all, all])
  })
  await walk.step({ what: 'Adam sees what it was, what it will be and who uses it, and approves', task: 'CMP-7' }, async () => {
    await asPerson(browser, org, ADAM, async (theirs) => {
      await openEntry(theirs, org, 'number/turnover')
      await expect(theirs.locator('[data-values="said"]')).toBeVisible({ timeout: 30_000 })
      await expect(theirs.locator('[data-value-change="less"]').first()).toBeVisible()
      await expect(card(theirs)).toContainText(en('companyMap.uses.places_one'))
      await walk.picture('2 what it was and what it will be', theirs)
      await decide(theirs, 'approve').click()
      await hasDecided(theirs)
    })
  })
  const approved = performance.now()
  await walk.step({ what: 'each place says the new number', task: 'ACR-3' }, async () => {
    expect(await says('from now on')).toEqual([paid, paid])
    await walk.picture('3 the turnover of what was paid', page)
  })
  await walk.step({ what: 'Mia, whose report uses it, hears of it once', task: 'CMP-7', goalSeconds: HEARS_WITHIN_MS / 1_000 }, async () => {
    await asPerson(browser, org, MIA, async (hers) => {
      const heard = async () => (await platformClient(hers.request).call('me.notifications.list', { query: {} })).items.filter(({ type, orgId }) => type === 'company_map.changed' && orgId === org.id)
      await expect.poll(async () => (await heard()).length, { timeout: HEARS_WITHIN_MS, intervals: [5_000] }).toBe(1)
      walk.fact('From the approval until Mia has the message', `${Math.round((performance.now() - approved) / 1_000)} s`)
      await hers.reload()
      await hers.locator('[data-notification-badge]').first().click()
      await expect(hers.locator('[data-notification-item]').first()).toContainText('Turnover')
      await walk.picture('4 Mia hears of it', hers)
      await hers.locator('[data-notification-item]').first().click()
      await expect(hers.locator('[data-comparison] [data-changed="number/turnover"]')).toContainText('paid', { timeout: 30_000 })
      await walk.picture('5 what changed', hers)
    })
  })
  await walk.step({ what: 'Olivia goes back with one press', task: 'CMP-7' }, async () => {
    await page.goto(`/o/${org.slug}/map/versions`)
    await page.locator('[data-go-back="2"]').click()
    await page.locator('[data-settings-dialog="map-back"] textarea').fill('The auditor wants all of them again')
    await page.locator('[data-back-now]').click()
    await expect(page.locator('[data-went-back]')).toBeVisible()
    await walk.picture('6 back with one press', page)
    expect(await says('now that we went back')).toEqual([all, all])
  })
  walk.write('turnover-gets-another-meaning')
})
