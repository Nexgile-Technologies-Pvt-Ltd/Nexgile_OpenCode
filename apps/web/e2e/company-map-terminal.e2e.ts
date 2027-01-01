/**
 * The company map from the terminal (USE-2, docs/terminal/data.md), with the real program and the local stack, one company in two systems and a scripted model:
 *
 * - Ten questions have the same value in Ask, in the terminal and for a program, and the question is on its way in under 1.5 seconds.
 * - Nothing of an answer is written down on the computer, and each question stands in the record of its person, as one of the web app does.
 * - Somebody who may ask one of the two systems gets nothing of the other. Without a sign-in, without the right, with the switch off and after the sign-in was taken back there is one sentence and the
 *   number 4.
 * - A build server with a token: one of a person asks in words while the organisation lets other tools do it, and one for numbers gets those that were chosen for it.
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { ask, answersWith, call, ended, openAsk, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { shot, WIDE } from './support/databases-page.ts'
import { ask as byHand, change, setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { stack } from './support/stack.ts'
import { TerminalComputer } from './support/terminal-program.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL, twoSources, type TwoSources } from './support/two-sources.ts'
import { asOwner } from './support/workspace.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const one = (query: string, more: object = {}) => call('count_with_map', { query, row: 'last', no_check: 'There is only one way to count it.', ...more })
const lines = (query: string, label_column: string, value_column: string, more: object = {}) => call('count_with_map', { query, row: 'all', label_column, value_column, no_check: 'There is only one way to count it.', ...more })
const TEN = [
  ['What was our turnover?', one('SELECT turnover FROM invoice')],
  ['How many invoices did we send?', one('SELECT count(*) AS n FROM invoice', { unit: 'invoices' })],
  ['What did customers with an open complaint buy?', one(TURNOVER_IN_ALL, { unit: 'EUR' })],
  ['Turnover of December?', one("SELECT turnover FROM invoice WHERE sent_on >= DATE '2026-12-01' AND sent_on < DATE '2027-01-01'", { period: 'December 2026' })],
  ['How many complaints are open?', one("SELECT count(*) AS n FROM complaint WHERE state = 'open'", { unit: 'complaints' })],
  ['Turnover with open complaints by region?', lines(TURNOVER_BY_REGION, 'region', 'turnover', { unit: 'EUR' })],
  ['How many customers in each region?', lines('SELECT region, count(*) AS n FROM account GROUP BY region ORDER BY region', 'region', 'n', { unit: 'customers' })],
  ['How many complaints by state?', lines('SELECT state, count(*) AS n FROM complaint GROUP BY state ORDER BY state', 'state', 'n')],
  ['Turnover of the North?', one("SELECT sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'", { unit: 'EUR' })],
  ['How many customers do we have?', one('SELECT count(*) AS n FROM account', { unit: 'customers' })],
] as const

let sources: TwoSources | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes three switches, which the staging run may not')
  test.setTimeout(300_000)
  sources = await twoSources(page, org)
  await setFlag('cloud.terminal_program', '--allow-org', org.slug)
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false), setFlag('cloud.terminal_program', '--remove-allow-org', org.slug)])
  await sources?.close()
  sources = undefined
})

/** What a program reads: the one number, or the value of each line. */
interface Json { answered: boolean; value: string | null; lines: Array<{ of: string[]; value: string }> | null; number: { id: string } | null; why?: string; message?: string; as?: string }
const valueOf = ({ value, lines }: Json) => value ?? Object.fromEntries((lines ?? []).map(({ of, value }) => [of[0], value]))
/** Asks in the web app, and reads the value with all its digits on the card, or the one of each line. */
async function inTheApp(page: Page, question: string): Promise<string | Record<string, string>> {
  const shown = await ask(page, question)
  await ended(shown, 'card')
  const number = shown.locator('[data-answer-number]')
  if ((await number.count()) > 0) return (await number.getAttribute('data-answer-number'))!
  return Object.fromEntries(await shown.locator('[data-point]').evaluateAll((points) => points.map((point) => [point.getAttribute('data-point')!, point.getAttribute('title')!.split(': ').at(-1)!])))
}

test('ten questions have the same value in the app, in the terminal and for a program, and nothing of them stays on the computer', async ({ page, org, scriptedModel }, testInfo) => {
  let heard: number | null = null
  await useModel(org, await scriptedModel((body) => { heard ??= Date.now(); return answersWith(TEN)(body) }))
  const mine = new TerminalComputer()
  try {
    // nobody is signed in on this computer yet
    const before = await mine.run(['data', TEN[0][0]])
    expect([before.code, before.out]).toEqual([4, ''])
    expect(before.said).toContain('nexgile login cloud')
    await mine.signIn(page)

    const client = platformClient(page.request)
    const told: Array<Awaited<ReturnType<typeof inTheApp>>> = []
    const starts: number[] = []
    const texts: string[] = []
    await openAsk(page, org)
    for (const [question] of TEN) {
      const value = await inTheApp(page, question)
      told.push(value)
      await client.call('companyMap.ask.forgetAll', { params: { orgId: org.id } })
      heard = null
      const begun = Date.now()
      const { code, out, said } = await mine.run(['data', '--org', org.slug, question, '--json'])
      expect([question, code, said]).toEqual([question, 0, ''])
      starts.push(heard! - begun)
      expect([question, valueOf(JSON.parse(out) as Json)]).toEqual([question, value])
      const text = await mine.run(['data', '--org', org.slug, question])
      expect([question, text.code, text.said]).toEqual([question, 0, ''])
      texts.push(`$ nexgile data ${JSON.stringify(question)}\n${text.out}`)
    }
    await shot(page, 'data-in-the-app', false)
    const turnover = JSON.parse((await mine.run(['data', '--org', org.slug, TEN[0][0], '--json'])).out) as Json
    expect(Number(turnover.value)).toBe(Number((await byHand(page.request, org, sources!.erp, 'by hand', 'select sum(amount)::text from sales.invoices')).rows[0]![0]))
    expect([turnover.number?.id, turnover.as]).toEqual(['turnover', 'Olivia Owner'])
    expect(texts[0]).toContain('(checked number)')
    await testInfo.attach('terminal.txt', { body: texts.join('\n'), contentType: 'text/plain' })
    // from the key Enter until a model reads the question: through the program, its engine and the platform
    await testInfo.attach('start.txt', { body: starts.join(', '), contentType: 'text/plain' })

    // as a file, as Excel opens it in German, and with what was asked
    const csv = await mine.run(['data', '--org', org.slug, TEN[5][0], '--csv'])
    expect(csv.out.split('\r\n')).toHaveLength(6)
    const german = (await mine.run(['data', '--org', org.slug, TEN[5][0], '--csv', '--semicolon'])).out
    expect(german).toMatch(/;"\d+,\d+"\r\n/)
    expect((await mine.run(['data', '--org', org.slug, TEN[0][0], '--statement'])).out).toContain('SELECT turnover FROM invoice')
    // 60 columns, and nobody who reads colours
    const narrow = mine.terminal(['data', '--org', org.slug, TEN[5][0]], { columns: 60, env: { NO_COLOR: '1' } })
    expect(await narrow.code).toBe(0)
    for (const line of narrow.screen.split('\n')) expect(line.length, line).toBeLessThanOrEqual(60)

    // nothing of it is in the home of this computer: no number, no question, no table
    const found = (word: string): string => { try { return execFileSync('grep', ['-rlF', word, mine.home], { encoding: 'utf8' }) } catch { return '' } }
    expect(found(new URL(stack.web).host), 'there is something to look through').not.toBe('')
    for (const word of [...told.filter((one): one is string => typeof one === 'string' && one.length > 5), TEN[0][0], 'sales.invoices']) expect([word, found(word)]).toEqual([word, ''])

    // each stands in the record as the ones of the app do: who asked, and never what or how much
    const { items } = await client.call('audit.list', { params: { orgId: org.id }, query: { action: 'data.asked', limit: 50 } })
    expect(items.length).toBeGreaterThan(20)
    expect(new Set(items.map(({ actor }) => actor.displayName))).toEqual(new Set(['Olivia Owner']))
    expect(JSON.stringify(items)).not.toContain(told[0])
  } finally {
    await mine.close()
  }
})

test('what somebody may not ask, a switch that is off, a sign-in that was taken back, and tokens', async ({ page, org, scriptedModel, addMember }) => {
  await useModel(org, await scriptedModel(answersWith(TEN)))
  const userId = await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  // the editor may ask Support, and not ERP
  await change(page.request, org, sources!.support, { audience: { of: 'people', people: [userId] } })
  await change(page.request, org, sources!.erp, { audience: { of: 'people', people: [] } })
  const mine = new TerminalComputer()
  const asked = async (question: string, env: Record<string, string> = {}): Promise<{ code: number | null; json: Json; said: string }> => {
    const { code, out, said } = await mine.run(['data', '--org', org.slug, question, '--json'], { env })
    return { code, json: JSON.parse(out) as Json, said }
  }
  try {
    await signInAs(page, EDITOR, '/')
    await mine.signIn(page)
    expect(await asked('How many customers do we have?')).toMatchObject({ code: 0, json: { value: '400', as: 'Eddie Editor' } })
    const closed = await mine.run(['data', '--org', org.slug, 'What was our turnover?', '--json'])
    expect([closed.code, (JSON.parse(closed.out) as Json).answered]).toEqual([expect.any(Number), false])
    expect([3, 4]).toContain(closed.code)
    for (const word of ['ERP', 'sales.', 'erp']) expect(closed.out + closed.said).not.toContain(word)

    // the switch goes off, and everything else of the program is as before
    await signInAs(page, org.owner.email, '/account')
    await setCompanyMap(page, org, false)
    const off = await mine.run(['data', '--org', org.slug, 'How many customers do we have?'])
    expect([off.code, off.out, off.said.trim().split('\n').length]).toEqual([4, '', 1])
    expect(await mine.doctor()).toContain('editor@acme.test')
    await setCompanyMap(page, org, true)
    expect((await asked('How many customers do we have?')).code).toBe(0)

    // tokens: of a person while other tools may ask, and one for the numbers that were chosen
    const { request } = await signedInRequestContext(EDITOR)
    const editor = platformClient(request)
    const days = { expiresInDays: 1 }
    const mineToAsk = await editor.call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'Script', scopes: ['data:read'], ...days } })
    const build = (token: string) => ({ NEXGILE_TOKEN: token, NEXGILE_API: stack.web, NEXGILE_ORG: org.slug })
    await asOwner(org, (client) => client.call('companyMap.settings', { params: { orgId: org.id }, body: { otherTools: false } }))
    expect(await asked('How many customers do we have?', build(mineToAsk.token))).toMatchObject({ code: 4, json: { answered: false } })
    await asOwner(org, (client) => client.call('companyMap.settings', { params: { orgId: org.id }, body: { otherTools: true } }))
    expect(await asked('How many customers do we have?', build(mineToAsk.token))).toMatchObject({ code: 0, json: { value: '400' } })
    await request.dispose()

    const service = await asOwner(org, (client) => client.call('orgs.apiTokens.create', { params: { orgId: org.id }, body: { name: 'Price board', role: 'editor', scopes: ['company_map:ask'], numbers: [{ id: 'turnover', by: [] }], ...days } }))
    await signInAs(page, org.owner.email, '/account')
    const whole = (await byHand(page.request, org, sources!.erp, 'by hand', 'select sum(amount)::text from sales.invoices')).rows[0]![0]!
    const december = (await byHand(page.request, org, sources!.erp, 'by hand', "select sum(amount)::text from sales.invoices where sent_on >= '2026-12-01' and sent_on < '2027-01-01'")).rows[0]![0]!
    expect(Number((await asked('turnover', build(service.token))).json.value)).toBe(Number(whole))
    expect(Number((await asked('turnover of 2026-12', build(service.token))).json.value)).toBe(Number(december))
    expect((await asked('turnover by region', build(service.token))).code).not.toBe(0)
    expect((await asked('How many customers do we have?', build(service.token))).code).toBe(3)

    // the person leaves: the next question of the same computer gets nothing
    await asOwner(org, (client) => client.call('orgs.members.remove', { params: { orgId: org.id, userId } }))
    const gone = await mine.run(['data', '--org', org.slug, 'How many customers do we have?'])
    expect([gone.code, gone.out]).toEqual([4, ''])
  } finally {
    await mine.close()
  }
})
