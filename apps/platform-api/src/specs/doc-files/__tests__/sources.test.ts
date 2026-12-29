/** The order of what a Word or PDF file lists at its end: the sources and the comments. */
import { expect, test } from 'bun:test'
import type { RequirementSource } from '@nexgile/platform-client'
import { inTextOrder, rowsOfSources } from '../collect.ts'
import { translator } from '../words.ts'

const source = (anchor: string, anchorText: string, over: Partial<RequirementSource> = {}): RequirementSource =>
  ({ id: anchor, anchor, anchorText, kind: 'knowledge', readable: true, name: 'policy.md', url: null, quote: 'Within 14 days.', code: null, passageRemovedAt: null, ...over }) as RequirementSource

const rows = (sources: RequirementSource[]) => rowsOfSources(sources, new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }), translator())

test('the rows stand in the order of the text, whenever each source was named, and begin with the number of the requirement', () => {
  const named = rows([source('4.10', 'The clerk signs.'), source('#introduction', 'Introduction'), source('4.2', 'The clerk checks.'), source('1.1', 'A refund is paid.'), source('REQ-PAY-003', 'Cards only.'), source('4.2~2', 'The clerk waits.')])
  expect(named.map((row) => row[0])).toEqual(['1.1 A refund is paid.', '4.2 The clerk checks.', '4.2 The clerk waits.', '4.10 The clerk signs.', 'REQ-PAY-003 Cards only.', 'Introduction'])
})

test('sources of one requirement keep the order in which they were named, and what a reader may not open is not named', () => {
  expect(
    rows([
      source('1.1', 'A refund is paid.', { name: 'first.md', url: 'https://policy.example/1', quote: null, passageRemovedAt: '2026-12-24T10:00:00.000Z' }),
      source('1.1', 'A refund is paid.', { readable: false, name: null, quote: null }),
    ]).map((row) => row.slice(2)),
  ).toEqual([
    ['first.md\nhttps://policy.example/1', 'The passage was removed on 24 December 2026.'],
    ['A source you cannot open', ''],
  ])
})

test('the words of a requirement stand once, and shortened; of lines of code that were changed since it says so, with those of now', () => {
  const long = `The clerk checks ${'the policy and every letter that was sent, '.repeat(10)}and signs.`
  const code = (over: object) => ({ kind: 'code' as const, name: 'acme/policy src/due.ts:3', quote: null, code: { text: 'if (days > 14) remind()', state: 'as_read', changedAt: null, ...over } as unknown as RequirementSource['code'] })
  const named = rows([
    source('REQ-DUE-002', long),
    source('REQ-DUE-002', long, code({})),
    source('REQ-DUE-002', long, code({ state: 'changed', changedAt: '2026-12-24T10:00:00.000Z', now: { text: 'if (days > 21) remind()' } })),
    source('REQ-DUE-002', long, code({ state: 'changed', now: null })),
    source('#rules', 'Rules'),
    source('#rules', 'Rules'),
  ])
  expect(named.map((row) => row[0]!.length < 180 && row[0])).toEqual([expect.stringMatching(/^REQ-DUE-002 The clerk checks the policy .+ …$/), 'REQ-DUE-002', 'REQ-DUE-002', 'REQ-DUE-002', 'Rules', 'Rules'] as never)
  expect(named.slice(1, 4).map((row) => row[3])).toEqual(['if (days > 14) remind()', 'if (days > 14) remind()\nThese lines were changed on 24 December 2026. Now they are:\nif (days > 21) remind()', 'if (days > 14) remind()\nThese lines were changed since.'])
})

test('comments are numbered in the order in which a reader meets them: on the whole document first, then by where their words end', () => {
  const comments = [
    { n: 'late', place: 9, to: 4 },
    { n: 'over two blocks', place: 2, endPlace: 5, to: 3 },
    { n: 'a whole block', place: 2, to: null },
    { n: 'whole document', place: null, to: null },
    { n: 'early', place: 2, to: 12 },
  ]
  expect(comments.sort(inTextOrder).map((c) => c.n)).toEqual(['whole document', 'early', 'a whole block', 'over two blocks', 'late'])
})
