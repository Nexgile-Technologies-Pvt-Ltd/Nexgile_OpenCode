/** What proves the line of a requirement (LNK-3), where there is more of it than one answer or one page shows (#2520). */
import { describe, expect, test } from 'bun:test'
import type { Connections, OpenConnectionNode, RequirementSourceCode, TestCaseExecution } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { CodePlaces, codePlacesOf, findLastRun, PLACES_MAX } from '../ConnectionProof'

const DAY = '2026-12-20T10:00:00.000Z'
const execution = (id: string, result: TestCaseExecution['result'], finishedAt: string | null = null) => ({ id, result, finishedAt }) as TestCaseExecution
/** The executions of a case in pages of 100. */
const paged = (all: readonly TestCaseExecution[]) => {
  const asked: (string | undefined)[] = []
  const read = async (cursor: string | undefined) => {
    asked.push(cursor)
    const from = Number(cursor ?? 0)
    return { items: all.slice(from, from + 100), nextCursor: from + 100 < all.length ? String(from + 100) : null }
  }
  return { read, asked }
}
const open = (count: number) => Array.from({ length: count }, (_, n) => execution(`open-${n}`, 'untested'))

describe('the run that a box speaks of', () => {
  test('is found behind any number of runs that say nothing yet', async () => {
    const { read, asked } = paged([...open(230), execution('meant', 'pass', DAY)])
    expect((await findLastRun(read, DAY))?.id).toBe('meant')
    expect(asked).toEqual([undefined, '100', '200'])
  })
  test('is the one with its time, also behind newer ones; no more is read than it takes', async () => {
    const { read, asked } = paged([execution('newer', 'fail', '2026-12-19T10:00:00.000Z'), ...open(120), execution('meant', 'pass', '2026-12-20T10:00:00Z'), ...open(200)])
    expect((await findLastRun(read, DAY))?.id).toBe('meant')
    expect(asked).toHaveLength(2)
  })
  test('is the newest that says something when it was run again meanwhile, and none where none says anything', async () => {
    expect((await findLastRun(paged([...open(110), execution('again', 'fail', '2026-12-21T10:00:00.000Z'), execution('older', 'pass', '2026-12-01T10:00:00.000Z')]).read, DAY))?.id).toBe('again')
    expect(await findLastRun(paged(open(150)).read, DAY)).toBeNull()
  })
  test('a cursor that does not move ends the reading', async () => {
    let asked = 0
    expect(await findLastRun(async () => (asked++, { items: open(1), nextCursor: 'same' }), DAY)).toBeNull()
    expect(asked).toBe(2)
  })
})

describe('the lines of a file of code', () => {
  const node = (kind: OpenConnectionNode['kind'], ref: string, place: OpenConnectionNode['place'] = {}): OpenConnectionNode => ({ ref, kind, key: null, title: 'A title', state: null, fact: null, place })
  const file = node('code', 'code:1')
  const rules = Array.from({ length: 7 }, (_, n) => node('criterion', `criterion:${n}`, { documentId: 'd', anchor: `1.${n}` }))
  const answer = { of: file.ref, nodes: [file, ...rules], edges: [...rules, rules[0]!].map(({ ref }) => ({ from: ref, to: file.ref, meaning: 'refers_to' })), groups: [], missing: [], closed: [] } as unknown as Connections

  test('rest on every place once, however many there are', () => {
    expect(codePlacesOf(answer, file).map(({ anchor }) => anchor)).toEqual(['1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6'])
    expect(codePlacesOf(answer, rules[0]!)).toEqual([])
  })
  test('of the first places say that they are only of these', () => {
    const code: RequirementSourceCode = { repository: 'acme/shop', repositoryId: null, path: 'src/a.ts', lineFrom: 1, lineTo: 1, commit: 'abc1234', routine: null, part: null, text: 'let a = 1', state: 'checked', checkedAt: null, url: null, changedAt: null, commitGone: false, now: null }
    const of = (isPart: boolean, value: RequirementSourceCode[]) => textOf(render(<CodePlaces reading={{ status: 'ready', value } as never} isPart={isPart} />))
    expect(of(true, [code])).toContain(`These lines belong to the first ${PLACES_MAX} places in the list below.`)
    expect(of(false, [code])).not.toContain('These lines belong')
    expect(of(true, [])).toBe('')
  })
})
