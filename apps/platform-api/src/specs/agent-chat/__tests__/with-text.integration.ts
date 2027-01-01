/**
 * BIG-2 on PostgreSQL, through the routes: a page that the agent proposed arrives with its text.
 *
 * - The page is, byte for byte, the one that somebody got before this by accepting every suggestion; so are its sources and links.
 * - One transaction: whatever fails on the way, there is no page. Never one without text.
 * - What a person changed or left out while they read it, who may create it, two people or two presses at once, what changed since the
 *   agent proposed it, and how long a page of 100 KB takes.
 * - With `specs.full_depth` off everything is as before.
 *
 * Run by `bun run test:platform with-text` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db, OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, AppliedAgentChatProposal, PagesToTake, PageToTakeText, type AgentChatApplied, type AgentChatMessage } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { LINK_CHECK_JOB } from '../../design-docs/link-job.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { startFeatureRules } from '../../feature-rules.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { createRun as createRecoveryRun } from '../../recovery/service.ts'
import { insertAreas as insertRecoveryAreas, writeRun as writeRecoveryRun } from '../../recovery/store.ts'
import { startSearchIndex } from '../../search/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { decideSuggestions } from '../../suggestions.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { addTurnProposal, type NewDocumentProposal, type ProposalCode, type ProposalSource } from '../proposals.ts'
import { finishTurn, type AgentChatEnv } from '../service.ts'
import { pageWithText } from '../with-text.ts'
import { PAGES } from './page-texts.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let collab: CollabService
let env: AgentChatEnv
let ctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'other' | 'outsider', Person>
const flags = { fullDepth: true, off: new Set<string>() }
/** What the environment writes through: a test puts a database in between that fails. */
let through: ((db: Db) => Db) | null = null
const stops: Array<() => void> = []
const secret = 'Zitronenfalter-4711' // gitleaks:allow: a test value, not a secret (OPS-05)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wtx')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.other = await w.signIn(uniqueEmail('wtx-other'))
  await addMember(w, A, P.other, 'editor')
  ctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  api = w.app()
  await shareAiConnection(api, P.owner, A)
  collab = await startCollab({
    db: w.t.db,
    config: { ...api.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: api.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  // what follows a text once it is stored, as main.ts starts it
  const { db, logger } = w.deps
  stops.push(startSearchIndex({ db, logger, now: () => w.clock.now }), startDesignDocs({ db, logger, now: () => w.clock.now }), startFeatureRules({ db, logger, now: () => w.clock.now, enabled: () => true }))
  const base = agentChatEnvOf(api.deps)
  env = {
    ...base,
    get db() {
      return through ? through(w.t.db) : w.t.db
    },
    config: { ...base.config, chatTurnsPerPersonPerDay: 100_000, orgDailyCostUsd: 100_000 },
    now: () => w.clock.now,
    flagEnabled: (key) => (key === 'specs.full_depth' ? flags.fullDepth : !flags.off.has(key)),
    startTurn: () => undefined,
    stopTurn: async () => undefined,
  }
  configureAgentChat(env)
  await routesOn(true)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  for (const stop of stops) stop()
  await collab?.close()
  const logs = (w?.lines ?? []).join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  await w?.close()
  expect([logs.includes(secret), audit.includes(secret)]).toEqual([false, false])
}, 60_000)

// each test gets a fresh app, so the route rules count only its own requests
beforeEach(() => {
  api = w.app()
  flags.fullDepth = true
  flags.off.clear()
  through = null
})

// ── helpers ─────────────────────────────────────────────────────────────────

/** The routes of the list ask the switch as the platform stores it. */
async function routesOn(on: boolean): Promise<void> {
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'BIG-2 test' })
  await w.deps.flags.refresh()
}

const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId, name: 'test.with_text' })
let keys = 0
let calls = 0
let shared: WorldApp | null = null
/** An app that has not used up what a person may do in a minute. */
const app = (): WorldApp => (shared === null || ++calls % 5 === 0 ? (shared = w.app()) : shared)
const KEY = (n: number) => `W${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}${String.fromCharCode(65 + (n % 26))}`

/** A project of its own, so that names, numbers and counts are those of a new one. */
async function aProject(): Promise<string> {
  const project = await inA((tx) => createProject(tx, ctx, by(P.owner), { name: `Shop ${keys}`, key: KEY(keys++), description: 'BIG-2', visibility: 'private' }))
  await inA(async (tx) => {
    await putMember(tx, ctx, by(P.owner), project.id, P.editor.userId, 'editor')
    await putMember(tx, ctx, by(P.owner), project.id, P.other.userId, 'editor')
    await putMember(tx, ctx, by(P.owner), project.id, P.viewer.userId, 'viewer')
  })
  return project.id
}

const card = (over: Partial<NewDocumentProposal>): NewDocumentProposal => ({ kind: 'document', summary: 'A new page', documentType: 'feature', title: 'Basket', name: 'basket', specType: null, flow: null, scope: null, markdown: '## Overview\n\nWhat it is.\n', ...over })

interface Answer {
  chatId: string
  messageId: string
  message: AgentChatMessage
}

/** A chat of `who` whose answer proposed these pages. */
async function proposed(projectId: string, pages: readonly NewDocumentProposal[], who: Person = P.editor): Promise<Answer> {
  const chat = await app().call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  if (chat.status !== 201) throw new Error(`create answered ${chat.status} ${chat.text}`)
  const chatId = chat.body.chat.id as string
  const sent = await app().call(who, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages`, { text: 'Write the pages' })
  if (sent.status !== 202) throw new Error(`send answered ${sent.status} ${sent.text}`)
  const messageId = sent.body.messageId as string
  for (const page of pages) await inA((tx) => addTurnProposal(tx, messageId, page), who)
  const done = await finishTurn(env, { orgId: A, messageId, status: 'done', text: 'Here are the pages.', usage: { costUsd: 0 } })
  if (!done) throw new Error('the turn did not finish')
  return { chatId, messageId, message: done.message as unknown as AgentChatMessage }
}

const press = (at: Pick<Answer, 'chatId' | 'messageId'>, proposalId = 'p1', more: Record<string, unknown> = {}, who: Person = P.editor, on = api) =>
  on.call(who, 'POST', `/api/v1/orgs/${A}/agent-chats/${at.chatId}/messages/${at.messageId}/apply`, { proposalId, ...more })

async function created(at: Pick<Answer, 'chatId' | 'messageId'>, proposalId = 'p1', more: Record<string, unknown> = {}, who: Person = P.editor): Promise<AgentChatApplied & { created: NonNullable<AgentChatApplied['created']> }> {
  const res = await press(at, proposalId, more, who, app())
  if (res.status !== 200) throw new Error(`apply answered ${res.status} ${res.text} ${shared?.lines.filter((l) => l.includes('err')).at(-1) ?? ''}`)
  return AppliedAgentChatProposal.parse(res.body).proposal.applied as AgentChatApplied & { created: NonNullable<AgentChatApplied['created']> }
}

const code = async (call: ReturnType<typeof press>) => {
  const res = await call
  return [res.status, res.body.error?.code ?? null]
}

interface Stored {
  title: string
  markdown: string
  revision: number
  parent: string | null
}
const stored = async (id: string) => ((await w.t.admin`select title, markdown, revision::int as revision, parent_id as parent from spec_documents where id = ${id} and deleted_at is null`) as Stored[])[0]
const sourcesOf = async (id: string) =>
  [...((await w.t.admin`
    select r.anchor, r.anchor_text as text, r.anchor_gone_at is not null as gone, r.kind, r.file_id as file, r.quote, r.wording_key as wording, r.activated_at is not null as active, r.source, r.source_ref->>'agentChatId' is not null as chat, r.created_by as by, x.path
    from requirement_sources r left join requirement_source_code x on x.source_id = r.id where r.document_id = ${id} and r.removed_at is null order by r.anchor, r.kind, r.quote, x.path`) as Array<Record<string, unknown>>)]
const linksOf = async (id: string) => [...((await w.t.admin`select href, kind, status, target_document_id is not null as found, target_path as path from spec_document_links where document_id = ${id} order by href`) as Array<Record<string, unknown>>)]
const suggestionsOf = async (id: string) => Number(((await w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${id}`) as Array<{ n: number }>)[0]!.n)
const pagesNamed = async (projectId: string, title: string) => [...((await w.t.admin`select d.id, d.markdown from spec_documents d left join specs s on s.id = d.spec_id where d.project_id = ${projectId} and d.deleted_at is null and coalesce(s.title, d.title) = ${title}`) as Array<{ id: string; markdown: string }>)]

/** A file and a repository of the project that sources can name. */
async function named(projectId: string): Promise<{ file: string; repository: string }> {
  const file = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Handbook.md', createdBy: P.owner.userId, chunks: [{ path: ['Orders'], text: 'An order can be cancelled until it is shipped.' }] })
  const [installation, git, connected] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const [name, at, external] = [`acme-${connected.slice(-8)}/shop`, new Date(w.clock.now), String(Number(Bun.hash(connected)) % 1_000_000_000)]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${external}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${git}, ${A}, ${installation}, 'github', ${external}, ${name}, 'main', true, ${`https://github.test/${name}`}, ${`https://github.test/${name}.git`}, ${at}, ${at})`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${connected}, ${A}, ${projectId}, ${git}, ${at})`
  return { file, repository: connected }
}

const linesOf = (repositoryId: string, path: string): ProposalCode => ({ repositoryId, repository: 'acme/shop', path, lineFrom: 3, lineTo: 9, commit: 'a'.repeat(40), blob: 'b'.repeat(40), routine: null, part: null, text: 'if (order.shipped) throw new Shipped()', state: 'checked', checkedAt: new Date(w.clock.now).toISOString() })

/** The old way: the suggestions of the new page, all accepted by the person. */
async function madeTheOldWay(at: Answer, proposalId = 'p1') {
  flags.fullDepth = false
  const applied = await created(at, proposalId)
  flags.fullDepth = true
  const waiting = applied.suggestionIds ?? []
  if (waiting.length > 0) {
    const out = await decideSuggestions(env.suggestions, by(P.editor), A, applied.created.id, { decision: 'accept', ids: waiting })
    expect([out.decided.length, out.skipped]).toEqual([waiting.length, []])
  }
  return { ...applied, waiting: waiting.length }
}

// ── the same page ───────────────────────────────────────────────────────────

describe('the page is the one that came of accepting every suggestion', () => {
  for (const page of PAGES) {
    test(page.name, async () => {
      const [before, now] = [await aProject(), await aProject()]
      const [old, fresh] = [await proposed(before, [card(page.card)]), await proposed(now, [card(page.card)])]
      const was = await madeTheOldWay(old)
      const is = await created(fresh)
      expect(was.waiting).toBeGreaterThan(0)
      expect([is.withText, was.skipped, is.skipped]).toEqual([true, page.leftOut ?? 0, page.leftOut ?? 0])
      expect(is.suggestionIds).toBeUndefined()
      const [a, b] = [await stored(was.created.id), await stored(is.created.id)]
      expect(b!.markdown).toBe(a!.markdown)
      expect([b!.title, await suggestionsOf(is.created.id)]).toEqual([a!.title, 0])
      // the text of the page: what the agent wrote is in it
      for (const words of page.holds) expect(b!.markdown).toContain(words)
      await inA((tx) => rebuildDocumentLinks(tx, was.created.id))
      const links = await linksOf(is.created.id)
      expect(links).toEqual(await linksOf(was.created.id))
      // links into the repository are looked at, as after every change of a page
      const checks = (await w.t.admin`select 1 from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${is.created.id}`) as unknown[]
      expect(checks.length > 0).toBe(links.some((l) => l.kind === 'code' && l.path !== null))
    })
  }

  test('with its sources: a file, lines of code and a conclusion, at the same places', async () => {
    const markdown = '## Overview\n\nCancelling an order.\n\n## Requirements\n\n### REQ-CO-001: Cancel an order\n\n#### Acceptance Criteria\n\n1. WHEN a customer cancels an order that is not shipped THE SYSTEM SHALL cancel it.\n2. IF the order is shipped THEN THE SYSTEM SHALL say so.\n\n## Out of scope\n\nReturns.\n'
    const make = async (old: boolean) => {
      const projectId = await aProject()
      const { file, repository } = await named(projectId)
      const sources: ProposalSource[] = [
        { anchor: 'REQ-CO-001.1', anchorText: 'WHEN a customer cancels an order that is not shipped THE SYSTEM SHALL cancel it.', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' },
        { anchor: 'REQ-CO-001.2', anchorText: 'IF the order is shipped THEN THE SYSTEM SHALL say so.', concluded: 'The button is gone once a parcel number is there.' },
        { anchor: 'REQ-CO-001.1', anchorText: 'WHEN a customer cancels an order that is not shipped THE SYSTEM SHALL cancel it.', code: linesOf(repository, 'src/cancel.ts') },
        { anchor: '#nowhere', anchorText: 'Nowhere', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' },
        // the same lines once more, as a later piece of the page named them: they have their place, and are not counted as left out
        { anchor: 'REQ-CO-001.1', anchorText: 'WHEN a customer cancels an order that is not shipped THE SYSTEM SHALL cancel it.', code: { ...linesOf(repository, 'src/cancel.ts'), checkedAt: '2027-01-05T09:00:00.000Z' } },
      ]
      const at = await proposed(projectId, [card({ title: 'Cancel an order', name: 'cancel-an-order', markdown, sources })])
      const applied = old ? await madeTheOldWay(at) : await created(at)
      const rows = (await sourcesOf(applied.created.id)).map(({ file: _file, ...row }) => row)
      return { rows, left: applied.sourcesLeft, id: applied.created.id }
    }
    const [was, is] = [await make(true), await make(false)]
    expect(is.rows).toEqual(was.rows)
    expect(is.rows.map((r) => [r.anchor, r.kind, r.active, r.gone])).toEqual([
      ['AC-CO-001.1', 'code', true, false],
      ['AC-CO-001.1', 'knowledge', true, false],
      ['AC-CO-001.2', 'conclusion', true, false],
    ])
    expect([is.left, was.left]).toEqual([1, 1])
    // the first version has them too, so what the page rested on is known from the start
    const [version] = (await w.t.admin`select jsonb_array_length(requirement_sources) as n from spec_document_versions where document_id = ${is.id}`) as Array<{ n: number }>
    expect(version!.n).toBe(3)
  })
})

// ── one step ────────────────────────────────────────────────────────────────

describe('one step', () => {
  test('history has one entry with the agent and the person, the activity one line, and the page is found at once', async () => {
    const projectId = await aProject()
    const at = await proposed(projectId, [card({ markdown: `## Overview\n\nThe ${secret} is kept.\n\n## Requirements\n\n- REQ-BA-001: WHEN a customer adds an item THE SYSTEM SHALL keep it for 30 days.\n` })])
    const { created: made } = await created(at)
    const versions = await api.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${made.id}/versions`)
    expect(versions.body.items).toHaveLength(1)
    expect(versions.body.items[0]).toMatchObject({ kind: 'auto', createdBy: P.editor.userId, authors: [{ id: P.editor.userId }], sources: ['agent'], agentChats: [at.chatId] })
    // a chat is its owner's: nobody else is told which one it was
    expect((await api.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${made.id}/versions`)).body.items[0].agentChats).toEqual([])
    const events = [...((await w.t.admin`select verb, source, actor_user_id as by, data->'by_agent' as agent from spec_activity where object_id = ${made.id} order by id`) as Array<Record<string, unknown>>)]
    expect(events).toEqual([{ verb: 'specs.project_document.created', source: 'person', by: P.editor.userId, agent: true }])
    const [rules] = (await w.t.admin`select count(*)::int as n from feature_rules where document_id = ${made.id} and gone_at is null`) as Array<{ n: number }>
    expect(rules!.n).toBe(1)
    const found = await api.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs-search?q=${encodeURIComponent(secret)}`)
    expect([found.status, JSON.stringify(found.body).includes(made.id)]).toEqual([200, true])
    const audit = (await w.t.admin`select details from audit_events where action = 'specs.agent_chat.proposal_applied' and target_id = ${at.chatId}`) as Array<{ details: Record<string, unknown> }>
    expect(audit.map((a) => [a.details.target_id, a.details.count, a.details.skipped_count])).toEqual([[made.id, 1, 0]])
  })

  test('whoever opens the page to edit it has the same text', async () => {
    const projectId = await aProject()
    const { created: made } = await created(await proposed(projectId, [card({})]))
    expect(await collab.readLiveDocument(A, made.id, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))).toBe((await stored(made.id))!.markdown)
  })

  /** Every query of an apply fails once, one after the other: the server stopped there. */
  const failing = (at: number, seen: string[]) => (db: Db): Db =>
    new Proxy(db, {
      get(target, key) {
        if (key !== 'withOrg') return Reflect.get(target, key)
        return (orgId: string, run: (tx: OrgTx) => Promise<unknown>, options: { name?: string }) =>
          target.withOrg(
            orgId,
            (tx) =>
              run(
                options?.name !== 'specs.agent_chat.apply' ? tx : new Proxy(tx, {
                  get(inner, name) {
                    if (name !== 'named') {
                      const value = Reflect.get(inner, name)
                      return typeof value === 'function' ? value.bind(inner) : value
                    }
                    return (query: string) => {
                      const nth = seen.push(query)
                      if (nth === at) throw new Error('the server stops here')
                      return inner.named(query)
                    }
                  },
                }),
              ),
            options as never,
          )
      },
    }) as Db

  test('200 tries with a failure somewhere on the way: no page, or a page with its text; and the next press makes it', async () => {
    const projectId = await aProject()
    const { file, repository } = await named(projectId)
    const kinds: Array<Partial<NewDocumentProposal>> = [
      { documentType: 'feature', markdown: '## Overview\n\nSee [other](other.md).\n\n## Requirements\n\n- REQ-FA-001: THE SYSTEM SHALL work.\n', sources: [{ anchor: 'REQ-FA-001', anchorText: 'THE SYSTEM SHALL work.', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }, { anchor: 'REQ-FA-001', anchorText: 'THE SYSTEM SHALL work.', code: linesOf(repository, 'src/a.ts') }] },
      { documentType: 'spec', specType: 'feature', flow: 'requirements-first', markdown: `## Introduction\n\nText.\n\n## Requirements\n\n${[1, 2].map((n) => `### Requirement ${n}: Part ${n}\n\n#### Acceptance Criteria\n\n1. WHEN asked THE SYSTEM SHALL answer.\n`).join('\n')}` },
      { documentType: 'system_design', scope: 'service', markdown: '## Parts\n\nOne part.\n' },
      { documentType: 'product', markdown: '## What\n\nA shop.\n' },
    ]
    const count = { tries: 0, empty: 0, failed: 0 }
    const at = new Set<string>()
    for (let round = 0; count.tries < 200; round++) {
      for (const [i, kind] of kinds.entries()) {
        const title = `Page ${round} ${i}`
        const answer = await proposed(projectId, [card({ ...kind, title, name: kind.documentType === 'spec' ? null : `page-${round}-${i}` })])
        // from the first query to the last, a different one each time
        for (let stop = 1 + (round % 3); ; stop += 3) {
          const seen: string[] = []
          through = failing(stop, seen)
          const res = await press(answer, 'p1', {}, P.editor, app())
          through = null
          count.tries++
          const pages = await pagesNamed(projectId, title)
          if (res.status === 200) {
            expect(pages.filter((p) => p.markdown.includes('## ')).length).toBeGreaterThan(0)
            break
          }
          count.failed++
          at.add(seen.at(-1)!)
          expect([res.status, pages.length]).toEqual([500, 0])
          count.empty += pages.length
        }
      }
    }
    expect(count.empty).toBe(0)
    expect(count.tries).toBeGreaterThanOrEqual(200)
    // on the way are the page, its version, its sources, its links and the mark on the card
    for (const query of ['specs.project_docs.insert', 'specs.spec.insert', 'specs.version.insert', 'specs.sources.insert', 'specs.agent_chat.proposal_applied']) expect([...at]).toContain(query)
  }, 600_000)

  test('a page of 100 KB is there within a second, also when the person changed all of it', async () => {
    const projectId = await aProject()
    const long = `## Overview\n\nA long page.\n\n## Requirements\n\n${Array.from({ length: 160 }, (_, i) => `### REQ-LO-${String(i + 1).padStart(3, '0')}: Part ${i + 1}\n\n**User Story:** As a customer, I want part ${i + 1}, so that the order of the week arrives in time.\n\n#### Acceptance Criteria\n\n${[1, 2, 3, 4, 5].map((n) => `${n}. WHEN a customer asks for part ${i + 1} the ${n}. time THE SYSTEM SHALL answer with what is there and say when the rest comes.`).join('\n')}\n`).join('\n')}`
    expect(Buffer.byteLength(long)).toBeGreaterThan(100_000)
    // the text of an agent has 20,000 characters at most, and making a page of it takes no longer than of the same text of a person
    const from = performance.now()
    expect(pageWithText('# Long\n', long, 'feature').leftOut).toEqual([])
    const composed = performance.now() - from
    // other suites work on the same machine: the quickest of three rounds says how long the work itself takes
    let p95 = Infinity
    for (let round = 0; round < 3 && p95 >= 1_000; round++) {
      const times: number[] = []
      for (let i = round * 20; i < (round + 1) * 20; i++) {
        const at = await proposed(projectId, [card({ title: `Long ${i}`, name: `long-${i}`, markdown: '## Overview\n\nShort.\n' })])
        const on = app()
        const from = performance.now()
        const res = await press(at, 'p1', { text: `# Long ${i}\n\n${long}` }, P.editor, on)
        times.push(performance.now() - from)
        expect(res.status).toBe(200)
      }
      times.sort((a, b) => a - b)
      p95 = Math.min(p95, times[18]!)
      console.log(`100 KB: composed in ${Math.round(composed)} ms; median ${Math.round(times[10]!)} ms, p95 ${Math.round(times[18]!)} ms`)
    }
    expect(p95).toBeLessThan(1_000)
  })
})

// ── what the person changed ─────────────────────────────────────────────────

describe('a text that the person changed before', () => {
  const TEXT = '## Overview\n\nCancelling.\n\n## Requirements\n\n- REQ-CH-001: WHEN a customer cancels THE SYSTEM SHALL cancel within 5 minutes.\n- REQ-CH-002: THE SYSTEM SHALL write an email.\n- REQ-CH-003: THE SYSTEM SHALL pay back at once.\n'
  const quote = 'An order can be cancelled until it is shipped.'

  test('a sentence and a requirement less: the page says what the person said, its sources follow, and those of what was left out are gone with it', async () => {
    const projectId = await aProject()
    const { file } = await named(projectId)
    const sources: ProposalSource[] = [
      { anchor: 'REQ-CH-001', anchorText: 'WHEN a customer cancels THE SYSTEM SHALL cancel within 5 minutes.', fileId: file, section: 'Orders', quote },
      { anchor: 'REQ-CH-002', anchorText: 'THE SYSTEM SHALL write an email.', fileId: file, section: 'Orders', quote },
      { anchor: 'REQ-CH-003', anchorText: 'THE SYSTEM SHALL pay back at once.', concluded: 'The button says so.' },
    ]
    const at = await proposed(projectId, [card({ title: 'Change', name: 'change', markdown: TEXT, sources })])
    const text = `# Change\n\n${TEXT.replace('within 5 minutes', 'within 10 minutes').replace('- REQ-CH-002: THE SYSTEM SHALL write an email.\n', '')}`
    const applied = await created(at, 'p1', { text })
    expect(applied).toMatchObject({ withText: true, textChanged: true, skipped: 0 })
    expect(applied.sourcesLeft).toBeUndefined()
    expect((await stored(applied.created.id))!.markdown.trimEnd()).toBe(text.trimEnd())
    const rows = await sourcesOf(applied.created.id)
    expect(rows.map((r) => [r.anchor, r.text, r.kind, r.gone])).toEqual([
      ['REQ-CH-001', 'WHEN a customer cancels THE SYSTEM SHALL cancel within 10 minutes.', 'knowledge', false],
      ['REQ-CH-003', 'THE SYSTEM SHALL pay back at once.', 'conclusion', false],
    ])
    // what the agent wrote stays on the card, and history has the page once
    const detail = await api.call(P.editor, 'GET', `/api/v1/orgs/${A}/agent-chats/${at.chatId}`)
    expect(detail.body.messages[1].proposals[0].markdown).toContain('within 5 minutes')
    expect(Number(((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${applied.created.id}`) as Array<{ n: number }>)[0]!.n)).toBe(1)
  })

  test('the same text sent back is no change', async () => {
    const projectId = await aProject()
    const applied = await created(await proposed(projectId, [card({ title: 'Same', name: 'same', markdown: TEXT })]), 'p1', { text: `# Same\n\n${TEXT}` })
    expect(applied.textChanged).toBeUndefined()
  })

  test('nothing left, too long, a wrong type, or another card: refused with the field, and nothing is made', async () => {
    const projectId = await aProject()
    const at = await proposed(projectId, [card({ title: 'Refused', name: 'refused', markdown: TEXT }), card({ documentType: 'note', title: 'Note', name: 'note.md', markdown: 'A note.' }), { kind: 'work_items', summary: 'One item', specId: null, items: [{ title: 'Do it' }] } as never])
    for (const text of ['', '  \n ', '# Refused\n']) {
      const res = await press(at, 'p1', { text })
      expect([res.status, res.body.error.code, res.text.includes('text')]).toEqual([400, 'validation_failed', true])
    }
    expect((await press(at, 'p1', { text: 'x'.repeat(AGENT_CHAT_LIMITS.pageTextChars + 1) })).status).toBe(400)
    expect((await press(at, 'p1', { text: 7 })).status).toBe(400)
    expect((await press(at, 'p1', { words: 'x' })).status).toBe(400)
    expect((await press(at, 'p1', { text: 'x'.repeat(1024 * 1024) })).status).toBe(413)
    for (const other of ['p2', 'p3']) expect(await code(press(at, other, { text: 'x' }))).toEqual([400, 'validation_failed'])
    flags.fullDepth = false
    expect(await code(press(at, 'p1', { text: 'x' }))).toEqual([400, 'validation_failed'])
    flags.fullDepth = true
    expect(await pagesNamed(projectId, 'Refused')).toEqual([])
    // the card is as it was
    expect((await created(at)).withText).toBe(true)
  })
})

// ── who, and what changed since ─────────────────────────────────────────────

describe('who may, and what changed since', () => {
  test('whoever may make a page takes its text over; a viewer and somebody of another organisation make nothing', async () => {
    const projectId = await aProject()
    const mine = await proposed(projectId, [card({ title: 'Mine', name: 'mine' })], P.viewer)
    expect(await code(press(mine, 'p1', {}, P.viewer))).toEqual([403, 'forbidden'])
    const editors = await proposed(projectId, [card({ title: 'Theirs', name: 'theirs' })])
    // a chat is its owner's
    for (const who of [P.viewer, P.other, P.owner]) expect(await code(press(editors, 'p1', {}, who))).toEqual([404, 'not_found'])
    expect(await code(press(editors, 'p1', {}, P.outsider))).toEqual([404, 'not_found'])
    expect([await pagesNamed(projectId, 'Mine'), await pagesNamed(projectId, 'Theirs')]).toEqual([[], []])
    // a role that was taken away since
    await inA((tx) => putMember(tx, ctx, by(P.owner), projectId, P.editor.userId, 'viewer'))
    expect(await code(press(editors))).toEqual([403, 'forbidden'])
    expect(await pagesNamed(projectId, 'Theirs')).toEqual([])
  })

  test('two presses at the same moment, and two chats with the same page: one page', async () => {
    const projectId = await aProject()
    const at = await proposed(projectId, [card({ title: 'Once', name: 'once' })])
    const both = await Promise.all([press(at), press(at), press(at)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409, 409])
    expect(both.filter((r) => r.status === 409).map((r) => r.body.error.code)).toEqual(['proposal_applied', 'proposal_applied'])
    const [one, two] = [await proposed(projectId, [card({ title: 'Twice', name: 'twice' })]), await proposed(projectId, [card({ title: 'Twice', name: 'twice' })], P.other)]
    const pressed = await Promise.all([press(one), press(two, 'p1', {}, P.other)])
    expect(pressed.map((r) => r.status).sort()).toEqual([200, 409])
    expect(pressed.find((r) => r.status === 409)!.body.error.code).toBe('name_taken')
    expect([(await pagesNamed(projectId, 'Once')).length, (await pagesNamed(projectId, 'Twice')).length]).toEqual([1, 1])
  })

  test('a week later: its place in the tree is gone, a name is taken, a file is deleted, the project is full', async () => {
    const projectId = await aProject()
    const { file } = await named(projectId)
    const parent = await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'feature', name: 'orders', title: 'Orders', titleOnly: true }))
    const source: ProposalSource = { anchor: '#overview', anchorText: 'Overview', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }
    const at = await proposed(projectId, [
      card({ title: 'Below', name: 'below', parent: 'orders', sources: [source] }),
      card({ title: 'Alone', name: 'alone', parent: 'orders' }),
      card({ title: 'Taken', name: 'taken' }),
      card({ title: 'Full', name: 'full' }),
    ])
    expect((await stored((await created(at, 'p1')).created.id))!.parent).toBe(parent.id)
    // sources and places are looked at when somebody presses
    await w.t.admin`update spec_agent_chat_messages set created_at = created_at - interval '7 days' where chat_id = ${at.chatId}`
    await w.t.admin`update spec_agent_chats set created_at = created_at - interval '7 days', updated_at = updated_at - interval '7 days' where id = ${at.chatId}`
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${file}`
    await w.t.admin`update spec_documents set parent_id = null where parent_id = ${parent.id}`
    await inA((tx) => deleteProjectDoc(tx, ctx, by(P.owner), parent.id))
    const alone = await stored((await created(at, 'p2')).created.id)
    expect([alone!.parent, alone!.markdown.includes('What it is.')]).toEqual([null, true])
    await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'feature', name: 'taken', title: 'Taken', titleOnly: true }))
    expect(await code(press(at, 'p3'))).toEqual([409, 'name_taken'])
    const most = api.deps.config.specs.maxDocumentsPerProject
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      select gen_random_uuid(), ${A}, ${projectId}, 'steering', 'filler-' || n, 'Filler ' || n, '', ${'0'.repeat(64)}, 0 from generate_series(1, ${most}) n`
    expect(await code(press(at, 'p4'))).toEqual([422, 'limit_reached'])
    expect((await pagesNamed(projectId, 'Taken')).map((p) => p.markdown)).toEqual(['# Taken\n'])
    expect(await pagesNamed(projectId, 'Full')).toEqual([])
  })

  test('a source that is gone by now is left out and counted; the page is made', async () => {
    const projectId = await aProject()
    const { file } = await named(projectId)
    const at = await proposed(projectId, [card({ title: 'Without', name: 'without', sources: [{ anchor: '#overview', anchorText: 'Overview', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }] })])
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${file}`
    const applied = await created(at)
    expect([applied.sourcesLeft, await sourcesOf(applied.created.id)]).toEqual([1, []])
  })

  test('pages of one answer that link to each other: the link opens as soon as both are there, whichever was made first', async () => {
    const projectId = await aProject()
    const at = await proposed(projectId, [
      card({ title: 'First', name: 'first', markdown: '## Overview\n\nThen [the second](second.md).\n' }),
      card({ title: 'Second', name: 'second', markdown: '## Overview\n\nAfter [the first](first.md).\n' }),
    ])
    const first = await created(at, 'p1')
    expect((await linksOf(first.created.id)).map((l) => [l.href, l.found])).toEqual([['second.md', false]])
    const second = await created(at, 'p2')
    expect((await linksOf(second.created.id)).map((l) => [l.href, l.found])).toEqual([['first.md', true]])
    expect((await linksOf(first.created.id)).map((l) => [l.href, l.found])).toEqual([['second.md', true]])
  })

  test('with specs.full_depth off a new page is made as before: its title, and its text as suggestions', async () => {
    const projectId = await aProject()
    flags.fullDepth = false
    const applied = await created(await proposed(projectId, [card({ title: 'As before', name: 'as-before' })]))
    expect([applied.withText, applied.suggestionIds?.length]).toEqual([undefined, 1])
    expect((await stored(applied.created.id))!.markdown).toBe('# As before\n')
  })
})

// ── the list of pages that wait, and the page before it is made ─────────────

describe('the pages that wait for a person', () => {
  /** The routes ask the switch themselves, and a new app has not read what is stored yet. */
  const get = async (who: Person, path: string) => {
    const on = app()
    await on.deps.flags.refresh()
    return on.call(who, 'GET', `/api/v1/orgs/${A}/${path}`)
  }
  const list = async (at: Pick<Answer, 'chatId'> & { messageId?: string }, who: Person = P.editor) => {
    const res = await get(who, `agent-chats/${at.chatId}/pages${at.messageId ? `?messageId=${at.messageId}` : ''}`)
    return { status: res.status, body: res.body, pages: res.status === 200 ? PagesToTake.parse(res.body) : null }
  }
  const read = async (at: Pick<Answer, 'chatId' | 'messageId'>, proposalId = 'p1', who: Person = P.editor) => {
    const res = await get(who, `agent-chats/${at.chatId}/messages/${at.messageId}/pages/${proposalId}`)
    return { status: res.status, body: res.body, page: res.status === 200 ? PageToTakeText.parse(res.body) : null }
  }
  const rule = (id: string, words: string) => `### ${id}: ${words}\n\n#### Acceptance Criteria\n\n1. WHEN an order is paid THE SYSTEM SHALL ship it.\n\n`
  const TEXT = `## Overview\n\nWhat it is.\n\n## Requirements\n\n${rule('REQ-WT-001', 'THE SYSTEM SHALL ship a paid order.')}`
  /** An open point of the project, by the name with which an agent names it. */
  const aPoint = async (projectId: string, number: number, kind: 'contradiction' | 'assumption', title: string) => {
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${number}, ${kind}, 'open', ${title}, 'person', ${P.owner.userId})`
    return `OP-${number}`
  }

  test('what a flag is given for, the most important page on top, and a feature after the one it goes under', async () => {
    const projectId = await aProject()
    const { file } = await named(projectId)
    const gone = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Old handbook.md', createdBy: P.owner.userId, chunks: [{ path: ['Orders'], text: 'Orders are sent by post.' }] })
    const [against, assumed] = [await aPoint(projectId, 1, 'contradiction', 'Is a paid order shipped at once?'), await aPoint(projectId, 2, 'assumption', 'Every order is paid by card')]
    const at = { anchor: 'REQ-WT-001', anchorText: 'THE SYSTEM SHALL ship a paid order.' }
    const answer = await proposed(projectId, [
      card({ title: 'Clean', name: 'clean', markdown: TEXT, sources: [{ ...at, fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }], sourceCount: 1 }),
      card({ title: 'Assumed', name: 'assumed', markdown: TEXT, sources: [{ ...at, point: assumed }], sourceCount: 1 }),
      card({ title: 'Empty', name: 'empty', markdown: `${TEXT}\n## Limits\n\n_What it may not do._\n\n## Errors\n` }),
      card({ title: 'Against', name: 'against', markdown: TEXT, sources: [{ ...at, point: against }], sourceCount: 1 }),
      card({ title: 'Lost', name: 'lost', markdown: TEXT, sources: [{ ...at, fileId: gone, section: 'Orders', quote: 'Orders are sent by post.' }], sourceCount: 1 }),
      card({ title: 'Below', name: 'below', parent: 'above', markdown: TEXT }),
      card({ title: 'Above', name: 'above', markdown: TEXT }),
    ])
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${gone}`
    const { pages } = await list(answer)
    expect(pages).toMatchObject({ projectId, more: 0, mayTake: true, whoMay: [] })
    expect(pages!.items.map((p) => [p.title, p.flag?.kind ?? null, p.flag?.reason ?? null, p.flag?.text ?? null, p.flags, p.state])).toEqual([
      ['Against', 'contradicts', 'point', 'Is a paid order shipped at once?', 1, 'waits'],
      ['Empty', 'missing', 'sections', 'Limits', 2, 'waits'],
      ['Lost', 'missing', 'sources', 'Orders', 1, 'waits'],
      ['Assumed', 'unclear', 'point', 'Every order is paid by card', 1, 'waits'],
      ['Clean', null, null, null, 0, 'waits'],
      ['Above', null, null, null, 0, 'waits'],
      ['Below', null, null, null, 0, 'waits'],
    ])
    expect(pages!.items.find((p) => p.title === 'Below')!.under).toBe('Above')
    expect(pages!.items.find((p) => p.title === 'Clean')).toMatchObject({ requirements: 1, criteria: 1, sources: 1, code: 0, checking: 0, created: null, of: null, chatId: answer.chatId, messageId: answer.messageId })
    const lost = (await read(answer, pages!.items[2]!.proposalId)).page!
    expect(lost.flags).toEqual([{ kind: 'missing', reason: 'sources', anchor: 'REQ-WT-001', text: 'Orders' }])
  })

  test('the page that is shown is the page that is made, with what it rests on; and a reading changes nothing', async () => {
    const projectId = await aProject()
    const { file, repository } = await named(projectId)
    const at = { anchor: 'REQ-WT-001', anchorText: 'THE SYSTEM SHALL ship a paid order.' }
    const answer = await proposed(projectId, [
      card({ title: 'Shown', name: 'shown', markdown: TEXT, sources: [{ ...at, fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }, { ...at, code: linesOf(repository, 'src/order.ts') }, { ...at, concluded: 'Nothing else calls it.' }], sourceCount: 2, evidenceCount: 1 }),
    ])
    const before = JSON.stringify(await w.t.admin`select proposals from spec_agent_chat_messages where id = ${answer.messageId}`)
    const { page } = await read(answer)
    expect(page).toMatchObject({ kind: 'feature', leftOut: [], flags: [], page: { title: 'Shown', state: 'waits', sources: 2, code: 1 } })
    expect(page!.sources.map((s) => [s.anchor, s.kind, s.name, s.section, s.quote])).toEqual([
      ['REQ-WT-001', 'knowledge', 'Handbook.md', 'Orders', 'An order can be cancelled until it is shipped.'],
      ['REQ-WT-001', 'code', expect.stringContaining('src/order.ts'), null, 'if (order.shipped) throw new Shipped()'],
      ['REQ-WT-001', 'conclusion', null, null, 'Nothing else calls it.'],
    ])
    expect(await pagesNamed(projectId, 'Shown')).toEqual([])
    expect(JSON.stringify(await w.t.admin`select proposals from spec_agent_chat_messages where id = ${answer.messageId}`)).toBe(before)
    const applied = await created(answer)
    expect((await stored(applied.created.id))!.markdown).toBe(page!.markdown)
    const after = await list(answer)
    expect(after.pages!.items).toMatchObject([{ state: 'taken', created: { id: applied.created.id }, flag: null, flags: 0 }])
  })

  test('how a page stands: being written, waiting, there, given another name, deleted; a page of before whose text waits', async () => {
    const projectId = await aProject()
    const chat = await app().call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
    const chatId = chat.body.chat.id as string
    const sent = await app().call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages`, { text: 'Write the pages' })
    const messageId = sent.body.messageId as string
    for (const n of [1, 2, 3, 4]) await inA((tx) => addTurnProposal(tx, messageId, card({ title: `Page ${n}`, name: `page-${n}`, markdown: TEXT })), P.editor)
    await inA((tx) => addTurnProposal(tx, messageId, { kind: 'document', documentType: 'note', title: 'A note', summary: 'No page', name: null, specType: null, flow: null, scope: null, markdown: 'Text.' }), P.editor)
    expect((await list({ chatId })).pages!.items.map((p) => [p.title, p.state])).toEqual([1, 2, 3, 4].map((n) => [`Page ${n}`, 'writing']))
    await finishTurn(env, { orgId: A, messageId, status: 'done', text: 'Here.', usage: { costUsd: 0 } })
    const at = { chatId, messageId }
    const [, second, third] = [await created(at, 'p1'), await created(at, 'p2'), await created(at, 'p3')]
    flags.fullDepth = false
    const fourth = await created(at, 'p4')
    flags.fullDepth = true
    await w.t.admin`update spec_documents set title = 'Another name' where id = ${second.created.id}`
    await inA(async (tx) => deleteProjectDoc(tx, ctx, by(P.owner), third.created.id))
    const { pages } = await list(at)
    expect(pages!.items.map((p) => [p.title, p.state, p.created !== null, p.suggestionIds.length > 0])).toEqual([
      ['Page 4', 'text_waits', true, true],
      ['Page 1', 'taken', true, false],
      ['Another name', 'taken', true, false],
      ['Page 3', 'gone', false, false],
    ])
    // its text is taken over by accepting it, as before
    const page4 = (await read(at, 'p4')).page!
    expect(page4.markdown).toContain('THE SYSTEM SHALL ship a paid order.')
    const out = await decideSuggestions(env.suggestions, by(P.editor), A, fourth.created.id, { decision: 'accept', ids: pages!.items[0]!.suggestionIds })
    expect(out.skipped).toEqual([])
    expect((await stored(fourth.created.id))!.markdown).toBe(page4.markdown)
    expect((await list(at)).pages!.items.map((p) => p.state)).toEqual(['taken', 'taken', 'taken', 'gone'])
  })

  test('only the person of the chat: 404 for a colleague and for another organisation, 403 while the switch is off, and a viewer is told who may', async () => {
    const projectId = await aProject()
    const at = await proposed(projectId, [card({ title: 'Mine', name: 'mine', markdown: TEXT })])
    const theirs = await proposed(projectId, [card({ title: 'Not yours', name: 'not-yours', markdown: TEXT })], P.other)
    for (const who of [P.other, P.owner, P.viewer, P.outsider]) expect([(await list(at, who)).status, (await read(at, 'p1', who)).status]).toEqual([404, 404])
    expect([(await read(at, 'p9')).status, (await read({ chatId: at.chatId, messageId: theirs.messageId })).status]).toEqual([404, 404])
    expect((await list({ chatId: at.chatId, messageId: theirs.messageId })).pages!.items).toEqual([])
    expect((await get(P.editor, `agent-chats/${at.chatId}/pages?of=x`)).status).toBe(400)
    // a viewer has a chat of their own, and may not create a page
    const seen = await proposed(projectId, [card({ title: 'Seen', name: 'seen', markdown: TEXT })], P.viewer)
    expect((await list(seen, P.viewer)).pages).toMatchObject({ mayTake: false, items: [{ title: 'Seen', state: 'waits' }] })
    const names = (await list(seen, P.viewer)).pages!.whoMay
    expect(names.length).toBeGreaterThan(0)
    const viewer = ((await w.t.admin`select display_name as name from users where id = ${P.viewer.userId}`) as Array<{ name: string }>)[0]!.name
    expect(names).not.toContain(viewer)
    expect(await code(press(seen, 'p1', {}, P.viewer))).toEqual([403, 'forbidden'])
    // the routes' own switch, as an organisation has it
    await routesOn(false)
    try {
      const answers = [`agent-chats/${at.chatId}/pages`, `agent-chats/${at.chatId}/messages/${at.messageId}/pages/p1`, `spec-projects/${projectId}/recovery-runs/${Bun.randomUUIDv7()}/pages`]
      for (const path of answers) expect((await get(P.editor, path)).body.error?.code).toBe('feature_disabled')
    } finally {
      await routesOn(true)
    }
    expect((await list(at)).status).toBe(200)
  })

  test('the pages of a long run: each with what the check of its rules found, the second page of one thing, and nothing of what a colleague was told', async () => {
    const projectId = await aProject()
    const { repository } = await named(projectId)
    const mine = await proposed(projectId, [
      card({ title: 'Orders', name: 'orders', markdown: TEXT }),
      card({ title: 'Orders again', name: 'orders-again', markdown: TEXT }),
      card({ title: 'Checked', name: 'checked', markdown: TEXT }),
      card({ title: 'Not of the run', name: 'apart', markdown: TEXT }),
    ])
    const theirs = await proposed(projectId, [card({ title: 'Of a colleague', name: 'colleague', summary: secret, markdown: `${TEXT}\n${secret}\n` })], P.other)
    const runId = await inA(async (tx) => {
      const run = await createRecoveryRun(w.t.db, tx, ctx, by(P.owner), { enabled: true, treeOn: false, mayCheck: true, mayPlan: true, maySetBudget: true }, projectId, { budgetUsd: 7 })
      await writeRecoveryRun(tx, { ...run, state: 'planned' }, new Date(w.clock.now))
      const area = Bun.randomUUIDv7()
      await insertRecoveryAreas(tx, run, [{ id: area, repositoryId: repository, repositoryName: 'acme/shop', position: 1, name: 'Shop', paths: [{ path: 'src/', files: 1 }], files: 1, state: 'waiting', reason: null, commitSha: 'a'.repeat(40) }], new Date(w.clock.now))
      const page = async (name: string, title: string, messageId: string, proposalId: string) => {
        const id = Bun.randomUUIDv7()
        await tx.named('test.run_document')`insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id) values (${id}, ${A}, ${run.id}, ${area}, 'feature', ${name}, ${title}, ${title.toLowerCase()}, ${messageId}, ${proposalId})`
        return id
      }
      await page('orders', 'Orders', mine.messageId, 'p1')
      await page('orders-again', 'Orders again', mine.messageId, 'p2')
      const checked = await page('checked', 'Checked', mine.messageId, 'p3')
      await page('colleague', 'Of a colleague', theirs.messageId, 'p1')
      const key = (n: number) => String(n).repeat(64)
      const verdict = (n: number, state: string, said: string | null, words: string) => tx.named('test.rule_verdict')`
        insert into rule_verdicts (id, org_id, project_id, run_id, recovery_document_id, position, anchor, under, rule_text, before_key, wording_key, code_key, state, verdict, reason)
        values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${run.id}, ${checked}, ${n}, ${`REQ-WT-00${n}`}, 'Requirements', ${words}, ${key(n)}, ${key(n)}, ${key(n)}, ${state}, ${said}, ${state === 'person' ? 'rounds' : null})`
      await verdict(1, 'person', 'wrong', 'A paid order is shipped.')
      await verdict(2, 'person', 'cannot_tell', 'An order is kept for a year.')
      await verdict(3, 'check', null, 'An order has a number.')
      await verdict(4, 'agrees', 'agrees', 'An order has a date.')
      const feature = (name: string, title: string) => ({ name, title })
      await tx.named('test.merge')`
        insert into recovery_jobs (id, org_id, project_id, run_id, kind, message_id, state, max_cost_usd, lease_until, merges, finished_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${run.id}, 'merge', ${Bun.randomUUIDv7()}, 'done', 1, now(), ${JSON.stringify([{ keep: feature('orders', 'Orders'), drop: feature('orders-again', 'Orders again'), reason: 'The same page' }])}::text::jsonb, now())`
      return run.id
    })
    const pagesOf = async (who: Person, run = runId) => get(who, `spec-projects/${projectId}/recovery-runs/${run}/pages`)
    const res = await pagesOf(P.editor)
    const pages = PagesToTake.parse(res.body)
    expect(pages).toMatchObject({ projectId, title: null, more: 0, mayTake: true })
    expect(pages.items.map((p) => [p.title, p.state, p.flag?.kind ?? null, p.flag?.reason ?? null, p.flag?.text ?? null, p.flags, p.checking])).toEqual([
      ['Checked', 'waits', 'unclear', 'rule', 'An order is kept for a year.', 2, 1],
      ['Orders again', 'waits', 'twice', 'twice', 'Orders', 1, 0],
      ['Orders', 'waits', null, null, null, 0, 0],
      ['Of a colleague', 'not_yours', null, null, null, 0, 0],
    ])
    expect((await read(mine, 'p3')).page!.flags.map((f) => [f.kind, f.reason, f.anchor, f.text])).toEqual([
      ['unclear', 'rule', 'REQ-WT-002', 'An order is kept for a year.'],
      ['differs', 'rule', 'REQ-WT-001', 'A paid order is shipped.'],
    ])
    const other = pages.items.find((p) => p.state === 'not_yours')!
    expect(other).toMatchObject({ summary: '', requirements: 0, criteria: 0, sources: 0, of: { id: P.other.userId } })
    expect(res.text).not.toContain(secret)
    // the colleague sees the same run the other way round
    const turned = PagesToTake.parse((await pagesOf(P.other)).body)
    expect(turned.items.map((p) => p.state).sort()).toEqual(['not_yours', 'not_yours', 'not_yours', 'waits'])
    // a viewer is told who has the pages, and not that everybody who may write could take them over
    const names = (await w.t.admin`select display_name as name from users where id in (${P.editor.userId}, ${P.other.userId})`) as Array<{ name: string }>
    const seen = PagesToTake.parse((await pagesOf(P.viewer)).body)
    expect([seen.mayTake, seen.whoMay.toSorted()]).toEqual([false, names.map((n) => n.name).toSorted()])
    // a page that the colleague made is a page of the project
    const made = await created(theirs, 'p1', {}, P.other)
    expect(PagesToTake.parse((await pagesOf(P.editor)).body).items.find((p) => p.title === 'Of a colleague')).toMatchObject({ state: 'taken', created: { id: made.created.id } })
    expect([(await pagesOf(P.outsider)).status, (await pagesOf(P.editor, Bun.randomUUIDv7())).status]).toEqual([404, 404])
    // nobody waits for a check of a run that is over: what it found stays
    await w.t.admin`update recovery_runs set state = 'stopped', ended_at = now(), budget_usd = coalesce(budget_usd, 7) where id = ${runId}`
    expect(PagesToTake.parse((await pagesOf(P.editor)).body).items.find((p) => p.title === 'Checked')).toMatchObject({ checking: 0, flags: 2 })
    // a chat that was deleted: its pages are nobody's to take over
    await w.t.admin`update spec_agent_chats set deleted_at = now() where id = ${mine.chatId}`
    expect(PagesToTake.parse((await pagesOf(P.editor)).body).items.filter((p) => p.state === 'not_yours').map((p) => p.chatId)).toEqual([null, null, null])
  })

  test('60 pages with 30 rules and 10 sources each are listed in under a second', async () => {
    const projectId = await aProject()
    const { file } = await named(projectId)
    const id = (n: number) => `REQ-MANY-${String(n).padStart(3, '0')}`
    const rules = Array.from({ length: 30 }, (_, i) => rule(id(i + 1), `THE SYSTEM SHALL do thing ${i + 1} for an order that somebody has paid for.`))
    const sources = Array.from({ length: 10 }, (_, i) => ({ anchor: id(i + 1), anchorText: `THE SYSTEM SHALL do thing ${i + 1} for an order that somebody has paid for.`, fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }))
    const chat = await app().call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
    const chatId = chat.body.chat.id as string
    const page = (i: number) => ({ ...card({ title: `Page ${i}`, name: `many-${i}`, markdown: `## Overview\n\nIt is.\n\n## Requirements\n\n${rules.join('')}`, sources, sourceCount: 10 }), applied: null })
    for (let a = 0; a < 6; a++) {
      await w.t.admin`
        insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, proposals, max_cost_usd, cost_usd, finished_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${chatId}, 'agent', 'Here.', 'done', ${JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ ...page(a * 10 + i), id: `p${i + 1}` })))}::text::jsonb, 1, 0.1, now())`
    }
    await list({ chatId })
    const took: number[] = []
    for (let i = 0; i < 5; i++) {
      const start = performance.now()
      expect((await list({ chatId })).pages!.items).toHaveLength(60)
      took.push(performance.now() - start)
    }
    console.log(`60 pages: ${took.map(Math.round).join(', ')} ms`)
    expect(took.sort((a, b) => a - b)[2]!).toBeLessThan(1_000)
  })
})
