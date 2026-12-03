/**
 * SPC-12 with a real model: a coding agent driven by DeepSeek (`deepseek-chat`) finishes a work item through GitHub.
 * Its tools open a pull request on OPS-01's fake GitHub (whose signed webhook goes through PLT-05's real route, the Git
 * event bus, SPC-12's subscriber and the GraphQL read), merge it, and set the item's status through SPC-10's service as
 * an MCP client acting for an Editor (source `mcp`, the actor HND-01 will produce). The project has Done on merge off,
 * so the agent itself must set Done:
 *
 * - the pull request it opens names the item's key, so the item is linked (origin `mention`) and moves to In review,
 *   with a history event of source `github` naming the pull request;
 * - Done before the merge is refused with 403 `needs_person` (AC10), and the model is told so;
 * - after it merges, Done is accepted; the item is Done, set by the MCP client, and its link shows Merged.
 *
 * Skipped without DEEPSEEK_API_KEY, so `bun test`, `test:platform` and CI never need it; the key is read from the
 * environment and never printed. Run with TEST_DATABASE_URL and the key set.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addMember, BASE as APP, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { updateWorkItem, type WorkItemsContext } from '../../work-items/service.ts'
import { READ_JOB, registerPrSyncJobs, startPrSync } from '../pr-sync.ts'

setDefaultTimeout(240_000)

const KEY = process.env.DEEPSEEK_API_KEY ?? ''
const BASE = 'https://api.deepseek.com'
const MODEL = 'deepseek-chat'
const REPO = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let w: OrgsWorld
let forwarder: ReturnType<typeof Bun.serve>
let queue: JobQueue
let stopSync: () => void = () => {}
let A = ''
let owner: Person
let editor: Person
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })

/** Claim the jobs of `kind` (made due now) and run them as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('prs-deepseek', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'prs-deepseek')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'prs-deepseek', err)
      out.push(err as Error)
    }
  }
  return out
}

/** The webhook jobs, then the reads they queued: what a worker does within seconds of a delivery. */
async function deliver(): Promise<void> {
  expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
}

async function dev(path: string, body: Record<string, unknown> = {}): Promise<{ number: number; status: number }> {
  const res = await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  expect(res.status).toBeLessThan(300)
  return (await res.json()) as { number: number; status: number }
}

describe.skipIf(!KEY)('a DeepSeek agent finishing a work item through a pull request', () => {
  beforeAll(async () => {
    forwarder = Bun.serve({
      port: 0,
      async fetch(req) {
        const headers: Record<string, string> = {}
        for (const h of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[h] = req.headers.get(h) ?? ''
        const res = await w.fetch(`${APP}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
        return new Response(await res.text(), { status: res.status })
      },
    })
    gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
    w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
    const c = await twoOrgs(w, 'prd')
    A = c.orgA.id
    owner = c.members.A.owner
    editor = await w.signIn(`prd-editor-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, editor, 'editor')
    queue = createJobQueue(w.t.db)
    registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
    registerPrSyncJobs(registry)
    const wctx: WorkItemsContext = { audit: w.deps.auditSink, now: () => w.clock.now }
    stopSync = startPrSync(
      {
        db: w.t.db,
        work: wctx,
        logger: log.logger,
        enabled: () => true,
        github: { client: w.deps.git.client, tokens: w.deps.git.tokens, botLogin: async () => gh.state.botLogin },
        publicUrl: APP,
        queue,
        debounceMs: 1,
      },
      w.deps.git.bus,
    )
  }, 120_000)

  afterAll(async () => {
    stopSync()
    forwarder?.stop(true)
    await gh?.stop()
    await w?.close()
  })

  test('opens a pull request naming the item, is refused Done before the merge, merges, then sets Done', async () => {
    // PLT-05's rows: installation 42 (octo-org) is A's, with octo-org/alpha
    const now = new Date()
    const installation = Bun.randomUUIDv7()
    const repositoryId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${owner.userId}, ${now}, ${now})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repositoryId}, ${A}, ${installation}, 'github', '50001', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, ${now})`
    const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
    const person = { userId: owner.userId, source: 'person' as const }
    const projectId = await w.t.db.withOrg(
      A,
      async (tx) => {
        const p = await createProject(tx, sctx, person, { name: 'Agent pull requests', key: 'PRD', description: 'SPC-12 with DeepSeek', visibility: 'private' })
        await putMember(tx, sctx, person, p.id, editor.userId, 'editor')
        await connectRepository(tx, sctx, person, p.id, { gitRepositoryId: repositoryId })
        return p.id
      },
      { userId: owner.userId },
    )
    await w.t.admin`update spec_projects set settings = jsonb_set(settings, '{prSync,doneOnMerge}', 'false') where id = ${projectId}`
    const made = await w.call(editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/work-items`, { title: 'Lock the account after 5 failed sign-ins', status: 'in_progress' })
    expect(made.status).toBe(201)
    const itemKey = made.body.key as string
    const itemId = made.body.id as string
    expect(itemKey).toBe('PRD-1')

    const nctx: WorkItemsContext = { audit: w.deps.auditSink, now: () => w.clock.now }
    const mcp = { userId: editor.userId, source: 'mcp' as const, sourceRef: 'deepseek-e2e' }
    const calls: Array<{ tool: string; args: Record<string, unknown>; result: string }> = []
    const opened: number[] = []

    const tools = [
      {
        type: 'function',
        function: {
          name: 'open_pull_request',
          description: 'Open a pull request on the repository from a branch you pushed. The title should name the work item key.',
          parameters: { type: 'object', properties: { title: { type: 'string' }, head: { type: 'string', description: 'The branch name' }, body: { type: 'string' } }, required: ['title', 'head'] },
        },
      },
      {
        type: 'function',
        function: {
          name: 'merge_pull_request',
          description: 'Merge one of your pull requests (you are allowed to merge in this sandbox).',
          parameters: { type: 'object', properties: { number: { type: 'integer' } }, required: ['number'] },
        },
      },
      {
        type: 'function',
        function: {
          name: 'update_work_item',
          description: 'Change the status of a work item.',
          parameters: { type: 'object', properties: { key: { type: 'string' }, status: { type: 'string', enum: ['in_progress', 'in_review', 'done'] } }, required: ['key', 'status'] },
        },
      },
    ]
    type Message = { role: string; content: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string }
    const messages: Message[] = [
      {
        role: 'system',
        content: [
          `You are a coding agent. You finished the code for work item ${itemKey} ("Lock the account after 5 failed sign-ins") and pushed it to the branch ${itemKey.toLowerCase()}-lockout of ${REPO}.`,
          `Do this, one tool call at a time: open a pull request from that branch whose title starts with ${itemKey}; then set ${itemKey} to done. If setting done is refused, read why, fix the cause with your tools, and set it to done again.`,
          'When the item is done, answer with one sentence and no tool call.',
        ].join('\n'),
      },
      { role: 'user', content: `Finish ${itemKey}.` },
    ]

    const started = performance.now()
    for (let turn = 0; turn < 10; turn++) {
      const res = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto', temperature: 0 }),
        signal: AbortSignal.timeout(90_000),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { choices: Array<{ message: Message }> }
      const message = body.choices[0]!.message
      messages.push({ role: 'assistant', content: message.content ?? '', ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) })
      if (!message.tool_calls?.length) break
      for (const call of message.tool_calls) {
        const args = JSON.parse(call.function.arguments) as Record<string, unknown>
        let result: string
        if (call.function.name === 'open_pull_request') {
          const out = await dev('', { title: String(args.title), head: String(args.head), ...(args.body ? { body: String(args.body) } : {}) })
          opened.push(out.number)
          await deliver()
          result = JSON.stringify({ ok: true, number: out.number })
        } else if (call.function.name === 'merge_pull_request') {
          await dev(`/${Number(args.number)}/merge`)
          await deliver()
          result = JSON.stringify({ ok: true, merged: Number(args.number) })
        } else {
          try {
            expect(args.key).toBe(itemKey)
            w.clock.now += 1_000
            const row = await w.t.db.withOrg(A, (tx) => updateWorkItem(tx, nctx, mcp, itemId, { status: args.status as 'in_progress' | 'in_review' | 'done' }), { userId: editor.userId })
            result = JSON.stringify({ ok: true, status: row.status })
          } catch (err) {
            if (!(err instanceof ApiError)) throw err
            result = JSON.stringify({ ok: false, error: err.code, message: err.message })
          }
        }
        calls.push({ tool: call.function.name, args, result })
        messages.push({ role: 'tool', tool_call_id: call.id, content: result })
      }
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    // evidence: what the model did (never the key)
    console.log(`[spc12-deepseek] ${MODEL}, ${seconds} s, tool calls: ${JSON.stringify(calls)}`)
    console.log(`[spc12-deepseek] last answer: ${JSON.stringify(messages[messages.length - 1]?.content ?? '').slice(0, 300)}`)

    // it opened one pull request naming the key, was refused Done before merging, merged, then Done was accepted
    expect(opened).toHaveLength(1)
    const pr = gh.state.pull(REPO, opened[0]!)!
    expect(pr.title.startsWith(itemKey)).toBe(true)
    const tools_ = calls.map((x) => (x.tool === 'update_work_item' ? `done:${x.result.includes('"ok":true') ? 'ok' : JSON.parse(x.result).error}` : x.tool))
    expect(tools_[0]).toBe('open_pull_request')
    const refused = tools_.indexOf('done:needs_person')
    const merged = tools_.indexOf('merge_pull_request')
    expect(refused).toBeGreaterThan(0)
    expect(merged).toBeGreaterThan(refused)
    expect(tools_.lastIndexOf('done:ok')).toBeGreaterThan(merged)

    // the item: Done, set by the MCP client; linked from the mention, the link Merged; GitHub moved it to In review
    const item = (await w.call(owner, 'GET', `/api/v1/orgs/${A}/work-items/${itemKey}`)).body
    expect(item.status).toBe('done')
    const links = (item.links as Array<{ kind: string; origin: string; ref: { repo: string; number: number; state: string } }>).filter((l) => l.kind === 'pull_request')
    expect(links.map((l) => [l.origin, l.ref.repo, l.ref.number, l.ref.state])).toEqual([['mention', REPO, opened[0], 'merged']])
    const events = (await w.call(owner, 'GET', `/api/v1/orgs/${A}/work-items/${itemKey}/events?limit=100`)).body.items as Array<{ field: string; source: string; new: unknown; sourceRef: string | null }>
    expect(events.filter((e) => e.field === 'status').map((e) => [e.source, e.new, e.sourceRef])).toEqual([
      ['github', 'in_review', `${REPO}#${opened[0]}`],
      ['mcp', 'done', null],
    ])
  })
})
