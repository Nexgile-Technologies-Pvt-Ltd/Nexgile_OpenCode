/** Where a file is that somebody has in their hand, and what the page may say when nobody has it. */
import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { markOfPage } from '@nexgile/agent-spec/ai-mark'
import { type Same, whereIs } from '../in-hand.ts'

const bytesOf = (text: string) => new TextEncoder().encode(text)
const page = (head = '') => bytesOf(`<!doctype html><html><head>${head}</head><body>Dear Otto</body></html>`)
const OURS = page(markOfPage({ share: 'part', file: 'file-1' }))
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
/** `there`: by area, what it has. */
async function asked(bytes: Uint8Array, there: Record<string, Same[]>, others: string[] = []) {
  const calls: Array<[string, Same]> = []
  const found = await whereIs(bytes, 'mine', others, async (area, same) => {
    calls.push([area, same])
    if (area.startsWith('away')) throw new Error('No answer.')
    return (there[area] ?? []).some((one) => JSON.stringify(one) === JSON.stringify(same))
  })
  return { found, calls }
}

test('the same bytes here are the surest answer, and nobody else is asked', async () => {
  const same = { sha256: digest(OURS) }
  expect(await asked(OURS, { mine: [same, { mark: 'file-1' }], other: [same] }, ['other'])).toEqual({ found: { kind: 'here', same }, calls: [['mine', same]] })
})
test('one that was changed since is found by the number that it still has, here before elsewhere', async () => {
  expect((await asked(OURS, { mine: [{ mark: 'file-1' }], other: [{ sha256: digest(OURS) }] }, ['other'])).found).toEqual({ kind: 'here', same: { mark: 'file-1' } })
  expect((await asked(OURS, { other: [{ mark: 'file-1' }] }, ['one', 'other'])).found).toEqual({ kind: 'there', area: 'other', same: { mark: 'file-1' } })
})
test('a file that nobody has says what it says itself, and how many areas gave no answer', async () => {
  const others = [...Array.from({ length: 13 }, (_, at) => `other-${at}`), 'away-1', 'away-2']
  const { found, calls } = await asked(OURS, {}, others)
  expect(found).toEqual({ kind: 'ours', unasked: 2 })
  expect(calls.length).toBe(2 * 16)
  expect((await asked(page('<meta name="DigitalSourceType" content="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia">'), {})).found).toEqual({ kind: 'marked', unasked: 0 })
  expect((await asked(page(), {})).found).toEqual({ kind: 'unmarked', unasked: 0 })
  expect((await asked(new Uint8Array(), {})).found).toEqual({ kind: 'unmarked', unasked: 0 })
})
test('when this area gives no answer, the page does not say that nobody has it', async () => {
  await expect(whereIs(OURS, 'away', [], async () => { throw new Error('No answer.') })).rejects.toThrow('No answer.')
})
