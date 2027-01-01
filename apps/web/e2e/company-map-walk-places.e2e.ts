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
import { setChatProgramsWhole } from './support/chat-programs.ts'
import { answersWith, ask, call, noMapTours, openAsk, resultsOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, sendDrafts } from './support/company-map.ts'
import { WIDE } from './support/databases-page.ts'
import { ask as askSource, change, setDatabases } from './support/databases.ts'
import { signInAs, type TestOrg } from './support/fixtures.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { decide, exchange, opens } from './support/oauth-client.ts'
import { connected } from './support/other-tool.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { connectSlack, linkSlackAccount, MADE_UP_SLACK, slack } from './support/slack.ts'
import { stack } from './support/stack.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
import { chooseMode } from './specs/support/document-actions.ts'
import { editorContent, openDocument, seedDocument } from './specs/support/spec-editor.ts'
import { addProjectMember, createProject, createSpec, expect, test } from './specs/support/specs-fixtures.ts'
import { Walk } from './walks/walk.ts'

const MIA = 'member@acme.test'
const QUESTION = 'How many complaints come to 100 invoices?'
const NUMBER = 'complaints-per-100-invoices'
const QUERY = 'select complaints_per_100_invoices'
/** Each from a place of its own: what comes from the same place later is the same entry in other words. */
const told = (place: string) => ({ kind: 'person', ref: 'Olivia Owner', place })
/** Two numbers of one system each, and the one that needs both. */
const NUMBERS = [
  { kind: 'number' as const, content: { id: 'complaints', title: 'Complaints', description: 'How many complaints came in.', object: 'complaint', formula: 'count()', unit: 'complaints', source: told('complaints') } },
  { kind: 'number' as const, content: { id: 'invoices', title: 'Invoices', description: 'How many invoices were sent.', object: 'invoice', formula: 'count()', unit: 'invoices', source: told('invoices') } },
  { kind: 'number' as const, content: { id: NUMBER, title: 'Complaints for 100 invoices', description: 'How many complaints come to 100 invoices.', thing: 'customer', formula: '100 * complaints / invoices', unit: 'complaints', source: told('both') } },
]
const REQUIREMENTS = `# Requirements Document

## Introduction

Fewer people have a reason to complain.

## Requirements

### Requirement 1

**User Story:** As the head of Support, I want to see early what goes wrong, so that fewer people complain.

#### Acceptance Criteria

1. The number complaints for 100 invoices SHALL stay below 20 complaints.
`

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

/** The first number of a sentence, as a person reads it, to two places. */
const numberIn = (text: string): number => Math.round(Number(/-?\d[\d,]*(?:\.\d+)?/.exec(text)![0].replaceAll(',', '')) * 100) / 100
/** What stands there instead of a number, and it has to be a whole sentence. */
type Said = { number: number } | { none: string }

/** Everything that Mia has open: each place with the way to ask in it. */
interface Places { org: TestOrg; document: () => Promise<void>; token: string; tool: Awaited<ReturnType<typeof connected>>; room: string }
const ASKED: Record<string, (page: Page, places: Places) => Promise<Said>> = {
  Ask: async (page, { org }) => {
    await openAsk(page, org)
    const one = await ask(page, QUESTION)
    await expect(one).toHaveAttribute('data-asked-state', /card|no|none/, { timeout: 30_000 })
    return await one.getAttribute('data-asked-state') === 'card' ? { number: numberIn((await one.locator('[data-answer-number]').textContent())!) } : { none: await one.innerText() }
  },
  'A chat of Cowork': async (page, { org }) => {
    await page.goto(`/o/${org.slug}/agents/open`)
    const line = page.locator('[data-direct-chat]').getByRole('textbox')
    await line.fill(QUESTION, { timeout: 60_000 })
    await line.press('Enter')
    const one = page.locator('[data-asked-in-chat] [data-asked]').last()
    await expect(one).toHaveAttribute('data-asked-state', /card|no|none/, { timeout: 30_000 })
    return await one.getAttribute('data-asked-state') === 'card' ? { number: numberIn((await one.locator('[data-answer-number]').textContent())!) } : { none: await one.innerText() }
  },
  Slack: async (_, { room }) => {
    const { ts } = await slack.does('say', { person: 'mia', text: QUESTION })
    const answer = async () => (await slack.messages(room)).filter((one) => one.ts > ts && one.buttons.length > 0).at(-1)
    await expect.poll(async () => (await answer())?.text, { timeout: 60_000 }).toBeTruthy()
    const { text } = (await answer())!
    return /^\D*\d/.test(text.split('\n')[0]!) ? { number: numberIn(text.split('\n')[0]!) } : { none: text }
  },
  Specs: async (page, { document }) => {
    await document()
    const mark = editorContent(page).locator('.spec-term-map').filter({ hasText: 'complaints for 100 invoices' })
    // whoever may not ask a source gets no mark of what rests on it
    const isThere = await mark.waitFor({ timeout: 15_000 }).then(() => true, () => false)
    if (!isThere) return { none: 'The words have no mark.' }
    await mark.hover()
    await page.locator(`[data-term-card] [data-number-ask="${NUMBER}"]`).click()
    return { number: numberIn((await page.locator('[data-term-card] [data-number-value]').textContent())!) }
  },
  'The API': async (_, { org, token }) => {
    const answer = await fetch(`${stack.web}/api/v1/orgs/${org.id}/company-map/numbers/${NUMBER}/value`, { headers: { authorization: `Bearer ${token}` } })
    const body = await answer.json() as { value: string; error?: { message: string } }
    return answer.ok ? { number: numberIn(body.value) } : { none: body.error!.message }
  },
  'Another AI tool': async (_, { org, tool }) => {
    const answer = await tool.client.callTool({ name: 'data_ask', arguments: { organisation: org.slug, question: QUERY } }) as { isError?: boolean; structuredContent?: { rows: string[][] }; content: Array<{ text: string }> }
    return answer.isError ? { none: answer.content[0]!.text } : { number: numberIn(answer.structuredContent!.rows[0]![0]!) }
  },
}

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
    // whoever is told that there is no such name says that nothing is there to answer with, as a model does
    const counts = answersWith([['How many complaints', call('count_with_map', { query: QUERY, check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: 'complaints' })]])
    await useModel(org, await scriptedModel((body, ...rest) => (resultsOf(body) > 0 ? call('cannot_answer', { reasons: [{ why: 'missing', of: 'invoices' }], closest: [] }) : counts(body, ...rest))))
    await Promise.all([setChatProgramsWhole(page.request, org), slack.reset()])
    const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
    const project = await createProject(team, { name: 'Support', key: 'SUP' })
    await addProjectMember(team, project.id, MIA, 'editor')
    const spec = await createSpec(team, project.id, { name: 'Fewer complaints', type: 'feature' })
    const documents = Object.fromEntries(spec.documents.map(({ kind, id }) => [kind, id]))
    await seedDocument(team, documents.requirements!, REQUIREMENTS)
    await connectSlack(page, org)

    hers = team.people[MIA]!.page
    hers.setDefaultTimeout(30_000)
    await hers.setViewportSize(WIDE)
    await noMapTours(hers, org)
    await slack.does('say', { person: 'mia', text: 'link' })
    const own = (await slack.state()).channels.find((one) => one.type === 'im')!
    await linkSlackAccount(hers, 'mia', own.members.find((one) => one !== 'U0MADEUPBOT')!)
    const { token } = await platformClient(hers.request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'Report', scopes: ['company_map:ask'], numbers: [{ id: NUMBER, by: [] }] } })
    const first = await opens(hers, signIn, MIA, 'company_map:read data:read')
    const { access } = await exchange(await decide(hers, requestGuard, '[data-oauth-allow]'), first.tool, first.verifier)
    places = {
      org, token, tool: await connected(access), room: own.id,
      document: async () => { await openDocument(hers, team, { project, spec }, 'requirements'); await chooseMode(hers, 'viewing') },
    }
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
