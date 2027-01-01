import { describe, expect, test } from 'bun:test'
import { makeLists } from '../../../../bench/match/lists.ts'
import { cleanRecord, decide, type MatchRow, outcomesOf } from '../../index.ts'
import { type ClosedProcess, MATCH_PROCESS, matchClosed, memoryFor, RowsForMatch } from '../index.ts'

/** What the process said, beside its answer: nothing of a row may be in it. */
const heard = { out: '', err: '' }
/** The walls are those of `own-process` of the agent Runtime, which this package does not import. Here it is only started. */
const own: ClosedProcess = {
  async run(bytes, { signal } = {}) {
    const child = Bun.spawn([process.execPath, MATCH_PROCESS.child], { stdin: bytes, stdout: 'pipe', stderr: 'pipe', env: {}, signal })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    Object.assign(heard, { out, err })
    return code === 0 ? { ok: true, said: out } : { ok: false, why: 'broken' }
  },
}
const rowsOf = (rows: readonly MatchRow[], piece = 700): RowsForMatch => {
  const given = new RowsForMatch()
  for (let at = 0; at < rows.length; at += piece) given.add(rows.slice(at, at + piece))
  return given
}

describe('the closed process', () => {
  test('says the same pairs as the match itself, and only keys and numbers', async () => {
    const { left, right } = makeLists({ seed: 8, left: 1_500, right: 1_800, both: 1_000 })
    const [lefts, rights] = [rowsOf(left), rowsOf(right)]
    const answer = await matchClosed(own, { left: lefts, right: rights })
    if (!answer.ok) throw new Error(answer.why)
    const here = decide(left.map(cleanRecord), right.map(cleanRecord))
    expect(answer.pairs).toEqual(here.pairs.map(({ left: l, right: r, sure, result, pattern, others }) => ({ left: left[l]![0], right: right[r]![0], sure: Math.round(sure * 1e4) / 1e4, result, pattern, others })))
    expect(answer.learned).toEqual(here.learned)
    const same = here.pairs.filter(({ result }) => result === 'same').length
    expect(answer.numbers).toMatchObject({ lefts: 1_500, rights: 1_800, without: { lefts: 0, rights: 0 }, same, look: here.pairs.length - same, none: 1_500 - here.pairs.length, compared: here.compared })
    // no value of any row
    const said = new Set(heard.out.split(/[",\n[\]{}:]+/))
    for (const row of [...left, ...right]) for (const value of row.slice(1)) if (value !== null && value.length > 3 && !/^\d+$/.test(value)) expect(said.has(value)).toBe(false)
    expect(heard.err).toBe('')
    // the rows are gone here too
    expect([lefts.pieces, rights.pieces]).toEqual([[], []])
  })

  test('keys with every kind of sign come back as they were; no key, and the same key twice, take no part', async () => {
    const keys = ["O'Brien; DROP TABLE x", '日本\u2028"', '-0', '00042', ' ']
    const person = (key: string | null, at: number): MatchRow => [key as string, `Brettschneider${'abcde'[at % 5]} Logistik${at} GmbH`, `Kaiweg ${at}`, `2410${at}`, 'Kiel', null, `0431 55${at}7788`, null, null, null]
    const left = rowsOf([...keys.map(person), person(null, 6), person('', 7), person('twice', 8), person('twice', 9)])
    const answer = await matchClosed(own, { left, right: rowsOf(keys.map((key, at) => person(`right ${key}`, at))) })
    if (!answer.ok) throw new Error(answer.why)
    expect(answer.pairs.map((pair) => [pair.left, pair.right, pair.result])).toEqual(keys.map((key) => [key, `right ${key}`, 'same']))
    expect(outcomesOf(answer.pairs[0]!.pattern)).toMatchObject({ name: 'same', address: 'same', phone: 'same', mail: 'none' })
    expect(answer.numbers).toMatchObject({ lefts: 5, without: { lefts: 4, rights: 0 }, none: 0 })
  })

  test('what people said holds, by the keys of the records; a record that is gone takes its answer with it', async () => {
    const { left, right } = makeLists({ seed: 8, left: 600, right: 700, both: 400 })
    const alone = await matchClosed(own, { left: rowsOf(left), right: rowsOf(right) })
    if (!alone.ok) throw new Error(alone.why)
    const [sure, look] = [alone.pairs.find(({ result }) => result === 'same')!, alone.pairs.find(({ result }) => result === 'look')!]
    const said = [[sure.left, sure.right, 'other'], [look.left, look.right, 'same'], ['not there', sure.right, 'same'], [sure.left, 'not there', 'same']] as const
    const taught = await matchClosed(own, { left: rowsOf(left), right: rowsOf(right), said })
    if (!taught.ok) throw new Error(taught.why)
    expect(taught.pairs.some((pair) => pair.left === sure.left && pair.right === sure.right)).toBe(false)
    expect(taught.pairs.find((pair) => pair.left === look.left)).toMatchObject({ right: look.right, result: 'same', others: 0 })
    expect(taught.answered.map(({ left: l, right: r, result }) => [l, r, result]).sort()).toEqual([[sure.left, sure.right, 'same'], [look.left, look.right, 'look']].sort())
    const others = (pairs: typeof alone.pairs) => pairs.filter((pair) => pair.left !== sure.left && pair.left !== look.left)
    expect(others(taught.pairs)).toEqual(others(alone.pairs))
  })

  test('nothing on one side, and nothing on both', async () => {
    const { left } = makeLists({ seed: 8, left: 30, right: 30, both: 20 })
    for (const [lefts, rights] of [[left, []], [[], left], [[], []]] as const) {
      const answer = await matchClosed(own, { left: rowsOf(lefts), right: rowsOf(rights) })
      expect(answer).toMatchObject({ ok: true, pairs: [], numbers: { lefts: lefts.length, rights: rights.length, same: 0, look: 0, none: lefts.length } })
    }
  })

  test('with what was learned before, a few new records need no list to learn from', async () => {
    const { left, right, truth } = makeLists({ seed: 8, left: 1_500, right: 1_800, both: 1_000 })
    const all = await matchClosed(own, { left: rowsOf(left), right: rowsOf(right) })
    if (!all.ok) throw new Error(all.why)
    const few = await matchClosed(own, { left: rowsOf(left.slice(0, 14)), right: rowsOf(right), learned: all.learned })
    if (!few.ok) throw new Error(few.why)
    expect(few.learned).toEqual(all.learned)
    for (const pair of few.pairs) if (pair.result === 'same') expect(pair.right).toBe(truth.get(pair.left)!)
    expect(few.pairs.length).toBeGreaterThan(5)
  })

  test('a process that breaks, one that says only half, and one that is stopped: no answer, and the rows are gone', async () => {
    const { left } = makeLists({ seed: 8, left: 30, right: 30, both: 20 })
    const given = () => ({ left: rowsOf(left), right: rowsOf(left) })
    const broken = given()
    let seen: Uint8Array | null = null
    expect(await matchClosed({ run: async (bytes) => { seen = bytes; return { ok: false, why: 'no_room' } } }, broken)).toEqual({ ok: false, why: 'no_room' })
    expect([broken.left.pieces.length, broken.right.pieces.length, seen!.every((byte) => byte === 0)]).toEqual([0, 0, true])
    const half: ClosedProcess = { run: async (bytes) => { const whole = await own.run(bytes); return whole.ok ? { ok: true, said: whole.said.split('\n').slice(0, 5).join('\n') } : whole } }
    await expect(matchClosed(half, given())).rejects.toThrow('The match ended before it had said everything.')
    const stop = new AbortController()
    stop.abort()
    const stopped = given()
    await expect(matchClosed({ run: async (_, { signal } = {}) => { signal!.throwIfAborted(); throw new Error('not reached') } }, stopped, stop.signal)).rejects.toThrow()
    expect(stopped.left.pieces).toEqual([])
  })
})

test('what it takes is said before: less than one gigabyte for 4,000 and 4,000, and never less than measured', () => {
  expect(memoryFor(8_000)).toBeLessThan(1024 ** 3)
  // measured: 114, 500 and 1,715 MB
  for (const [records, megabytes] of [[8_000, 114], [100_000, 500], [400_000, 1_715]] as const) expect(memoryFor(records)).toBeGreaterThan(megabytes * 1024 ** 2)
  expect(memoryFor(400_000)).toBeLessThan(MATCH_PROCESS.mostMemory)
})
