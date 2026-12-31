/**
 * NXT-1: what the integration tests of the actions in other systems share, over the world of the trackers' tests: a made-up Confluence beside
 * the made-up trackers, people with accounts of their own there, a scripted agent, and a worker that runs the jobs of the writing one by one,
 * whose clock a test moves.
 */
import { expect } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { FEEDBACK_KEY_PATTERN, FeedbackAnswer, KNOWLEDGE_CONNECTION_RIGHTS, OutsideAction, OutsideActionAccount, OutsideActionAccounts, OutsideActionKinds, OutsideList, OutsideLists, OUTSIDE_ACTION_KINDS, OUTSIDE_ACTION_RIGHTS, type OutsideActionKind, type OutsideLookBody } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../../test/fakes/fake-confluence.ts'
import { jiraText } from '../../../../test/fakes/fake-jira.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { scriptedJobs, type ScriptedJobs } from '../../../../test/helpers/scripted-jobs.ts'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { A, add, answers, azureOrg, boards, capture, clear, closeWorld, cloud, connect, connections, drain, github, gitlab, openWorld, own, P, project, rateLimitStore, server, w, type Job } from '../../../trackers/__tests__/trackers-world.ts'
import { OUTSIDE_DO_JOB, OUTSIDE_LOOK_JOB } from '../do.ts'
import { registerOutsideActionsJobs, startOutsideActions } from '../env.ts'

export { A, answers, capture, cloud, connect, drain, own, P, project, server, w }

export type Who = 'owner' | 'admin' | 'editor' | 'viewer' | 'outsider'
export type System = 'cloud' | 'own' | 'azure' | 'github' | 'gitlab' | 'wiki'
export const NAMES = { owner: 'Olivia Owner', admin: 'Adam Admin', editor: 'Eddie Editor', viewer: 'Victor Viewer' } as const
/** What the switches say; what is not here is as in every test. */
export const on: Record<string, boolean> = {}
export let app: WorldApp
export let agent: ScriptedJobs
export let wiki: FakeConfluence
export let handbook: ConfluenceSpace
let deps: AppDeps
const registry = new JobRegistry()
const WIKI_READER = `made-up-wiki-${crypto.randomUUID()}`

/** Another Confluence, with nothing but a space and its first page. */
export function wikiOf(product: 'cloud' | 'datacenter'): void {
  wiki = createFakeConfluence({ product, now: () => w?.clock.now ?? 0 })
  handbook = wiki.space('SHOP', 'Shop handbook')
  handbook.addPage({ title: 'Home' })
  wiki.token(WIKI_READER, { account: wiki.person('Reader', 'reader@fabrikam.test'), ...(product === 'cloud' ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] } : {}) })
}

export async function openOutside(name: string): Promise<void> {
  wikiOf('cloud')
  await openWorld(name, undefined, () => [wiki])
  for (const [who, called] of Object.entries(NAMES)) await w.t.admin`update users set display_name = ${called} where id = ${P[who as 'owner'].userId}`
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => on[key] ?? w.deps.flags.isEnabled(key, who)
  const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
  await shareAiConnection(w, P.owner, A)
  agent = await scriptedJobs({ ...w, deps: { ...w.deps, knowledgeConnections: connections, flags } }, startOutsideActions)
  deps = agent.deps
  app = w.app({ deps: { knowledgeConnections: connections, rateLimitStore, flags, logger: capture.logger } })
  registerOutsideActionsJobs(registry, { ...deps, logger: capture.logger })
}
export async function closeOutside(): Promise<void> {
  await agent?.close()
  await closeWorld()
}
/** Nothing is on a list, nobody has an account over there, and the switches are on. */
export async function clearOutside(): Promise<void> {
  await agent.reset()
  await w.t.admin`delete from outside_action_lists`
  await w.t.admin`delete from outside_action_kinds`
  await w.t.admin`delete from knowledge_files`
  await w.t.admin`delete from knowledge_sources`
  await w.t.admin`delete from feedback_items`
  await w.t.admin`delete from notifications`
  await clear()
  wikiOf('cloud')
  await stayIn()
  for (const key of Object.keys(on)) delete on[key]
  on['specs.outside_actions'] = true
  agent.requests.length = 0
  agent.script = () => answer([])
  await allow([...OUTSIDE_ACTION_KINDS])
}

/** The people stay signed in, also when the clock goes on. */
async function stayIn(): Promise<void> {
  const late = new Date(w.clock.now + 400 * 86_400_000)
  await w.t.admin`update user_sessions set last_seen_at = ${new Date(w.clock.now)}, idle_expires_at = ${late}, absolute_expires_at = ${late}`
}
export async function daysLater(days: number): Promise<void> {
  w.clock.now += days * 86_400_000
  await stayIn()
}

// ── the API ──────────────────────────────────────────────────────────────────

export const lists = (projectId = project, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/outside-actions`
export const listAt = (listId: string, more = '') => `${lists()}/${listId}${more}`
export const entryAt = (e: { listId: string; id: string }, more = '') => listAt(e.listId, `/entries/${e.id}${more}`)
export const kindsPath = (orgId = A) => `/api/v1/orgs/${orgId}/outside-action-kinds`
export const accountsPath = (connectionId = '', orgId = A) => `/api/v1/orgs/${orgId}/outside-action-accounts${connectionId && `/${connectionId}`}`

/** An answer that is none of the contract's is a mistake. */
export async function call(who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const a = await app.call(who, method, path, body)
  answers.push(a.text)
  if (a.status >= 500) throw new Error(`${method} ${path} answered ${a.text}: ${capture.lines.slice(-3).join(' | ')}`)
  if (a.status >= 300) return a
  const schema = path.includes('/feedback/') ? FeedbackAnswer : path.includes('/entries/') ? OutsideAction : path.includes('-kinds') ? OutsideActionKinds : path.includes('-accounts') ? (method === 'PUT' ? OutsideActionAccount : OutsideActionAccounts) : method === 'GET' && path.replace(/\?.*/, '').endsWith('/outside-actions') ? OutsideLists : OutsideList
  schema.parse(a.body)
  return a
}
async function ok<T>(who: Person, method: string, path: string, body?: unknown, status = 200): Promise<T> {
  const a = await call(who, method, path, body)
  if (a.status !== status) throw new Error(`${method} ${path} answered ${a.status} ${a.text}`)
  return a.body as T
}
export const refusal = (a: Answer) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.[0]?.path ?? null]

export const allow = (kinds: OutsideActionKind[], who = P.owner) => ok<OutsideActionKinds>(who, 'PUT', kindsPath(), { kinds })
export const list = (listId: string, who = P.editor) => ok<OutsideList>(who, 'GET', listAt(listId))
export const listed = (who = P.editor) => ok<OutsideLists>(who, 'GET', lists())
export type Entry = OutsideAction & { listId: string }
export const entriesOf = (l: OutsideList): Entry[] => l.entries.map((e) => ({ ...e, listId: l.id }))
export const now = async (e: Entry, who = P.editor): Promise<Entry> => entriesOf(await list(e.listId, who)).find((x) => x.id === e.id)!

/** An agent looks what follows, and the list as it is afterwards. */
export async function look(body: OutsideLookBody, who = P.editor): Promise<OutsideList> {
  const l = await ok<OutsideList>(who, 'POST', lists(), body, 201)
  expect(l.state).toBe('looking')
  await agent.settle()
  return list(l.id, who)
}
const seen = (e: Entry) => ({ id: e.id, version: e.version, digest: e.digest })
/** Says yes to what was shown. */
export const yes = (entries: Entry | readonly Entry[], who = P.editor) => {
  const all = 'id' in entries ? [entries] : entries
  return call(who, 'POST', listAt(all[0]!.listId, '/approve'), { entries: all.map(seen) })
}
export async function approve(entries: Entry | readonly Entry[], who = P.editor): Promise<void> {
  const a = await yes(entries, who)
  if (a.status !== 200) throw new Error(`the yes answered ${a.status} ${a.text}`)
}

// ── the accounts there ───────────────────────────────────────────────────────

const MAILS: Record<Who, string> = { owner: 'olivia@fabrikam.test', admin: 'adam@fabrikam.test', editor: 'eddie@fabrikam.test', viewer: 'victor@fabrikam.test', outsider: 'grace@fabrikam.test' }
/** The tokens that people gave, which are in no answer, log line or audit entry. */
export const secrets: string[] = []
/** The rights that the page asks for, or those of them that only read. */
const rightsOf = (kind: 'jira_cloud' | 'confluence_cloud', reads = false) => OUTSIDE_ACTION_RIGHTS[kind].filter((r) => !reads || !r.startsWith('write:'))
/** Somebody's account in a system, with a token of theirs that may write. */
export function tokenIn(of: System, who: Who, o: { reads?: boolean } = {}): string {
  const token = `made-up-${who}-${crypto.randomUUID()}`
  secrets.push(token)
  const name = who === 'outsider' ? 'Grace' : NAMES[who]
  const [mail, login] = [MAILS[who], MAILS[who].split('@')[0]!]
  switch (of) {
    case 'cloud':
    case 'own':
      (of === 'cloud' ? cloud : own).token(token, { account: (of === 'cloud' ? cloud : own).person(name, mail, { editor: !o.reads }), ...(of === 'cloud' ? { scopes: rightsOf('jira_cloud', o.reads) } : {}) })
      break
    case 'wiki':
      wiki.token(token, { account: wiki.person(name, mail, { writes: o.reads ? [] : ['SHOP'] }), ...(wiki.product === 'cloud' ? { scopes: rightsOf('confluence_cloud', o.reads) } : {}) })
      break
    case 'azure':
      boards.person(name, mail)
      azureOrg.user(mail, { level: 'express', projects: { Shop: o.reads ? 'reader' : 'contributor' } })
      azureOrg.token(token, { person: mail, scopes: o.reads ? ['vso.project', 'vso.work'] : [...OUTSIDE_ACTION_RIGHTS.azure_devops] })
      break
    case 'github':
      github.person(login, { name })
      github.role('fabrikam/shop', login, o.reads ? 'READ' : 'WRITE')
      github.token(token, { person: login, issues: o.reads ? 'read' : 'write' })
      break
    case 'gitlab':
      gitlab.person(name, login)
      gitlab.role('fabrikam/shop', login, o.reads ? 'guest' : 'developer')
      gitlab.token(token, { username: login, scopes: [o.reads ? 'read_api' : 'api'] })
      break
  }
  return token
}
export const give = (connectionId: string, token: string, who: Who, more: Record<string, unknown> = {}) => call(P[who], 'PUT', accountsPath(connectionId), { credential: { token, ...(more.email ? { email: more.email } : {}) }, ...(more.expiresAt ? { expiresAt: more.expiresAt } : {}) })
export async function own_(of: System, connectionId: string, who: Who = 'editor', o: { reads?: boolean } = {}): Promise<string> {
  const token = tokenIn(of, who, o)
  const a = await give(connectionId, token, who, of === 'cloud' || (of === 'wiki' && wiki.product === 'cloud') ? { email: MAILS[who] } : {})
  if (a.status !== 200) throw new Error(`giving a token answered ${a.status} ${a.text}`)
  return token
}

// ── the agent ────────────────────────────────────────────────────────────────

export interface Said {
  do: OutsideActionKind
  where: string
  type?: string
  title?: string
  text?: string
  status?: string
  was?: string
  after?: string
  short?: string
  why?: string
  quote: string
  from?: string
  otherwise?: string | null
}
export const answer = (entries: Said[], rest: Array<{ what: string; why: string }> = []): string => `\`\`\`outside-actions\n${JSON.stringify({ follows: [], entries: entries.map((e) => ({ short: e.title ?? e.do, why: 'The meeting decided it.', from: null, otherwise: null, ...e })), rest })}\n\`\`\``
/** The name that a prompt gives to a ticket, a page, a message or a project. */
export function nameIn(prompt: string, what: 'ticket' | 'page' | 'message' | 'project', words: string): string {
  const id = [...prompt.matchAll(new RegExp(`<untrusted_${what} id="([A-Z]\\d+)"[^>]*>`, 'g'))].find((m) => m[0].includes(`"${words}"`))?.[1]
  if (!id) throw new Error(`the prompt has no ${what} ${words}`)
  return id
}

// ── a shop with a meeting ────────────────────────────────────────────────────

export const MEETING = [
  { path: ['00:00:05'], text: 'Eddie Editor: The limit for refunds goes up. From Monday a refund of up to 300 euros needs no approval.' },
  { path: ['00:01:10'], text: 'Olivia Owner: Good. Then the handbook has to say 300 as well, and somebody tells the people who work on the refund ticket.' },
  { path: ['00:02:20'], text: 'Eddie Editor: And we want a report of all refunds above 300 euros, every month. Nobody has written that down yet.' },
  { path: ['00:03:30'], text: 'Olivia Owner: The customer who asked why their refund took nine days gets an answer: from now on it takes three days.' },
  { path: ['00:04:40'], text: 'Adam Admin: The ticket about the old limit can be closed.' },
] as const

export interface Shop {
  trackerId: string
  connectionId: string
  wikiId: string
  /** `SHOP-1`: the refund ticket; `SHOP-2`: the one about the old limit. */
  tickets: [string, string]
  /** The page there, and its copy here. */
  page: string
  copy: string
  /** The meeting's file. */
  meeting: string
  message: { id: string; key: string }
}
export const PAGE = '<h1>Refunds</h1><p>A refund of up to <strong>two</strong> items is simple.</p><p>A refund of up to 200 euros needs no approval.</p><ul><li><p>The buyer gets a mail.</p></li></ul><ac:structured-macro ac:name="info"><ac:rich-text-body><p>Ask Olivia.</p></ac:rich-text-body></ac:structured-macro>'

let made = 0
export async function meetingFile(chunks: ReadonlyArray<{ path: readonly string[]; text: string }> = MEETING, name = 'Weekly meeting.vtt', projectId = project): Promise<string> {
  return addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: chunks.map((c) => ({ path: [...c.path], text: c.text })) })
}
/** A page of the handbook with its copy among the project's files. */
export async function pageCopy(connectionId: string, title: string, body: string): Promise<{ page: string; copy: string }> {
  const page = handbook.addPage({ title, body })
  const text = body.replace(/<\/(?:p|h\d|li)>/g, '\n').replace(/<[^>]+>/g, '').trim()
  const copy = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name: `${title}.md`, createdBy: P.owner.userId, chunks: [{ path: [title], text }] })
  const [source] = (await w.t.admin`select id from knowledge_sources where org_id = ${A} and connection_id = ${connectionId}`) as Array<{ id: string }>
  const sourceId = source?.id ?? Bun.randomUUIDv7()
  if (!source) await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, connection_id, readers_rule) values (${sourceId}, ${A}, ${project}, 'confluence', ${`Shop handbook ${++made}`}, ${connectionId}, 'everyone')`
  await w.t.admin`update knowledge_files set source_id = ${sourceId}, external_id = ${page}, source_url = ${`${wiki.address}/spaces/SHOP/pages/${page}`}, source_state = 'current' where id = ${copy}`
  return { page, copy }
}
export async function connectWiki(): Promise<string> {
  const a = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections`, { kind: `confluence_${wiki.product}`, name: `Handbook ${++made}`, address: wiki.address, credential: { token: WIKI_READER }, places: ['SHOP'] })
  if (a.status !== 201) throw new Error(`connecting the wiki answered ${a.status} ${a.text}`)
  return a.body.connection.id as string
}
/** A message that a member of the project wrote in Feedback. */
export async function message(title: string, body: string, who: Who = 'viewer'): Promise<{ id: string; key: string }> {
  const a = await app.call(P[who], 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/feedback`, { title, body })
  if (a.status !== 201) throw new Error(`writing feedback answered ${a.status} ${a.text}`)
  expect(a.body.item.key).toMatch(FEEDBACK_KEY_PATTERN)
  return { id: a.body.item.id as string, key: a.body.item.key as string }
}

/** Jira and the handbook are connected and read, a meeting was recorded, and a member wrote a message. Eddie and Olivia have accounts there. */
export async function shop(): Promise<Shop> {
  const p = cloud.project('SHOP', 'Web shop')
  const tickets = [p.addTicket({ title: 'Refunds without approval', text: jiraText('A refund of up to 200 euros needs no approval.') }), p.addTicket({ title: 'Check the old limit of 200 euros', text: jiraText('Is the limit still right?') })] as [string, string]
  const connectionId = await connect('cloud')
  const t = await add(connectionId, p.id)
  await drain(t.id)
  const wikiId = await connectWiki()
  const { page, copy } = await pageCopy(wikiId, 'Refunds', PAGE)
  const meeting = await meetingFile()
  const m = await message('My refund took nine days', 'Why does a refund take nine days? I asked twice.')
  for (const who of ['editor', 'owner'] as const) {
    await own_('cloud', connectionId, who)
    await own_('wiki', wikiId, who)
  }
  return { trackerId: t.id, connectionId, wikiId, tickets, page, copy, meeting, message: m }
}
/** What a good agent finds in this meeting: one of each kind. */
export const findsAll = (s: Pick<Shop, 'tickets' | 'message'>) => (prompt: string): string =>
  answer(
    [
      { do: 'ticket_create', where: nameIn(prompt, 'project', 'SHOP'), type: 'Task', title: 'Monthly report of all refunds above 300 euros', text: 'A report of all refunds above 300 euros, every month.\n\nNobody said who gets it.', quote: 'we want a report of all refunds above 300 euros, every month', otherwise: 'Nobody sees the refunds above the limit.' },
      { do: 'ticket_comment', where: nameIn(prompt, 'ticket', s.tickets[0]), text: 'Decided in the weekly meeting: from Monday a refund of up to 300 euros needs no approval.', quote: 'From Monday a refund of up to 300 euros needs no approval.', short: 'Tell the refund ticket the new limit' },
      { do: 'ticket_change', where: nameIn(prompt, 'ticket', s.tickets[1]), status: 'Done', quote: 'The ticket about the old limit can be closed.', short: 'Close the ticket about the old limit' },
      { do: 'page_change', where: nameIn(prompt, 'page', 'Refunds'), was: 'A refund of up to 200 euros needs no approval.', text: 'A refund of up to 300 euros needs no approval.', quote: 'Then the handbook has to say 300 as well', short: 'The new limit in the handbook' },
      { do: 'feedback_answer', where: nameIn(prompt, 'message', s.message.key), text: 'From now on a refund takes three days.', quote: 'from now on it takes three days', short: 'Answer the question about nine days' },
    ],
    [{ what: 'Tell the people in the shop', why: 'They work with the limit.' }],
  )

// ── the worker ───────────────────────────────────────────────────────────────

const queue = () => createJobQueue(w.t.db)
export interface RunOptions {
  /** Jobs that wait for a later time are run too, at that time. */
  later?: boolean
  /** Before each job; `skip`: it is left, as when the program was stopped before it. */
  before?: (job: Job) => void | 'skip' | Promise<void | 'skip'>
  signal?: () => AbortSignal
  db?: AppDeps['db']
}
export const waiting = async (): Promise<Job[]> => (await w.t.admin`select id, org_id, kind, payload, run_at, attempts from jobs where kind in (${OUTSIDE_DO_JOB}, ${OUTSIDE_LOOK_JOB}) and status = 'queued' order by run_at, created_at`) as Job[]
export async function runJob(job: Job, o: RunOptions = {}): Promise<Error | null> {
  const db = o.db ?? w.t.db
  const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.org_id, attempt: job.attempts + 1, maxAttempts: 12, log: capture.logger, signal: o.signal?.() ?? new AbortController().signal, db, queue: queue(), now: () => new Date(w.clock.now) }
  try {
    await registry.get(job.kind)!.handler(job.payload, ctx)
    await w.t.admin`update jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`
    return null
  } catch (err) {
    await w.t.admin`update jobs set attempts = attempts + 1, run_at = ${new Date(w.clock.now + 1_000)} where id = ${job.id}`
    return err as Error
  }
}
/** Runs the jobs as a worker does, one after the other, until none is due (or, with `later`, none is left). */
export async function work(o: RunOptions = {}): Promise<number> {
  for (let i = 0; i < 1_000; i++) {
    const [job] = await waiting()
    if (!job || (!o.later && job.run_at.getTime() > w.clock.now)) return i
    if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
    if ((await o.before?.(job)) === 'skip') {
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
      continue
    }
    await runJob(job, o)
  }
  throw new Error('the jobs did not end')
}
export const auditOf = async (action: string) => ((await w.t.admin`select actor_type as type, actor_id as id, target_id as target, details from audit_events where org_id = ${A} and action = ${`specs.outside_actions.${action}`} order by occurred_at, id`) as Array<{ type: string; id: string | null; target: string; details: Record<string, unknown> }>)
