/** STU-10: a draft as a try sees it, and values that are too long to look at. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { checkedWorkflow } from '../../interpreter/index.ts'
import { TRY_LIMITS } from '@nexgile/agent-spec/studio-link'
import { ALONE_STEP, aloneCallId, aloneId, aloneStepId, asTried, draftDigest } from '../draft.ts'
import { printed, shown } from '../steps.ts'

const FOLDER = join(import.meta.dir, '../../../examples/refund')
const DELIVERIES = join(import.meta.dir, '../../../../agent-spec/fixtures/v1/deliveries')
function packageOf(folder: string): AgentPackage {
  const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const refund = () => packageOf(FOLDER)

test('what nobody has approved yet counts as approved; what is outdated stays so, and the draft itself is not changed', () => {
  const pkg = refund()
  const [action, read] = [pkg.actions['book-refund']!, pkg.reads['get-invoice']!]
  const draft = { ...pkg, actions: { ...pkg.actions, 'book-refund': { ...action, state: 'draft' as const } }, reads: { ...pkg.reads, 'get-invoice': { ...read, state: 'outdated' as const } } }
  const tried = asTried(draft)
  expect([tried.actions['book-refund']!.state, tried.reads['get-invoice']!.state]).toEqual(['approved', 'outdated'])
  expect(draft.actions['book-refund'].state).toBe('draft')
})

test('each agent can be started alone, with the input of its file', () => {
  const pkg = asTried(refund())
  const alone = pkg.workflows[aloneId('letter-reader')]!
  expect(alone.input).toEqual(pkg.agents['letter-reader']!.input!)
  expect(alone.steps).toMatchObject([{ id: ALONE_STEP, kind: 'agent', agent: 'letter-reader', with: { customerId: '${input.customerId}', letter: '${input.letter}' } }])
  // the interpreter takes it like any other one
  expect(() => checkedWorkflow(pkg, aloneId('letter-reader'))).not.toThrow()
})

test('each step with code can be started alone, also one that stands in a branch: with its input and its limits, and without what the workflow does after an error', () => {
  const pkg = packageOf(DELIVERIES)
  const tried = asTried(pkg)
  const [late, record] = ['days-late', 'record'].map((id) => tried.workflows[aloneStepId('late-delivery', id)]!)
  expect(late!.input.required).toEqual(['due', 'came', 'value'])
  expect(late!.steps).toEqual([{
    id: 'days-late', title: 'Work out the days late', kind: 'script', language: 'python', script: 'days-late', input: late!.input, with: { due: '${input.due}', came: '${input.came}', value: '${input.value}' },
    output: expect.objectContaining({ required: ['days', 'claim'] }), limits: { seconds: 2, memory_mb: 128 },
  }])
  expect(late!.output).toEqual({ answer: '${steps.days-late.output}' })
  expect(record!.steps).toMatchObject([{ id: 'record', language: 'javascript' }])
  for (const step of [late!.steps[0]!, record!.steps[0]!]) for (const left of ['retry', 'on_failure']) expect(step).not.toHaveProperty(left)
  for (const { id } of [late!, record!]) expect(() => checkedWorkflow(tried, id)).not.toThrow()
  // and nothing else of the workflow
  expect(Object.keys(tried.workflows).filter((id) => id.startsWith('step:')).sort()).toEqual(['step:late-delivery:days-late', 'step:late-delivery:record'])
})

test('each read and each action can be started alone, with all that its file takes, and nothing else of the package can', () => {
  const pkg = refund()
  const tried = asTried(pkg)
  const read = tried.workflows[aloneCallId('read', 'get-invoice')]!
  expect(read.input).toEqual(pkg.reads['get-invoice']!.input)
  expect(read.steps).toMatchObject([{ id: 'read', kind: 'read', read: 'get-invoice' }])
  const action = tried.workflows[aloneCallId('action', 'book-refund')]!
  expect(action.input).toEqual(pkg.actions['book-refund']!.input)
  // whoever tries it wants to see the refusal, so nothing goes on after it
  expect(action.steps).toMatchObject([{ id: 'action', kind: 'action', action: 'book-refund', on_failure: 'stop' }])
  expect(action.output).toEqual({ answer: '${steps.action.output}' })
  for (const { id } of [read, action]) expect(() => checkedWorkflow(tried, id)).not.toThrow()
  const added = [
    ...Object.keys(pkg.agents).map(aloneId), ...Object.keys(pkg.reads).map((id) => aloneCallId('read', id)), ...Object.keys(pkg.actions).map((id) => aloneCallId('action', id)),
  ]
  expect(Object.keys(tried.workflows).filter((id) => !Object.hasOwn(pkg.workflows, id) && !id.startsWith('step:')).sort()).toEqual(added.sort())
})

test('of what a program printed the beginning is told, of its errors the end, each with its whole size', () => {
  const most = TRY_LIMITS.toolValueBytes
  expect(printed('ä\n', 'beginning')).toEqual({ text: 'ä\n', bytes: 3 })
  expect(printed('x'.repeat(most), 'end')).toEqual({ text: 'x'.repeat(most), bytes: most })
  const long = `first${'ä€😀'.repeat(most)}last`
  const [beginning, end] = [printed(long, 'beginning'), printed(long, 'end')]
  expect(long.startsWith(beginning.text) && beginning.text.startsWith('first')).toBe(true)
  expect(long.endsWith(end.text) && end.text.endsWith('last')).toBe(true)
  for (const { text, bytes } of [beginning, end]) {
    expect(bytes).toBe(Buffer.byteLength(long))
    expect(Buffer.byteLength(text)).toBeWithin(most - 3, most + 1)
  }
})

test('a draft has another digest than a release with the same files', () => {
  const digest = 'a'.repeat(64)
  expect(draftDigest(digest)).toMatch(/^[0-9a-f]{64}$/)
  expect(draftDigest(digest)).not.toBe(digest)
  expect(draftDigest(digest)).toBe(draftDigest(digest))
})

test('a long value comes as its beginning and its size, and no sign is cut in the middle', () => {
  expect(shown({ note: 'short' }, 100)).toEqual({ value: { note: 'short' } })
  expect(shown('x'.repeat(8), 10)).toEqual({ value: 'x'.repeat(8) })
  expect(shown('x'.repeat(9), 10)).toEqual({ cut: `"${'x'.repeat(9)}`, bytes: 11 })
  for (let most = 1; most < 13; most++) {
    const { cut } = shown('ä€😀ö', most) as { cut: string }
    expect('"ä€😀ö"'.startsWith(cut)).toBe(true)
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(most)
  }
})
