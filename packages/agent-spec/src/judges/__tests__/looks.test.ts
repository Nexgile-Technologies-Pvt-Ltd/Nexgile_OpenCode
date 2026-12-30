/** What stands in the columns of the library (EVA-1): what a judge looks at, and under which heading it is. */
import { describe, expect, test } from 'bun:test'
import { JUDGE_CHECKS, READY_JUDGES } from '../../schema/index.ts'
import { groupOf, judgeOf, looksAt, PAGES, READY } from '../index.ts'

const own = (fields: object) => judgeOf({ id: 'mine', title: 'Mine', ...fields } as never)!
const asks = (sees?: string[]) => own({ question: 'Is it good?', scale: 'yes_no', ...(sees && { sees }) })

describe('what a judge looks at', () => {
  test('is the answer, and what its file lets it see, always in the same order', () => {
    expect(looksAt(asks())).toEqual(['answer', 'input'])
    expect(looksAt(asks([]))).toEqual(['answer'])
    expect(looksAt(asks(['facts', 'talk', 'calls', 'input']))).toEqual(['answer', 'input', 'calls', 'talk', 'facts'])
  })
  test('of a program is the one thing that it reads', () => {
    const of = Object.fromEntries(JUDGE_CHECKS.map((kind) => [kind, looksAt({ kind: 'program', id: 'x', title: 'x', version: 1, check: { kind } as never }).join()]))
    expect(of).toEqual({
      contains: 'answer', equals: 'answer', pattern: 'answer', shape: 'answer', length: 'answer', language: 'answer', number: 'answer', personal_data: 'answer', json: 'answer',
      tool: 'calls', order: 'calls', failures: 'calls', repeats: 'calls', steps: 'calls', time: 'clock', cost: 'cost',
    })
  })
})

test('one that people wrote stands under the heading of the most telling thing that it sees', () => {
  const headings = ([[], ['input'], ['sources'], ['searches', 'input'], ['calls', 'searches'], ['talk', 'calls'], ['facts']] as string[][]).map((sees) => groupOf(false, looksAt(asks(sees))))
  expect(headings).toEqual(['answer', 'answer', 'knowledge', 'knowledge', 'tools', 'talks', 'answer'])
  expect(groupOf(true, ['calls'])).toBe('program')
})

test('every judge that comes with the program has its page, and its group is the one that a copy of it would get, or a more careful one', () => {
  expect(Object.keys(PAGES).sort()).toEqual([...READY_JUDGES].sort())
  const other = READY.filter((ready) => ready.group !== 'safety' && ready.group !== groupOf(ready.check !== undefined, looksAt(judgeOf({ id: ready.id, title: ready.title, version: ready.version, ready: ready.id })!)))
  // each of these sees more than what it is about
  expect(other.map(({ id }) => id).sort()).toEqual([])
})
