/**
 * SSK-2.2 (#664) on PostgreSQL through `/mcp`, with HND-06's real turn tokens and SPC-02's co-editing service: skill
 * rules in the Specs agent's writes.
 *
 * - The story's fourth criterion: a turn that suggests on a design document before reading the Design writing rules
 *   gets `rules_not_read` naming them, and nothing is written; after `read_skill` the same suggestion succeeds.
 * - The fifth: once someone edits a rules skill, a turn that read it before must read the new version (in the same
 *   turn, and in the next one, which starts with nothing read).
 * - The record per turn (`skill_reads`): one turn's reads are not another's; a read of an answer that ended records
 *   nothing; a long skill counts as read only at its last page.
 * - Which writes are held, and by which rules: suggestions by the document's kind (requirements, design, tasks; a
 *   product document by none), `propose_document` by its type, `propose_work_items` and a work item's new title by the
 *   work item rules, a system design document's new title by the design rules, `propose_test_cases` by a skill tied to
 *   `tests.write`; comments, moves and deletions never.
 *   A team's own skill tied with `rules: [design.write]` holds too; a writing-rules skill untied with `rules: []` no
 *   longer; a skill of another project never.
 * - Only the Specs agent's turns: another MCP client of the same person writes as before.
 * - DPH-3: the project's list of cases under the requirements rules, as it is now; a list changed since is read again.
 * - The kill switches `specs.skill_rules` and `specs.agent_chat_skills`.
 * - No skill's text in a log line or an audit row.
 * Run by `bun run test:platform skill-rules` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { RequirementCaseList } from '@nexgile/platform-client'
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { applyServerChange, startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createProjectDoc } from '../src/specs/project-docs.ts'
import { ruleSkillsOf } from '../src/specs/agent-chat/skill-rules.ts'
import { putProjectCases, readCaseList } from '../src/specs/requirement-cases/list.ts'
import { createProject, putMember } from '../src/specs/store.ts'
import { createWorkItemsFixture, type WorkItemsFixture } from '../src/specs/work-items/__tests__/fixtures.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const run = Date.now().toString(36)
const DESIGN = `# Design: Login flow

## Overview

Links are kept in the session store for 15 minutes.
`
const TASKS = `# Implementation Plan

- [ ] 1. Add the lockout timer
`
const REQUIREMENTS = `# Requirements: Login flow

## Requirement 1: Sign in

1. WHEN a person asks for a link THE SYSTEM SHALL email one within a minute
`

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let f: SpecsFixture
let items: WorkItemsFixture
let collab: CollabService
let app: WorldApp
const flagRows = staticFlagSource()
let flags: FlagService
let A = ''
const doc = { requirements: '', design: '', tasks: '', product: '', systemDesign: '' }
const skill = { requirements: '', design: '', workItems: '' }
/** Another project of A, the editor a member, with a team skill tied to design.write. */
let otherProjectId = ''
const secrets: string[] = []

/** Writes `markdown` into a live document as a server change (its revision moves on). */
async function setText(documentId: string, markdown: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: f.people.owner.userId, ref: 'ssk-2-2-test' }, ({ doc: live, adapter, kind }) => adapter.applyMarkdown(live, markdown, kind, 'ssk-2-2-test'))
}
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const revisionOf = async (documentId: string) => Number(((await w.t.admin`select revision::text as r from spec_documents where id = ${documentId}`) as Array<{ r: string }>)[0]!.r)
const skillIdOf = async (projectId: string, source: string) =>
  ((await w.t.admin`select id from spec_documents where project_id = ${projectId} and skill_source = ${source} and deleted_at is null`) as Array<{ id: string }>)[0]!.id

/** A team skill in `projectId` made as the Skills tab makes one (SPC-08's project document, kind skill). */
async function teamSkill(projectId: string, name: string, frontMatter: string, body: string): Promise<string> {
  const markdown = `---\nname: ${name}\ndescription: "Rules of ${name}"\ncategory: design\n${frontMatter}---\n\n# ${name}\n\n${body}\n`
  return f.inA((tx) => createProjectDoc(tx, f.ctx, f.people.owner, projectId, { kind: 'skill', name, title: name, markdown }).then((d) => d.id), f.people.owner.userId)
}

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  f = await createSpecsFixture(w.t.db)
  items = await createWorkItemsFixture(w.t.db, f)
  A = f.orgA.id
  await ensureInternalAgentClient(w.t.db)
  doc.requirements = f.documents.find((d) => d.kind === 'requirements')!.id
  doc.design = f.documents.find((d) => d.kind === 'design')!.id
  doc.tasks = f.documents.find((d) => d.kind === 'tasks')!.id
  await setText(doc.requirements, REQUIREMENTS)
  await setText(doc.design, DESIGN)
  await setText(doc.tasks, TASKS)
  doc.product = await f.inA((tx) => createProjectDoc(tx, f.ctx, f.people.owner, f.project.id, { kind: 'product', name: 'pricing', title: 'Pricing' }).then((d) => d.id), f.people.owner.userId)
  await setText(doc.product, '# Pricing\n\nTwo plans a month.\n')
  doc.systemDesign = await f.inA(
    (tx) => createProjectDoc(tx, f.ctx, f.people.owner, f.project.id, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' }).then((d) => d.id),
    f.people.owner.userId,
  )
  await setText(doc.systemDesign, '# Billing\n\nInvoices monthly.\n')
  // SSK-2.1 made the three writing-rules skills with the project
  skill.requirements = await skillIdOf(f.project.id, 'writing-rules/requirements')
  skill.design = await skillIdOf(f.project.id, 'writing-rules/design')
  skill.workItems = await skillIdOf(f.project.id, 'writing-rules/work-items')
  for (const id of Object.values(skill)) secrets.push((await markdownOf(id)).split('\n').find((l) => l.length > 60 && !l.startsWith('description'))!)

  await f.inA(async (tx) => {
    const p = await createProject(tx, f.ctx, f.people.owner, { name: 'Other rules', key: `OR${run.slice(-2).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`.slice(0, 6), description: 'SSK-2.2', visibility: 'private' })
    otherProjectId = p.id
    await putMember(tx, f.ctx, f.people.owner, p.id, f.people.editor.userId, 'editor')
  }, f.people.owner.userId)
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  await collab?.close()
  await flags?.stop()
  await w?.close()
  // no skill's text in a log line or an audit row
  expect(secrets.filter((s) => logs.includes(s) || audit.includes(s))).toEqual([])
})

// ── helpers ─────────────────────────────────────────────────────────────────

interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** A chat of `who` in `projectId` with an answer streaming, and the token platform-api hands the runner for it. */
async function turnOf(who: { userId: string }, projectId = f.project.id): Promise<Turn> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return { chatId, messageId, token: issued.accessToken }
}

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => app.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}

async function withTurn<T>(turn: Turn, fn: (c: Client) => Promise<T>): Promise<T> {
  const client = await connect(turn.token)
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

const call = async (c: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await c.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? (r.structuredContent as { code: string }).code : null)
const read = (c: Client, name: string, extra: Record<string, unknown> = {}) => call(c, 'read_skill', { project: f.project.key, skill: name, ...extra })
const readsOf = async (messageId: string) => ((await w.t.admin`select skill_reads as r from spec_agent_chat_messages where id = ${messageId}`) as Array<{ r: Record<string, number> | null }>)[0]!.r
const suggestionCount = async () => Number(((await w.t.admin`select count(*)::int as n from spec_suggestions where org_id = ${A}`) as Array<{ n: number }>)[0]!.n)
const proposalCount = async (messageId: string) => Number(((await w.t.admin`select coalesce(jsonb_array_length(proposals), 0)::int as n from spec_agent_chat_messages where id = ${messageId}`) as Array<{ n: number }>)[0]!.n)

const suggestDesign = (extra: Record<string, unknown> = {}) => ({
  document: doc.design,
  kind: 'replace',
  quote: { exact: 'kept in the session store' },
  text: 'kept in the database',
  note: 'The store is restarted daily',
  ...extra,
})

async function setFlag(key: string, rules: Record<string, unknown> | null): Promise<void> {
  if (rules) flagRows.rows.set(key, rules)
  else flagRows.rows.delete(key)
  await flags.refresh()
}

// ── the story's criteria ────────────────────────────────────────────────────

describe('a suggestion on a design document waits for the Design writing rules', () => {
  test('before read_skill: rules_not_read naming the skill, nothing written; after: the same suggestion succeeds', async () => {
    const turn = await turnOf(f.people.editor)
    const before = await suggestionCount()
    await withTurn(turn, async (c) => {
      const refused = await call(c, 'suggest_spec_change', suggestDesign())
      expect(codeOf(refused)).toBe('rules_not_read')
      expect(refused.structuredContent.details).toEqual({ action: 'design.write', skills: [{ name: 'design-writing-rules', title: 'Design writing rules' }] })
      expect(refused.structuredContent.message).toContain('call read_skill for "design-writing-rules"')
      expect(refused.content[0]!.text).toMatch(/^rules_not_read: /)
      expect(await suggestionCount()).toBe(before)
      // nothing of the turn's limits was taken
      expect(((await w.t.admin`select turn_writes as t from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ t: unknown }>)[0]!.t).toBeNull()

      const r = await read(c, 'design-writing-rules')
      expect(r.isError).toBeUndefined()
      expect(await readsOf(turn.messageId)).toEqual({ [skill.design]: await revisionOf(skill.design) })

      const ok = await call(c, 'suggest_spec_change', suggestDesign())
      expect(ok.isError).toBeUndefined()
      expect(ok.structuredContent.suggestion).toMatchObject({ status: 'pending' })
    })
    expect(await suggestionCount()).toBe(before + 1)
  })

  test('a read by id counts like a read by name', async () => {
    const turn = await turnOf(f.people.editor)
    await withTurn(turn, async (c) => {
      expect((await read(c, skill.design)).isError).toBeUndefined()
      expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept in Postgres', requestId: `id-read-${run}` })))).toBeNull()
    })
  })
})

describe('a new version must be read', () => {
  test('edited after the turn read it: refused again in the same turn until read again; the next turn reads the new version too', async () => {
    const turn = await turnOf(f.people.editor)
    await withTurn(turn, async (c) => {
      expect((await read(c, 'design-writing-rules')).isError).toBeUndefined()
      const readAt = (await readsOf(turn.messageId))![skill.design]!
      // someone adds a rule to the skill
      await setText(skill.design, `${await markdownOf(skill.design)}\n## Our rule\n\nEvery design names its owner.\n`)
      expect(await revisionOf(skill.design)).toBeGreaterThan(readAt)
      const refused = await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept in a table', requestId: `edit-1-${run}` }))
      expect(codeOf(refused)).toBe('rules_not_read')
      const again = await read(c, 'design-writing-rules')
      expect(again.structuredContent.instructions).toContain('Every design names its owner.')
      expect((await readsOf(turn.messageId))![skill.design]).toBe(await revisionOf(skill.design))
      expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept in a table', requestId: `edit-2-${run}` })))).toBeNull()
    })
    // the next turn starts with nothing read
    const next = await turnOf(f.people.editor)
    expect(await readsOf(next.messageId)).toBeNull()
    await withTurn(next, async (c) => {
      expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept in memory', requestId: `edit-3-${run}` })))).toBe('rules_not_read')
      await read(c, 'design-writing-rules')
      expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept in memory', requestId: `edit-3-${run}` })))).toBeNull()
    })
  })
})

// ── the record per turn ─────────────────────────────────────────────────────

describe('what a turn holds as read', () => {
  test("one turn's reads are not another's, even of the same chat's person", async () => {
    const one = await turnOf(f.people.editor)
    const two = await turnOf(f.people.editor)
    await withTurn(one, (c) => read(c, 'design-writing-rules'))
    expect(Object.keys((await readsOf(one.messageId)) ?? {})).toEqual([skill.design])
    expect(await readsOf(two.messageId)).toBeNull()
    await withTurn(two, async (c) => expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ requestId: `two-${run}` })))).toBe('rules_not_read'))
  })

  test('a read of an answer that ended records nothing (and its writes are refused for having ended)', async () => {
    const turn = await turnOf(f.people.editor)
    await w.t.admin`update spec_agent_chat_messages set status = 'done', finished_at = now() where id = ${turn.messageId}`
    await withTurn(turn, async (c) => {
      expect((await read(c, 'design-writing-rules')).isError).toBeUndefined()
      expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign()))).toBe('forbidden')
    })
    expect(await readsOf(turn.messageId)).toBeNull()
  })

  test('a long skill counts as read at its last page only', async () => {
    const longId = await teamSkill(f.project.id, `long-rules-${run}`, 'rules: [design.write]\n', `${'Name every table. '.repeat(8_000)}\nLast rule.`)
    try {
      const turn = await turnOf(f.people.editor)
      await withTurn(turn, async (c) => {
        await read(c, 'design-writing-rules')
        const first = await read(c, `long-rules-${run}`)
        expect(first.structuredContent.next).not.toBeNull()
        expect(Object.keys((await readsOf(turn.messageId)) ?? {})).not.toContain(longId)
        const refused = await call(c, 'suggest_spec_change', suggestDesign({ requestId: `long-${run}` }))
        expect(refused.structuredContent.details.skills).toEqual([{ name: `long-rules-${run}`, title: `long-rules-${run}` }])
        let next: string | null = first.structuredContent.next
        while (next) next = (await read(c, `long-rules-${run}`, { cursor: next })).structuredContent.next
        expect((await readsOf(turn.messageId))![longId]).toBe(await revisionOf(longId))
        expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ requestId: `long-${run}` })))).toBeNull()
      })
    } finally {
      await w.t.admin`update spec_documents set deleted_at = now() where id = ${longId}`
    }
  })
})

// ── which writes, which rules ───────────────────────────────────────────────

describe('which writes wait, and for which rules', () => {
  test('suggestions by the kind of their document: requirements and tasks their own rules, a product document none', async () => {
    const turn = await turnOf(f.people.editor)
    await withTurn(turn, async (c) => {
      // a product document is written under no rule
      expect(codeOf(await call(c, 'suggest_spec_change', { document: doc.product, kind: 'replace', quote: { exact: 'Two plans' }, text: 'Three plans', note: 'n' }))).toBeNull()
      const req = await call(c, 'suggest_spec_change', { document: doc.requirements, kind: 'replace', quote: { exact: 'within a minute' }, text: 'within 30 seconds', note: 'n' })
      expect([codeOf(req), req.structuredContent.details?.skills?.[0]?.name]).toEqual(['rules_not_read', 'requirements-writing-rules'])
      const tasks = await call(c, 'suggest_spec_change', { document: doc.tasks, kind: 'replace', quote: { exact: 'Add the lockout timer' }, text: 'Add the 15-minute lockout timer', note: 'n' })
      expect([codeOf(tasks), tasks.structuredContent.details?.skills?.[0]?.name]).toEqual(['rules_not_read', 'work-item-writing-rules'])
      // reading the design rules does not open the requirements
      await read(c, 'design-writing-rules')
      expect(codeOf(await call(c, 'suggest_spec_change', { document: doc.requirements, kind: 'replace', quote: { exact: 'within a minute' }, text: 'within 30 seconds', note: 'n' }))).toBe('rules_not_read')
      await read(c, 'requirements-writing-rules')
      await read(c, 'work-item-writing-rules')
      expect(codeOf(await call(c, 'suggest_spec_change', { document: doc.requirements, kind: 'replace', quote: { exact: 'within a minute' }, text: 'within 30 seconds', note: 'n' }))).toBeNull()
      expect(codeOf(await call(c, 'suggest_spec_change', { document: doc.tasks, kind: 'replace', quote: { exact: 'Add the lockout timer' }, text: 'Add the 15-minute lockout timer', note: 'n' }))).toBeNull()
    })
  })

  test('proposals: a spec, a system design and work items wait; a product document, a note, a move and a delete do not; comments never', async () => {
    const turn = await turnOf(f.people.admin)
    await withTurn(turn, async (c) => {
      const spec = { type: 'spec', title: `Audit ${run}`, markdown: '# Requirements\n\nEvery change is logged.\n', summary: 'A spec for audit' }
      const system = { type: 'system_design', title: `Search ${run}`, scope: 'service', markdown: '## Search\n\nAn index.\n', summary: 'A design' }
      const work = { items: [{ title: 'Log sign-ins' }], summary: 'Track it' }
      const renameItem = { item: items.keys[0]!, title: 'Send the sign-in link', summary: 'Clearer' }
      const renameSystem = { document: doc.systemDesign, title: 'Billing and invoices', summary: 'Clearer' }
      const expectations: Array<[string, Record<string, unknown>, string]> = [
        ['propose_document', spec, 'requirements-writing-rules'],
        ['propose_document', system, 'design-writing-rules'],
        ['propose_work_items', work, 'work-item-writing-rules'],
        ['propose_rename', renameItem, 'work-item-writing-rules'],
        ['propose_rename', renameSystem, 'design-writing-rules'],
      ]
      for (const [name, args, rule] of expectations) {
        const r = await call(c, name, args)
        expect([name, codeOf(r), r.structuredContent.details?.skills?.map((k: { name: string }) => k.name)]).toEqual([name, 'rules_not_read', [rule]])
      }
      expect(await proposalCount(turn.messageId)).toBe(0)
      // not held: a product document, a note (no rule ties knowledge by default), a spec's title, a move, a delete, comments
      for (const [name, args] of [
        ['propose_document', { type: 'product', title: `Vision ${run}`, markdown: '# Vision\n\nOne line.\n', summary: 'A vision' }],
        ['propose_document', { type: 'note', title: `Notes ${run}.md`, markdown: 'We agreed.', summary: 'Keep the notes' }],
        ['propose_rename', { spec: f.spec.slug, title: 'Login and sign-up', summary: 'Wider' }],
        ['propose_move', { item: items.keys[1]!, parent: null, summary: 'Top level' }],
        ['propose_delete', { item: items.keys[2]!, summary: 'A duplicate' }],
        ['comment_on_document', { document: doc.design, body: 'Which store?' }],
        ['add_comment', { item: items.keys[0]!, body: 'Who owns this?' }],
      ] as const) {
        const r = await call(c, name, args)
        expect([name, codeOf(r)]).toEqual([name, null])
      }
      const held = await proposalCount(turn.messageId)
      for (const rule of ['requirements-writing-rules', 'design-writing-rules', 'work-item-writing-rules']) await read(c, rule)
      for (const [name, args] of expectations) expect([name, codeOf(await call(c, name, args))]).toEqual([name, null])
      expect(await proposalCount(turn.messageId)).toBe(held + expectations.length)
    })
  })

  test("a team's own skill tied with rules: [design.write] holds too; untied writing rules (rules: []) no longer; another project's skill never", async () => {
    const ownId = await teamSkill(f.project.id, `api-errors-${run}`, 'rules: [design.write]\n', 'Every route names its error codes.')
    const elsewhere = await teamSkill(otherProjectId, `other-${run}`, 'rules: [requirements.write, design.write]\n', 'Not this project.')
    const designText = await markdownOf(skill.design)
    try {
      const turn = await turnOf(f.people.editor)
      await withTurn(turn, async (c) => {
        const refused = await call(c, 'suggest_spec_change', suggestDesign({ requestId: `own-${run}` }))
        expect(refused.structuredContent.details.skills.map((k: { name: string }) => k.name)).toEqual([`api-errors-${run}`, 'design-writing-rules'])
        await read(c, 'design-writing-rules')
        const still = await call(c, 'suggest_spec_change', suggestDesign({ requestId: `own-${run}` }))
        expect(still.structuredContent.details.skills).toEqual([{ name: `api-errors-${run}`, title: `api-errors-${run}` }])
        await read(c, `api-errors-${run}`)
        expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ requestId: `own-${run}` })))).toBeNull()
      })
      // the team unties the design writing rules (the Rules dialog writes rules: []), and the own skill too
      const RULES = /^rules: \[[^\]\n]*\]$/m
      await setText(skill.design, designText.replace(RULES, 'rules: []'))
      await setText(ownId, (await markdownOf(ownId)).replace(RULES, 'rules: []'))
      expect(await markdownOf(ownId)).toContain('rules: []')
      const next = await turnOf(f.people.editor)
      await withTurn(next, async (c) => expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept on disk', requestId: `untied-${run}` })))).toBeNull())
      // a copy made before rules existed (no rules key) holds its kind again
      await setText(skill.design, designText.replace(/^rules: \[[^\]\n]*\]\n/m, ''))
      expect(await markdownOf(skill.design)).not.toContain('rules:')
      const third = await turnOf(f.people.editor)
      await withTurn(third, async (c) => {
        const r = await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept in Redis', requestId: `default-${run}` }))
        expect(r.structuredContent.details.skills).toEqual([{ name: 'design-writing-rules', title: 'Design writing rules' }])
      })
    } finally {
      await setText(skill.design, designText)
      await w.t.admin`update spec_documents set deleted_at = now() where id in (${ownId}, ${elsewhere})`
    }
  })

  test('drafted test cases (propose_test_cases) wait for a skill tied to tests.write; with none, they do not', async () => {
    const turn = await turnOf(f.people.editor)
    const cases = (title: string) => ({ cases: [{ title, steps: [{ action: 'Open the sign-in page', expected: 'It shows the email field' }] }], summary: 'A case' })
    await withTurn(turn, async (c) => expect(codeOf(await call(c, 'propose_test_cases', cases(`Untied ${run}`)))).toBeNull())
    const tested = await teamSkill(f.project.id, `test-style-${run}`, 'rules: [tests.write]\n', 'Every case names its data.')
    try {
      await withTurn(turn, async (c) => {
        const r = await call(c, 'propose_test_cases', cases(`Held ${run}`))
        expect([codeOf(r), r.structuredContent.details?.action, r.structuredContent.details?.skills]).toEqual(['rules_not_read', 'tests.write', [{ name: `test-style-${run}`, title: `test-style-${run}` }]])
        expect(r.structuredContent.message).toContain('test cases must be read first in this answer')
        const before = await proposalCount(turn.messageId)
        await read(c, `test-style-${run}`)
        expect(codeOf(await call(c, 'propose_test_cases', cases(`Held ${run}`)))).toBeNull()
        expect(await proposalCount(turn.messageId)).toBe(before + 1)
      })
    } finally {
      await w.t.admin`update spec_documents set deleted_at = now() where id = ${tested}`
    }
  })

  test('a deleted skill holds nothing', async () => {
    const gone = await teamSkill(f.project.id, `gone-${run}`, 'rules: [requirements.write]\n', 'Gone soon.')
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone}`
    const turn = await turnOf(f.people.editor)
    await withTurn(turn, async (c) => {
      const r = await call(c, 'suggest_spec_change', { document: doc.requirements, kind: 'replace', quote: { exact: 'within a minute' }, text: 'within 20 seconds', note: 'n' })
      expect(r.structuredContent.details.skills.map((k: { name: string }) => k.name)).toEqual(['requirements-writing-rules'])
    })
  })
})

describe('only the Specs agent', () => {
  test("another MCP client of the same person writes as before: the rules are the chat agent's", async () => {
    const grant = await issueTestGrant({ db: w.t.db, userId: f.people.editor.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connect(grant.accessToken)
    try {
      const r = await call(client, 'suggest_spec_change', suggestDesign({ text: 'kept by a coding agent', requestId: `other-client-${run}` }))
      expect(codeOf(r)).toBeNull()
    } finally {
      await client.close()
    }
  })
})

describe("the project's list of cases (DPH-3)", () => {
  const suggestRequirement = (id: string) => ({ document: doc.requirements, kind: 'replace', quote: { exact: 'within a minute' }, text: `within ${id} seconds`, note: 'A minute is long', requestId: `cases-${id}-${run}` })
  const cases = (change: (list: RequirementCaseList) => RequirementCaseList['cases']) =>
    f.inA(async (tx) => {
      const list = await readCaseList(tx, f.project.id, true)
      return putProjectCases(tx, f.ctx, f.people.owner, f.project.id, { version: list.version, cases: change(list).map((c) => ({ id: c.id, on: c.on, ...(c.isOwn ? { name: c.name, question: c.question, example: '', notNeeded: '' } : {}) })) })
    }, f.people.owner.userId)

  test('stands under the requirements rules only, in the order of the project, without what is switched off; one changed meanwhile is read again', async () => {
    const turn = await turnOf(f.people.editor)
    const rules = (await f.inA((tx) => ruleSkillsOf(tx, f.project.id, false, 'requirements.write'))).find((s) => s.source === 'writing-rules/requirements')!.name
    await withTurn(turn, async (c) => {
      // off: the rules are as they were before
      await setFlag('specs.full_depth', { enabled: false })
      expect((await read(c, rules)).structuredContent.instructions).not.toContain('nothing_yet')
      expect(codeOf(await call(c, 'suggest_spec_change', suggestRequirement('51')))).toBeNull()

      await setFlag('specs.full_depth', { enabled: true, percent: 100 })
      // the list was not read yet
      expect(codeOf(await call(c, 'suggest_spec_change', suggestRequirement('52')))).toBe('rules_not_read')
      const all = (await read(c, rules)).structuredContent.instructions as string
      expect(REQUIREMENT_CASE_IDS.filter((id) => !all.includes(`(\`${id}\`)`))).toEqual([])
      expect((await read(c, 'design-writing-rules')).structuredContent.instructions).not.toContain('nothing_yet')
      expect(codeOf(await call(c, 'suggest_spec_change', suggestRequirement('53')))).toBeNull()

      // somebody switches one off and adds one while the agent works
      const own = { id: crypto.randomUUID(), on: true, isOwn: true, isReworded: false, name: 'Works without a network', question: 'What does a person see then?', example: '', notNeeded: '' }
      await cases((list) => [own, ...list.cases.map((x) => ({ ...x, on: x.id !== 'taken_back' }))])
      expect(codeOf(await call(c, 'suggest_spec_change', suggestRequirement('54')))).toBe('rules_not_read')
      const now = (await read(c, rules)).structuredContent.instructions as string
      expect(now).not.toContain('`taken_back`')
      expect(now).toContain('1. **Works without a network**')
      expect(now).toContain('2. **Normal way**')
      expect(codeOf(await call(c, 'suggest_spec_change', suggestRequirement('55')))).toBeNull()

      // every case off: nothing to ask, and nothing that has to be read for ever
      await cases((list) => list.cases.map((x) => ({ ...x, on: false })))
      expect((await read(c, rules)).structuredContent.instructions).not.toContain("## This project's list of cases")
      expect(codeOf(await call(c, 'suggest_spec_change', suggestRequirement('56')))).toBeNull()
    })
    await setFlag('specs.full_depth', null)
  })
})

describe('kill switches', () => {
  test('specs.skill_rules off: nothing waits; on again: the rules hold at the next flag read', async () => {
    const turn = await turnOf(f.people.editor)
    try {
      await setFlag('specs.skill_rules', { enabled: false })
      await withTurn(turn, async (c) => expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept anywhere', requestId: `flag-off-${run}` })))).toBeNull())
    } finally {
      await setFlag('specs.skill_rules', null)
    }
    await withTurn(turn, async (c) => expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept somewhere', requestId: `flag-on-${run}` })))).toBe('rules_not_read'))
  })

  test('specs.agent_chat_skills off: read_skill answers feature_disabled, so nothing waits for it', async () => {
    const turn = await turnOf(f.people.editor)
    try {
      await setFlag('specs.agent_chat_skills', { enabled: false })
      await withTurn(turn, async (c) => {
        expect(codeOf(await read(c, 'design-writing-rules'))).toBe('feature_disabled')
        expect(codeOf(await call(c, 'suggest_spec_change', suggestDesign({ text: 'kept nowhere', requestId: `skills-off-${run}` })))).toBeNull()
      })
    } finally {
      await setFlag('specs.agent_chat_skills', null)
    }
  })
})
