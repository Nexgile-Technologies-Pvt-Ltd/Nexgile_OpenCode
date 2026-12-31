/** Who uses the changed code: what is asked of the code graph, what a review shows of its answer, and that it goes on without one. */
import { describe, expect, test } from 'bun:test'
import type { CodeReachRequest } from '@nexgile/shared/protocol'
import { REVIEW_MAX_CALLERS } from '@nexgile/spec-model/agent-jobs-review'
import { callersOf, startsOf } from '../callers.ts'
import type { ChangedFile } from '../diff.ts'
import { readingOf } from '../reading.ts'

const changed = (path: string, patch: string, more: Partial<ChangedFile> = {}): ChangedFile => ({ path, previousPath: null, status: 'modified', additions: 1, deletions: 1, patch, ...more })
const readOf = (...files: ChangedFile[]) => readingOf(files, null).files
const TARGET = { orgId: 'org', workspaceId: 'ws' }

const entry = (name: string, file: string, line: number, steps = 1) => ({ name, what: 'function', file, line, how: 'calls', steps, through: null, in: null, test: false, print: `${file}:${name}`, from: [0] })
const none = { total: 0, entries: [] }
const answered = (groups: object, starts = 1) => ({
  state: 'answered', graph: { commit: 'a'.repeat(40), builtAt: 5, newer: false }, places: [], more: false, groups: { code: none, routes: none, jobs: none, tests: none, ...groups },
  starts: Array.from({ length: starts }, () => ({ state: 'found', things: [], column: null, matches: [], direct: 1, total: 1, tests: 0, risk: 'low' })),
})
const total = (...entries: object[]) => ({ total: entries.length, entries })

function env(answer: unknown, enabled = true) {
  const asked: Array<{ channel: string; args: unknown }> = []
  const codeIndex = {
    enabled: () => enabled,
    call: async (_env: unknown, target: unknown, channel: string, args: unknown) => {
      expect(target).toEqual(TARGET)
      asked.push({ channel, args })
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  const logged: string[] = []
  return { asked, logged, of: { codeIndex, logger: { info: (_: string, about: { event: string }) => logged.push(about.event) } } as unknown as Parameters<typeof callersOf>[0] }
}

describe('what is asked', () => {
  test('the changed lines as they were before, with the file of before; a new file has none', () => {
    const files = readOf(
      changed('src/pay.ts', '@@ -10,4 +10,5 @@ export function pay() {\n   const a = 1\n-  const b = 2\n+  const b = 3\n+  const c = 4\n   return a'),
      changed('src/new-name.ts', '@@ -40,3 +40,3 @@\n   x()\n-  y()\n+  z()\n   w()', { status: 'renamed', previousPath: 'src/old-name.ts' }),
      changed('src/brand-new.ts', '@@ -0,0 +1,1 @@\n+export const n = 1', { status: 'added' }),
    )
    const starts = startsOf(files)
    expect(starts.find((s) => 'file' in s && s.file === 'src/pay.ts')).toEqual({ file: 'src/pay.ts', from: 10, to: 12 })
    expect(starts.find((s) => 'file' in s && s.file === 'src/old-name.ts')).toEqual({ file: 'src/old-name.ts', from: 40, to: 42 })
    expect(starts).toHaveLength(2)
  })
})

describe('what is shown', () => {
  const files = readOf(changed('src/pay.ts', '@@ -10,2 +10,2 @@\n-  const b = 2\n+  const b = 3\n   return a'))

  test('code, routes and jobs by their distance, the tests last, and nothing of the files that the difference shows', async () => {
    const e = env(answered({
      code: total(entry('checkout', 'src/checkout.ts', 88, 2), entry('pay', 'src/pay.ts', 9), entry('refund', 'src/refund.ts', 12)),
      routes: total(entry('POST /orders', 'src/routes.ts', 5, 3)), tests: total(entry('pays', 'src/pay.test.ts', 7)),
    }))
    expect(await callersOf(e.of, TARGET, 'acme/shop', files)).toEqual(['src/refund.ts:12 (refund)', 'src/checkout.ts:88 (checkout), 2 steps away', 'src/routes.ts:5 (POST /orders), 3 steps away', 'src/pay.test.ts:7 (pays)'])
    expect(e.asked).toEqual([{ channel: 'codeGraph:reach', args: [{ repository: 'acme/shop', starts: [{ file: 'src/pay.ts', from: 10, to: 11 }] } satisfies CodeReachRequest] }])
  })

  test(`at most ${REVIEW_MAX_CALLERS}`, async () => {
    const e = env(answered({ code: total(...Array.from({ length: 90 }, (_, i) => entry(`f${i}`, `src/f${i}.ts`, 1))) }))
    expect(await callersOf(e.of, TARGET, 'acme/shop', files)).toHaveLength(REVIEW_MAX_CALLERS)
  })

  test('without a graph, with an answer that does not read, or when it fails, the review goes on without', async () => {
    for (const answer of [{ state: 'building' }, { state: 'failed', code: 'not_built' }, null, { state: 'answered' }, answered({}, 3)]) expect(await callersOf(env(answer).of, TARGET, 'acme/shop', files)).toEqual([])
    const late = env(new Error('timeout'))
    expect(await callersOf(late.of, TARGET, 'acme/shop', files)).toEqual([])
    expect(late.logged).toEqual(['review.no_graph'])
  })

  test('an organisation without the code index is not asked, nor one that only adds files', async () => {
    const off = env(answered({}), false)
    expect(await callersOf(off.of, TARGET, 'acme/shop', files)).toEqual([])
    const on = env(answered({}))
    expect(await callersOf(on.of, TARGET, 'acme/shop', readOf(changed('src/n.ts', '@@ -0,0 +1,1 @@\n+export const n = 1', { status: 'added' })))).toEqual([])
    expect([off.asked, on.asked]).toEqual([[], []])
  })
})
