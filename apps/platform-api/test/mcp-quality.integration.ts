/**
 * SCP-5 on PostgreSQL: `list_quality_questions` and `suggest_quality_targets` through the Specs MCP server (HTTP, the MCP
 * client), with suggestions on SPC-04's co-editing service.
 *
 * Covered: the questions of a web shop with their usual values and sources, in German for a German document, without the
 * entry the organisation hid and with its own; the person's answers as one suggestion, the document unchanged until a
 * person accepts it, then criteria with ids that the server's checks list as without proof; more targets for a section
 * that is there; answers that are missing, out of range or vague, and a question nobody has (nothing is written in parts);
 * the constraints document, and a document that holds no targets; the writing rules; a Viewer, a Commenter, another
 * project, another organisation, a client without a turn; and the kill switch. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createProjectDoc } from '../src/specs/project-docs.ts'
import { createQualityEntry, putQualityEntry } from '../src/specs/quality.ts'
import { createProject, createSpec, putMember } from '../src/specs/store.ts'
import { decideSuggestion, suggestionsEnv } from '../src/specs/suggestions.ts'
import { insertVersion } from '../src/testing/ai-sets/store.ts'
import { BASE, orgsWorld, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const run = Date.now().toString(36)
/** A word of every answer and reason this file sends: never in a log line. */
const MARKER = `qualityword${run}`
const SHOP = `# Requirements Document: Shop

## Requirements

### Requirement 1: Search

**User Story:** As a customer, I want to search, so that I find a product

#### Acceptance Criteria

1. WHEN a customer searches THE shop SHALL list the products
`
const LADEN = `# Anforderungsdokument: Laden

## Anforderungen

### Anforderung 1: Suchen

**User Story:** Als Kunde möchte ich suchen, damit ich ein Produkt finde

#### Akzeptanzkriterien

1. WENN ein Kunde sucht, MUSS der Shop die Produkte zeigen
`

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let f: SpecsFixture
let collab: CollabService
let app: WorldApp
const flagRows = staticFlagSource()
let flags: FlagService
let A = ''
let ownEntry = ''
const tokens: string[] = []
/** The requirements of another project of A that the editor edits, and of organisation B. */
const elsewhere = { other: '', inB: '' }

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  f = await createSpecsFixture(w.t.db)
  A = f.orgA.id
  await ensureInternalAgentClient(w.t.db)
  await f.inA(async (tx) => {
    await putQualityEntry(tx, f.ctx, f.people.owner, 'page-load', { revision: 0, hidden: true, entry: null })
    ownEntry = (
      await createQualityEntry(tx, f.ctx, f.people.owner, {
        topic: 'cost', name: { en: 'Paper' }, systems: ['web_shop'], question: 'How many pages may one order need?',
        sentence: { en: 'WHEN a person prints an order THE {system} SHALL use at most {pages} pages' },
        blanks: [{ id: 'pages', label: 'Pages', kind: 'number', min: 1, max: 50, example: '2' }], usual: [], proof: 'Print the largest order.',
      }, false)
    ).entryId
    const p = await createProject(tx, f.ctx, f.people.owner, { name: 'Other project', key: 'QTB', description: 'SCP-5', visibility: 'private' })
    await putMember(tx, f.ctx, f.people.owner, p.id, f.people.editor.userId, 'editor')
    elsewhere.other = (await createSpec(tx, f.ctx, f.people.owner, p.id, { name: 'Other', type: 'feature', markdown: { requirements: SHOP } })).documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.owner.userId)
  await f.inB(async (tx) => {
    const p = await createProject(tx, f.ctx, f.people.outsider, { name: 'Globex project', key: 'QTG', description: 'SCP-5', visibility: 'private' })
    elsewhere.inB = (await createSpec(tx, f.ctx, f.people.outsider, p.id, { name: 'Globex', type: 'feature', markdown: { requirements: SHOP } })).documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.outsider.userId)
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  await collab?.close()
  await flags?.stop()
  await w?.close()
  expect(logs.includes(MARKER)).toBe(false)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
})

const setText = (documentId: string, markdown: string) =>
  applyServerChange(A, documentId, { kind: 'api', actorUserId: f.people.owner.userId, ref: 'scp-5-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'scp-5-test'))
const textNow = async (documentId: string): Promise<string> => (await readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
const accept = (id: string) => decideSuggestion(suggestionsEnv(app.deps), { userId: f.people.owner.userId, source: 'person' }, A, id, 'accept')

async function aRequirements(markdown = SHOP): Promise<string> {
  const id = await f.inA(async (tx) => {
    const made = await createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: `Shop ${Bun.randomUUIDv7().slice(-6)}`, type: 'feature' })
    return made.documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.owner.userId)
  await setText(id, markdown)
  return id
}

/** A chat of `who` with an answer streaming; `rules: false` leaves the project's writing rules unread (SSK-2.2). */
async function withTurn<T>(who: { userId: string }, fn: (c: Client) => Promise<T>, opts: { scopes?: string[]; turn?: boolean; rules?: boolean } = {}): Promise<T> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${f.project.id}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  if (opts.rules !== false) {
    await w.t.admin`
      update spec_agent_chat_messages set skill_reads = (
        select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${f.project.id} and d.kind = 'skill' and d.deleted_at is null)
      where id = ${messageId}`
  }
  const issued = await issueInternalAgentToken(w.t.db, {
    userId: who.userId, orgId: A, projectId: f.project.id, scopes: opts.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now),
    ...(opts.turn === false ? {} : { turn: { chatId, messageId } }),
  })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

const call = async (c: Client, name: string, args: Record<string, unknown>) => (await c.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const messageOf = (r: ToolResult): string => (r.isError ? r.structuredContent.message : '')
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')
const suggestionsOf = async (documentId: string) => Number(((await w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${documentId}`) as Array<{ n: number }>)[0]!.n)

const FAST = { question: 'answer-time', answers: { people: '500', action: 'search', share: '95', requests: 'searches', time: '800' } }
const args = (document: string, over: Record<string, unknown> = {}) => ({
  document,
  system: 'web_shop',
  called: 'shop',
  targets: [{ ...FAST, measuredBy: `load test ${MARKER}` }, { question: 'answer-time', answers: { ...FAST.answers, action: 'pay', requests: 'payments', time: '10000' } }],
  notRelevant: [{ question: 'languages', reason: `Everyone reads English, ${MARKER}.` }],
  note: 'Your answers about speed',
  ...over,
})

describe('list_quality_questions', () => {
  test("a Viewer's agent reads a web shop's questions: usual values only with their source, the hidden one left out, the organisation's own in", async () => {
    await withTurn(f.people.viewer, async (c) => {
      const res = await call(c, 'list_quality_questions', { project: f.project.key, system: 'web_shop' })
      expect(codeOf(res)).toBeNull()
      const out = res.structuredContent
      expect(out).toMatchObject({ system: 'web_shop', language: 'en', omitted: 0, project: { key: f.project.key } })
      expect(out.document).toBeUndefined()
      const ids = out.questions.map((q: { id: string }) => q.id)
      expect(ids).toContain('answer-time')
      expect(ids).toContain(ownEntry)
      expect(ids).not.toContain('page-load')
      // a machine's question is not a shop's
      expect(ids).not.toContain('safe-stop')
      for (const q of out.questions) for (const u of q.usual) expect([q.id, u.source.length > 0, u.url.startsWith('https://')]).toEqual([q.id, true, true])
      const own = out.questions.find((q: { id: string }) => q.id === ownEntry)
      expect(own).toMatchObject({ name: 'Paper', usual: [], inDocument: null, sentence: 'WHEN a person prints an order THE {system} SHALL use at most {pages} pages' })
      expect(textOf(res)).toContain('No usual value.')
      expect(textOf(res)).toContain(`${out.questions.length} quality questions (kind of system: Web shop, language: en):`)
      const machine = await call(c, 'list_quality_questions', { project: f.project.key, system: 'machine_control' })
      expect(machine.structuredContent.questions.map((q: { id: string }) => q.id)).toContain('safe-stop')
    }, { scopes: ['specs:read'] })
  })

  test('for a German document the sentences are German, and what it says already is marked; a question without German is left out', async () => {
    const doc = await aRequirements(`${LADEN}\n### Anforderung 2: Qualitätsziele\n\n**Art des Systems:** Webshop\n\n#### Akzeptanzkriterien\n\n1. WENN 500 Personen gleichzeitig suchen, MUSS der Shop 95 von 100 Suchen innerhalb von 800 ms beantworten\n\n   _Qualitätsziel: Antwortzeit_\n\n#### Nicht relevant\n\n- **Sprachen:** Alle lesen Deutsch.\n`)
    await withTurn(f.people.viewer, async (c) => {
      const res = await call(c, 'list_quality_questions', { project: f.project.key, system: 'web_shop', document: doc })
      const out = res.structuredContent
      expect([out.language, out.omitted]).toEqual(['de', 1])
      const by = (id: string) => out.questions.find((q: { id: string }) => q.id === id)
      expect(by('answer-time')).toMatchObject({ name: 'Antwortzeit', inDocument: 'target' })
      expect(by('answer-time').sentence).toStartWith('WENN {people}')
      expect(by('languages').inDocument).toBe('not_relevant')
      expect(by('availability').inDocument).toBeNull()
      expect(by(ownEntry)).toBeUndefined()
      expect(out.document).toMatchObject({ id: doc, system: 'Webshop', targets: [{ id: '2.1', name: 'Antwortzeit', measuredBy: null }], notRelevant: [{ name: 'Sprachen', reason: 'Alle lesen Deutsch.' }] })
    })
  })

  test('with the questions for the answers of an AI come the test sets of the project and their last run, not while the feature is off', async () => {
    const ask = async (fields = {}) => withTurn(f.people.viewer, (c) => call(c, 'list_quality_questions', { project: f.project.key, system: 'internal_tool', ...fields }), { scopes: ['specs:read'] })
    const none = await ask()
    expect(none.structuredContent.aiTestSets).toEqual([])
    expect(textOf(none)).toContain('The project has no test set for the answers of an AI yet, or none that the person may open.')
    const setId = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`insert into ai_test_sets (id, org_id, project_id, name, version, created_at, updated_at) values (${setId}, ${A}, ${f.project.id}, 'Supplier replies', 1, ${at}, ${at})`
    await f.inA((tx) => insertVersion(tx, { setId, version: 1, cases: [{ group: 'refused', input: MARKER, expected: 'refused', rules: '' }], hidden: 0, changes: null, userId: f.people.owner.userId, at }), f.people.owner.userId)
    const imported = await ask()
    expect(imported.structuredContent.aiTestSets).toEqual([{ name: 'Supplier replies', cases: 1, latest: null }])
    expect(textOf(imported)).toContain('- test set Supplier replies: 1 cases, no run yet')
    await w.t.admin`
      insert into ai_test_results (id, org_id, set_id, version, model, ran_on, cases, correct, dangerous, groups, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${setId}, 1, 'sorter 1.1', '2026-12-23', 60, 55, null, '[{"group":"refused","cases":60,"right":55,"dangerous":null,"handedOver":null}]'::jsonb, ${at})`
    const ran = await ask()
    expect(ran.structuredContent.aiTestSets).toEqual([{ name: 'Supplier replies', cases: 1, latest: { model: 'sorter 1.1', ranOn: '2026-12-23', cases: 60, right: 55, dangerous: null, handedOver: null } }])
    expect(textOf(ran)).toContain('last run 2026-12-23 with sorter 1.1: 55 of 60 right, not said how many dangerous, not said how many handed over')
    // the cases themselves stay on their page
    expect(JSON.stringify(ran)).not.toContain(MARKER)
    flagRows.rows.set('specs.ai_features', { enabled: false })
    await flags.refresh()
    try {
      expect((await ask()).structuredContent.aiTestSets).toBeUndefined()
    } finally {
      flagRows.rows.delete('specs.ai_features')
      await flags.refresh()
    }
  })

  test('a project or document the person cannot open is not found; a document that holds no targets is refused', async () => {
    const tasks = f.documents.find((d) => d.kind === 'tasks' || d.kind === 'design')!.id
    await withTurn(f.people.viewer, async (c) => {
      const ask = async (over: Record<string, unknown>) => codeOf(await call(c, 'list_quality_questions', { project: f.project.key, system: 'api', ...over }))
      expect(await ask({ project: 'NOPE' })).toBe('not_found')
      expect(await ask({ document: elsewhere.other })).toBe('not_found')
      expect(await ask({ document: elsewhere.inB })).toBe('not_found')
      expect(await ask({ document: tasks })).toBe('invalid_input')
    })
  })
})

describe('suggest_quality_targets', () => {
  test("the person's answers wait as one suggestion, and become criteria with ids once a person accepts them", async () => {
    const doc = await aRequirements()
    const requestId = `quality-${run}-1`
    const first = await withTurn(f.people.editor, async (c) => {
      const res = await call(c, 'suggest_quality_targets', args(doc, { requestId }))
      expect(codeOf(res)).toBeNull()
      // the same request again writes nothing twice
      expect((await call(c, 'suggest_quality_targets', args(doc, { requestId }))).structuredContent).toEqual(res.structuredContent)
      return res.structuredContent
    })
    expect(first.criteria).toEqual([
      { id: '2.1', text: 'WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms', measuredBy: `load test ${MARKER}` },
      { id: '2.2', text: 'WHEN 500 people pay at the same time THEN THE shop SHALL answer 95 of 100 payments within 10,000 ms', measuredBy: null },
    ])
    expect(first.suggestions).toEqual([{ id: expect.any(String), status: 'pending', url: expect.stringMatching(/\/requirements\?suggestion=/) }])
    expect(await suggestionsOf(doc)).toBe(1)
    expect(await textNow(doc)).toBe(SHOP)

    // while it waits, a second one would take the same numbers
    await withTurn(f.people.editor, async (c) => {
      const again = await call(c, 'suggest_quality_targets', args(doc))
      expect([codeOf(again), messageOf(again)]).toEqual(['needs_person', expect.stringContaining('waits for a decision')])
    })
    expect(await suggestionsOf(doc)).toBe(1)

    await accept(first.suggestions[0].id)
    const says = qualityTargetsOf(await textNow(doc))
    expect(says).toMatchObject({ system: 'Web shop', notRelevant: [{ name: 'Languages', reason: `Everyone reads English, ${MARKER}.` }] })
    expect(says.targets.map((t) => [t.criterionId, t.name, t.measuredBy])).toEqual([['2.1', 'Answer time', `load test ${MARKER}`], ['2.2', 'Answer time', null]])

    // more answers for the section that is there: the targets and the reason are a suggestion each, with the next number
    const more = await withTurn(f.people.editor, async (c) =>
      (await call(c, 'suggest_quality_targets', args(doc, { targets: [{ question: ownEntry, answers: { pages: '3' } }], notRelevant: [{ question: 'running-cost', reason: `No budget yet, ${MARKER}.` }] }))).structuredContent,
    )
    expect(more.criteria).toEqual([{ id: '2.3', text: 'WHEN a person prints an order THE shop SHALL use at most 3 pages', measuredBy: null }])
    expect(more.suggestions).toHaveLength(2)
    for (const s of more.suggestions) await accept(s.id)
    const after = qualityTargetsOf(await textNow(doc))
    expect(after.targets.map((t) => [t.criterionId, t.name])).toEqual([['2.1', 'Answer time'], ['2.2', 'Answer time'], ['2.3', 'Paper']])
    expect(after.notRelevant.map((n) => n.name)).toEqual(['Languages', 'Cost of running it'])
  })

  test('a target that the document has already is not suggested a second time, and the sentences call the system what the document calls it', async () => {
    const doc = await aRequirements(SHOP.replaceAll('THE shop', 'THE assistant'))
    const target = { ...FAST, measuredBy: `load test ${MARKER}` }
    const given = (targets: unknown[]) => args(doc, { called: undefined, targets, notRelevant: [] })
    await withTurn(f.people.editor, async (c) => {
      const made = (await call(c, 'suggest_quality_targets', given([target]))).structuredContent
      expect(made.criteria).toEqual([{ id: '2.1', text: 'WHEN 500 people search at the same time THEN THE assistant SHALL answer 95 of 100 searches within 800 ms', measuredBy: `load test ${MARKER}` }])
      for (const s of made.suggestions) await accept(s.id)

      const again = await call(c, 'suggest_quality_targets', given([{ ...FAST, measuredBy: 'another test' }, { ...FAST, answers: { ...FAST.answers, time: '900' } }]))
      expect([codeOf(again), messageOf(again)]).toEqual(['invalid_input', expect.stringContaining('The document has this target already, so leave it out: answer-time: 2.1.')])
      // with other numbers it is another target
      const other = await call(c, 'suggest_quality_targets', given([{ ...FAST, answers: { ...FAST.answers, time: '900' } }]))
      expect(other.structuredContent.criteria).toMatchObject([{ id: '2.2' }])
    })
    expect(await suggestionsOf(doc)).toBe(2)
  })

  test('a German document gets German sentences, headings and names', async () => {
    const doc = await aRequirements(LADEN)
    const out = await withTurn(f.people.editor, async (c) =>
      (await call(c, 'suggest_quality_targets', args(doc, { called: undefined, targets: [{ question: 'answer-time', answers: { people: '500', action: 'suchen', share: '95', requests: 'Suchen', time: '1.200' } }] }))).structuredContent,
    )
    expect(out.criteria[0].text).toBe('WENN 500 Personen gleichzeitig suchen, MUSS der Shop 95 von 100 Suchen innerhalb von 1200 ms beantworten')
    await accept(out.suggestions[0].id)
    const text = await textNow(doc)
    expect(text).toContain('### Anforderung 2: Qualitätsziele')
    expect(text).toContain('**Art des Systems:** Webshop')
    expect(text).toContain('_Qualitätsziel: Antwortzeit_')
  })

  test('anything wrong refuses the whole call and says which question and blank; nothing is written', async () => {
    const doc = await aRequirements()
    await withTurn(f.people.editor, async (c) => {
      const refused = async (over: Record<string, unknown>) => {
        const res = await call(c, 'suggest_quality_targets', args(doc, over))
        expect(codeOf(res)).toBe('invalid_input')
        return messageOf(res)
      }
      const { time: _time, ...without } = FAST.answers
      expect(await refused({ targets: [FAST, { question: 'answer-time', answers: { ...without, share: '120' } }] })).toBe('Nothing was suggested. answer-time, share: is above the largest value; answer-time, time: has no answer: ask the person.')
      expect(await refused({ targets: [{ question: 'answer-time', answers: { ...FAST.answers, requests: 'fast searches' } }] })).toContain('answer-time: has a vague word (fast)')
      expect(await refused({ targets: [{ question: 'page-load', answers: {} }] })).toContain('page-load: is not a question of this organisation')
      expect(await refused({ notRelevant: [{ question: 'answer-time', reason: 'No.' }] })).toContain('answer-time: is answered and called not relevant')
      expect(await refused({ targets: [], notRelevant: [] })).toContain('needs at least one target')
    })
    expect(await suggestionsOf(doc)).toBe(0)
    expect(await textNow(doc)).toBe(SHOP)
  })

  test('the constraints document takes targets too; another product document and a design do not', async () => {
    const [constraints, vision] = await f.inA(async (tx) => {
      const existing = await tx.named('test.constraints')<{ id: string }>`select id from spec_documents where project_id = ${f.project.id} and kind = 'product' and name = 'constraints' and deleted_at is null`
      const made = existing[0]?.id ?? (await createProjectDoc(tx, f.ctx, f.people.owner, f.project.id, { kind: 'product', name: 'constraints', title: 'Constraints and non-goals' })).id
      return [made, (await createProjectDoc(tx, f.ctx, f.people.owner, f.project.id, { kind: 'product', name: `vision-${run}`, title: 'Vision' })).id]
    }, f.people.owner.userId)
    await setText(constraints!, '# Constraints\n\nEverything runs in the EU.\n')
    const design = f.documents.find((d) => d.kind === 'design')!.id
    await withTurn(f.people.editor, async (c) => {
      const out = (await call(c, 'suggest_quality_targets', args(constraints!, { notRelevant: [] }))).structuredContent
      expect(out.criteria.map((x: { id: string }) => x.id)).toEqual(['AC-QT-001.1', 'AC-QT-001.2'])
      expect(out.suggestions[0].url).toContain('/product/constraints?suggestion=')
      await accept(out.suggestions[0].id)
      for (const id of [vision!, design]) expect(codeOf(await call(c, 'suggest_quality_targets', args(id)))).toBe('invalid_input')
    })
    const text = await textNow(constraints!)
    expect(text).toStartWith('# Constraints\n\nEverything runs in the EU.\n')
    expect(qualityTargetsOf(text).targets.map((t) => t.criterionId)).toEqual(['AC-QT-001.1', 'AC-QT-001.2'])
  })

  test('the writing rules come first; a Commenter may suggest, a Viewer, another project, another organisation and a client without a turn may not', async () => {
    const doc = await aRequirements()
    await withTurn(f.people.editor, async (c) => {
      expect(codeOf(await call(c, 'suggest_quality_targets', args(doc)))).toBe('rules_not_read')
    }, { rules: false })
    await withTurn(f.people.viewer, async (c) => expect(codeOf(await call(c, 'suggest_quality_targets', args(doc)))).toBe('forbidden'))
    await withTurn(f.people.editor, async (c) => {
      expect(codeOf(await call(c, 'suggest_quality_targets', args(elsewhere.other)))).toBe('not_found')
      expect(codeOf(await call(c, 'suggest_quality_targets', args(elsewhere.inB)))).toBe('not_found')
    })
    await withTurn(f.people.editor, async (c) => {
      expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('suggest_quality_targets')
      expect(codeOf(await call(c, 'suggest_quality_targets', args(doc)))).toBe('forbidden')
    }, { turn: false, scopes: ['specs:read'] })
    expect(await suggestionsOf(doc)).toBe(0)
    await withTurn(f.people.commenter, async (c) => expect(codeOf(await call(c, 'suggest_quality_targets', args(doc)))).toBeNull())
    expect(await suggestionsOf(doc)).toBe(1)
  })
})

test('while specs.quality_targets is off neither tool is listed, a call says so, and nothing is written', async () => {
  const doc = await aRequirements()
  flagRows.rows.set('specs.quality_targets', { enabled: false })
  await flags.refresh()
  try {
    await withTurn(f.people.editor, async (c) => {
      const names = (await c.listTools()).tools.map((t) => t.name)
      expect(names).not.toContain('list_quality_questions')
      expect(names).not.toContain('suggest_quality_targets')
      expect(names).toContain('suggest_spec_change')
      expect(codeOf(await call(c, 'list_quality_questions', { project: f.project.key, system: 'api' }))).toBe('feature_disabled')
      expect(codeOf(await call(c, 'suggest_quality_targets', args(doc)))).toBe('feature_disabled')
    })
  } finally {
    flagRows.rows.delete('specs.quality_targets')
    await flags.refresh()
  }
  expect(await suggestionsOf(doc)).toBe(0)
  await withTurn(f.people.editor, async (c) => expect((await c.listTools()).tools.map((t) => t.name)).toContain('suggest_quality_targets'))
})
