/**
 * A copy that answers in ten small ways otherwise than ours stands for a real system (RDY-3): the check finds each of them, names the right action, and
 * writes a test that is red for it. Every answer goes through `alters`, so the check has no other way to know.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APPS } from '@nexgile/agent-connectors/all'
import { type CheckReport, copyOf, differencesOf, isSettled, reportText, testText } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { type Alters, copyWorld } from './copies-world.ts'

const world = await copyWorld()
afterAll(() => world.stop())
beforeEach(() => world.reset())

const APP = APPS.todoist!
const copy = copyOf(await COPY_RECORDS.todoist!())
const checked = async (alters?: Alters): Promise<CheckReport> => (await (await world.check('todoist', { copy, ...(alters && { alters }) })).run()).report

type Task = Record<string, unknown>
/** Another JSON for the requests that `asked` names. */
const with_ = (asked: RegExp, change: (task: Task) => unknown): Alters => async (line, answer) => {
  if (!asked.test(line) || !answer.ok) return answer
  return Response.json(change((await answer.json()) as Task), { status: answer.status })
}
const ofTask = /^(GET|POST) \/api\/v1\/tasks(\/\w+)?$/
const without = (name: string) => ({ [name]: _, ...task }: Task): Task => task

interface Change { what: string; alters(): Alters; finds: Array<{ name: string; what: string; at?: string; theirs?: string }> }
const CHANGES: Change[] = [
  { what: 'a field has another name', alters: () => with_(ofTask, ({ priority, ...task }) => ({ ...task, priority_value: priority })), finds: [{ name: 'read-task', what: 'missing', at: 'priority', theirs: 'priority_value' }] },
  { what: 'a field is not there', alters: () => with_(ofTask, without('labels')), finds: [{ name: 'read-task', what: 'missing', at: 'labels', theirs: '' }] },
  { what: 'a number comes as a text', alters: () => with_(ofTask, (task) => ({ ...task, child_order: String(task.child_order) })), finds: [{ name: 'read-task', what: 'kind', at: 'child_order', theirs: 'text' }] },
  { what: 'a field is there without a value', alters: () => with_(ofTask, (task) => ({ ...task, added_at: null })), finds: [{ name: 'read-task', what: 'empty', at: 'added_at', theirs: 'empty' }] },
  {
    what: 'another status', alters: () => async (line, answer) => (line === 'GET /api/v1/projects' ? new Response(await answer.text(), { status: 203, headers: answer.headers }) : answer),
    finds: [{ name: 'find-projects', what: 'status', theirs: '203' }],
  },
  {
    what: 'a no with another code', alters: () => (line, answer) => (line.startsWith('GET /api/v1/tasks/') && answer.status === 404 ? Response.json({ error: 'Gone', error_tag: 'GONE' }, { status: 410 }) : answer),
    finds: [{ name: 'read-task', what: 'refusal' }],
  },
  {
    what: 'a no to what the copy takes', alters: () => (line, answer) => (line.startsWith('GET /api/v1/tasks/filter') ? Response.json({ error: 'This filter is not one' }, { status: 400 }) : answer),
    finds: [{ name: 'find-tasks', what: 'refusal' }],
  },
  {
    what: 'a yes to what the copy refuses',
    alters: () => {
      let last: unknown = null
      return async (line, answer) => {
        if (!/^GET \/api\/v1\/tasks\/\w+$/.test(line) || line.endsWith('/filter')) return answer
        if (answer.status === 404) return Response.json(last)
        last = await answer.clone().json()
        return answer
      }
    },
    finds: [{ name: 'read-task', what: 'taken' }],
  },
  {
    what: 'an answer takes 12 seconds', alters: () => (line, answer) => {
      if (line === 'GET /api/v1/projects') world.later(12_000)
      return answer
    },
    finds: [{ name: 'find-projects', what: 'slow', theirs: '12 s' }],
  },
  {
    what: 'a search finds the new one only after four minutes',
    alters: () => {
      const from = world.now().getTime()
      return async (line, answer) => (line.startsWith('GET /api/v1/tasks/filter') && world.now().getTime() - from < 150_000 ? Response.json({ results: [], next_cursor: null }) : answer)
    },
    finds: [{ name: 'find-tasks', what: 'late' }],
  },
]

describe('a system that is not as our copy', () => {
  test('without a change there is no difference, and no test', async () => {
    const report = await checked()
    expect([differencesOf(report), testText(report)]).toEqual([[], null])
  })
  test.each(CHANGES.map((change) => [change.what, change] as const))('%s: it is found, and a test says so', async (_, { alters, finds }) => {
    const report = await checked(alters())
    const found = differencesOf(report)
    for (const one of finds) expect(found.map(({ name, difference: { what, at, theirs } }) => ({ name, what, ...(one.at !== undefined && { at }), ...(one.theirs !== undefined && { theirs }) }))).toContainEqual(one as never)
    // the test names each of them, and none of them is settled
    const text = testText(report)!
    for (const { name, difference } of found) {
      expect(text).toContain(JSON.stringify({ name, ...difference }))
      expect(isSettled({ app: APP, copy }, name, difference)).toBe(false)
    }
    expect(reportText(report, APP, { way: 'with a key' })).toContain(`differs from our copy`)
    // and whatever was odd, nothing stays
    expect(report.left).toEqual([])
  })
  test('what it writes is a test that `bun test` runs: one red test for each difference, and a green one when it is settled', async () => {
    const report = await checked(CHANGES[1]!.alters())
    // the copy has a project with an id, so this one is settled already
    const settled = { name: 'find-projects', what: 'status', line: 'GET /projects', at: null, ours: '201', theirs: '200' }
    const folder = mkdtempSync(join(tmpdir(), 'connection-prove-'))
    const file = join(folder, 'todoist-2027-03-31.test.ts')
    const helper = join(import.meta.dir, '../../../packages/agent-connectors/src/proof/__tests__/settled-by-now.ts')
    writeFileSync(file, testText(report)!.replace("'../settled-by-now.ts'", JSON.stringify(helper)).replace('[\n', `[\n  ${JSON.stringify(settled)},\n`))
    const { stderr, exitCode } = Bun.spawnSync([process.execPath, 'test', file], { cwd: folder, stderr: 'pipe', stdout: 'pipe' })
    rmSync(folder, { recursive: true })
    const said = stderr.toString()
    expect([exitCode, / (\d+) pass/.exec(said)?.[1], / (\d+) fail/.exec(said)?.[1]]).toEqual([1, '1', String(differencesOf(report).length)])
  }, 20_000)
})
