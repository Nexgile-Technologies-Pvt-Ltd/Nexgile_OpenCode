/**
 * DGN-3 on PostgreSQL, with OPS-01's fake GitHub, the co-editing service and a scripted agent that calls the real `/mcp`: after its features and the pages of
 * the parts a long run writes how each feature works inside, and what nobody decided stands first.
 *
 * - Which answer writes them and when, what it is told in which order, its tools, and what it is refused.
 * - What was decided meanwhile, a feature that somebody created, deleted or changed while its design is written, a design that people wrote.
 * - A flag that is decided later: a suggestion at that place of the design, taken back when it is open again, another when it is decided differently.
 * - An answer that writes a part of them, one that writes none, a run that is stopped, and one without the switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RecoveryWork, RecoveryWorkPages, SpecCommentThreadList, type RecoveryArea, type RecoveryDocument, type SpecCommentThread, type Suggestion } from '@nexgile/platform-client'
import { designPageSections } from '@nexgile/spec-model/design-pages'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { Project } from '../../connections/__tests__/world.ts'
import { FLAGS_SETTLED_JOB, settleInDesign } from '../../flags/settled.ts'
import { workRun } from '../work.ts'
import { askedDesigns, designText, openOf, proposeDesign, sentenceOf, writeDesigns } from './design-agent.ts'
import { block, writePage, works } from './page-agent.ts'
import { fence, NOTHING_MORE, runWorld, type Called, type RunWorld, type Turn } from './run-world.ts'

setDefaultTimeout(180_000)

const json = (value: unknown) => JSON.stringify(value)
const service = (at: string, name: string, description: string) => ({
  [`${at}/package.json`]: json({ name, description, scripts: { start: 'node index.ts' }, dependencies: { fastify: '5', pg: '8' } }),
  [`${at}/index.ts`]: `// ${description}\nexport const graceMinutes = 1\nexport const run = () => 0\n`,
})
const DUO = {
  'compose.yaml': 'services:\n  orders: { build: services/orders, environment: { STOCK_URL: "http://stock:4001" } }\n  stock: { build: services/stock }\n',
  ...service('services/orders', 'orders', 'Takes orders.'),
  ...service('services/stock', 'stock', 'Counts the stock.'),
}
const HEADINGS = designPageSections('feature').map((s) => s.heading)

/** Words of a flag that belong into the design and the comment, and nowhere else. */
const SECRET = 'Zitronenfalter'
const HOW_LONG = `How long may a customer cancel after paying, says ${SECRET}?`
const WHO_PAYS = 'Who pays for the parcel that comes back?'
const FLAGS = [
  {
    at: 'REQ-ORD-001', quote: '1 minute', kind: 'unclear', says: 'The page of the shop speaks of 15 minutes.', wrote: 'What the code does: 1 minute.', question: HOW_LONG, recommended: 1,
    answers: [{ title: '1 minute, as the code does', change: 'keep' }, { title: '15 minutes, as the shop says', change: 'replace', text: '15 minutes' }],
  },
  { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says it.', question: WHO_PAYS },
]
const CANCEL = '## Overview\n\nWhat a customer does who changed their mind.\n\n## Requirements\n\n- REQ-ORD-001: A customer can cancel a paid order within 1 minute.\n- REQ-ORD-002: A parcel that was sent comes back.\n'
const COUNT = '## Overview\n\nWhat lies on the shelves.\n\n## Requirements\n\n- REQ-STK-001: The stock is counted each night.\n'

let w: RunWorld
let { x, P, agent, at, started, work, workEnv, runOf, jobsOf, pending } = {} as RunWorld

beforeAll(async () => {
  w = await runWorld('dgn3r', { duo: DUO, many: DUO })
  ;({ x, P, agent, at, started, work, workEnv, runOf, jobsOf, pending } = w)
}, 120_000)

afterAll(async () => {
  await w.idle()
  const kept = JSON.stringify(await x.w.t.admin`select details::text as t from audit_events union all select data::text from spec_activity union all select payload::text from jobs`)
  const logs = x.w.lines.join('\n')
  await w.stop()
  for (const word of [SECRET, 'Takes one more condition']) expect([word, kept.includes(word), logs.includes(word)]).toEqual([word, false, false])
}, 60_000)

beforeEach(async () => {
  await w.fresh()
  agent.answers = usual
})

// ---- what the scripted agent writes ----

/** The lines that a rule rests on. */
const lineOf = (rule: string, service: string) => ({ rule, path: `services/${service}/index.ts`, lineFrom: 2, quote: 'export const graceMinutes = 1' })

/** The run has one area, which holds both features. */
async function usual(t: Turn): Promise<string> {
  if (t.kind === 'map') return NOTHING_MORE
  if (t.kind === 'merge') return fence({ merges: [] })
  works(await t.callWithRules('propose_document', { type: 'feature', title: 'Cancel an order', summary: 'From the code', markdown: CANCEL, flags: FLAGS, evidence: [lineOf('REQ-ORD-001', 'orders')], states: [{ rule: 'REQ-ORD-002', state: 'concluded', reason: 'The parcel is asked back.' }] }))
  works(await t.callWithRules('propose_document', { type: 'feature', title: 'Count the stock', summary: 'From the code', markdown: COUNT, evidence: [lineOf('REQ-STK-001', 'stock')] }))
  return 'The features are proposed.'
}

// ---- what is there ----

const areasOf = async (p: Project, id: string): Promise<RecoveryArea[]> => (await x.ok(P.viewer, 'GET', `${at(p)}/${id}/areas?limit=200`)).items
const designRows = async (p: Project, id: string) => (await areasOf(p, id)).filter((a) => a.page?.kind === 'features')
const proposals = async (p: Project, id: string): Promise<RecoveryDocument[]> =>
  (await Promise.all((await areasOf(p, id)).map(async (a) => ((await x.ok(P.viewer, 'GET', `${at(p)}/${id}/areas/${a.id}/documents`)) as { items: RecoveryDocument[] }).items))).flat()
const designTurns = () => agent.turns.filter((t) => t.kind === 'designs')
const documents = async (p: Project, kind: string) => (await x.w.t.admin`select id, name, title, markdown, design_feature_id as feature from spec_documents where project_id = ${p.id} and kind = ${kind} and deleted_at is null and design_scope is distinct from 'overview' order by created_at, id`) as Array<{ id: string; name: string; title: string; markdown: string; feature: string | null }>
/** What was proposed under this name. */
const proposed = async (p: Project, name: string): Promise<string | null> => {
  const [row] = (await x.w.t.admin`select v->>'markdown' as markdown from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id, jsonb_array_elements(m.proposals) v
    where c.project_id = ${p.id} and v->>'name' = ${name} order by m.created_at desc limit 1`) as Array<{ markdown: string }>
  return row?.markdown ?? null
}
/** Somebody presses Create at a page that the run proposed, and accepts its text. */
async function create(p: Project, id: string, name: string, who: Person = P.editor): Promise<string> {
  const doc = (await proposals(p, id)).find((d) => d.name === name)!
  const res = await x.ok(who, 'POST', `/agent-chats/${doc.chatId}/messages/${doc.messageId}/apply`, { proposalId: doc.proposalId })
  const { applied } = res.proposal
  for (const s of applied.suggestionIds ?? []) await x.ok(who, 'POST', `/suggestions/${s}/accept`, {})
  return applied.created.id
}
const threadsOf = async (documentId: string): Promise<SpecCommentThread[]> => SpecCommentThreadList.parse(await x.ok(P.owner, 'GET', `/documents/${documentId}/comment-threads?status=all`)).items
const flagAt = async (documentId: string, question: string) => (await threadsOf(documentId)).find((t) => t.comments[0]!.body.includes(question))!
/** Writes the pages, two at a time, and does this at the first of them: the features are proposed, and their designs are still to come. */
function once(act: () => Promise<unknown>): (t: Turn) => Promise<string> {
  let isDone: Promise<unknown> | null = null
  return async (t) => {
    await (isDone ??= act())
    return writePage(t)
  }
}
/** Runs what waits because of a decision or of Create, as the service does. */
async function settle(): Promise<number> {
  const jobs = (await x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${FLAGS_SETTLED_JOB} and status = 'queued' returning payload`) as Array<{ payload: { orgId: string; featureId: string } }>
  let made = 0
  for (const { payload } of jobs) made += await settleInDesign(w.chat, payload.orgId, payload.featureId)
  return made
}
const textOf = async (documentId: string) => ((await x.w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const saidIn = (s: Suggestion) => s.afterText ?? ''
/** A run that wrote everything. */
async function written(): Promise<{ p: Project; id: string }> {
  const p = await x.project()
  await x.connect(p, 'duo')
  const id = await started(p)
  await work(p, id)
  expect(agent.problems).toEqual([])
  expect(await runOf(p, id)).toMatchObject({ state: 'done' })
  return { p, id }
}

describe('a long run writes how each feature works inside', () => {
  test('the page of the running run tells the helper of the designs from the one of the features, and shows each design with its feature', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    let seen: RecoveryWork | null = null
    agent.designs = async (t) => {
      seen = RecoveryWork.parse(await x.ok(P.viewer, 'GET', `${at(p)}/${id}/work`))
      return writeDesigns(t)
    }
    await work(p, id)
    expect(agent.problems).toEqual([])
    const areas = await areasOf(p, id)
    const [family, designs] = [areas.find((a) => !a.page)!, areas.find((a) => a.page?.kind === 'features')!]
    const card = (areaId: string) => seen!.helpers.find((h) => h.areaId === areaId)!
    expect([card(family.id), card(designs.id)].map((h) => [h.kind, h.state, h.name, h.pages, h.wanted])).toEqual([['features', 'done', family.name, 2, null], ['designs', 'running', family.name, 0, 2]])
    const { pages } = RecoveryWorkPages.parse(await x.ok(P.viewer, 'GET', `${at(p)}/${id}/work/pages`))
    const idOf = (name: string) => pages.find((d) => d.name === name)!.id
    expect(pages.filter((d) => d.name.endsWith('-design')).map((d) => [d.name, d.of]).sort()).toEqual([['cancel-an-order-design', idOf('cancel-an-order')], ['count-the-stock-design', idOf('count-the-stock')]])
    expect(pages.filter((d) => d.name.endsWith('-part')).map((d) => d.of)).toEqual([null, null])
  })

  test('after the pages and before the overview, one answer for the features of an area; what is open stands first, and nothing without a person', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    // before any row of them is made, the run says how many are to come
    expect((await runOf(p, id)).pages!.waiting).toBeGreaterThanOrEqual(1)
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect(await runOf(p, id)).toMatchObject({ state: 'done' })

    const order = agent.turns.map((t) => (t.page?.kind === 'overview' ? 'overview' : t.kind))
    expect([order.lastIndexOf('area') < order.indexOf('designs'), order.lastIndexOf('merge') < order.indexOf('designs'), order.indexOf('overview') > order.lastIndexOf('designs'), order.at(-1)]).toEqual([true, true, true, 'overview'])
    expect(designTurns()).toHaveLength(1)
    // the answer of the area is told that another one writes them
    const area = agent.turns.find((t) => t.kind === 'area')!.req.prompt
    expect(area).toContain('- Propose no design for a feature, whatever the skill says: another answer of this run writes how each feature works inside')
    expect(area).toContain('write one feature document for each as step 7 says')

    const [turn] = designTurns()
    const { prompt } = turn!.req
    const [cancel, count] = askedDesigns(turn!)
    expect([cancel!.title, cancel!.name, cancel!.open.length, count!.title, count!.name, count!.open.length]).toEqual(['Cancel an order', 'cancel-an-order-design', 2, 'Count the stock', 'count-the-stock-design', 0])
    // what is open, then what the feature says, and the code is only named
    for (const [first, then] of [[HOW_LONG, 'A customer can cancel a paid order within 1 minute.'], [WHO_PAYS, 'A customer can cancel a paid order within 1 minute.'], ['### What is open stands first', '### What a design says'], ['### What a design says', '#### Feature 1'], ['#### Feature 2', '### What the project has']] as const)
      expect([first, prompt.includes(first), prompt.indexOf(first) < prompt.indexOf(then)]).toEqual([first, true, true])
    expect(cancel!.text).toContain('at REQ-ORD-001, it is not clear')
    expect(cancel!.text).toContain('the other place says: The page of the shop speaks of 15 minutes.')
    expect(cancel!.text).toContain('possible answers: 1 minute, as the code does / 15 minutes, as the shop says')
    expect(count!.text).toContain('Nothing is open about it.')
    // the neighbours: the pages of the parts, which are there by now
    expect(block(turn!, 'untrusted_design_pages')).toMatch(/- \[Orders\]\(\/\S+orders-part\.md\) \| a part/)
    // and the overview hears of them
    expect(prompt).not.toContain('one of the parts has no page')

    const markdown = (await proposed(p, 'cancel-an-order-design'))!
    expect(markdown.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3))).toEqual(['Not settled yet', ...HEADINGS])
    const [first, second] = markdown.split('\n\n').slice(1, 3)
    expect(first).toContain(`**${HOW_LONG}** (`)
    expect(first).toContain('REQ-ORD-001) This design says what the code does today: The code goes on without asking')
    // the agent named the point by its key in what it wrote, and the page does not
    expect(cancel!.open.filter((key) => markdown.includes(key))).toEqual([])
    expect(first).toMatch(/without asking about (REQ-ORD-001|"[^"]+")\./)
    expect(first).toContain('If it is decided the other way: Takes one more condition')
    expect(second).toContain(`**${WHO_PAYS}** (`)
    expect(markdown.trim().split('\n').at(-1)).toMatch(/^_This design was written for \[Cancel an order\]\(\S+\) as it was proposed on .+ UTC\._$/)
    // a feature without an open point begins with its parts
    expect((await proposed(p, 'count-the-stock-design'))!.trim().split('\n')[0]).toBe(`## ${HEADINGS[0]}`)

    // two proposals in the list of the run, and no document that nobody created
    expect((await proposals(p, id)).filter((d) => d.name.endsWith('-design')).map((d) => [d.kind, d.title, d.created])).toEqual([['system_design', 'Cancel an order design', false], ['system_design', 'Count the stock design', false]])
    expect([await documents(p, 'system_design'), await documents(p, 'feature')]).toEqual([[], []])
    const [row] = await designRows(p, id)
    expect(row).toMatchObject({ state: 'done', documents: 2, lastError: null })
    expect((await runOf(p, id)).pages).toEqual({ waiting: 0, running: 0, done: 4, failed: 0, left_out: 0 })
  })

  test('its tools, and what it is refused: each open point by its key, each section, and nothing else than these designs', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const seen: Record<string, Called> = {}
    let tools: string[] = []
    agent.designs = async (t) => {
      tools = await t.tools()
      const [cancel, count] = askedDesigns(t)
      seen['none'] = await proposeDesign(t, cancel!, { open: undefined })
      seen['one'] = await proposeDesign(t, cancel!, { open: openOf(cancel!).slice(1) })
      seen['unknown'] = await proposeDesign(t, cancel!, { open: [...openOf(cancel!), { flag: '00000000', today: 'x', otherwise: 'y' }] })
      seen['twice'] = await proposeDesign(t, cancel!, { open: [...openOf(cancel!), openOf(cancel!)[0]!] })
      seen['other'] = await proposeDesign(t, count!, { open: openOf(cancel!) })
      seen['itself'] = await proposeDesign(t, cancel!, { markdown: `## Not settled yet\n\n**How long?**\n\n${designText(t, 'x')}` })
      seen['section'] = await proposeDesign(t, cancel!, { markdown: designText(t, 'x', { without: HEADINGS[1]! }) })
      seen['component'] = await proposeDesign(t, cancel!, { markdown: `${designText(t, 'x')}\n\`\`\`component\nname: Mine\n\`\`\`\n` })
      seen['parts'] = await proposeDesign(t, cancel!, { goesOn: true })
      seen['secret'] = await proposeDesign(t, cancel!, { open: openOf(cancel!).map((o) => ({ ...o, today: 'Its database is `postgres://shop:hunter2-Kx9@db:5432/orders`.' })) })
      seen['feature'] = await t.callWithRules('propose_document', { type: 'feature', title: 'Sneaked in', summary: 'x', markdown: COUNT })
      seen['elsewhere'] = await proposeDesign(t, { ...cancel!, name: 'orders-part' }, { title: 'Orders' })
      const kept = ((await x.w.t.admin`select count(*)::int as n from spec_agent_chat_messages m where m.id = ${t.req.messageId} and coalesce(jsonb_array_length(m.proposals), 0) > 0`) as Array<{ n: number }>)[0]!.n
      expect(kept).toBe(0)
      seen['whole'] = await proposeDesign(t, cancel!)
      seen['again'] = await proposeDesign(t, cancel!)
      seen['last'] = await proposeDesign(t, count!, { open: [] })
      return 'Done.'
    }
    const id = await started(p)
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect([tools.includes('propose_document'), tools.filter((t) => /^(create|update|delete|approve|propose_spec|propose_structure|propose_diagram|propose_component)/.test(t))]).toEqual([true, []])
    const refused = (key: string, ...words: string[]) => expect({ key, isError: seen[key]!.isError, missing: words.filter((word) => !seen[key]!.text.includes(word)) }).toEqual({ key, isError: true, missing: [] })
    refused('none', '2 open points are not named', HOW_LONG, WHO_PAYS, 'Nothing was proposed')
    refused('one', 'one open point is not named', HOW_LONG)
    refused('unknown', 'there is no open point `00000000`')
    refused('twice', 'is there twice')
    refused('other', 'there is no open point')
    refused('itself', 'leave out the section "Not settled yet"')
    refused('section', `these sections are missing: "${HEADINGS[1]!}"`)
    refused('component', 'leave out the `component` blocks')
    refused('parts', 'Propose the whole of it in one call')
    refused('feature', 'this answer writes the designs of features, and nothing else')
    refused('elsewhere', 'this answer writes the designs of these features and nothing else', '`cancel-an-order-design`')
    expect(seen['secret']).toMatchObject({ isError: true, code: 'secret_found' })
    expect(seen['secret']!.text).not.toContain('hunter2')
    expect([seen['whole']!.isError, seen['again']!.isError, seen['last']!.isError]).toEqual([false, false, false])
    expect(seen['whole']!.text).toContain('Still without a design: `count-the-stock-design`')
    expect(seen['last']!.text).toContain('Every feature of this answer has its design now.')
    expect((await proposals(p, id)).filter((d) => d.name.endsWith('-design'))).toHaveLength(2)
  })

  test('two in one answer and the rest in the next: the run asks for what is left, and only for that', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    agent.designs = async (t, before) => {
      const asked = askedDesigns(t)
      if (before === 0) works(await proposeDesign(t, asked[0]!))
      else await writeDesigns(t)
      return 'As far as I came.'
    }
    const id = await started(p)
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect(designTurns().map((t) => askedDesigns(t).map((f) => f.title))).toEqual([['Cancel an order', 'Count the stock'], ['Count the stock']])
    expect(designTurns()[1]!.req.prompt).toContain('Go on with the designs of these features')
    expect((await designRows(p, id))[0]).toMatchObject({ state: 'done', documents: 2, lastError: null })
  })

  test('the service dies after the last design was written and before the answer ended: nothing is left, and nobody is asked again', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    agent.designs = async (t) => {
      await writeDesigns(t)
      return null
    }
    const id = await started(p)
    await work(p, id, { until: async () => (await proposed(p, 'count-the-stock-design')) !== null })
    // nobody renews the lease of a service that is gone
    await x.w.t.admin`update recovery_jobs set lease_until = ${new Date(x.w.clock.now - 1)} where state = 'running'`
    await workRun(workEnv(), x.A, id)
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect(designTurns()).toHaveLength(1)
    expect((await designRows(p, id))[0]).toMatchObject({ state: 'done', documents: 2, lastError: null })
    expect((await runOf(p, id)).state).toBe('done')
  })

  test('an answer that writes none: it is asked again, the row fails, the run ends, and the overview is written', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    agent.designs = () => 'I could not do it.'
    const id = await started(p)
    await work(p, id)
    const [row] = await designRows(p, id)
    expect(row).toMatchObject({ state: 'failed', lastError: 'no_documents', documents: 0 })
    expect((await runOf(p, id)).state).toBe('done')
    expect(agent.turns.at(-1)!.page?.kind).toBe('overview')
    expect((await proposals(p, id)).filter((d) => d.name.endsWith('-design'))).toEqual([])
  })

  test('stopped while they are written: what was proposed stays, and no other answer begins', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    agent.designs = async (t) => {
      works(await proposeDesign(t, askedDesigns(t)[0]!))
      return null
    }
    const id = await started(p)
    await work(p, id, { until: async () => (await proposed(p, 'cancel-an-order-design')) !== null })
    await x.ok(P.editor, 'POST', `${at(p)}/${id}/stop`)
    await work(p, id, { until: async () => (await jobsOf(id)).every((j) => j.state !== 'running') })
    await workRun(workEnv(), x.A, id)
    expect(designTurns()).toHaveLength(1)
    expect((await proposals(p, id)).filter((d) => d.name.endsWith('-design')).map((d) => d.title)).toEqual(['Cancel an order design'])
    expect((await runOf(p, id)).state).toBe('stopped')
  })
})

describe('what people did meanwhile', () => {
  test('created and decided while the pages were written: the design knows the answer, calls nothing settled open, and says which text it rests on', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    let feature = ''
    const refused: Called[] = []
    agent.pages = once(async () => {
      feature = await create(p, id, 'cancel-an-order')
      const flag = await flagAt(feature, HOW_LONG)
      await x.ok(P.editor, 'POST', `/documents/${feature}/comment-threads/${flag.id}/decide`, { madeAt: flag.flag!.question!.madeAt, n: 1, accept: true, reason: 'The shop team agreed.' })
    })
    agent.designs = async (t) => {
      const [cancel] = askedDesigns(t)
      const key = /^- `([0-9a-f]{8})`/m.exec(block(t, 'untrusted_open_flags')!)![1]!
      expect(cancel!.open).toEqual([key])
      refused.push(await proposeDesign(t, cancel!, { open: [] }))
      return writeDesigns(t)
    }
    await work(p, id)
    expect(agent.problems).toEqual([])
    const [turn] = designTurns()
    expect(block(turn!, 'untrusted_open_flags')).not.toContain(HOW_LONG)
    expect(block(turn!, 'untrusted_decided_flags')).toContain(HOW_LONG)
    expect(block(turn!, 'untrusted_decided_flags')).toContain('15 minutes, as the shop says')
    // the text as it stands now, not as it was proposed
    expect(block(turn!, 'untrusted_feature')).toContain('within 15 minutes')
    expect(refused[0]).toMatchObject({ isError: true, text: expect.stringContaining(WHO_PAYS) })
    const markdown = (await proposed(p, 'cancel-an-order-design'))!
    expect(markdown).not.toContain(HOW_LONG)
    expect(markdown).toContain(WHO_PAYS)
    expect(markdown.trim().split('\n').at(-1)).toMatch(/^_This design was written for \[Cancel an order\]\(\S+\) as it stood on .+ UTC\._$/)
    // Create makes it the design of its feature, although that was there first
    const design = await create(p, id, 'cancel-an-order-design')
    expect((await documents(p, 'system_design')).find((d) => d.id === design)!.feature).toBe(feature)
  })

  test('decided while its design is written: the call is refused with the answer, so that nothing settled is called open', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    let late: Called | null = null
    agent.pages = once(() => create(p, id, 'cancel-an-order'))
    agent.designs = async (t) => {
      const [cancel, count] = askedDesigns(t)
      const [feature] = await documents(p, 'feature')
      const flag = await flagAt(feature!.id, WHO_PAYS)
      await x.ok(P.owner, 'POST', `/comment-threads/${flag.id}/comments`, { body: 'The shop pays.' })
      await x.ok(P.owner, 'POST', `/comment-threads/${flag.id}/resolve`, {})
      late = await proposeDesign(t, cancel!)
      works(await proposeDesign(t, cancel!, { open: openOf(cancel!).filter((o) => !late!.text.includes(`\`${o.flag}\``)) }))
      works(await proposeDesign(t, count!, { open: [] }))
      return 'Done.'
    }
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect(late).toMatchObject({ isError: true, text: expect.stringMatching(/was decided on \d{4}-\d\d-\d\d: The shop pays\./) })
    const markdown = (await proposed(p, 'cancel-an-order-design'))!
    expect([markdown.includes(HOW_LONG), markdown.includes(WHO_PAYS)]).toEqual([true, false])
  })

  test('a feature that somebody deleted needs no design', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    agent.pages = once(async () => {
      await x.ok(P.owner, 'DELETE', `/documents/${await create(p, id, 'count-the-stock')}`)
    })
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect(askedDesigns(designTurns()[0]!).map((f) => f.title)).toEqual(['Cancel an order'])
    expect((await designRows(p, id))[0]).toMatchObject({ state: 'done' })
  })

  test('a design that people wrote gets suggestions and no second document, and no other document is touched', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    const seen: Record<string, Called> = {}
    let design = ''
    let key = ''
    const own = 'Two parts work on it, and a person said so.'
    agent.pages = once(async () => {
      await create(p, id, 'cancel-an-order')
      design = (await x.document(p, { kind: 'system_design', scope: 'module', name: 'cancel-an-order-design', title: 'How we cancel' })).id
      await x.write(design, `---\ninclusion: manual\nkind: system-design\nscope: module\n---\n\n# How we cancel\n\n## Parts it uses\n\n${own}\n`)
    })
    agent.designs = async (t) => {
      const [cancel] = askedDesigns(t)
      expect([cancel!.document, cancel!.name]).toEqual([design, null])
      expect(cancel!.text).toContain('Each has to stand at the beginning of the design.')
      seen['propose'] = await proposeDesign(t, { ...cancel!, name: 'cancel-an-order-design' })
      const [feature] = await documents(p, 'feature')
      seen['feature'] = await t.callWithRules('suggest_spec_change', { document: feature!.id, kind: 'insert', quote: { exact: 'within 1 minute.' }, text: ' Always.', note: 'x' })
      expect(sentenceOf(cancel!)).toBe(own)
      key = cancel!.open[0]!
      works(await t.callWithRules('suggest_spec_change', { document: design, kind: 'insert', quote: { exact: 'Two parts work on it' }, text: ` (open \`${key}\`)`, note: 'x' }))
      return writeDesigns(t)
    }
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect(seen['propose']).toMatchObject({ isError: true, text: expect.stringContaining('The project has the design "How we cancel"') })
    expect(seen['feature']).toMatchObject({ isError: true, code: 'forbidden', text: expect.stringContaining('changes no other document') })
    const said = (await pending(design)).map(saidIn)
    expect(said).toHaveLength(2)
    expect(said.join('\n')).toContain('The code also does Cancel an order.')
    expect(said.join('\n')).toMatch(/\(open (REQ-ORD-001|"[^"]+")\)/)
    expect(said.join('\n')).not.toContain(key)
    expect(await textOf(design)).toContain(own)
    expect(await textOf(design)).not.toContain('The code also does')
    expect((await proposals(p, id)).filter((d) => d.name.endsWith('-design')).map((d) => d.title)).toEqual(['Count the stock design'])
  })
})

describe('a flag that is decided later', () => {
  /** Both pages are there, as people make them. */
  async function made() {
    const { p, id } = await written()
    const feature = await create(p, id, 'cancel-an-order')
    const design = await create(p, id, 'cancel-an-order-design')
    expect(await settle()).toBe(0)
    expect(await pending(design)).toEqual([])
    const decide = async (question: string, n: number) => {
      const flag = await flagAt(feature, question)
      return x.ok(P.editor, 'POST', `/documents/${feature}/comment-threads/${flag.id}/decide`, { madeAt: flag.flag!.question!.madeAt, n, accept: true, reason: 'The shop team agreed.' })
    }
    const close = async (question: string, answer?: string) => {
      const { id: thread } = await flagAt(feature, question)
      if (answer) await x.ok(P.owner, 'POST', `/comment-threads/${thread}/comments`, { body: answer })
      await x.ok(P.owner, 'POST', `/comment-threads/${thread}/resolve`, {})
    }
    const reopen = async (question: string) => {
      x.w.clock.now += 1000
      await x.ok(P.owner, 'POST', `/comment-threads/${(await flagAt(feature, question)).id}/reopen`, {})
    }
    return { p, id, feature, design, decide, close, reopen }
  }

  test('the design gets a suggestion at that place, with what was decided and what has to change; the last one renames the section', async () => {
    const { feature, design, decide, close } = await made()
    const before = await textOf(design)
    await decide(HOW_LONG, 1)
    expect(await settle()).toBe(1)
    const [one, ...none] = await pending(design)
    expect(none).toEqual([])
    expect(saidIn(one!)).toMatch(/Decided on .+: 15 minutes, as the shop says/)
    // the question at its beginning and the sentence at its end stay as they are: only what stands between them is new
    expect([HOW_LONG, 'Takes one more condition'].map((words) => saidIn(one!).includes(words))).toEqual([false, false])
    expect(await textOf(design)).toBe(before)
    // once more, late, or by two workers: nothing is there twice
    expect([await settleInDesign(w.chat, x.A, feature), ...(await Promise.all([settleInDesign(w.chat, x.A, feature), settleInDesign(w.chat, x.A, feature)]))]).toEqual([0, 0, 0])
    expect(await pending(design)).toHaveLength(1)
    // of another organisation there is nothing to settle
    expect(await settleInDesign(w.chat, x.c.orgB.id, feature)).toBe(0)

    await x.ok(P.editor, 'POST', `/suggestions/${one!.id}/accept`, {})
    await Bun.sleep(300)
    expect((await textOf(design)).split('\n').find((l) => l.startsWith(`**${HOW_LONG}**`))).toMatch(/^\S.+\*\* Decided on .+: 15 minutes, as the shop says\. When this design was written, the code did this: The code goes on without asking .+ Where that is not what was decided, this has to change: Takes one more condition .+$/)
    await close(WHO_PAYS, 'The shop pays.')
    expect(await settle()).toBe(2)
    for (const s of await pending(design)) await x.ok(P.editor, 'POST', `/suggestions/${s.id}/accept`, {})
    await Bun.sleep(300)
    const after = await textOf(design)
    expect(after).toContain('## Settled since this was written')
    expect(after).not.toContain('## Not settled yet')
    expect(after).toMatch(/Decided on .+: The shop pays\./)
    expect(await settleInDesign(w.chat, x.A, feature)).toBe(0)
    expect(await pending(design)).toEqual([])
  })

  test('opened again before anybody accepted: the suggestion goes; decided in another way: another one takes its place; refused: it does not come back', async () => {
    const { feature, design, close, reopen } = await made()
    await close(WHO_PAYS, 'The shop pays.')
    expect(await settle()).toBe(1)
    await reopen(WHO_PAYS)
    expect(await settle()).toBe(0)
    expect(await pending(design)).toEqual([])
    x.w.clock.now += 1000
    await close(WHO_PAYS, 'The customer pays.')
    expect(await settle()).toBe(1)
    const [one, ...none] = await pending(design)
    expect(none).toEqual([])
    expect(saidIn(one!)).toContain('The customer pays.')
    expect(saidIn(one!)).not.toContain('The shop pays.')
    await x.ok(P.editor, 'POST', `/suggestions/${one!.id}/reject`, {})
    expect(await settleInDesign(w.chat, x.A, feature)).toBe(0)
    expect(await pending(design)).toEqual([])
  })

  test('decided before anybody created the design: it is suggested once the design is there', async () => {
    const { p, id } = await written()
    const feature = await create(p, id, 'cancel-an-order')
    const flag = await flagAt(feature, WHO_PAYS)
    await x.ok(P.owner, 'POST', `/comment-threads/${flag.id}/resolve`, {})
    expect(await settle()).toBe(0)
    const design = await create(p, id, 'cancel-an-order-design')
    expect(await settle()).toBe(1)
    expect((await pending(design)).map(saidIn)).toEqual([expect.stringMatching(/Closed on .+, without an answer in words/)])
  })

  test('the design was created before its feature: it is the design of that feature once this is there', async () => {
    const { p, id } = await written()
    const design = await create(p, id, 'cancel-an-order-design')
    expect((await documents(p, 'system_design')).find((d) => d.id === design)!.feature).toBeNull()
    const feature = await create(p, id, 'cancel-an-order')
    expect((await documents(p, 'system_design')).find((d) => d.id === design)!.feature).toBe(feature)
  })
})

describe('without specs.full_depth', () => {
  test('an area writes the designs with its features, as before, and no row for them is made', async () => {
    await x.fullDepth(false)
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    agent.answers = async (t) => {
      if (t.kind !== 'area') return usual(t)
      works(await t.callWithRules('propose_document', { type: 'feature', title: 'Cancel an order', summary: 'From the code', markdown: CANCEL, evidence: [lineOf('REQ-ORD-001', 'orders')], states: [{ rule: 'REQ-ORD-002', state: 'concluded', reason: 'The parcel is asked back.' }] }))
      works(await t.callWithRules('propose_document', { type: 'system_design', scope: 'module', title: 'Cancel an order design', name: 'cancel-an-order-design', summary: 'From the code', markdown: '## How it works\n\nOne part does it.\n' }))
      return 'Done.'
    }
    await work(p, id)
    expect(agent.problems).toEqual([])
    expect((await runOf(p, id)).state).toBe('done')
    expect(agent.turns.find((t) => t.kind === 'area')!.req.prompt).toContain('write one feature document and one design document for each as step 7 says')
    expect([designTurns(), (await areasOf(p, id)).filter((a) => a.page), (await runOf(p, id)).pages]).toEqual([[], [], undefined])
    // and a decision queues nothing
    const feature = await create(p, id, 'cancel-an-order')
    await create(p, id, 'cancel-an-order-design')
    expect([(await documents(p, 'system_design'))[0]!.feature, await settle()]).toEqual([feature, 0])
  })

  test('switched off while the designs are to come: the run ends without them', async () => {
    const p = await x.project()
    await x.connect(p, 'duo')
    const id = await started(p)
    await work(p, id, { until: async () => agent.turns.some((t) => t.kind === 'page') })
    await x.fullDepth(false)
    await work(p, id)
    expect((await runOf(p, id)).state).toBe('done')
    expect(designTurns()).toEqual([])
    expect((await jobsOf(id)).every((j) => j.state !== 'running')).toBe(true)
  })
})
