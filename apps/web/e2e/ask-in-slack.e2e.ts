/**
 * USE-4 (#2468, docs/cloud/chat-programs.md "Ask for a number"): a question for a number in the made-up Slack of the stack, and what is behind its link in the app. The platform
 * counts it itself, so no workspace and no runner container is needed.
 *
 * - In a channel with somebody who sees fewer rows: the number of the rows that everybody there may see, and which those are. With your own rights, alone.
 * - **Open** for whoever did not ask: the question is there and no answer, and it is counted with their rights when they say so. Its words are in no address and no history.
 * - Somebody comes in who may not ask the source: the channel hears that the answer is not for everybody, and nothing else.
 * - The model is away: a sentence and **Try again**, which then works.
 *
 * Every mix of people, in Slack and in Microsoft Teams, is in `apps/platform-api/src/cowork/chat/__tests__/data-*.integration.ts`.
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import type { FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setChatProgramsWhole } from './support/chat-programs.ts'
import { answersWith, call, ended, noMapTours, setCompanyMap, useModel, words } from './support/company-map-ask.ts'
import { bodyOf, change, closeShop, connect, inShop, openShop, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { onPhone } from './support/phone.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { connectSlack, linkSlackAccount, MADE_UP_SLACK, slack, type SlackMessage } from './support/slack.ts'

const ROOM = 'sales-north'
const QUESTION = 'what is our turnover in December?'
const NORTH = '41,870.20'
const BOTH = '125,640.70'
const MINE = 'Ask with my rights, only for me'
/** `SHOTS=<folder>`: what stands in the made-up Slack, to draw it. */
const keep = async (name: string): Promise<void> => { if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/${name}.json`, JSON.stringify(await slack.state())) }

const WHEN = "ordered_on between '2026-12-01' and '2026-12-31' and state <> 'cancelled'"
const turnover = call('count', {
  source: 'ERP', sql: `select sum(net_amount) as turnover from erp.orders where ${WHEN}`, check_sql: `select sum(t) as turnover from (select customer, sum(net_amount) as t from erp.orders where ${WHEN} group by customer) c`,
  row: 'last', unit: 'EUR', period: '1 to 31 December 2026', checked_how: 'As the sum of the customers',
})

test.use({ hasForItself: THE_CHATS })

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true), setChatProgramsWhole(page.request, org)])
  shop = await openShop(`chat_${randomUUID().slice(0, 8)}`)
  await inShop(shop, `create schema erp;
    create table erp.orders (id int primary key, region text, customer int, state text, net_amount numeric(12, 2), ordered_on date);
    insert into erp.orders values (1, 'North', 1, 'paid', 40000.10, '2026-12-03'), (2, 'North', 2, 'open', 1870.10, '2026-12-31'), (3, 'South', 3, 'paid', 83770.50, '2026-12-01'), (4, 'North', 1, 'cancelled', 900, '2026-12-05'), (5, 'South', 3, 'paid', 700, '2026-11-30');
    grant usage on schema erp to ${shop.user}; grant select on all tables in schema erp to ${shop.user}; analyze erp.orders`)
  await slack.reset()
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

/** Somebody's own browser, signed in. */
async function as<T>(browser: Browser, org: TestOrg, email: string, what: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const page = await context.newPage()
    await signInAs(page, email, '/account')
    await noMapTours(page, org)
    return await what(page)
  } finally {
    await context.close()
  }
}
const userOf = async (person: string): Promise<string> => {
  await slack.does('say', { person, text: 'link' })
  const { channels } = await slack.state()
  const known = new Set(Object.values(users))
  users[person] = channels.filter((one) => one.type === 'im').flatMap((one) => one.members).find((one) => !known.has(one) && one !== 'U0MADEUPBOT')!
  return users[person]
}
const users: Record<string, string> = {}
const linkOf = (message: SlackMessage): string => message.buttons.find(({ words: label }) => label === 'Open')!.link!

test('a number for everybody in a channel, one with your own rights, the link for the others, somebody who may not, and a model that is away', async ({ page, org, addMember, browser, scriptedModel, requestGuard, consoleGuard }) => {
  requestGuard.allow(MADE_UP_SLACK)
  consoleGuard.allow(/status of 404/)
  for (const name of Object.keys(users)) delete users[name]
  let isAway = false
  await useModel(org, await scriptedModel((body, ...rest): FakeTurn | undefined => (isAway ? { error: { status: 503, message: 'away' } } : answersWith([['turnover in December', turnover]])(body, ...rest))))
  const mia = await addMember(org, 'member@acme.test', 'editor')
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  const erp = await connect(page.request, org, bodyOf(shop!, { name: 'ERP', about: 'Orders and turnover' }))
  const client = platformClient(page.request)
  const { items } = await client.call('data.people', { params: { orgId: org.id }, query: { limit: 100 } })
  for (const [userId, region] of [[mia, ['North']], [org.owner.userId, ['North', 'South']]] as const) await client.call('data.putPerson', { params: { orgId: org.id, userId }, body: { expectedVersion: items.find(({ id }) => id === userId)!.version, fields: { region: [...region] } } })
  await change(page.request, org, erp.id, {
    seen: { schemas: ['erp'], tables: [] }, audience: { of: 'people', people: [mia, org.owner.userId] },
    rows: { by: 'column', tables: [{ schema: 'erp', name: 'orders', sees: 'own', column: 'region', is: 'field', field: 'region' }] },
  })
  expect(eddie).toBeTruthy()

  await connectSlack(page, org)
  await slack.does('channel', { name: ROOM, people: ['mia', 'olivia'] })
  await slack.does('invite', { person: 'mia', channel: ROOM })
  await linkSlackAccount(page, 'olivia', await userOf('olivia'))
  for (const [person, email] of [['mia', 'member@acme.test'], ['eddie', 'editor@acme.test']] as const) await as(browser, org, email, async (own) => linkSlackAccount(own, person, await userOf(person)))

  // Mia asks: what both of them may see
  const { ts } = await slack.does('say', { person: 'mia', channel: ROOM, text: QUESTION })
  const answer = await slack.waitFor(ROOM, ts, NORTH)
  for (const said of ['1 to 31 December 2026', 'Out of ERP', 'Only what everybody in this channel may see: region North.']) expect(answer.text).toContain(said)
  expect(answer.buttons.map(({ words: label }) => label)).toEqual([MINE, 'Open', 'This is wrong'])
  expect(JSON.stringify(await slack.messages(ROOM))).not.toContain(BOTH)
  await keep('slack-channel')

  // many at the same moment: Slack takes one message a second of a channel, so some wait for their turn, and each gets its number
  const together = await Promise.all(Array.from({ length: 12 }, (_, nth) => slack.does('say', { person: 'mia', channel: ROOM, text: `${QUESTION} Number ${nth + 1}` })))
  for (const { ts: one } of together) await slack.waitFor(ROOM, one, NORTH)

  // Olivia, with her own rights, alone
  await slack.press('olivia', ROOM, answer, MINE)
  const own = async (person: string) => (await slack.messages((await slack.direct(users[person]!))!)).at(-1)!.text
  await expect.poll(() => own('olivia'), { timeout: 60_000 }).toContain(BOTH)
  expect(JSON.stringify(await slack.messages(ROOM))).not.toContain(BOTH)

  // the link, for somebody who did not ask: the question and no answer, until she asks it herself
  await page.setViewportSize(WIDE)
  await page.goto(linkOf(answer))
  const shown = page.locator('[data-asked]').first()
  await ended(shown, 'failed')
  await expect(shown.locator('[data-asked-question]')).toHaveText(QUESTION)
  await expect(shown.getByRole('alert')).toHaveText(words('problem.gone'))
  await expect(page.locator('main')).not.toContainText(NORTH)
  expect(new URL(page.url()).hash).toBe('')
  await inBothThemes(page)
  await shot(page, 'open-of-somebody-else')
  await page.setViewportSize({ width: 390, height: 844 })
  await shown.locator('[data-ask-anew]').scrollIntoViewIfNeeded()
  expect((await onPhone(page)).wide).toEqual([])
  await inBothThemes(page)
  await shot(page, 'open-of-somebody-else-phone')
  await page.setViewportSize(WIDE)
  await shown.locator('[data-ask-anew]').focus()
  await page.keyboard.press('Enter')
  const hers = page.locator('[data-asked]').last()
  await ended(hers, 'card')
  await expect(hers).toContainText(BOTH)
  await shot(page, 'open-asked-again')
  // the same link is the answer for whoever asked, counted again for her
  await as(browser, org, 'member@acme.test', async (herPage) => {
    await herPage.goto(linkOf(answer))
    const one = herPage.locator('[data-asked]').first()
    await ended(one, 'card')
    await expect(one).toContainText(NORTH)
    await expect(one.locator('[data-asked-question]')).toHaveText(QUESTION)
  })

  // Eddie comes in, who may not ask the ERP: the channel hears neither that nor a number
  await slack.does('join', { person: 'eddie', channel: ROOM })
  const second = await slack.does('say', { person: 'mia', channel: ROOM, text: `${QUESTION} Once more` })
  const alone = await slack.waitFor(ROOM, second.ts, 'not everybody in this channel may see what this needs')
  expect(alone.text).toContain('So the answer comes only to you.')
  for (const never of ['ERP', 'Eddie', NORTH]) expect(alone.text).not.toContain(never)
  await expect.poll(() => own('mia'), { timeout: 60_000 }).toContain(NORTH)
  await keep('slack-alone')

  // the model is away, and comes back
  isAway = true
  const third = await slack.does('say', { person: 'mia', text: `${QUESTION} And now?` })
  const mias = (await slack.direct(users.mia!))!
  const failed = async () => (await slack.messages(mias)).filter((one) => one.ts > third.ts).at(-1)
  await expect.poll(async () => (await failed())?.buttons.map(({ words: label }) => label), { timeout: 120_000 }).toEqual(['Try again'])
  isAway = false
  await slack.press('mia', mias, (await failed())!, 'Try again')
  await expect.poll(async () => (await failed())?.text, { timeout: 60_000 }).toContain(NORTH)
})
