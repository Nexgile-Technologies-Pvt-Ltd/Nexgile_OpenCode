/** A judge reads the files that an agent has opened while it worked, or it would take what stands in them for made up (CNX-5). */
import { expect, test } from 'bun:test'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { FileOfCase } from '../../agent-step/index.ts'
import type { Json, RunEvent } from '../../contracts/index.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { evidenceOf, filesOpened } from '../evidence.ts'
import { judgeRun } from '../judges.ts'
import type { ToRate } from '../index.ts'

const [LETTER, OTHER, LOCKED] = ['0190a1b2-0000-7000-8000-000000000001', '0190a1b2-0000-7000-8000-000000000002', '0190a1b2-0000-7000-8000-000000000003']
const read = (file: string, why: string | null = null): RunEvent => ({ type: 'file.read', v: 2, file, why, holds: [], noticed: [], recognised: null })
const asked = (output: Json): RunEvent[] => [
  { type: 'action.asked', v: 1, step: 'write', requestKey: 'write/tool-1', tool: { kind: 'read', id: 'read-mail' }, input: {} },
  { type: 'action.done', v: 1, requestKey: 'write/tool-1', output },
] as unknown as RunEvent[]
const step = { key: 'write', agent: 'letter-reader', isDone: true, input: { mail: 'm-1' }, output: { reason: 'moved' } }
const files: Record<string, FileOfCase> = {
  [LETTER]: { name: 'letter.pdf', kind: 'text', parts: [{ place: '', text: 'We have moved.' }], notes: [] },
  [OTHER]: { name: 'other.pdf', kind: 'text', parts: [{ place: '', text: 'Of another agent.' }], notes: [] },
  [LOCKED]: { name: 'locked.pdf', kind: 'no_text', why: 'password' },
}

test('the files whose numbers stand in what its tools have said, each once and of the case of its run', async () => {
  const events = [...asked({ files: [LETTER, LOCKED] }), read(LETTER), read(LETTER), read(LOCKED, 'password'), read(OTHER)]
  const cases: string[] = []
  const reader = { read: async ({ caseId }: { caseId: string }, id: string) => (cases.push(`${caseId} ${id}`), files[id] ?? null) }
  const evidence = evidenceOf([{ steps: [step], events }])
  const opened = await filesOpened(evidence, [{ caseId: 'case-1', events }], 'finance', reader, AbortSignal.timeout(5_000))
  expect([...opened]).toEqual([[LETTER, { name: 'letter.pdf', text: 'We have moved.' }], [LOCKED, { name: 'locked.pdf' }]])
  expect(cases).toEqual([`case-1 ${LETTER}`, `case-1 ${LOCKED}`])

  // a judge that sees the sources reads the text where the number stood
  const pkg = packageWith()
  const judges = { sources: { id: 'sources', title: 'Only what stands there', question: 'Does it stand there?', scale: 'yes_no', sees: ['sources'] } }
  const got: ToRate[] = []
  const judge = { rate: async (one: ToRate) => (got.push(one), { kind: 'rated' as const, result: 1, reason: 'Yes.', asked: 1, costUsd: '0' }) }
  const one = { id: 'case', title: 'A case', workflow: 'refund', input: {}, expect: { judges: [{ judge: 'sources' }] } } as unknown as PackageTest
  const facts = { shown: { input: {}, output: { reason: 'moved' } }, output: { reason: 'moved' } }
  await judgeRun({ ...pkg, judges } as never, one, new Map(), { evidence: async () => ({ ...evidence, files: opened }), reveal: async (_run, value) => value }, 'run-1', facts, judge, AbortSignal.timeout(5_000))
  expect(JSON.stringify(got[0]!.read)).toContain('We have moved.')
  expect(JSON.stringify(got[0]!.read)).not.toContain(LETTER)

  // one that asks about each sentence reads the text of a file that is the answer, and its name is no sentence
  const bySentence = { letter: { id: 'letter', title: 'Each sentence', ready: 'rests-on-sources', version: 2, of: '${output.refundId}' }, all: { id: 'all', title: 'All of it', ready: 'rests-on-sources', version: 2 } }
  const inCase = new Map([[LETTER, { name: 'our-letter.pdf', text: 'You have moved.' }]])
  const written = { shown: { input: { came: LETTER }, output: { refundId: LETTER, reason: 'moved' } }, output: { refundId: LETTER, reason: 'moved' } }
  got.length = 0
  for (const judge_ of ['letter', 'all']) await judgeRun({ ...pkg, judges: bySentence } as never, { ...one, expect: { judges: [{ judge: judge_ }] } } as never, inCase, { evidence: async () => evidence, reveal: async (_run, value) => value }, 'run-1', written, judge, AbortSignal.timeout(5_000))
  expect(got.map(({ answer, input }) => [answer, input])).toEqual([
    ['You have moved.', { came: { file: 'our-letter.pdf', text: 'You have moved.' } }], [{ refundId: 'You have moved.', reason: 'moved' }, { came: { file: 'our-letter.pdf', text: 'You have moved.' } }],
  ])
})
