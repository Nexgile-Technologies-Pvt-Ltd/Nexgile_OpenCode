/**
 * The places where somebody asks for a number of the company map, for the walks of PRV-6 (docs/cloud/walks.md): a number that needs Support and ERP (`two-sources.ts`), what Mia needs to have open in
 * each place, and how it is asked there. Each answer is the number as a person reads it, or the sentence that stands there instead.
 */
import type { Browser, Page } from '@playwright/test'
import { setChatProgramsWhole } from '../support/chat-programs.ts'
import { answersWith, ask, call, noMapTours, openAsk, resultsOf } from '../support/company-map-ask.ts'
import { WIDE } from '../support/databases-page.ts'
import type { signInAs, TestOrg } from '../support/fixtures.ts'
import { decide, exchange, opens } from '../support/oauth-client.ts'
import { connected } from '../support/other-tool.ts'
import { platformClient } from '../support/platform.ts'
import { connectSlack, linkSlackAccount, slack } from '../support/slack.ts'
import { stack } from '../support/stack.ts'
import { chooseMode } from '../specs/support/document-actions.ts'
import { editorContent, openDocument, seedDocument } from '../specs/support/spec-editor.ts'
import { addProjectMember, createProject, createSpec, expect, type SpecsTeam } from '../specs/support/specs-fixtures.ts'

export const MIA = 'member@acme.test'
export const QUESTION = 'How many complaints come to 100 invoices?'
export const NUMBER = 'complaints-per-100-invoices'
const QUERY = 'select complaints_per_100_invoices'
/** Each from a place of its own: what comes from the same place later is the same entry in other words. */
const told = (place: string) => ({ kind: 'person', ref: 'Olivia Owner', place })
/** Two numbers of one system each, and the one that needs both. */
export const NUMBERS = [
  { kind: 'number' as const, content: { id: 'complaints', title: 'Complaints', description: 'How many complaints came in.', object: 'complaint', formula: 'count()', unit: 'complaints', source: told('complaints') } },
  { kind: 'number' as const, content: { id: 'invoices', title: 'Invoices', description: 'How many invoices were sent.', object: 'invoice', formula: 'count()', unit: 'invoices', source: told('invoices') } },
  { kind: 'number' as const, content: { id: NUMBER, title: 'Complaints for 100 invoices', description: 'How many complaints come to 100 invoices.', thing: 'customer', formula: '100 * complaints / invoices', unit: 'complaints', source: told('both') } },
]
export const REQUIREMENTS = `# Requirements Document

## Introduction

Fewer people have a reason to complain.

## Requirements

### Requirement 1

**User Story:** As the head of Support, I want to see early what goes wrong, so that fewer people complain.

#### Acceptance Criteria

1. The number complaints for 100 invoices SHALL stay below 20 complaints.
`

/** A model that asks for the number. Whoever is told that there is no such name says that nothing is there to answer with, as a model does. */
const counts = answersWith([['How many complaints', call('count_with_map', { query: QUERY, check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: null, unit: 'complaints' })]])
export const countsIt: typeof counts = (body, ...rest) => (resultsOf(body) > 0 ? call('cannot_answer', { reasons: [{ why: 'missing', of: 'invoices' }], closest: [] }) : counts(body, ...rest))

/** The first number of a sentence, as a person reads it, to two places. */
export const numberIn = (text: string): number => Math.round(Number(/-?\d[\d,]*(?:\.\d+)?/.exec(text)![0].replaceAll(',', '')) * 100) / 100
/** What stands there instead of a number, and it has to be a whole sentence. */
export type Said = { number: number } | { none: string }

/** The answer that stood last in the chat of a page: the chat is opened with it again, and the next one comes below it. */
const lastInChat = new WeakMap<Page, string>()
/** Everything that Mia has open: each place with the way to ask in it. */
export interface Places { org: TestOrg; document: () => Promise<void>; token: string; tool: Awaited<ReturnType<typeof connected>>; room: string }
export const ASKED: Record<string, (page: Page, places: Places) => Promise<Said>> = {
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
    const before = lastInChat.get(page)
    const isNew = before === undefined ? '' : `:not([data-asked="${before}"])`
    const one = page.locator(`[data-asked-in-chat] [data-asked]${isNew}`).last()
    await expect(one).toHaveAttribute('data-asked-state', /card|no|none/, { timeout: 30_000 })
    lastInChat.set(page, (await one.getAttribute('data-asked'))!)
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

type Guard = Parameters<typeof decide>[1]
interface Before {
  page: Page; org: TestOrg; browser: Browser; requestGuard: Guard; signIn: typeof signInAs
  specsTeam: (browser: Browser, people: Array<{ email: string; orgRole: 'editor' }>) => Promise<SpecsTeam>
}
/** Mia is in the company, and has Slack, a document of Specs, a token and another AI tool. */
export async function miaHasAll({ page, org, browser, requestGuard, signIn, specsTeam }: Before) {
  await Promise.all([setChatProgramsWhole(page.request, org), slack.reset()])
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Support', key: 'SUP' })
  await addProjectMember(team, project.id, MIA, 'editor')
  const spec = await createSpec(team, project.id, { name: 'Fewer complaints', type: 'feature' })
  const documentId = spec.documents.find(({ kind }) => kind === 'requirements')!.id
  await seedDocument(team, documentId, REQUIREMENTS)
  await connectSlack(page, org)

  const hers = team.people[MIA]!.page
  hers.setDefaultTimeout(30_000)
  await hers.setViewportSize(WIDE)
  await noMapTours(hers, org)
  await slack.does('say', { person: 'mia', text: 'link' })
  const own = (await slack.state()).channels.find((one) => one.type === 'im')!
  await linkSlackAccount(hers, 'mia', own.members.find((one) => one !== 'U0MADEUPBOT')!)
  const { token } = await platformClient(hers.request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'Report', scopes: ['company_map:ask'], numbers: [{ id: NUMBER, by: [] }] } })
  const first = await opens(hers, signIn, MIA, 'company_map:read data:read')
  const { access } = await exchange(await decide(hers, requestGuard, '[data-oauth-allow]'), first.tool, first.verifier)
  const places: Places = {
    org, token, tool: await connected(access), room: own.id,
    document: async () => { await openDocument(hers, team, { project, spec }, 'requirements'); await chooseMode(hers, 'viewing') },
  }
  return { hers, places, team, project, documentId }
}
