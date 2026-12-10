/**
 * SPC-10 with a real model: an agent driven by DeepSeek (`deepseek-chat`) reads a work item's brief from
 * `GET …/work-items/:key?include=brief` and reports its progress with one tool, `update_work_item`, which this test
 * applies through the service as an agent acting for an Editor (source `agent`). Told that a secret it needs is
 * missing, the model starts the item (the claim assigns it to the Editor) and then sets Blocked with a reason; the item
 * shows the reason with the agent's badge, its history has both changes from the agent, and the assignee and the
 * creator each get one `specs.work_item.blocked` notification carrying the reason.
 *
 * Skipped without DEEPSEEK_API_KEY, so `bun test`, `test:platform` and CI never need it; the key is read from the
 * environment and never printed. Run with TEST_DATABASE_URL and the key set.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { updateWorkItem, type WorkItemsContext } from '../service.ts'

setDefaultTimeout(240_000)

const KEY = process.env.DEEPSEEK_API_KEY ?? ''
const BASE = 'https://api.deepseek.com'
const MODEL = 'deepseek-chat'

const REQUIREMENTS = `# Requirements: Sign-in links

## Requirement 1: Sign in by email

**User Story:** As a person, I want a sign-in link by email, so that I need no password.

### Acceptance Criteria

1. WHEN a person asks for a link THE SYSTEM SHALL email one within a minute
2. THE SYSTEM SHALL accept each link once
`

const TASKS = `# Implementation Plan

- [ ] 1. Send the sign-in email through the mail provider
  - Call the provider's API with MAIL_API_KEY
  - _Requirements: 1.1_
- [ ] 2. Accept each link once
  - _Requirements: 1.2_
`

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let owner: Person
let editor: Person
let collab: CollabService

describe.skipIf(!KEY)('a DeepSeek agent working on a work item', () => {
  beforeAll(async () => {
    w = await orgsWorld()
    c = await twoOrgs(w, 'wkd')
    A = c.orgA.id
    owner = c.members.A.owner
    editor = await w.signIn(`wkd-editor-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, editor, 'editor')
    await w.t.admin`update users set display_name = 'Eda Editor' where id = ${editor.userId}`
    collab = await startCollab({ db: w.t.db, config: { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 50, materializeMaxMs: 300 }, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  }, 120_000)

  afterAll(async () => {
    await collab?.close()
    await w?.close()
  })

  test('starts the item, then sets Blocked with a reason the team gets', async () => {
    const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
    const actor = { userId: owner.userId, source: 'person' as const }
    const p = await w.t.db.withOrg(
      A,
      async (tx) => {
        const project = await createProject(tx, sctx, actor, { name: 'Agent items', key: 'WAG', description: 'SPC-10 with DeepSeek', visibility: 'private' })
        await putMember(tx, sctx, actor, project.id, editor.userId, 'editor')
        const made = await createSpec(tx, sctx, actor, project.id, { name: 'Sign-in links', type: 'feature', markdown: { tasks: TASKS } })
        const requirements = made.documents.find((d) => d.kind === 'requirements')!
        await tx.named('test.requirements')`update spec_documents set markdown = ${REQUIREMENTS} where id = ${requirements.id}`
        return { id: project.id, specId: made.spec.id, slug: made.spec.slug }
      },
      { userId: owner.userId },
    )
    const generated = await w.call(owner, 'POST', `/api/v1/orgs/${A}/specs/${p.specId}/work-items/generate`)
    expect(generated.body.created).toEqual(['WAG-1', 'WAG-2'])

    // what the agent is handed: the brief of WAG-1, read as the Editor it works for
    const got = await w.call(editor, 'GET', `/api/v1/orgs/${A}/work-items/WAG-1?include=brief`)
    expect(got.status).toBe(200)
    const brief = got.body.brief as string
    expect(brief).toContain('Send the sign-in email through the mail provider')
    expect(brief).toContain('email one within a minute')
    expect(brief).toContain(`.nexgile/specs/${p.slug}/tasks.md`)

    const nctx: WorkItemsContext = { audit: w.deps.auditSink, now: () => w.clock.now, notifier: createSpecsNotifier(w.deps.notifier) }
    const agent = { userId: editor.userId, source: 'agent' as const, sourceRef: 'deepseek-e2e' }
    const itemId = got.body.id as string
    const calls: Array<{ status: string; blocked_reason?: string; result: string }> = []

    const tools = [
      {
        type: 'function',
        function: {
          name: 'update_work_item',
          description: 'Change the status of the work item you are working on. Setting blocked needs blocked_reason: one or two sentences the team can act on.',
          parameters: {
            type: 'object',
            properties: {
              key: { type: 'string', description: 'The work item key, such as WAG-1' },
              status: { type: 'string', enum: ['in_progress', 'in_review', 'blocked', 'done'] },
              blocked_reason: { type: 'string' },
            },
            required: ['key', 'status'],
          },
        },
      },
    ]
    type Message = { role: string; content: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string }
    const messages: Message[] = [
      {
        role: 'system',
        content: [
          'You are a coding agent working for Eda Editor on one work item of a spec project. Report your progress with update_work_item.',
          'Facts about your workspace: the repository builds and its tests run, but the environment variable MAIL_API_KEY that the mail provider needs is not set, you cannot set it, and nobody can give it to you during this task.',
          'Do this: first mark the work item in_progress because you are starting it. Then, since the missing secret stops you, set it to blocked with a short reason the team can act on. Never mark it done. When you have reported, answer with one sentence and no tool call.',
        ].join('\n'),
      },
      { role: 'user', content: `Here is your work item's brief:\n\n${brief}` },
    ]

    const started = performance.now()
    for (let turn = 0; turn < 6; turn++) {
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
        const args = JSON.parse(call.function.arguments) as { key: string; status: 'in_progress' | 'in_review' | 'blocked' | 'done'; blocked_reason?: string }
        let result: string
        try {
          expect(args.key).toBe('WAG-1')
          w.clock.now += 1_000
          const row = await w.t.db.withOrg(A, (tx) => updateWorkItem(tx, nctx, agent, itemId, { status: args.status, ...(args.blocked_reason ? { blockedReason: args.blocked_reason } : {}) }), { userId: editor.userId })
          result = JSON.stringify({ ok: true, status: row.status, assignee: row.assigneeName })
        } catch (err) {
          if (!(err instanceof ApiError)) throw err
          result = JSON.stringify({ ok: false, error: err.code, message: err.message })
        }
        calls.push({ status: args.status, ...(args.blocked_reason ? { blocked_reason: args.blocked_reason } : {}), result })
        messages.push({ role: 'tool', tool_call_id: call.id, content: result })
      }
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    // evidence: what the model did (never the key)
    console.log(`[spc10-deepseek] ${MODEL}, ${seconds} s, tool calls: ${JSON.stringify(calls)}`)
    console.log(`[spc10-deepseek] last answer: ${JSON.stringify(messages[messages.length - 1]?.content ?? '').slice(0, 300)}`)

    // it started, then blocked with a reason, and every call it made was accepted
    expect(calls.map((x) => x.status)).toEqual(['in_progress', 'blocked'])
    expect(calls.every((x) => x.result.includes('"ok":true'))).toBe(true)
    const reason = calls[1]!.blocked_reason ?? ''
    expect(reason.length).toBeGreaterThan(10)
    expect(reason.toLowerCase()).toContain('mail')

    // the item: Blocked with the agent's reason and badge, claimed for the Editor; history from the agent
    const item = (await w.call(owner, 'GET', `/api/v1/orgs/${A}/work-items/WAG-1`)).body
    expect(item).toMatchObject({ status: 'blocked', assigneeId: editor.userId, blockedReason: reason, blockedBy: { userId: editor.userId, source: 'agent' } })
    const events = (await w.call(owner, 'GET', `/api/v1/orgs/${A}/work-items/WAG-1/events`)).body.items as Array<{ field: string; source: string; new: unknown }>
    expect(events.filter((e) => e.field === 'status' && e.source === 'agent').map((e) => e.new)).toEqual(['in_progress', 'blocked'])
    expect(events.find((e) => e.field === 'assignee')?.source).toBe('agent')

    // the assignee (whose agent it is) and the creator each get one notification with the reason
    for (const who of [editor, owner]) {
      const notes = (await w.t.admin`
        select payload from notifications where org_id = ${A} and user_id = ${who.userId} and type = 'specs.work_item.blocked' and payload->>'itemKey' = 'WAG-1'`) as Array<{ payload: Record<string, unknown> }>
      expect(notes.map((n) => n.payload.reason)).toEqual([reason])
    }
  })
})
