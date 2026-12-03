/**
 * SPC-11 with a real model: an agent driven by DeepSeek (`deepseek-chat`) reads a project's board through the views'
 * query (`GET …/work-items` with filters, a sort and `fields`, and `GET …/work-items/groups`) as the Editor it works
 * for, picks the most urgent Ready item and starts it with one tool, `move_work_item`, which this test applies through
 * `moveWorkItem` as an agent acting for that Editor (source `agent`): the item moves to In progress, at the top of the
 * column, claimed for the Editor, with the agent's history row; the board's counts and order show it to another person.
 *
 * Skipped without DEEPSEEK_API_KEY, so `bun test`, `test:platform` and CI never need it; the key is read from the
 * environment and never printed. Run with TEST_DATABASE_URL and the key set.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { moveWorkItem } from '../bulk.ts'
import { createWorkItem, type WorkItemsContext } from '../service.ts'

setDefaultTimeout(240_000)

const KEY = process.env.DEEPSEEK_API_KEY ?? ''
const BASE = 'https://api.deepseek.com'
const MODEL = 'deepseek-chat'

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let owner: Person
let editor: Person

describe.skipIf(!KEY)('a DeepSeek agent working from the board', () => {
  beforeAll(async () => {
    w = await orgsWorld()
    c = await twoOrgs(w, 'wvd')
    A = c.orgA.id
    owner = c.members.A.owner
    editor = await w.signIn(`wvd-editor-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, editor, 'editor')
    await w.t.admin`update users set display_name = 'Eda Editor' where id = ${editor.userId}`
  }, 120_000)

  afterAll(async () => {
    await w?.close()
  })

  test('picks the most urgent Ready item from the query and moves it to the top of In progress', async () => {
    const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
    const wctx: WorkItemsContext = { audit: w.deps.auditSink, now: () => w.clock.now }
    const actor = { userId: owner.userId, source: 'person' as const }
    const items = [
      { title: 'Write the release notes', status: 'backlog', priority: 'urgent' },
      { title: 'Add search to the settings page', status: 'ready', priority: 'medium' },
      { title: 'Refactor the session store', status: 'in_progress', priority: 'high' },
      { title: 'Document the export format', status: 'in_progress', priority: 'low' },
      { title: 'Fix the sign-in outage on Safari', status: 'ready', priority: 'urgent' },
      { title: 'Speed up the audit log page', status: 'ready', priority: 'high' },
      { title: 'Remove the old billing banner', status: 'done', priority: 'urgent' },
      { title: 'Test the invitation emails', status: 'ready', priority: 'low' },
    ] as const
    const projectId = await w.t.db.withOrg(
      A,
      async (tx) => {
        const project = await createProject(tx, sctx, actor, { name: 'Agent board', key: 'WVD', description: 'SPC-11 with DeepSeek', visibility: 'private' })
        await putMember(tx, sctx, actor, project.id, editor.userId, 'editor')
        for (const it of items) await createWorkItem(tx, wctx, actor, project.id, { title: it.title, status: it.status, priority: it.priority })
        return project.id
      },
      { userId: owner.userId },
    )
    const base = `/api/v1/orgs/${A}/spec-projects/${projectId}/work-items`

    // what the agent is handed: the board's counts and its open columns in their order, read as the Editor
    const groups = await w.call(editor, 'GET', `${base}/groups?groupBy=status`)
    expect(groups.status).toBe(200)
    const columns: Record<string, Array<{ key: string; title: string; priority: string }>> = {}
    for (const status of ['ready', 'in_progress']) {
      const res = await w.call(editor, 'GET', `${base}?status=${status}&sort=order&fields=title,priority`)
      expect(res.status).toBe(200)
      columns[status] = res.body.items.map((i: { key: string; title: string; priority: string }) => ({ key: i.key, title: i.title, priority: i.priority }))
    }
    expect(columns.in_progress!.map((i) => i.key)).toEqual(['WVD-3', 'WVD-4'])
    const board = JSON.stringify({ counts: Object.fromEntries(groups.body.groups.map((g: { value: string; count: number }) => [g.value, g.count])), columns }, null, 1)

    const agent = { userId: editor.userId, source: 'agent' as const, sourceRef: 'deepseek-e2e' }
    const versions = new Map<string, number>()
    const calls: Array<{ key: string; status: string; before?: string; result: string }> = []
    const tools = [
      {
        type: 'function',
        function: {
          name: 'move_work_item',
          description: 'Move a card on the board: give it a new status (its column) and, optionally, the key of the card it goes before in that column.',
          parameters: {
            type: 'object',
            properties: {
              key: { type: 'string', description: 'The work item key, such as WVD-1' },
              status: { type: 'string', enum: ['in_progress', 'in_review', 'blocked'] },
              before: { type: 'string', description: 'The key of the card it goes before; leave out to keep its place' },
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
          'You are a coding agent working for Eda Editor on a spec project board. You change the board only with move_work_item.',
          'Your task: choose the single Ready item with the highest priority (urgent is highest, then high, medium, low, none) and start it: move it to in_progress, placed before the card that is first in the In progress column now.',
          'Move exactly one card. When you have moved it, answer with one sentence naming the key, and no tool call.',
        ].join('\n'),
      },
      { role: 'user', content: `The board now (counts by status, then the Ready and In progress columns from top to bottom):\n\n${board}` },
    ]

    const started = performance.now()
    for (let turn = 0; turn < 5; turn++) {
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
        const args = JSON.parse(call.function.arguments) as { key: string; status: 'in_progress' | 'in_review' | 'blocked'; before?: string }
        let result: string
        try {
          w.clock.now += 1_000
          const row = await w.t.db.withOrg(
            A,
            async (tx) => {
              const [found] = await tx.named('test.item')<{ id: string; version: number }>`select w.id, w.version from work_items w join spec_projects p on p.id = w.project_id where p.key || '-' || w.number = ${args.key.toUpperCase()}`
              if (!found) throw new ApiError('not_found')
              return moveWorkItem(tx, wctx, agent, found.id, { version: versions.get(args.key) ?? found.version, status: args.status, ...(args.before ? { before: args.before } : {}) })
            },
            { userId: editor.userId },
          )
          versions.set(args.key, row.version)
          result = JSON.stringify({ ok: true, status: row.status, assignee: row.assigneeName })
        } catch (err) {
          if (!(err instanceof ApiError)) throw err
          result = JSON.stringify({ ok: false, error: err.code, message: err.message })
        }
        calls.push({ key: args.key, status: args.status, ...(args.before ? { before: args.before } : {}), result })
        messages.push({ role: 'tool', tool_call_id: call.id, content: result })
      }
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    // evidence: what the model did (never the key)
    console.log(`[spc11-deepseek] ${MODEL}, ${seconds} s, tool calls: ${JSON.stringify(calls)}`)
    console.log(`[spc11-deepseek] last answer: ${JSON.stringify(messages[messages.length - 1]?.content ?? '').slice(0, 300)}`)

    // one move: the urgent Ready item, to In progress, before the card that was first there; accepted
    expect(calls.map((x) => [x.key, x.status, x.before ?? null])).toEqual([['WVD-5', 'in_progress', 'WVD-3']])
    expect(calls[0]!.result).toContain('"ok":true')

    // another person sees it: first in the In progress column, the counts moved, claimed for the Editor by the agent
    const column = await w.call(owner, 'GET', `${base}?status=in_progress&sort=order&fields=title,assigneeId`)
    expect(column.body.items.map((i: { key: string }) => i.key)).toEqual(['WVD-5', 'WVD-3', 'WVD-4'])
    expect(column.body.items[0]).toMatchObject({ assigneeId: editor.userId })
    const after = await w.call(owner, 'GET', `${base}/groups?groupBy=status`)
    const count = (s: string) => after.body.groups.find((g: { value: string }) => g.value === s)?.count
    expect([count('ready'), count('in_progress')]).toEqual([3, 3])
    const events = (await w.call(owner, 'GET', `/api/v1/orgs/${A}/work-items/WVD-5/events`)).body.items as Array<{ field: string; source: string; new: unknown }>
    expect(events.filter((e) => e.field === 'status' && e.source === 'agent').map((e) => e.new)).toEqual(['in_progress'])
  })
})
