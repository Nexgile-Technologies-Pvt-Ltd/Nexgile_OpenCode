/**
 * Two people change one table in any way, and what comes out is compared with a plain model: cell by cell, what only one of them changed
 * holds, and what both changed is listed. Another seed: `JOIN_SEED=7 bun test join-random`.
 */
import { describe, expect, test } from 'bun:test'
import { isDeepStrictEqual } from 'node:util'
import { pick, randomFrom, type Random } from '../../files/__tests__/random.ts'
import { addColumn, changeColumn, type DraftSide, joinDrafts, newRowIds, removeColumn, renameRow, type TableColumn, type TableDraft } from '../index.ts'

const CELLS = ['any', '1', '2', 'x', ''] as const
const TEXT = { type: 'string' } as const
const column = (kind: TableColumn['kind'], name: string): TableColumn => ({ kind, name, title: name, schema: TEXT, isRequired: true })

function madeUp(random: Random): DraftSide {
  const columns = [...['a', 'b', 'c'].slice(0, 1 + random(3)).map((name) => column('input', name)), ...['a', 'd'].slice(0, 1 + random(2)).map((name) => column('output', name))]
  const cells = () => columns.map(() => pick(random, CELLS))
  return { columns, draft: { fits: 'first', rows: Array.from({ length: random(5) }, (_, index) => ({ id: `r${index}`, cells: cells(), note: '' })), otherwise: random(2) === 0 ? null : cells() } }
}

/** A few things that a person does on the page. `withColumns`: also other columns, and other names for rows. */
function changed(random: Random, { columns, draft: before }: DraftSide, withColumns: boolean): TableDraft {
  let draft = before
  for (let step = random(6); step > 0; step--) {
    const now = draft.columns ?? columns
    const { rows } = draft
    const [place, at] = [random(rows.length || 1), random(now.length)]
    const row = rows[place]
    const name = pick(random, ['b', 'e', 'f'])
    const isTaken = (kind: TableColumn['kind']) => now.some((one) => one.kind === kind && one.name === name)
    const cells = () => now.map(() => pick(random, CELLS))
    switch (random(withColumns ? 11 : 7)) {
      case 0: case 1: if (row) draft = { ...draft, rows: rows.with(place, { ...row, cells: row.cells.with(at, pick(random, CELLS)) }) }; break
      case 2: if (row) draft = { ...draft, rows: rows.with(place, { ...row, note: pick(random, ['', 'why', 'since May']) }) }; break
      case 3: draft = { ...draft, rows: rows.toSpliced(place, 0, { id: newRowIds(rows.map(({ id }) => id), 1)[0]!, cells: cells(), note: '' }) }; break
      case 4: draft = { ...draft, rows: rows.toSpliced(place, 1) }; break
      case 5: if (row) draft = { ...draft, rows: rows.toSpliced(place, 1).toSpliced(random(rows.length), 0, row) }; break
      case 6: draft = { ...draft, otherwise: random(4) === 0 ? null : (draft.otherwise ?? cells()).with(at, pick(random, CELLS)) }; break
      case 7: if (row && !rows.some(({ id }) => id === name)) draft = renameRow(draft, place, name); break
      case 8: { const kind = pick(random, ['input', 'output'] as const); if (!isTaken(kind)) draft = addColumn(now, draft, { kind, name, schema: TEXT, isRequired: true }).draft; break }
      case 9: if (now.length > 1) draft = removeColumn(now, draft, at); break
      case 10: if (!isTaken(now[at]!.kind)) draft = changeColumn(now, draft, at, { ...now[at]!, name }); break
    }
  }
  return draft
}

/** As the file has it, when it is saved: nothing in it knows another name any more. */
function saved(columns: readonly TableColumn[], { columns: other, ...draft }: TableDraft): DraftSide {
  return { columns: (other ?? columns).map(({ was: _was, ...one }) => one), draft: { ...draft, rows: draft.rows.map(({ was: _was, ...row }) => row) } }
}

const seed = Number(process.env.JOIN_SEED ?? 20261226)
/** `toEqual` for so many tables takes seconds, so it only writes out what differs. */
const same = (got: unknown, wanted: unknown, about: object) => {
  if (!isDeepStrictEqual(got, wanted)) expect({ ...about, got }).toEqual({ ...about, got: wanted } as never)
}

describe('two people change a table in any way', () => {
  test('what one of them did alone comes out as they did it, and the same done twice is done once', () => {
    const random = randomFrom(seed)
    let gaveWay = 0
    for (let round = 0; round < 4_000; round++) {
      const before = madeUp(random)
      const draft = changed(random, before, true)
      const wanted = saved(before.columns, draft)
      for (const [mine, theirs] of [[draft, before], [before.draft, wanted], [draft, wanted]] as const) {
        const joined = joinDrafts(before, mine, theirs)
        // a name went from one column to another one, and a file does not say so: it goes back, and the person reads that
        if (joined.gaveWay.length > 0) {
          gaveWay++
          continue
        }
        same([saved(theirs.columns, joined.draft), joined.both], [wanted, []], { before, mine, theirs })
      }
    }
    expect(gaveWay).toBeLessThan(120)
  })

  test('cell by cell: what only one of them changed holds, and what both changed is listed', () => {
    const random = randomFrom(seed + 1)
    let listed = 0
    for (let round = 0; round < 6_000; round++) {
      const before = madeUp(random)
      const [mine, theirs] = [changed(random, before, false), changed(random, before, false)]
      const { draft, both } = joinDrafts(before, mine, { columns: before.columns, draft: theirs })
      const about = { before, mine, theirs }
      const width = before.columns.length
      const textsOf = (rows: TableDraft['rows']) => new Map(rows.map(({ id, cells, note }) => [id, [...cells, note]]))
      const [first, own, other, got] = [before.draft, mine, theirs, draft].map(({ rows }) => textsOf(rows)) as [Map<string, string[]>, Map<string, string[]>, Map<string, string[]>, Map<string, string[]>]
      const wanted = new Map<string, string[]>()
      const lists: string[] = []
      const cellByCell = (row: string, was: readonly string[], ours: readonly string[], now: readonly string[]) => was.map((text, place) => {
        if (ours[place] === text) return now[place]!
        if (now[place] !== text && now[place] !== ours[place]) lists.push(`${row} ${place}`)
        return ours[place]!
      })
      let twice = 0
      for (const id of new Set([...first.keys(), ...own.keys(), ...other.keys()])) {
        const [was, ours, now] = [first.get(id), own.get(id), other.get(id)]
        if (was && ours && now) wanted.set(id, cellByCell(id, was, ours, now))
        else if (was) {
          // one of them took it out: it stays only when the other one changed it
          const left = ours ?? now
          if (left && !isDeepStrictEqual(left, was)) {
            wanted.set(id, left)
            lists.push(`${id} null`)
          }
        } else {
          wanted.set(id, (now ?? ours)!)
          if (ours && now && !isDeepStrictEqual(ours, now)) twice++
        }
      }
      const [was, ours, now] = [before.draft.otherwise, mine.otherwise, theirs.otherwise]
      if (![[was, ours], [was, now], [ours, now]].some(([one, another]) => isDeepStrictEqual(one, another))) {
        if (ours && now) cellByCell('otherwise', was ?? Array.from({ length: width }, () => ''), ours, now)
        else lists.push('otherwise null')
      }
      same([draft.rows.length, [...wanted.keys()].map((id) => got.get(id))], [wanted.size + twice, [...wanted.values()]], about)
      same(both.map(({ row, column: place }) => `${row} ${place}`).sort(), lists.sort(), about)
      same(new Set(got.keys()).size, draft.rows.length, about)
      listed += lists.length
    }
    expect(listed).toBeGreaterThan(1_000)
  })

  test('with other columns and names too, every row and column stands once and every row is whole', () => {
    const random = randomFrom(seed + 2)
    for (let round = 0; round < 4_000; round++) {
      const before = madeUp(random)
      const [mine, theirs] = [changed(random, before, true), saved(before.columns, changed(random, before, true))]
      const { columns, draft } = saved(theirs.columns, joinDrafts(before, mine, theirs).draft)
      const about = { before, mine, theirs }
      same([new Set(draft.rows.map(({ id }) => id)).size, new Set(columns.map(({ kind, name }) => `${kind} ${name}`)).size], [draft.rows.length, columns.length], about)
      same([...draft.rows.map(({ cells }) => cells), draft.otherwise ?? columns].every(({ length }) => length === columns.length), true, about)
    }
  })
})
