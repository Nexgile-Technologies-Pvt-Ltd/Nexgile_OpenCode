/**
 * CTL-13 (#2393): the page "Message rules" on the local stack: what is looked for before a model gets a text, a place to try it, and the record.
 *
 * - Not there while the switch is off. An Owner makes a rule of each kind, tries them with a text and a file, changes and deletes one, and reads what they
 *   found. An Editor and a Viewer see nothing of the page.
 * - A checking service of one's own (a server of this test) gets a signed text and decides; its secret is shown once.
 * - What somebody else changed meanwhile is told, and no answer, a slow one or a sign-in that ends keeps what was typed.
 * - By keyboard alone at 360 px, in light and dark, and with 1,000 entries in the record.
 * - On the page "Rule sets" the rules and the place to try them stand beside the sets, and a set that is deleted says which rules go with it.
 * - The chat without a workspace: what a rule hides is with no model and not in the browser, the person is asked and answers, and hears why something is refused.
 */
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import type { MessageRuleWhat } from '@nexgile/platform-client'
import { lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { pressUntilFocused } from './support/keys.ts'
import { gotoReady } from './support/load.ts'
import { madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { signInAs, signInEnds } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { makeSet, ruleSetsOn } from './support/rule-sets.ts'
import { en } from './support/session-checks.ts'
import { shareWikiModel } from './support/wikis.ts'
import { literal, systemSql } from './specs/support/chat-turns.ts'
import { clientOf, expect, test, type SpecsTeam } from './specs/support/specs-fixtures.ts'

const SWITCH = 'cloud.message_rules'
const [ADMIN, EDITOR, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test']
/** The number that every bank shows in its examples; it belongs to nobody. */
const ACCOUNT = 'DE89 3704 0044 0532 0130 00'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.messages.${key}`, values)
const settings = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/message-rules`
const card = (page: Page) => page.locator('section[aria-labelledby="settings-messages"]')
const row = (page: Page, name: string) => card(page).locator('[data-settings-table="message-rules"] [data-row-key]').filter({ has: page.locator(`[data-rule="${name}"]`) })
const dialog = (page: Page, name = 'message-rule') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const said = (page: Page) => card(page).locator('[data-rules-said]')
const tries = (page: Page) => page.locator('section[aria-labelledby="settings-messages-try"]')
const record = (page: Page) => page.locator('section[aria-labelledby="settings-messages-record"]')
const showPage = (page: Page, team: SpecsTeam) => gotoReady(page, settings(team), () => expect(card(page)).toBeVisible())
const make = async (team: SpecsTeam, name: string, what: MessageRuleWhat, then: 'note' | 'hide' | 'ask' | 'refuse' = 'hide') =>
  (await clientOf(team).call('messageRules.create', { params: { orgId: team.orgId }, body: { name, what, then: what.kind === 'service' ? null : then, on: true, setId: null } })).rule
const rulesOf = async (team: SpecsTeam) => (await clientOf(team).call('messageRules.get', { params: { orgId: team.orgId } })).items

async function turnOn(team: SpecsTeam): Promise<void> {
  await setFlag(SWITCH, '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[SWITCH], { timeout: 30_000 }).toBe(true)
}
/** Opens "Add a rule" for a kind. */
async function adds(page: Page, kind: MessageRuleWhat['kind']): Promise<void> {
  await card(page).locator('[data-rule-add]').click()
  await dialog(page).locator('[data-rule-kind]').selectOption(kind)
}
const saves = (page: Page) => dialog(page).locator('[data-rule-save]').click()

/** What the rules found, as a workspace tells it, newest first: `each` is the SQL of one row by its number `n`. */
const found = (team: SpecsTeam, rule: { id: string; name: string }, count: number, { workspaceId = null, outcome = 'hidden' }: { workspaceId?: string | null; outcome?: string } = {}) =>
  systemSql([
    `insert into message_rule_hits (org_id, id, at, rule_id, rule_name, kind, count, outcome, place, user_id, workspace_id)
     select '${team.orgId}', gen_random_uuid(), now() - n * interval '1 minute', '${rule.id}', ${literal(rule.name)}, 'iban', 1 + n % 3, '${outcome}', 'message', '${team.owner.userId}', ${workspaceId ? `'${workspaceId}'` : 'null'} from generate_series(1, ${count}) n`,
    `insert into message_rule_days (org_id, rule_id, day, hits) values ('${team.orgId}', '${rule.id}', (now() at time zone 'utc')::date, ${count})`,
  ])

test('an Owner makes a rule of each kind, tries them with a text and a file, and reads what they found', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (?:400|409)/)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }])
  await gotoReady(page, `/o/${team.orgSlug}/settings/general`, () => expect(page.locator('main h1').first()).toBeVisible())
  await expect(page.locator('[data-settings-nav="message-rules"]')).toHaveCount(0)

  await turnOn(team)
  // the model that is asked about a subject: made up, a text is about one when a longer word of its name stands in it (`infra/dev/made-up-subjects.ts`)
  await shareWikiModel(team.org)
  await showPage(page, team)
  await expect(card(page)).toContainText(words('empty'))
  await expect(record(page)).toContainText(words('record.none'))
  await expectNoSeriousViolations(page)

  // without a rule a text goes on as it is
  await tries(page).locator('[data-try-text]').fill(`Mail the invoice to account ${ACCOUNT}`)
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried="pass"]')).toContainText(words('try.pass'))
  await expect(tries(page).locator('[data-tried-text]')).toHaveText(`Mail the invoice to account ${ACCOUNT}`)

  // keys: nothing to say but the name, which is there already
  await adds(page, 'keys')
  await expect(dialog(page).locator('[data-rule-name]')).toHaveValue(words('name.keys'))
  await expectNoSeriousViolations(page)
  await dialog(page).locator('[data-rule-save]').dblclick()
  await expect(said(page)).toHaveText(words('said.added', { name: words('name.keys') }))
  await expect(row(page, words('name.keys')).locator('[data-rule-then="hide"]').filter({ visible: true })).toHaveText(words('then.hide'))
  expect(await rulesOf(team)).toHaveLength(1)
  await expect(tries(page).locator('[data-tried]')).toContainText(words('try.old'))

  // personal data, by group and one by one
  await adds(page, 'personal')
  await dialog(page).locator('[data-rule-group="papers"]').uncheck()
  await dialog(page).locator('[data-rule-group="money"]').uncheck()
  await saves(page)
  await expect(dialog(page).locator('[data-rule-fault="personal"]')).toHaveText(words('fault.noKind'))
  await dialog(page).locator('[data-rule-personal="name"]').check()
  await dialog(page).locator('[data-rule-personal="iban"]').check()
  await expect(dialog(page).locator('[data-rule-group="money"]')).toHaveJSProperty('indeterminate', true)
  await expectNoSeriousViolations(page)
  await saves(page)
  await expect(row(page, words('name.personal'))).toContainText('Personal data: names, bank accounts')

  // own words, refused; what is wrong stands at its field, and a name is there once
  await adds(page, 'words')
  await saves(page)
  await expect(dialog(page).locator('[data-rule-fault="words"]')).toHaveText(words('fault.noWord'))
  await dialog(page).locator('[data-rule-lines="words"]').fill('Project Heron\n\nProject Heron\nx')
  await expect(dialog(page).locator('[data-rule-fault="words"]')).toContainText('“x”')
  await dialog(page).locator('[data-rule-lines="words"]').fill('Project Heron')
  await dialog(page).locator('[data-choice="then:refuse"]').check()
  await dialog(page).locator('[data-rule-name]').fill(words('name.keys').toUpperCase())
  await expect(dialog(page)).toContainText(words('fault.nameTaken'))
  await dialog(page).locator('[data-rule-name]').fill('Names of projects')
  await saves(page)
  await expect(row(page, 'Names of projects')).toContainText('Own word “Project Heron”')
  await expect(row(page, 'Names of projects').locator('[data-rule-then="refuse"]').filter({ visible: true })).toBeVisible()

  // a pattern that takes everything is not taken; the one that fits is
  await adds(page, 'pattern')
  await dialog(page).locator('[data-rule-pattern]').fill('.*')
  await saves(page)
  await expect(dialog(page).getByText('This pattern does not work:')).toBeVisible()
  await dialog(page).locator('[data-rule-pattern]').fill('K-[0-9]{6}')
  await dialog(page).locator('[data-choice="then:ask"]').check()
  await saves(page)
  await expect(row(page, words('name.pattern')).locator('code')).toHaveText('K-[0-9]{6}')

  await adds(page, 'files')
  await dialog(page).locator('[data-rule-lines="files"]').fill('*.pem\ncustomers*.csv')
  await dialog(page).locator('[data-choice="then:refuse"]').check()
  await saves(page)
  await expect(row(page, words('name.files'))).toContainText('Files *.pem, customers*.csv')

  await adds(page, 'subject')
  await dialog(page).locator('[data-rule-lines="about"]').fill('Plans to buy or sell a company')
  await dialog(page).locator('[data-choice="then:refuse"]').check()
  await dialog(page).locator('[data-rule-name]').fill('Mergers and takeovers')
  await saves(page)
  await expect(row(page, 'Mergers and takeovers')).toContainText('Subject: Plans to buy or sell a company')

  // Try it: what is hidden is a sign, and the strictest rule counts
  await tries(page).locator('[data-try-text]').fill(`Mail the invoice to Anna Kovács, account ${ACCOUNT}`)
  await tries(page).locator('[data-try]').click()
  const text = tries(page).locator('[data-tried-text]')
  await expect(text.locator('[data-hidden="iban"]')).toHaveText('[hidden: bank account]')
  await expect(text.locator('[data-hidden="name"]')).toHaveText('[hidden: name]')
  await expect(text).not.toContainText('3704')
  await expect(tries(page).locator('[data-tried-found="iban"]')).toContainText(words('name.personal'))
  await expectNoSeriousViolations(page)
  await tries(page).locator('[data-try-text]').fill('Ticket K-123456 is about project  heron')
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried="refuse"]')).toHaveText(words('try.refuse'))
  await expect(tries(page).locator('[data-tried-found="own"]')).toHaveCount(2)

  await tries(page).locator('[data-try-text]').fill('We talk about takeovers on Monday')
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried-found="subject"]')).toContainText('Mergers and takeovers')
  await expect(tries(page).locator('[data-tried="refuse"]')).toBeVisible()
  await expect(tries(page).locator('[data-tried-text]')).not.toContainText('Monday')

  // a file: its text is looked at, and one that a rule names is not even read
  await tries(page).locator('[data-try-text]').fill('')
  await tries(page).locator('[data-try-file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(`Pay ${ACCOUNT} today`) })
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried-file] [data-hidden="iban"]')).toBeVisible()
  await tries(page).getByRole('button', { name: words('try.takeOut', { name: 'notes.txt' }) }).click()
  await expect(tries(page).getByRole('button', { name: words('try.addFile') })).toBeFocused()
  await tries(page).locator('[data-try-file]').setInputFiles({ name: 'customers-2026.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nNobody') })
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried="refuse"]')).toBeVisible()
  await expect(tries(page).locator('[data-tried-found="file"]')).toContainText(words('name.files'))
  await expect(tries(page)).not.toContainText('Nobody')
  // nothing that was tried is in the record
  await record(page).locator('[data-hits-days]').selectOption('90')
  await expect(record(page).locator('[data-hits-total="0"]')).toBeAttached()

  // changed: off, and with another action; the other fields are as they were
  await row(page, words('name.pattern')).locator('[data-rule-change]').click()
  await expect(dialog(page).locator('[data-rule-pattern]')).toHaveValue('K-[0-9]{6}')
  await expect(dialog(page).locator('[data-choice="then:ask"]')).toBeChecked()
  await dialog(page).locator('[data-rule-on]').uncheck()
  await saves(page)
  await expect(row(page, words('name.pattern')).locator('[data-rule-then="off"]').filter({ visible: true })).toBeVisible()
  await tries(page).getByRole('button', { name: words('try.takeOut', { name: 'customers-2026.csv' }) }).click()
  await tries(page).locator('[data-try-text]').fill('Ticket K-123456')
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried="pass"]')).toBeVisible()

  // the record: by rule, by a word, and what a workspace is called
  const [personal, projects] = await Promise.all([words('name.personal'), 'Names of projects'].map(async (name) => (await rulesOf(team)).find((one) => one.name === name)!))
  const [workspace] = await madeUpWorkspaces({ id: team.orgId }, team.owner.userId, ['Web shop'])
  await found(team, personal!, 3, { workspaceId: workspace!.id })
  await found(team, projects!, 1, { outcome: 'refused' })
  await showPage(page, team)
  await expect(record(page).locator('[data-hits-total="4"]')).toBeVisible()
  await expect(record(page).locator('[data-row-key]').filter({ hasText: 'Web shop' })).toHaveCount(3)
  await row(page, words('name.personal')).locator('[data-rule-week="3"]').click()
  await expect(record(page).locator('[data-hits-total="3"]')).toBeVisible()
  await expect(page.locator('[data-message-record]')).toBeFocused()
  await expectNoSeriousViolations(page)
  await record(page).locator('[data-hits-rule]').click()
  await record(page).getByRole('searchbox').fill('projects')
  await expect(record(page).locator('[data-hits-total="1"]')).toBeVisible()
  await expect(record(page).locator('[data-hit-outcome="refused"]')).toHaveText(words('outcome.refused'))

  // for all rules: the own mailbox stays readable
  await page.locator('[data-all-contact]').fill('the data protection desk, phone 4711')
  await page.locator('[data-rule-lines="exceptions"]').fill('Anna Kovács')
  await page.locator('[data-all-save]').click()
  await expect(page.locator('[data-all-said]')).toHaveText(words('said.saved'))
  await tries(page).locator('[data-try-text]').fill(`Mail the invoice to Anna Kovács, account ${ACCOUNT}`)
  await tries(page).locator('[data-try]').click()
  await expect(text).toHaveText('Mail the invoice to Anna Kovács, account [hidden: bank account]')

  // deleted: asked first; what it found keeps its name
  await row(page, 'Names of projects').locator('[data-rule-delete]').click()
  await expect(dialog(page, 'message-rule-delete')).toContainText(words('deleteText'))
  await dialog(page, 'message-rule-delete').getByRole('button', { name: words('delete'), exact: true }).click()
  await expect(said(page)).toHaveText(words('said.deleted', { name: 'Names of projects' }))
  await expect(row(page, 'Names of projects')).toHaveCount(0)
  await expect(record(page).locator('[data-row-key]')).toContainText(['Names of projects'])

  // an Admin has the page too; an Editor has not, also not by its address, and the platform refuses them
  await showPage(team.people[ADMIN]!.page, team)
  await expect(row(team.people[ADMIN]!.page, words('name.files'))).toBeVisible()
  const editor = team.people[EDITOR]!.page
  await editor.goto(settings(team))
  await expect(editor.getByText('customers*.csv')).toHaveCount(0)
  expect((await editor.request.get(`/api/v1/orgs/${team.orgId}/message-rules`)).status()).toBe(403)
})

test('the answer to a new rule gets lost: it is there once, under its name', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/ERR_CONNECTION_RESET|status of 409/)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  await showPage(page, team)
  const at = (url: URL) => url.pathname === `/api/v1/orgs/${team.orgId}/message-rules`
  const loses = (isLineDown: boolean) => page.route(at, async (route) => {
    const isNew = route.request().method() === 'POST'
    if (!isNew && !isLineDown) return route.fallback()
    if (isNew) await route.fetch()
    await route.abort('connectionreset')
  })
  await adds(page, 'keys')
  await loses(false)
  await saves(page)
  await expect(said(page)).toHaveText(words('said.added', { name: words('name.keys') }))
  await page.unroute(at)
  expect((await rulesOf(team)).map(({ name }) => name)).toEqual([words('name.keys')])

  // nothing can be read either: pressed again, it is not made a second time under the next name
  await adds(page, 'personal')
  await loses(true)
  await saves(page)
  await expect(dialog(page)).toContainText(en('cloud.common.offline'))
  await page.unroute(at)
  await saves(page)
  await expect(said(page)).toHaveText(words('said.added', { name: words('name.personal') }))
  await expect(row(page, words('name.personal'))).toBeVisible()
  expect((await rulesOf(team)).map(({ name }) => name).sort()).toEqual([words('name.keys'), words('name.personal')].sort())
})

test('a checking service of one’s own gets a signed text and decides, and its secret is shown once', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 400/)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  const asked: Array<{ headers: Record<string, string | string[] | undefined>; raw: string }> = []
  let answer: { status: number; body: string } | 'silence' = { status: 200, body: '{"answer":"yes"}' }
  const server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      asked.push({ headers: request.headers, raw: Buffer.concat(parts).toString() })
      if (answer !== 'silence') response.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.body)
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  try {
    await make(team, 'Accounts', { kind: 'personal', kinds: ['iban'] })
    await showPage(page, team)
    await adds(page, 'service')
    await dialog(page).locator('[data-rule-url]').fill('checks')
    await saves(page)
    await expect(dialog(page)).toContainText(words('fault.address'))
    // what only the platform sees stands at the field as well
    await dialog(page).locator('[data-rule-url]').fill('https://user:pass@checks.example.com/')
    await saves(page)
    await expect(dialog(page)).toContainText('without a name and a password')
    await dialog(page).locator('[data-rule-url]').fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/ask`)
    await dialog(page).locator('[data-rule-seconds]').selectOption('1')
    await expectNoSeriousViolations(page)
    await saves(page)
    const told = dialog(page, 'message-rule-told')
    await expect(told).toContainText(words('secretOnce'))
    const secret = await told.locator('[data-told="secret"] dd').first().innerText()
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    await expectNoSeriousViolations(page)
    await told.getByRole('button', { name: words('secretDone') }).click()
    await expect(row(page, words('name.service')).locator('[data-rule-then="decides"]').filter({ visible: true })).toBeVisible()
    await showPage(page, team)
    expect(await page.content()).not.toContain(secret)

    const text = tries(page).locator('[data-tried-text]')
    const isSigned = (one: (typeof asked)[number], by: string) =>
      String(one.headers['webhook-signature']).split(' ').includes(`v1,${createHmac('sha256', Buffer.from(by.slice('whsec_'.length), 'base64')).update(`${String(one.headers['webhook-id'])}.${String(one.headers['webhook-timestamp'])}.${one.raw}`).digest('base64')}`)
    await tries(page).locator('[data-try-text]').fill(`Pay ${ACCOUNT}`)
    await tries(page).locator('[data-try]').click()
    await expect(tries(page).locator('[data-tried-service="yes"]')).toBeVisible()
    expect(asked).toHaveLength(1)
    expect(isSigned(asked[0]!, secret)).toBe(true)
    // the other rules came first
    expect(JSON.parse(asked[0]!.raw)).toMatchObject({ type: 'message.check', place: 'message', workspace: null, person: { email: team.owner.email }, text: expect.stringMatching(/^Pay \[iban 1 \w+\]$/) })

    answer = { status: 200, body: '{"answer":"changed","text":"Pay our customer"}' }
    await tries(page).locator('[data-try]').click()
    await expect(text).toHaveText('Pay our customer')
    answer = { status: 200, body: '{"answer":"no"}' }
    await tries(page).locator('[data-try]').click()
    await expect(tries(page).locator('[data-tried="refuse"]')).toBeVisible()
    // away is not yes
    for (const one of ['silence', { status: 500, body: '' }, { status: 200, body: '{"answer":"perhaps"}' }] as const) {
      answer = one
      asked.length = 0
      await tries(page).locator('[data-try]').click()
      await expect.poll(() => asked.length).toBe(1)
      await expect(tries(page).locator('[data-tried-service="away"]')).toBeVisible()
      await expect(tries(page).locator('[data-tried="refuse"]')).toBeVisible()
    }

    // a new secret: both sign for a day
    answer = { status: 200, body: '{"answer":"yes"}' }
    await row(page, words('name.service')).locator('[data-rule-secret]').click()
    await expect(dialog(page, 'message-rule-secret')).toContainText(secret.slice(-4))
    await dialog(page, 'message-rule-secret').getByRole('button', { name: words('newSecret'), exact: true }).click()
    const next = await told.locator('[data-told="secret"] dd').first().innerText()
    expect(next).not.toBe(secret)
    await told.getByRole('button', { name: words('secretDone') }).click()
    asked.length = 0
    await tries(page).locator('[data-try]').click()
    await expect(tries(page).locator('[data-tried-service="yes"]')).toBeVisible()
    expect([isSigned(asked[0]!, secret), isSigned(asked[0]!, next)]).toEqual([true, true])
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => { server.close(resolve) })
  }
})

test('what somebody else changed meanwhile is told, and a failure keeps what was typed', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (?:404|409|500|401)|net::ERR_/)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  await turnOn(team)
  const rule = await make(team, 'Birds', { kind: 'words', words: ['Heron'] })
  await showPage(page, team)
  await row(page, 'Birds').locator('[data-rule-change]').click()
  await dialog(page).locator('[data-rule-lines="words"]').fill('Heron\nFalcon')
  // an Admin is faster
  await clientOf(team, team.people[ADMIN]!).call('messageRules.update', { params: { orgId: team.orgId, ruleId: rule.id }, body: { expectedVersion: 1, name: 'Birds of ours' } })
  await saves(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('problem.changedMeanwhile'))
  await expect(dialog(page).locator('[data-rule-lines="words"]')).toHaveValue('Heron\nFalcon')
  await expect(row(page, 'Birds of ours')).toBeVisible()
  await saves(page)
  await expect(dialog(page)).toHaveCount(0)
  expect(await rulesOf(team)).toMatchObject([{ name: 'Birds', what: { words: ['Heron', 'Falcon'] }, version: 3 }])

  // the platform fails, and then there is no connection: one sentence, and nothing typed is lost
  const post = /\/message-rules$/
  await adds(page, 'words')
  await dialog(page).locator('[data-rule-lines="words"]').fill('Osprey')
  for (const answer of ['500', 'offline'] as const) {
    await page.route(post, (route) => (route.request().method() !== 'POST' ? route.fallback() : answer === '500' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x' } }) }) : route.abort('internetdisconnected')))
    await saves(page)
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    await expect(dialog(page).locator('[data-rule-lines="words"]')).toHaveValue('Osprey')
    await page.unroute(post)
  }
  // a name keeps what it is: a script in it is text, and a very long one breaks its line
  const odd = `<img src=x onerror=alert(1)> ${'مكتب'.repeat(30)}`
  await dialog(page).locator('[data-rule-name]').fill(odd)
  // a slow answer: it says that it saves, and pressed twice it is one request
  let sent = 0
  let answer!: () => void
  const held = new Promise<void>((resolve) => { answer = resolve })
  await page.route(post, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent += 1
    await held
    return route.fallback()
  })
  await saves(page)
  await expect(dialog(page).locator('[data-rule-save]')).toHaveText(en('web.settings.network.saving'))
  await dialog(page).locator('[data-rule-save]').click({ force: true })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  answer()
  await expect(dialog(page)).toHaveCount(0)
  expect(sent).toBe(1)
  await page.unroute(post)
  await expect(card(page).locator('img')).toHaveCount(0)
  expect((await onPhone(page)).wide).toEqual([])

  // deleted by somebody else while it is open here
  await row(page, 'Birds').locator('[data-rule-delete]').click()
  await clientOf(team, team.people[ADMIN]!).call('messageRules.delete', { params: { orgId: team.orgId, ruleId: rule.id }, query: { expectedVersion: 3 } })
  await dialog(page, 'message-rule-delete').getByRole('button', { name: words('delete'), exact: true }).click()
  await expect(dialog(page, 'message-rule-delete').getByRole('alert')).toBeVisible()
  await page.keyboard.press('Escape')

  // the sign-in ends: nothing is saved, and after a new one the words are there again
  const typed = 'Project Kestrel\nProject Merlin'
  await adds(page, 'words')
  await dialog(page).locator('[data-rule-lines="words"]').fill(typed)
  await signInEnds(page, dialog(page).locator('[data-rule-save]'))
  await signInAs(page, team.owner.email, settings(team))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: 'Project Kestrel' })).toHaveText(typed)
  await expect(row(page, 'Birds')).toHaveCount(0)
})

test('beside the sets of rules: a rule that holds with one set alone, tried there, with its record on the whole page, and gone with the set', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const org = { id: team.orgId, slug: team.orgSlug }
  const sets = `/o/${team.orgSlug}/settings/rule-sets`
  const asked: string[] = []
  page.on('request', (request) => { if (/^\/api\/.*\/message-rules(\/|$)/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
  await ruleSetsOn(org)
  const strict = await makeSet(clientOf(team), org, { name: 'Strict', rules: { mode: 'ask' } })
  // without its own switch nothing of it is there
  await gotoReady(page, sets, () => expect(page.locator(`[data-rule-set="${strict.id}"]`)).toBeVisible())
  await expect(page.locator('[data-rule-here="mode"]')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(asked).toEqual([])

  await turnOn(team)
  await gotoReady(page, sets, () => expect(card(page)).toBeVisible())
  await adds(page, 'keys')
  await dialog(page).locator('[data-rule-set]').selectOption(strict.id)
  await saves(page)
  await expect(row(page, words('name.keys')).locator('[data-rule-in-set="Strict"]')).toBeVisible()
  const [rule] = await rulesOf(team)
  await make(team, 'Everywhere', { kind: 'words', words: ['Heron'] })
  const text = `the key is ghp_${'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'}`
  await tries(page).locator('[data-try-text]').fill(text)
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried-text]')).toHaveText(text)
  await tries(page).locator('[data-try-set]').selectOption(strict.id)
  await tries(page).locator('[data-try]').click()
  await expect(tries(page).locator('[data-tried-text] [data-hidden="secret"]')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }

  // the number of the week leads to the record of this rule, once
  await found(team, rule!, 3)
  await gotoReady(page, sets, () => expect(row(page, words('name.keys')).locator('[data-rule-week="3"]')).toBeVisible())
  await row(page, words('name.keys')).locator('[data-rule-week="3"]').click()
  await expect(record(page).locator('[data-hits-total="3"]')).toBeVisible()
  await expect(page.locator('[data-message-record]')).toBeFocused()
  await expect(record(page).locator('[data-hits-rule]')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${settings(team)}$`))
  await page.goBack()
  await card(page).locator('[data-rules-whole]').click()
  await expect(record(page).locator('[data-hits-total="3"]')).toBeVisible()
  await expect(record(page).locator('[data-hits-rule]')).toHaveCount(0)

  await gotoReady(page, sets, () => expect(row(page, 'Everywhere')).toBeVisible())
  await page.locator(`[data-rule-set="${strict.id}"] [data-rule-set-delete]`).click()
  await expect(dialog(page, 'rule-set-delete').locator('[data-rule-set-messages="1"]')).toContainText(words('name.keys'))
  await dialog(page, 'rule-set-delete').getByRole('button', { name: en('web.settings.ruleSets.delete.confirm') }).click()
  await expect(row(page, words('name.keys'))).toHaveCount(0)
  await expect(row(page, 'Everywhere')).toBeVisible()
  expect((await rulesOf(team)).map(({ name }) => name)).toEqual(['Everywhere'])
})

test('a personal space has its own words, and the rules hold there too', async ({ browser }) => {
  const own = await (await browser.newContext()).newPage()
  await signInAs(own, 'member@acme.test')
  const client = platformClient(own.request)
  const { org: space } = await client.call('me.personalSpace.create', {})
  await setFlag(SWITCH, '--allow-org', space.slug)
  const { items } = await client.call('messageRules.get', { params: { orgId: space.id } })
  for (const { id, version } of items) await client.call('messageRules.delete', { params: { orgId: space.id, ruleId: id }, query: { expectedVersion: version } })
  await gotoReady(own, `/o/${space.slug}/settings/message-rules`, () => expect(card(own)).toBeVisible())
  const isOfAnOrganisation = /organi[sz]ation|colleague|admin/i
  expect(await own.locator('main').innerText()).not.toMatch(isOfAnOrganisation)
  for (const kind of ['service', 'subject', 'files', 'pattern', 'words', 'personal', 'keys'] as const) {
    await adds(own, kind)
    expect({ kind, words: await dialog(own).innerText() }).toEqual({ kind, words: expect.not.stringMatching(isOfAnOrganisation) })
    if (kind !== 'keys') await own.keyboard.press('Escape')
    if (kind !== 'keys') await expect(dialog(own)).toHaveCount(0)
  }
  await saves(own)
  await expect(row(own, words('name.keys'))).toBeVisible()
  await tries(own).locator('[data-try-text]').fill(`ghp_${'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'}`)
  await tries(own).locator('[data-try]').click()
  await expect(tries(own).locator('[data-tried-text] [data-hidden="secret"]')).toBeVisible()
  expect(await own.locator('main').innerText()).not.toMatch(isOfAnOrganisation)
  await expectNoSeriousViolations(own)
  await own.context().close()
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('@speed by keyboard alone at 360 px, in light and dark, and with 1,000 entries in the record', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    await turnOn(team)
    await page.setViewportSize({ width: 360, height: 740 })
    await showPage(page, team)
    await pressUntilFocused(card(page).locator('[data-rule-add]'), 'Tab', 60)
    await page.keyboard.press('Enter')
    await expect(dialog(page).locator('[data-rule-kind]')).toBeFocused()
    await page.keyboard.type('Own w')
    await pressUntilFocused(dialog(page).locator('[data-rule-lines="words"]'), 'Tab', 5)
    await page.keyboard.type('Heron')
    await pressUntilFocused(dialog(page).locator('[data-rule-save]'), 'Tab', 10)
    await page.keyboard.press('Enter')
    await expect(row(page, words('name.words'))).toContainText('Own word “Heron”')
    await pressUntilFocused(tries(page).locator('[data-try-text]'), 'Tab', 60)
    await page.keyboard.type('A heron stands in the water')
    await pressUntilFocused(tries(page).locator('[data-try]'), 'Tab', 5)
    await page.keyboard.press('Enter')
    await expect(tries(page).locator('[data-tried-text] [data-hidden="own"]')).toBeVisible()

    // a full list and a full record
    const rules = [(await rulesOf(team))[0]!, ...await Promise.all(Array.from({ length: 11 }, (_, i) => make(team, `Files of site ${i + 1}`, { kind: 'files', names: [`site-${i + 1}/**`, '*.pem', '*.key', '*.p12'] }, 'ask')))]
    // the rule with the most buttons takes no room from the words
    await make(team, words('name.service'), { kind: 'service', url: 'https://check.example.com/look', seconds: 5, away: 'go_on', everywhere: false })
    await found(team, rules[0]!, 1000)
    await showPage(page, team)
    await expect(record(page).locator('[data-hits-total="1000"]')).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [360, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        for (const part of [card(page).locator('h2').first(), card(page).locator('[data-settings-table="message-rules"]'), record(page).locator('[data-settings-table="message-rule-hits"]'), tries(page).locator('[data-try]'), page.locator('[data-all-save]')]) {
          await part.scrollIntoViewIfNeeded()
          expect({ colorScheme, width, ...(await onPhone(page)) }).toMatchObject({ wide: [], ...(width < 640 && { small: [] }) })
        }
        const [table, told] = await Promise.all([card(page).locator('[data-settings-table="message-rules"] table'), row(page, words('name.service')).locator('td').first()].map((one) => one.boundingBox()))
        expect(told!.width / table!.width, `the words of a rule at ${width} px`).toBeGreaterThan(1 / 3)
      }
      await expectNoSeriousViolations(page)
    }
    await page.setViewportSize({ width: 360, height: 740 })
    await adds(page, 'personal')
    expect(await onPhone(page)).toMatchObject({ wide: [], small: [] })
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 1280, height: 800 })
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      await page.locator('[data-settings-nav="general"]').click()
      await expect(card(page)).toHaveCount(0)
      const from = Date.now()
      await page.locator('[data-settings-nav="message-rules"]').click()
      await expect(record(page).locator('[data-row-key]').first()).toBeVisible()
      times.push(Date.now() - from)
    }
    test.info().annotations.push({ type: 'page with 1,000 entries, ms', description: times.join(', ') })
    if (await budgetCounts(page)) expect(percentile(times, 95)).toBeLessThan(1_000)
    const search = card(page).getByRole('searchbox', { name: words('search') })
    for (const [text, count] of [['site-1', 3], ['11 files', 1], ['heron', 1], ['*.p12', 11], ['nothing like it', 0]] as const) {
      await search.fill(text)
      await expect(card(page).locator(`[data-rules-found="${count}"]`)).toBeVisible()
    }
    // a Viewer has no such page
    await team.people[VIEWER]!.page.goto(settings(team))
    await expect(card(team.people[VIEWER]!.page)).toHaveCount(0)
  })
})

/** What the browser keeps of the chats without a workspace. */
const keptChats = (page: Page): Promise<string> => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('nexgile-cowork', 1)
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const all = open.result.transaction('threads').objectStore('threads').getAll()
    all.onsuccess = () => resolve(JSON.stringify(all.result.map(({ turns }) => turns)))
  }
}))

test('the chat without a workspace: a model and the browser get what the rules left, and the person is asked and hears why', async ({ page, browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 503/)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  // it writes down everything that it gets, and says it once more
  const model = await scriptedModel((body) => ({ content: `You said: ${lastUserText(body)}` }))
  const sent = () => JSON.stringify(model.requests.map(({ body }) => body))
  const name = `direct/${model.model}`
  await client.call('ai.connections.create', { params, body: { slug: 'quick', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [name], defaultModel: name, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' } })
  await client.call('messageRules.forAll', { params, body: { expectedVersion: 0, contact: 'Petra in room 4', exceptions: [], excerpts: false } })
  await make(team, 'Addresses', { kind: 'personal', kinds: ['email'] })
  await make(team, 'Names of projects', { kind: 'words', words: ['Project Heron'] }, 'ask')
  await make(team, 'Keys', { kind: 'keys' }, 'refuse')

  const chat = page.locator('[data-direct-chat]')
  const input = chat.getByRole('textbox')
  const [bubbles, answers, notes, ask] = [chat.locator('.home-chat-bubble'), chat.locator('[data-direct-answer] [data-answer-body]'), chat.getByTestId('message-under-rules'), chat.getByTestId('message-rule-card')]
  const say = async (text: string) => {
    await input.fill(text)
    await input.press('Enter')
  }
  await gotoReady(page, `/o/${team.orgSlug}/agents/open`, () => expect(input).toBeVisible({ timeout: 30_000 }))

  await say('Write to eva@acme.test and to tom@acme.test')
  await expect(answers).toHaveText(['You said: Write to [hidden: email address] and to [hidden: email address 2]'])
  await expect(bubbles).toHaveText(['Write to [hidden: email address] and to [hidden: email address 2]'])
  await expect(bubbles.locator('[data-hidden="email"]')).toHaveCount(2)
  await expect(notes).toHaveText(['Hidden from the model by the rule “Addresses”. Whom to ask: Petra in room 4'])
  await expect(input).toHaveText('')
  // the same person is the same sign in the next message, whatever stands around it
  await say('Only tom@acme.test')
  await expect(bubbles.last()).toHaveText('Only [hidden: email address 2]')
  await expect(answers).toHaveCount(2)
  await page.reload()
  await expect(bubbles).toHaveCount(2, { timeout: 60_000 })
  await expect(notes).toHaveCount(2)
  for (const all of [sent(), await keptChats(page), await page.locator('body').innerText()]) expect(all).not.toMatch(/eva@|tom@/)

  // a rule that asks: the words stay in their box until the person says what is to happen
  const calls = model.requests.length
  await say('Is Project Heron late?')
  await expect(ask).toContainText('The rule “Names of projects” of this organisation asks before this goes to a model')
  await expect(input).toHaveText('Is Project Heron late?')
  await expect(answers).toHaveCount(2)
  expect(model.requests).toHaveLength(calls)
  await expectNoSeriousViolations(page)
  await ask.getByTestId('message-rule-cancel').click()
  await expect(ask).toHaveCount(0)
  await expect(input).toBeFocused()
  await expect(input).toHaveText('Is Project Heron late?')
  await input.press('Enter')
  await ask.getByTestId('message-rule-hide').click()
  await expect(bubbles.last()).toHaveText('Is [hidden: own word] late?')
  await expect(answers).toHaveCount(3)
  expect(sent()).not.toContain('Heron')
  await say('Is Project Heron late?')
  await expect(ask).toBeFocused()
  // another Enter sends nothing, Escape goes back to the words, and the first Tab is at the first answer
  await page.keyboard.press('Enter')
  await expect(ask).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(input).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(ask).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(ask.getByTestId('message-rule-send')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(bubbles.last()).toHaveText('Is Project Heron late?')
  await expect(notes.last()).toHaveText('The rule “Names of projects” asked first, and it went on as it is.')
  await expect(answers).toHaveCount(4)
  // for this chat that holds; another one asks again
  await say('Project Heron, once more')
  await expect(answers.last()).toHaveText('You said: Project Heron, once more')
  await page.locator('[data-workspace-app]').getByText('New', { exact: true }).first().click()
  await say('Project Heron in a new chat')
  await expect(ask).toBeVisible()
  await ask.getByTestId('message-rule-cancel').click()

  // refused: the rule, whom to ask, and no button that would get the same answer again
  const before = model.requests.length
  await say(`The key is ghp_${'a1B2c3D4e5F6'.repeat(3)}`)
  await expect(chat.getByRole('alert')).toHaveText('The rule “Keys” does not let this go to a model, so nothing was sent. Your message is still here. Whom to ask: Petra in room 4')
  await expect(chat.getByRole('button', { name: en('common.retry') })).toHaveCount(0)
  await expect(input).toContainText('The key is ghp_')
  expect(model.requests).toHaveLength(before)

  for (const [width, colorScheme] of [[360, 'light'], [1366, 'dark']] as const) {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme })
    await say('Is Project Heron late?')
    await expect(ask).toBeVisible()
    await expect(ask.getByTestId('message-rule-send')).toBeInViewport({ ratio: 1 })
    expect((await onPhone(page)).wide).toEqual([])
    await expectNoSeriousViolations(page)
    await ask.getByTestId('message-rule-cancel').click()
  }
  await showPage(page, team)
  await expect(record(page).locator('[data-hits-total]')).toBeVisible()
  await expect(record(page)).toContainText(words('place.quickChat'))
})
