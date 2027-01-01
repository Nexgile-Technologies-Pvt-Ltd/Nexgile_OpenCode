/**
 * The fifth walk through the company map (PRV-6, docs/cloud/walks.md), its second half: everybody may ask both systems, and each of them gives everybody the rows of their own region only.
 *
 * - Mia has the North, Olivia has all four. Under Ask, in a chat of Cowork, in Slack, at a requirement of Specs and from another AI tool, Mia gets the number that the North has when somebody counts by
 *   hand, and not the one of the company. An answer that Olivia kept says Mia's number when Mia opens it.
 * - Her token gets none: what it asks for goes into a report that others read (docs/cloud/company-map-as-code.md).
 * - In a channel that both read, the number is the one of the rows that both may see, whoever asks. Then Eddie comes in, who may not ask ERP: the channel gets no number any more.
 * - A guest reads the same requirement, and has no number and no way to ask for one. (What the word means they read when the project says so: `specs/specs-company-map.e2e.ts`.)
 * - Mia changes to the South, and the next question counts the South, in each place.
 */
import type { Page } from '@playwright/test'
import { ask, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, sendDrafts } from './support/company-map.ts'
import { inBothThemes, WIDE } from './support/databases-page.ts'
import { ask as askSource, change, setDatabases } from './support/databases.ts'
import { signInAs, type TestOrg } from './support/fixtures.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { linkSlackAccount, MADE_UP_SLACK, slack } from './support/slack.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
import { editorContent } from './specs/support/spec-editor.ts'
import { expect, test } from './specs/support/specs-fixtures.ts'
import { closeGuests, letIn } from './specs/support/specs-guests.ts'
import { ASKED, countsIt, miaHasAll, NUMBERS, numberIn, type Places, QUESTION } from './walks/places.ts'
import { Walk } from './walks/walk.ts'

const ROOM = 'complaints'
const ALL = ['North', 'South', 'East', 'West']

test.use({ hasForItself: THE_CHATS })

let sources: TwoSources | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  await closeGuests()
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

/** What is known of somebody, which the rules of both systems go by. */
async function isOf(page: Page, org: TestOrg, userId: string, region: string[]): Promise<void> {
  const client = platformClient(page.request)
  const { items } = await client.call('data.people', { params: { orgId: org.id }, query: { limit: 100 } })
  await client.call('data.putPerson', { params: { orgId: org.id, userId }, body: { expectedVersion: items.find(({ id }) => id === userId)!.version, fields: { region } } })
}
const own = (name: string) => ({ schema: 'sales', name, sees: 'own' as const, column: 'region', is: 'field' as const, field: 'region' })

test('everybody gets the number of their own region, in each place and in a channel, and a token and a guest get none', { tag: '@slow' }, async ({ page, org, browser, addMember, specsTeam, scriptedModel, signInAs: signIn, requestGuard }) => {
  test.setTimeout(480_000)
  page.setDefaultTimeout(30_000)
  requestGuard.allow(MADE_UP_SLACK)
  await page.setViewportSize(WIDE)
  const walk = new Walk('Everybody gets their own rows')
  walk.begin()
  const right: Record<string, number> = {}
  let mia!: Awaited<ReturnType<typeof miaHasAll>>
  let miaId = ''

  await walk.step({ what: 'both systems have the region of each row, and the map has a number that needs both', task: 'ACR-7' }, async () => {
    sources = await twoSources(page, org, { regions: true })
    expect(await sendDrafts(page, org, NUMBERS)).toMatchObject({ added: NUMBERS.length })
    await approveAll(page, org, NUMBERS.map(({ content }) => `number/${content.id}`))
    const count = async (connection: string, table: string) => Object.fromEntries((await askSource(page.request, org, connection, 'Counted by hand', `select region, count(*) from sales.${table} group by 1`)).rows.map(([region, rows]) => [region, Number(rows)])) as Record<string, number>
    const [complaints, invoices] = [await count(sources.support, 'complaints'), await count(sources.erp, 'invoices')]
    const of = (...regions: string[]) => Math.round((10_000 * regions.reduce((sum, one) => sum + complaints[one]!, 0)) / regions.reduce((sum, one) => sum + invoices[one]!, 0)) / 100
    for (const region of ALL) right[region] = of(region)
    right.all = of(...ALL)
    // a number of the wrong rows would not be seen otherwise
    expect(new Set([right.North, right.South, right.all]).size).toBe(3)
    walk.fact('Counted by hand', JSON.stringify(right))
  })
  await walk.step({ what: 'Mia has the North and Olivia all four, in both systems', task: 'PRV-3' }, async () => {
    await useModel(org, await scriptedModel(countsIt))
    mia = await miaHasAll({ page, org, browser, specsTeam, signIn, requestGuard })
    const { items } = await platformClient(page.request).call('data.people', { params: { orgId: org.id }, query: { limit: 100 } })
    miaId = items.find(({ id }) => id !== org.owner.userId)!.id
    await isOf(page, org, org.owner.userId, ALL)
    await isOf(page, org, miaId, ['North'])
    await change(page.request, org, sources!.support, { rows: { by: 'column', tables: [own('accounts'), own('complaints')] } })
    await change(page.request, org, sources!.erp, { rows: { by: 'column', tables: [own('debtors'), own('invoices')] } })
  })
  const inEach = async (number: number): Promise<void> => {
    const said = Object.fromEntries(await Object.entries(ASKED).reduce<Promise<Array<[string, unknown]>>>(async (before, [name, asks]) => [...await before, [name, await asks(mia.hers, mia.places as Places)]], Promise.resolve([])))
    expect(said).toEqual({ ...Object.fromEntries(Object.keys(ASKED).map((name) => [name, { number }])), 'The API': { none: expect.stringContaining('Each person sees only their own rows') } })
    expect(JSON.stringify(said['The API'])).not.toContain(String(right.all))
  }
  await walk.step({ what: 'Mia asks in five places and gets the number of the North in each, and her token gets none', task: 'PRV-3' }, async () => {
    await inEach(right.North!)
    // she is told that these are not all
    await openAsk(mia.hers, org)
    const hers = await ask(mia.hers, QUESTION)
    await expect(hers).toHaveAttribute('data-asked-state', 'card', { timeout: 30_000 })
    await expect(hers).toContainText(/Only what you may see|region North/)
    await walk.picture('Mia under Ask', mia.hers)
  })
  await walk.step({ what: 'Olivia keeps her answer, and Mia opens it: her own number', task: 'USE-3' }, async () => {
    await openAsk(page, org)
    const one = await ask(page, QUESTION)
    await expect(one).toHaveAttribute('data-asked-state', 'card', { timeout: 30_000 })
    expect(numberIn((await one.locator('[data-answer-number]').textContent())!)).toBe(right.all!)
    await one.locator('[data-keep-page]').click()
    const path = new URL((await one.locator('[data-open-page]').getAttribute('href'))!, page.url()).pathname
    await mia.hers.goto(path)
    const kept = mia.hers.locator('main [data-answer-number]').first()
    await expect(kept).toBeVisible({ timeout: 30_000 })
    expect(numberIn((await kept.textContent())!)).toBe(right.North!)
    await expect(mia.hers.locator('main')).not.toContainText(String(right.all))
    await walk.picture('Mia opens the kept answer of Olivia', mia.hers)
  })
  await walk.step({ what: 'a channel that both read: the number of what both may see, and none as soon as somebody reads who may not ask ERP', task: 'USE-4' }, async () => {
    await slack.does('channel', { name: ROOM, people: ['mia', 'olivia'] })
    await slack.does('invite', { person: 'mia', channel: ROOM })
    const dmOf = async (person: string): Promise<string> => {
      const before = new Set((await slack.state()).channels.map(({ id }) => id))
      await slack.does('say', { person, text: 'link' })
      return (await slack.state()).channels.find((one) => one.type === 'im' && !before.has(one.id))!.members.find((one) => one !== 'U0MADEUPBOT')!
    }
    await linkSlackAccount(page, 'olivia', await dmOf('olivia'))
    const inRoom = async (person: string, more: string): Promise<string> => {
      const { ts } = await slack.does('say', { person, channel: ROOM, text: `${QUESTION}${more}` })
      const answer = async () => (await slack.messages(ROOM)).filter((one) => one.ts > ts && one.text.length > 20).at(-1)?.text
      await expect.poll(async () => /\d|everybody/.test((await answer()) ?? ''), { timeout: 60_000 }).toBe(true)
      return (await answer())!
    }
    for (const person of ['mia', 'olivia']) {
      const text = await inRoom(person, person === 'mia' ? '' : ' Once more')
      expect(numberIn(text.split('\n')[0]!), person).toBe(right.North!)
      expect(text).toContain('Only what everybody in this channel may see: region North.')
    }
    expect(JSON.stringify(await slack.messages(ROOM))).not.toContain(String(right.all))
    await addMember(org, 'editor@acme.test', 'editor')
    await change(page.request, org, sources!.erp, { audience: { of: 'people', people: [org.owner.userId, miaId] } })
    const eddie = await browser.newContext({ viewport: WIDE })
    try {
      const his = await eddie.newPage()
      await signInAs(his, 'editor@acme.test', '/account')
      await linkSlackAccount(his, 'eddie', await dmOf('eddie'))
    } finally {
      await eddie.close()
    }
    await slack.does('join', { person: 'eddie', channel: ROOM })
    const closed = await inRoom('mia', ' And now?')
    expect(closed).toContain('not everybody in this channel may see what this needs')
    for (const never of [String(right.North), String(right.all), 'ERP', 'Eddie']) expect(closed).not.toContain(never)
    walk.fact('The channel with Eddie', closed.replaceAll(/\s+/g, ' ').slice(0, 200))
  })
  await walk.step({ what: 'a guest reads the same requirement, and has no number and no way to ask for one', task: 'USE-5' }, async () => {
    const guest = await letIn(browser, page, org, mia.project.id, mia.documentId, { role: 'viewer' })
    const heard: string[] = []
    guest.page.on('response', (response) => { if (new URL(response.url()).pathname.startsWith('/api/')) void response.text().then((text) => heard.push(text), () => {}) })
    await guest.page.reload()
    await expect(editorContent(guest.page)).toContainText('complaints for 100 invoices')
    await expect(guest.page.locator('[data-number-ask]')).toHaveCount(0)
    const text = [await guest.page.locator('body').innerText(), ...heard].join('\n')
    for (const never of [String(right.North), String(right.all), 'sales.invoices', 'sales.complaints']) expect(text).not.toContain(never)
    // nor by the address of the number, with the sign-in of a guest
    for (const way of ['company-map', 'company-map/numbers/complaints-per-100-invoices/value', 'company-map/graph', 'data-pages']) expect((await guest.page.request.get(`/api/v1/orgs/${org.id}/${way}`)).status(), way).toBeGreaterThanOrEqual(401)
    await walk.picture('A guest reads the requirement', guest.page)
  })
  await walk.step({ what: 'Mia changes to the South: the next question counts the South, in each place', task: 'PRV-3' }, async () => {
    await isOf(page, org, miaId, ['South'])
    await inEach(right.South!)
    await openAsk(mia.hers, org)
    await inBothThemes(mia.hers)
  })
  await mia.places.tool.client.close()
  walk.write('everybody-gets-their-own-rows')
})
