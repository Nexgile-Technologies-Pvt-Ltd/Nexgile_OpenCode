/**
 * The second walk through the company map (PRV-6, docs/cloud/walks.md), on the local stack with one company in two systems: the same question in every place.
 *
 * "How many complaints come to 100 invoices?" needs Support and ERP. Mia asks it under Ask, in a chat of Cowork, in Slack, at a requirement of Specs, with a token through the API, and from another AI
 * tool. Each place says the number that both systems give when somebody counts by hand. Then Olivia takes ERP away from her: each place says that there is no number, and none of them names ERP.
 *
 * Twenty questions over five systems, with the agent of a Runtime too, are in `scripts/company-map/__tests__/places.integration.ts`. Each step leaves a picture and its time in
 * `NEXGILE_E2E_PICTURES`.
 */
import type { Page } from '@playwright/test'
import { setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, sendDrafts } from './support/company-map.ts'
import { WIDE } from './support/databases-page.ts'
import { ask as askSource, change, setDatabases } from './support/databases.ts'
import { signInAs } from './support/fixtures.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { STAGING_DIR } from './support/people.ts'
import { MADE_UP_SLACK } from './support/slack.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
import { expect, test } from './specs/support/specs-fixtures.ts'
import { ASKED, countsIt, miaHasAll, NUMBERS, type Places } from './walks/places.ts'
import { Walk } from './walks/walk.ts'

test.use({ hasForItself: THE_CHATS })

let sources: TwoSources | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

test('the same question in six places has one answer, and none in any of them for somebody who may not ask a source', { tag: '@slow' }, async ({ page, org, browser, specsTeam, scriptedModel, signInAs: signIn, requestGuard }) => {
  test.setTimeout(480_000)
  page.setDefaultTimeout(30_000)
  requestGuard.allow(MADE_UP_SLACK)
  await page.setViewportSize(WIDE)
  const walk = new Walk('The same question in every place')
  walk.begin()
  let hers!: Page
  let places!: Places
  let right = NaN

  await walk.step({ what: 'the map knows both systems, and a number that needs both', task: 'ACR-7' }, async () => {
    sources = await twoSources(page, org)
    const taken = await sendDrafts(page, org, NUMBERS)
    expect(taken, JSON.stringify(taken)).toMatchObject({ added: NUMBERS.length })
    await approveAll(page, org, NUMBERS.map(({ content }) => `number/${content.id}`))
    const count = async (connection: string, table: string) => Number((await askSource(page.request, org, connection, 'Counted by hand', `select count(*) from sales.${table}`)).rows[0]![0])
    right = Math.round((10_000 * await count(sources.support, 'complaints')) / await count(sources.erp, 'invoices')) / 100
    expect(right).toBeGreaterThan(1)
  })
  await walk.step({ what: 'Mia has Slack, a document, a token and another AI tool', task: 'USE-4, USE-5, USE-8, USE-9' }, async () => {
    await useModel(org, await scriptedModel(countsIt))
    ;({ hers, places } = await miaHasAll({ page, org, browser, specsTeam, signIn, requestGuard }))
  })

  for (const [name, asks] of Object.entries(ASKED)) {
    await walk.step({ what: `${name}: the number that both systems give`, task: 'PRV-6', goalSeconds: 30 }, async () => {
      expect(await asks(hers, places)).toEqual({ number: right })
      await walk.picture(name, hers)
    })
  }

  await walk.step({ what: 'Mia may not ask ERP any more: no place has a number for her, and none names ERP', task: 'PRV-3' }, async () => {
    await change(page.request, org, sources!.erp, { audience: { of: 'people', people: [org.owner.userId] } })
    for (const [name, asks] of Object.entries(ASKED)) {
      const said = await asks(hers, places)
      expect(said, name).toEqual({ none: expect.any(String) })
      expect((said as { none: string }).none, name).not.toMatch(/\bERP\b|debtor|sales\.(?:invoices|debtors)/i)
      walk.fact(name, (said as { none: string }).none.replaceAll(/\s+/g, ' ').slice(0, 160))
    }
  })
  await places.tool.client.close()
  walk.write('the-same-question-in-every-place')
})
