/** STU-10: a draft as a try sees it, and values that are too long to look at. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { checkedWorkflow } from '../../interpreter/index.ts'
import { ALONE_STEP, aloneId, asTried, draftDigest } from '../draft.ts'
import { shown } from '../steps.ts'

const FOLDER = join(import.meta.dir, '../../../examples/refund')
function refund(): AgentPackage {
  const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, file)))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}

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
