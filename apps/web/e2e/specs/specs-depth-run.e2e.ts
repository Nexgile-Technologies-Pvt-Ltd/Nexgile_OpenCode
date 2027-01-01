/**
 * MSR-2 (#2233): `bun run specs:depth new|existing|change|page` on the local stack with runner containers and a scripted model.
 *
 * - Each part meets a provider or an agent that does not do its work (429, 402, an answer without a page): it ends with the
 *   sentence that a person reads and with the code of it, and the export says the same. With `--from` it goes on and finishes, in
 *   the same project. A 500 in one area of the long run is told, and the platform goes on by itself.
 * - What the export holds is what the application shows: the same pages, their criteria word by word, and the comments.
 * - What the program wrote stands on the pages as an accepted suggestion of the agent, and no phase was approved.
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import type { FakeToolCall, FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { askedOf } from '../../../platform-api/src/specs/recovery/__tests__/shop.ts'
import { depthAgent, depthPromptIn } from '../../../platform-api/test/helpers/scripted-depth.ts'
import { setFlag } from '../support/admin.ts'
import { localStack, NEEDS_LOCAL_STACK } from '../support/notifications.ts'
import { REPO_ROOT } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import type { DepthRunInput } from './support/depth-run.ts'
import { pageTurn } from './support/design-page-agent.ts'
import { promptOf as wholeOf, ruleAnswer } from './support/rule-verdicts.ts'
import { promptOf, stepOf, type Body } from './support/scripted-prompt.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

type Part = DepthRunInput['options']['parts'][number]
interface Ended {
  run: { parts: Partial<Record<Part, { state: string; why: string | null; project: { id: string; key: string } }>> }
  exports: Partial<Record<Part, string>>
  goOnFrom: { part: Part; step: string } | null
  code: number
}
interface Exported {
  pages: Array<{ id: string; name: string; kind: string; of: string | null; starter: boolean; file: string; markdown: string }>
  requests: Array<{ what: string; ended: string; code: string | null; why: string | null }>
  comments: Array<{ page: string | null; text: string; kind: string | null; words: string | null }>
  questions: Array<{ text: string }>
  material: Array<{ name: string }>
}

const CRITERIA = [
  'WHEN an invoice names an order THEN THE product SHALL show the order beside the invoice.',
  'IF no order has the number of the invoice THEN THE product SHALL send the invoice to Purchasing.',
  'WHEN the amount is up to 5,000 euros THEN THE product SHALL ask one approver.',
]
const requirements = (criteria: readonly string[]) => `## Introduction\n\nInvoices are compared with their orders.\n\n## Requirements\n\n### Requirement 1: See the order\n\n**User Story:** As a clerk, I want to see the order, so that I do not look for it.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
const DECIDED = 'WHEN the amount is up to 10,000 euros THEN THE product SHALL ask one approver.'
const QUESTION = 'Who may open the order?'
/** The handbook promises it on page 9, and no code does it. */
const ON_PAPER = 'Business customers can pay by invoice.'

const textOf = (body: Body): string => JSON.stringify(body.messages ?? [])
/** The messages since the newest one of the person, and how many calls of tools they hold. */
function turnOf(body: Body): { asked: string; steps: number } {
  const messages = body.messages ?? []
  const last = messages.map((m) => m.role).lastIndexOf('user')
  return { asked: JSON.stringify(messages[last]?.content ?? ''), steps: messages.slice(last + 1).filter((m) => (m.tool_calls?.length ?? 0) > 0).length }
}

type Call = [tool: string, args: Record<string, unknown>]
const propose = (title: string, type: 'spec' | 'feature', markdown: string): Call => ['propose_document', { type, title, summary: `The page of ${title}`, markdown, ...(type === 'spec' ? { flow: 'requirements-first' } : {}) }]
const card = (question: string, options: string[]): Call => ['ask_questions', { questions: [{ question, options, recommended: 0, other: true }] }]
/** The project of `new` and `change`, and the one of `page`. */
const projectOf = (text: string): string => (text.includes('Write the page for matching') ? 'PAGE' : 'INV')
const save = (step: string): Call => ['set_workflow_state', { project: 'INV', workflow: 'get_started', state: { step, product: 'new' } }]

const block = (language: string, value: unknown): string => `Sorted.\n\n\`\`\`${language}\n${JSON.stringify(value)}\n\`\`\``
const BRANCH = '## This answer writes one branch of the tree of a long run'
/** Each service of the shop is one feature, and all of them use the rest of the code. */
const featureOf = (file: string): string | null => /^services\/([^/]+)\//.exec(file)?.[1]?.replace(/^./, (c) => `The part ${c.toUpperCase()}`) ?? null
const does = (name: string): string => `Customers use this: ${name}.`

/** The agents that read the shop and make its tree. */
function treeAgent(job: string): string | null {
  if (!/^# Specs agent job: (what do people do with this part|what do these documents say|where do the documents of a product|one tree|the last corrections of a tree)/.test(job)) return null
  const asked = askedOf(job)
  if (asked.step === 'code') {
    const of = Map.groupBy(asked.items, (i) => featureOf(i.name))
    const shared = of.get(null) ?? []
    const features = [...of].flatMap(([name, items]) => (name ? [{ name, does: does(name), under: null, from: items.map((i) => i.key), says: [] }] : []))
    return block('product-part', { features, shared: shared.length > 0 ? [{ name: 'What all parts use', does: 'Several features use it.', from: shared.map((i) => i.key) }] : [], leftOut: [] })
  }
  if (asked.step === 'documents') return block('product-part', { features: [], shared: [], leftOut: [{ why: 'other', text: 'What was not sorted', from: asked.items.map((i) => i.key) }] })
  if (asked.step === 'tree') {
    const of = Map.groupBy(asked.findings, (f) => (f.kind.startsWith('feature') ? 'feature' : f.kind.startsWith('shared') ? 'shared' : 'left out'))
    const features = [...Map.groupBy(of.get('feature') ?? [], (f) => f.name)].map(([name, found], i) => ({ code: `PRT${i + 1}`, name, does: does(name), under: null, from: found.map((f) => f.id) }))
    const [shared, left] = [(of.get('shared') ?? []).map((f) => f.id), (of.get('left out') ?? []).map((f) => f.id)]
    return block('product-tree', { features, shared: shared.length > 0 ? [{ name: 'What all parts use', does: 'Several features use it.', from: shared }] : [], leftOut: left.length > 0 ? [{ why: 'other', text: 'What was not sorted', from: left }] : [] })
  }
  if (asked.step === 'repair') return block('product-tree-repair', { names: asked.names.map((code) => ({ code, name: `${code} once more` })), places: [] })
  return asked.step === 'compare' ? block('product-tree-differs', { compared: asked.features.map((f) => ({ feature: f.code, about: 'What is said of it?', a: f.documents[0], aSays: 'this', b: f.found[0], bSays: 'this', verdict: 'same', text: 'Both say this.' })) }) : null
}

/** The agent of the long run: it reads the shop, makes the tree, writes a page for each feature, and compares them with the handbook. */
function longRunTurn(body: Body): Call[] | string | null {
  const job = promptOf(body, '# Specs agent job: ')
  const tree = job === null ? null : treeAgent(job)
  if (tree) return tree
  const branch = promptOf(body, BRANCH)
  if (branch !== null) {
    const titles = [...branch.matchAll(/^\d+\. (.+)\n {3}To write: (.*)$/gm)].filter((m) => !m[2]!.startsWith('nothing')).map((m) => m[1]!)
    const rules: Call[] = [['read_skill', { project: 'SHOP', skill: 'requirements-writing-rules' }]]
    return [rules, titles.map((title) => propose(title, 'feature', `## Overview\n\n${does(title)}\n`))][stepOf(body)] ?? 'The pages of this branch are proposed.'
  }
  const compared = promptOf(body, '## This answer compares what people wrote with what the run wrote')
  if (compared !== null) {
    const file = [...compared.matchAll(/<untrusted_text file="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/untrusted_text>/g)].find((m) => m[2]!.includes(ON_PAPER))?.[1]
    return stepOf(body) === 0 && file ? [['note_only_on_paper', { promises: [{ says: ON_PAPER, fileId: file, section: 'Pay by invoice', quote: ON_PAPER }] }]] : 'Everything is compared.'
  }
  const whole = textOf(body)
  if (whole.includes('This answer completes the map of the system')) return block('json', { parts: [] })
  if (whole.includes('This answer looks for features to put together')) return block('json', { merges: [] })
  if (whole.includes('This answer reads what no area read')) return 'Nothing more was found.'
  if (!job?.startsWith('# Specs agent job: weigh what a person has to decide')) return null
  const lines = [...job.matchAll(/^(\d+)\. (.*)$/gm)].filter((m) => !m[2]!.startsWith('**')).map((m) => Number(m[1]))
  return block('json', { lines: lines.map((line) => ({ line, points: 40, costs: ['money'], why: 'Somebody pays too much, or too little.' })) })
}

/** The second agent, which looks at each page with requirements (DPH-5): these are complete. */
const looks = depthAgent({ notNeeded: Object.fromEntries(REQUIREMENT_CASE_IDS.map((id) => [id, 'It never comes up here.'])) })

/** The agent of all four parts: what it does next in the answer that it is asked for. */
function script(body: Body): Call[] | string {
  const look = depthPromptIn(lastUserText(body))
  if (look) return looks(look)
  const text = textOf(body)
  const { asked, steps } = turnOf(body)
  if (text.includes('what did this meeting decide?')) {
    const page = /P(\d+)[^\n]{0,40}Matching/.exec(text.replaceAll('\\n', '\n'))?.[1] ?? '1'
    return `\`\`\`json\n${JSON.stringify({ points: [{ what: 'change', page: `P${page}`, at: '1.3', title: null, folder: [], text: DECIDED, short: 'up to 10,000 euros one approval', when: null, phase: null, quote: 'up to 10,000 euros one approval is enough.' }], back: [] })}\n\`\`\``
  }
  const ofRun = longRunTurn(body)
  if (ofRun) return ofRun
  const RULES: Call[] = [['read_skill', { project: projectOf(text), skill: 'requirements-writing-rules' }]]
  if (projectOf(text) === 'PAGE' && !asked.includes('Write the page for matching')) return 'Everybody in finance, then.'
  if (projectOf(text) === 'PAGE') return [RULES, [propose('Matching', 'spec', requirements(CRITERIA)), card(QUESTION, ['Everybody in finance', 'Only Purchasing'])]][steps] ?? 'The page is proposed.'
  if (text.includes('Get started')) {
    if (asked.includes('new product')) return [RULES, [propose('Matching', 'spec', requirements(CRITERIA)), save('design')], [card('When the requirements are accepted and approved, shall I go on to the design?', ['Go on to the design', 'Not yet'])]][steps] ?? 'Proposed.'
    return [[save('knowledge')], [card('Is this a new product, or an existing product with code?', ['A new product', 'An existing product with code'])]][steps] ?? 'Read.'
  }
  return 'ok'
}

/** The program, as a developer runs it. */
async function depth(team: SpecsTeam, runsDir: string, parts: Part[], from?: Ended['goOnFrom']): Promise<Ended> {
  const input: DepthRunInput = { options: { parts, budgetUsd: 1, ...(from ? { from } : {}) }, runsDir, org: { id: team.orgId, slug: team.orgSlug }, owner: team.owner.email }
  const { stdout } = await promisify(execFile)(process.env.NEXGILE_E2E_BUN ?? 'bun', ['--no-env-file', 'apps/web/e2e/specs/support/depth-run.ts', JSON.stringify(input)], { cwd: REPO_ROOT, timeout: 600_000, maxBuffer: 16_000_000 })
  if (process.env.DEPTH_DEBUG) console.log(stdout)
  return JSON.parse(stdout.trim().split('\n').at(-1)!) as Ended
}

/** How many requests of the part the program has written down by now. */
function toldOf(runsDir: string, part: Part): number {
  const files = readdirSync(runsDir).map((id) => join(runsDir, id, 'run.json')).filter((file) => existsSync(file))
  return files.reduce((sum, file) => sum + ((JSON.parse(readFileSync(file, 'utf8')) as { parts: Partial<Record<Part, { requests: unknown[] }>> }).parts[part]?.requests.length ?? 0), 0)
}

function read(ended: Ended, part: Part): Exported {
  const folder = ended.exports[part]!
  const value = JSON.parse(readFileSync(join(folder, 'export.json'), 'utf8')) as Exported
  return { ...value, pages: value.pages.map((p) => ({ ...p, markdown: readFileSync(join(folder, p.file), 'utf8') })) }
}

interface Stage {
  team: SpecsTeam
  runsDir: string
  /** From now on the provider answers this in place of the agent's next step, as long as it is not null. */
  inTrouble(next: ((body: Body) => FakeTurn | null) | null): void
  /** The part with a provider in trouble, and once more when it works again. */
  twice(part: Part, turn: FakeTurn, ended: string, code: string | null, words: string): Promise<{ last: Ended; value: Exported }>
}

/** The same team with what this plan switches on, as `bun run specs:depth` measures it. */
async function inFullDepth(team: SpecsTeam): Promise<SpecsTeam> {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  return team
}

/** A team with the scripted model as its connection, and a folder for the runs of this test. */
async function onStage(team: SpecsTeam, scriptedModel: (respond: (body: Body) => FakeTurn) => Promise<Parameters<typeof shareConnection>[1]>, does: (stage: Stage) => Promise<void>): Promise<void> {
  let trouble: ((body: Body) => FakeTurn | null) | null = null
  const model = await scriptedModel((body) => {
    const refused = trouble?.(body)
    if (refused) return refused
    const own = pageTurn(body, 'SHOP') ?? ruleAnswer(wholeOf(body), () => ({ verdict: 'agrees' }), (rule) => rule)
    if (own) return own
    const next = script(body)
    if (typeof next === 'string') return { content: next }
    const toolCalls = next.map(([tool, args]): FakeToolCall => ({ name: offeredToolName(body, new RegExp(`__${tool}$`)) ?? `missing_${tool}`, arguments: args }))
    return { content: 'I read what there is.', toolCalls }
  })
  await shareConnection(team, model)
  const runsDir = mkdtempSync(join(tmpdir(), 'depth-run-'))
  const twice: Stage['twice'] = async (part, turn, ended, code, words) => {
    trouble = () => turn
    const first = await depth(team, runsDir, [part])
    trouble = null
    expect(first.run.parts[part], `${part} with a provider in trouble`).toMatchObject({ state: 'failed' })
    expect(first.run.parts[part]!.why).toContain(words)
    expect(first.code).toBe(1)
    const bad = read(first, part).requests.filter((r) => r.ended === ended)
    expect(bad.length).toBeGreaterThan(0)
    expect(new Set(bad.map((r) => r.code))).toEqual(new Set([code]))
    const last = await depth(team, runsDir, [part], first.goOnFrom)
    expect(last.run.parts[part], `${part} with a provider that works again`).toMatchObject({ state: 'finished', why: null })
    expect([last.code, last.goOnFrom]).toEqual([0, null])
    return { last, value: read(last, part) }
  }
  try {
    await does({ team, runsDir, twice, inTrouble: (next) => (trouble = next) })
  } finally {
    rmSync(runsDir, { recursive: true, force: true })
  }
}

test('page: an answer without a page is asked for again and named; the page of the next one is exported as the browser shows it', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(600_000)
  await onStage(await inFullDepth(await specsTeam(browser, [])), scriptedModel, async ({ team, runsDir, twice }) => {
    const page = team.owner.page
    const api = clientOf(team)
    const { last, value } = await twice('page', { content: 'I need more time for this page.' }, 'answered', null, 'No page was written')
    expect(value.questions.map((q) => q.text)).toEqual([`${QUESTION} (told: Everybody in finance)`])
    const made = value.pages.find((p) => !p.starter)!
    for (const c of CRITERIA) expect(made.markdown).toContain(c)

    // the same in the browser, word by word, with a comment that a person writes there
    const { id: projectId, key } = last.run.parts.page!.project
    const slug = (await api.call('specs.contents.get', { params: { orgId: team.orgId, projectId } })).specs[0]!.slug
    await openShown(page, team, specsPaths.spec(team.orgSlug, key, slug, 'requirements'), page.locator('#main .ProseMirror li').first())
    const shown = (await page.locator('#main .ProseMirror li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
    expect(CRITERIA.map((c) => shown.some((t) => t.includes(c)))).toEqual([true, true, true])
    await api.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: made.id }, body: { anchor: { type: 'quote', quote: { exact: 'Invoices are compared with their orders.', prefix: '', suffix: '' } }, body: 'Also credit notes?' } })
    const again = read(await depth(team, runsDir, ['page'], { part: 'page', step: 'export' }), 'page')
    expect(again.comments).toMatchObject([{ page: made.id, text: 'Also credit notes?', words: 'Invoices are compared with their orders.', kind: null }])
    // nobody approved anything: the page still waits for a person
    expect((await api.call('specs.document.get', { params: { orgId: team.orgId, documentId: made.id } })).lock).toBe('none')
  })
})

test('new and change: a 429 is named and the next answer writes the page; a 402 ends the part, and afterwards the meeting changes the value', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(900_000)
  await onStage(await inFullDepth(await specsTeam(browser, [])), scriptedModel, async ({ team, runsDir, inTrouble, twice }) => {
    // the first answer meets it, and the next one does not
    inTrouble(() => (toldOf(runsDir, 'new') ? null : { error: { status: 429, message: 'Rate limit reached.' } }))
    const begun = await depth(team, runsDir, ['new'])
    inTrouble(null)
    expect([begun.run.parts.new!.state, begun.code]).toEqual(['finished', 0])
    const product = read(begun, 'new')
    // the last one is the second agent, which finds nothing that is missing
    expect(product.requests.map((r) => [r.ended, r.code])).toEqual([['failed', 'rate_limited'], ['written', null], ['answered', null]])
    expect(product.requests[0]!.why).toContain(en('web.settings.ai.lastErrorRateLimited'))
    expect(product.pages.filter((p) => !p.starter).map((p) => p.name)).toEqual(['Matching'])
    expect(product.material.map((m) => m.name)).not.toContain('meeting-10-december.vtt')

    const { value } = await twice('change', { error: { status: 402, message: 'Insufficient balance.' } }, 'failed', 'billing_error', en('web.settings.ai.lastErrorBilling'))
    const text = value.pages.find((p) => p.name === 'Matching' && !p.starter)!.markdown
    expect(text).toContain(DECIDED)
    expect(text).not.toContain('5,000')
    expect(value.material.map((m) => m.name)).toContain('meeting-10-december.vtt')
  })
})

test('existing: 500 in the first area is named; the run goes on by itself, and every area has its page, as in the tree of features', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(900_000)
  await onStage(await inFullDepth(await specsTeam(browser, [])), scriptedModel, async ({ team, runsDir, inTrouble }) => {
    // the first branch of the tree meets it
    inTrouble((body) => (promptOf(body, BRANCH) === null || toldOf(runsDir, 'existing') > 0 ? null : { error: { status: 500, message: 'Internal error.' } }))
    const ended = await depth(team, runsDir, ['existing'])
    expect(ended.run.parts.existing).toMatchObject({ state: 'finished', why: null })
    expect(ended.code).toBe(0)
    const value = read(ended, 'existing')
    expect(value.requests[0]).toMatchObject({ ended: 'failed', code: 'service_error', why: expect.stringContaining(en('web.settings.ai.lastErrorService')) })
    const pages = value.pages.filter((p) => p.kind === 'feature')
    expect(pages.length).toBeGreaterThan(1)
    // branches begin side by side, so more than one may have met it; everything after it is written: the features, the design and the page of the product
    const ends = value.requests.map((r) => r.ended)
    expect(new Set(ends)).toEqual(new Set(['failed', 'written']))
    expect(value.requests.filter((r) => r.ended === 'failed').map((r) => r.code)).toEqual(ends.filter((e) => e === 'failed').map(() => 'service_error'))
    expect(ends.at(-1)).toBe('written')
    expect(ends.filter((e) => e === 'written').length).toBeGreaterThanOrEqual(pages.length)
    const tree = await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId: ended.run.parts.existing!.project.id } })
    expect(pages.map((p) => p.name).sort()).toEqual(tree.items.map((f) => f.title).sort())
    expect(value.material.map((m) => m.name)).toEqual(expect.arrayContaining(['compose.yaml', 'SHP-40', 'handbook/09-paying.md']))
    // what the run found only on paper stands on no page, and is told all the same
    expect(value.comments.filter((c) => c.kind === 'missing').map((c) => [c.page, c.words])).toEqual([[null, ON_PAPER]])
  })
})
