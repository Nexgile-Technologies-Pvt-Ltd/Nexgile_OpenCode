/**
 * SCP-10 on PostgreSQL: the variants of a project through the Specs MCP server (HTTP, the MCP client), with suggestions
 * on SPC-04's co-editing service.
 *
 * Covered: `read_spec_document` for one variant, and what it says of a text that is for
 * several; `suggest_from_copy`: what differs, the chosen differences as suggestions (the document unchanged until a
 * person accepts, then each variant's text right), a value's name, what waits or was rejected, criteria of a list with
 * marks as one suggestion, a copy in another project; documents of two kinds, the same document, another organisation, a
 * name that is none; the writing rules, a Viewer, a Commenter, a client without a turn; and the kill switch. How two texts
 * are compared is tested in packages/spec-editor/src/__tests__/variant-copies.test.ts. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { variantView } from '@nexgile/spec-model/variant-view'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createProjectDoc } from '../src/specs/project-docs.ts'
import { createProject, createSpec, putMember } from '../src/specs/store.ts'
import { decideSuggestion, suggestionsEnv, withdrawSuggestion } from '../src/specs/suggestions.ts'
import { putVariants } from '../src/specs/variants/store.ts'
import { BASE, orgsWorld, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const run = Date.now().toString(36)
/** A word of a customer's rule: never in a log line. */
const MARKER = `falconword${run.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!)}`
const VARIANTS: ProjectVariants = [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }, { code: 'FR', name: 'France' }] }]

const shop = (...criteria: string[]) => `# Requirements Document: Returns

## Requirements

### Requirement 1: Returns

**User Story:** As a customer, I want to return goods, so that I get my money back

#### Acceptance Criteria

${criteria.map((c, i) => `${i + 1}. ${c}\n`).join('')}`
const RULES = ['WHEN goods come back within 14 days THE shop SHALL pay the price back', 'THE shop SHALL refuse damaged goods', 'THE shop SHALL send a letter', 'THE shop SHALL answer every question']
const COMMON = shop(...RULES)
const AUSTRIAN = shop('WHEN goods come back within 30 days THE shop SHALL pay the price back', `THE shop SHALL refuse damaged goods and tell the ${MARKER}`, 'THE shop SHALL answer every question', 'THE shop SHALL print the receipt in Vienna')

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
/** The same document in another project of A that the editor reads, and in organisation B. */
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
    await putVariants(tx, f.ctx, f.people.owner, f.project.id, VARIANTS.map((d) => ({ ...d, variants: [...d.variants] })), 0)
    const p = await createProject(tx, f.ctx, f.people.owner, { name: 'Shop for Austria', key: 'VAT', description: 'SCP-10', visibility: 'private' })
    await putMember(tx, f.ctx, f.people.owner, p.id, f.people.editor.userId, 'viewer')
    elsewhere.other = (await createSpec(tx, f.ctx, f.people.owner, p.id, { name: 'Returns', type: 'feature', markdown: { requirements: AUSTRIAN } })).documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.owner.userId)
  await f.inB(async (tx) => {
    const p = await createProject(tx, f.ctx, f.people.outsider, { name: 'Globex project', key: 'VAG', description: 'SCP-10', visibility: 'private' })
    elsewhere.inB = (await createSpec(tx, f.ctx, f.people.outsider, p.id, { name: 'Globex', type: 'feature', markdown: { requirements: AUSTRIAN } })).documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.outsider.userId)
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  await collab?.close()
  await flags?.stop()
  await w?.close()
  expect(logs.includes(MARKER)).toBe(false)
})

const setText = (documentId: string, markdown: string) =>
  applyServerChange(A, documentId, { kind: 'api', actorUserId: f.people.owner.userId, ref: 'scp-10-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'scp-10-test'))
const textNow = async (documentId: string): Promise<string> => (await readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
const decide = (id: string, decision: 'accept' | 'reject') => decideSuggestion(suggestionsEnv(app.deps), { userId: f.people.owner.userId, source: 'person' }, A, id, decision)

async function aRequirements(markdown: string): Promise<string> {
  const id = await f.inA(async (tx) => {
    const made = await createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: `Returns ${Bun.randomUUIDv7().slice(-6)}`, type: 'feature' })
    return made.documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.owner.userId)
  await setText(id, markdown)
  // the tools compare the stored text
  for (let i = 0; i < 200; i++) {
    const [row] = (await w.t.admin`select markdown from spec_documents where id = ${id}`) as Array<{ markdown: string }>
    if (row!.markdown === markdown) return id
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('the text was not stored')
}
/** Waits until the stored text is the live one. */
async function stored(documentId: string): Promise<string> {
  const live = await textNow(documentId)
  for (let i = 0; i < 200; i++) {
    const [row] = (await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>
    if (row!.markdown === live) return live
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('the text was not stored')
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
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')
const ok = (r: ToolResult) => {
  expect(r.isError ? textOf(r) : null).toBeNull()
  return r.structuredContent
}
const viewOf = (markdown: string, code: string) => variantView(markdown, 'requirements', VARIANTS, [code])!.markdown
/** The criteria without their numbers. */
const criteria = (markdown: string) => [...markdown.matchAll(/^\d+[.)] (.*)$/gm)].map((m) => m[1]!).sort()

describe('read_spec_document', () => {
  const MARKED = shop(`${RULES[0]!.replace('14 days', '{Days}')}\n   _Value: Days: 14 days; DE: 30 days_`, `${RULES[2]}\n   _Variants: AT_`, 'THE shop SHALL charge {Fee}\n   _Value: Fee: DE: EUR 5_')

  test('a text that is for several says so on its first page; with a variant it is the text for that one', async () => {
    const document = await aRequirements(MARKED)
    await withTurn(f.people.viewer, async (c) => {
      const whole = await call(c, 'read_spec_document', { document })
      expect(ok(whole)).toMatchObject({ markdown: MARKED, variants: VARIANTS[0]!.variants })
      expect(textOf(whole)).toContain('One text for several variants. Country: DE (Germany), AT (Austria), FR (France).')
      expect(ok(await call(c, 'read_spec_document', { document, offset: 10 })).variants).toBeUndefined()
      const de = await call(c, 'read_spec_document', { document, variant: 'de' })
      expect(ok(de)).toMatchObject({ markdown: viewOf(MARKED, 'DE'), variant: { codes: ['DE'], name: 'Germany', leftOut: 1, missing: [] } })
      expect(ok(de).total).toBe(viewOf(MARKED, 'DE').length)
      expect(textOf(de)).toContain('The text for Germany: 1 part is left out')
      const at = await call(c, 'read_spec_document', { document, variant: 'AT' })
      expect(ok(at).variant.missing).toEqual([{ rule: '1.3', name: 'Fee' }])
      expect(textOf(at)).toContain('Nobody gave a value for it at 1.3 (Fee): ask, do not guess.')
      const none = await call(c, 'read_spec_document', { document, variant: 'XX' })
      expect(codeOf(none)).toBe('invalid_input')
      expect(textOf(none)).toContain('DE (Germany)')
    }, { scopes: ['specs:read'] })
  })

  test('a text without marks says nothing of variants, and a project without variants has none to read', async () => {
    const document = await aRequirements(COMMON)
    await withTurn(f.people.editor, async (c) => {
      const plain = await call(c, 'read_spec_document', { document })
      expect(ok(plain).variants).toBeUndefined()
      expect(textOf(plain)).toBe(COMMON)
      expect(ok(await call(c, 'read_spec_document', { document, variant: 'DE' }))).toMatchObject({ markdown: COMMON, variant: { codes: ['DE'], leftOut: 0 } })
    })
  })
})

describe('suggest_from_copy', () => {
  type Difference = { id: string; kind: string; rule: string | null; common: string | null; copy: string | null; values: Array<{ name: string; common: string | null; copy: string }> }
  const compare = async (c: Client, document: string, copy: string, variant = 'AT') => ok(await call(c, 'suggest_from_copy', { document, copy, variant })) as { same: number; more: number; differences: Difference[] }

  test('what differs, the chosen ones as suggestions, and the text of each variant once a person accepted them', async () => {
    const [document, copy] = [await aRequirements(COMMON), await aRequirements(AUSTRIAN)]
    await withTurn(f.people.editor, async (c) => {
      const answer = await call(c, 'suggest_from_copy', { document, copy, variant: 'at' })
      const found = ok(answer) as { same: number; differences: Difference[]; suggestions: unknown[] }
      expect(found.differences.map((d) => [d.kind, d.rule])).toEqual([['value', '1.1'], ['missing', '1.3'], ['added', null], ['wording', '1.2']])
      expect(found.differences[0]!.values).toEqual([{ name: 'Days', common: '14 days', copy: '30 days' }])
      expect(found.suggestions).toEqual([])
      expect(textOf(answer)).toContain('4 differ')
      // nothing is written by looking
      expect(await textNow(document)).toBe(COMMON)

      const [days, damaged, letter, vienna] = found.differences.map((d) => d.id)
      const first = await call(c, 'suggest_from_copy', { document, copy, variant: 'AT', suggest: [{ id: days, names: ['Days to return'] }, { id: letter }] })
      const made = ok(first).suggestions as Array<{ id: string; status: string; url: string; differences: string[] }>
      expect(made.map((m) => [m.status, m.differences])).toEqual([['pending', [days!]], ['pending', [letter!]]])
      expect(made[0]!.url).toContain(`suggestion=${made[0]!.id}`)
      expect(textOf(first)).toContain('2 differences are not suggested.')
      // what each writes: the agent tells it to the person
      expect(ok(first).suggestions.map((m: { writes: string[] }) => m.writes)).toEqual([['another value [Days to return: 14 days; AT: 30 days]'], ['only the copy has it: it is added only for it']])
      expect(await textNow(document)).toBe(COMMON)
      const [row] = (await w.t.admin`select note, source, author_user_id as "author" from spec_suggestions where id = ${made[0]!.id}`) as Array<{ note: string; source: string; author: string }>
      expect(row!.note).toMatch(/^From “Returns .*”, the text for Austria \(AT\)$/)
      expect([row!.source, row!.author]).toEqual(['agent', f.people.editor.userId])

      // the same again: it waits
      const again = await call(c, 'suggest_from_copy', { document, copy, variant: 'AT', suggest: [{ id: days }, { id: damaged, names: ['Damage'] }, { id: vienna }, { id: 'nothing' }] })
      expect(ok(again).suggestions).toHaveLength(2)
      expect(textOf(again)).toContain(`- ${damaged}: the copy does not have it: the common rule would not be for it. No value was made for "Damage"`)
      expect(ok(again).notSuggested).toEqual([{ id: days, why: 'It is suggested already and waits for a person.' }, { id: 'nothing', why: 'The two texts do not differ like this any more: call again without suggest.' }])

      for (const s of [...made, ...ok(again).suggestions]) expect((await decide(s.id, 'accept')).status).toBe('accepted')
      const now = await stored(document)
      expect(now).toContain('within {Days to return} THE')
      expect(now).toContain('_Value: Days to return: 14 days; AT: 30 days_')
      expect(criteria(viewOf(now, 'AT'))).toEqual(criteria(AUSTRIAN))
      for (const other of ['DE', 'FR']) expect(criteria(viewOf(now, other))).toEqual(criteria(COMMON))
      // nothing is left, and the copy is as it was
      expect((await compare(c, document, copy)).differences).toEqual([])
      expect(await textNow(copy)).toBe(AUSTRIAN)

      // another country later: its values go beside the first one's, in a list that has marks now
      const french = await aRequirements(shop(RULES[0]!.replace('14 days', '10 days'), RULES[1]!, RULES[3]!))
      const later = await compare(c, document, french, 'FR')
      expect(later.differences.map((d) => d.kind)).toEqual(['value', 'missing'])
      const both = ok(await call(c, 'suggest_from_copy', { document, copy: french, variant: 'FR', suggest: later.differences.map((d) => ({ id: d.id })) }))
      expect(both.notSuggested).toEqual([])
      for (const s of both.suggestions) await decide(s.id, 'accept')
      const last = await stored(document)
      expect(criteria(viewOf(last, 'FR'))).toEqual(criteria(shop(RULES[0]!.replace('14 days', '10 days'), RULES[1]!, RULES[3]!)))
      expect(criteria(viewOf(last, 'AT'))).toEqual(criteria(AUSTRIAN))
      expect(criteria(viewOf(last, 'DE'))).toEqual(criteria(COMMON))
    })
  })

  test('what a person rejected is not suggested again; what they took back is', async () => {
    const [document, copy] = [await aRequirements(COMMON), await aRequirements(COMMON.replace('14 days', '20 days'))]
    await withTurn(f.people.editor, async (c) => {
      const [d] = (await compare(c, document, copy)).differences
      const suggest = async () => ok(await call(c, 'suggest_from_copy', { document, copy, variant: 'AT', suggest: [{ id: d!.id }] }))
      const first = await suggest()
      await withdrawSuggestion(suggestionsEnv(app.deps), { userId: f.people.editor.userId, source: 'person' }, A, first.suggestions[0].id)
      const second = await suggest()
      expect(second.suggestions).toHaveLength(1)
      expect(second.suggestions[0].id).not.toBe(first.suggestions[0].id)
      await decide(second.suggestions[0].id, 'reject')
      expect(await suggest()).toMatchObject({ suggestions: [], notSuggested: [{ id: d!.id, why: 'A person rejected this suggestion.' }] })
      expect(await textNow(document)).toBe(COMMON)
    })
  })

  test('a copy in another project that the person can read', async () => {
    const document = await aRequirements(COMMON)
    await withTurn(f.people.editor, async (c) => {
      expect((await compare(c, document, elsewhere.other)).differences).toHaveLength(4)
      expect(codeOf(await call(c, 'suggest_from_copy', { document, copy: elsewhere.inB, variant: 'AT' }))).toBe('not_found')
      // the common document is of this chat's project
      expect(codeOf(await call(c, 'suggest_from_copy', { document: elsewhere.other, copy: document, variant: 'AT' }))).toBe('not_found')
    })
    // the commenter has no role there
    await withTurn(f.people.commenter, async (c) => expect(codeOf(await call(c, 'suggest_from_copy', { document, copy: elsewhere.other, variant: 'AT' }))).toBe('not_found'))
  })

  test('what cannot be compared or named', async () => {
    const [document, copy] = [await aRequirements(COMMON), await aRequirements(AUSTRIAN)]
    const vision = await f.inA((tx) => createProjectDoc(tx, f.ctx, f.people.owner, f.project.id, { kind: 'product', name: `vision-${run}`, title: 'Vision' }), f.people.owner.userId)
    await withTurn(f.people.editor, async (c) => {
      const refused = async (over: Record<string, unknown>) => codeOf(await call(c, 'suggest_from_copy', { document, copy, variant: 'AT', ...over }))
      expect(await refused({ copy: document })).toBe('invalid_input')
      expect(await refused({ copy: vision.id })).toBe('invalid_input')
      expect(await refused({ variant: 'XX' })).toBe('invalid_input')
      const [days] = (await compare(c, document, copy)).differences
      for (const name of ['a: b', '{x}', 'a;b', '_x_', '…']) expect([name, await refused({ suggest: [{ id: days!.id, names: [name] }] })]).toEqual([name, 'invalid_input'])
      expect(await textNow(document)).toBe(COMMON)
    })
  })

  test('rights, the writing rules, a client without a turn, and the switch', async () => {
    const [document, copy] = [await aRequirements(COMMON), await aRequirements(AUSTRIAN)]
    const args = { document, copy, variant: 'AT' }
    await withTurn(f.people.viewer, async (c) => expect(codeOf(await call(c, 'suggest_from_copy', args))).toBe('forbidden'))
    await withTurn(f.people.commenter, async (c) => expect(codeOf(await call(c, 'suggest_from_copy', args))).toBeNull())
    await withTurn(f.people.editor, async (c) => {
      const [d] = (await compare(c, document, copy)).differences
      expect(codeOf(await call(c, 'suggest_from_copy', { ...args, suggest: [{ id: d!.id }] }))).toBe('rules_not_read')
    }, { rules: false })
    await withTurn(f.people.editor, async (c) => expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('suggest_from_copy'), { turn: false, scopes: ['specs:read'] })
    flagRows.rows.set('specs.variants', { enabled: false })
    await flags.refresh()
    try {
      await withTurn(f.people.editor, async (c) => {
        expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('suggest_from_copy')
      })
      await withTurn(f.people.editor, async (c) => {
        expect(codeOf(await call(c, 'suggest_from_copy', args))).toBe('feature_disabled')
        expect(codeOf(await call(c, 'read_spec_document', { document, variant: 'DE' }))).toBe('feature_disabled')
        expect(ok(await call(c, 'read_spec_document', { document })).markdown).toBe(COMMON)
      })
    } finally {
      flagRows.rows.delete('specs.variants')
      await flags.refresh()
    }
    await withTurn(f.people.editor, async (c) => expect((await c.listTools()).tools.map((t) => t.name)).toContain('suggest_from_copy'))
  })
})
