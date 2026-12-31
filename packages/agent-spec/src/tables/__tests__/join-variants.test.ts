/** Two people change the variants of one table, by hand and in any way. Another seed: `JOIN_SEED=7 bun test join-variants`. */
import { describe, expect, test } from 'bun:test'
import { isDeepStrictEqual } from 'node:util'
import { pick, type Random, randomFrom } from '../../files/__tests__/random.ts'
import { addColumn, changeColumn, columnsOf, type DraftSide, draftOf, followBasis, fromView, joinDrafts, newRowIds, newVariant, readDraft, removeColumn, renameRow, type TableColumn, type TableDraft, viewOf, withVariant } from '../index.ts'
import { allInOne } from './countries.ts'

const rule = allInOne()
const columns = columnsOf(rule)
const draft = draftOf(rule)
const before: DraftSide = { columns, draft }
const amount = columns.findIndex(({ name }) => name === 'amount')
const variantOf = (of: TableDraft, id: string) => of.variants!.of.find((one) => one.id === id)!
const typed = (of: TableDraft, id: string, row: string, text: string): TableDraft => {
  const view = viewOf(of, id)
  return fromView(of, id, { ...view, rows: view.rows.map((one) => (one.id === row ? { ...one, cells: one.cells.with(amount, text) } : one)) })
}
const inBasis = (of: TableDraft, row: string, text: string): TableDraft => ({ ...of, rows: of.rows.map((one) => (one.id === row ? { ...one, cells: one.cells.with(amount, text) } : one)) })
const join = (mine: TableDraft, theirs: TableDraft) => joinDrafts(before, mine, { columns, draft: theirs })

describe('two people change the variants of one table', () => {
  test('one works on Austria and the other one on Italy, or on the basis: both hold', () => {
    const { draft: joined, both } = join(typed(draft, 'austria', 'small', '<= 200.00'), inBasis(typed(draft, 'italy', 'small', '<= 800.00'), 'large', '> 2500.00'))
    expect(both).toEqual([])
    expect(viewOf(joined, 'austria').rows.map(({ cells }) => cells[amount])).toEqual(['<= 200.00', viewOf(draft, 'austria').rows[1]!.cells[amount], '> 2500.00', 'any'])
    expect(viewOf(joined, 'italy').rows[0]!.cells[amount]).toBe('<= 800.00')
    // what the basis said when Austria wrote its value stays known
    expect(variantOf(joined, 'austria').changed.small!.before[amount]).toBe(variantOf(draft, 'austria').changed.small!.before[amount]!)
  })

  test('both change the same cell of Austria: mine stays, and the other one is listed with its variant', () => {
    const { draft: joined, both } = join(typed(draft, 'austria', 'small', '<= 200.00'), typed(draft, 'austria', 'small', '<= 250.00'))
    expect(both).toEqual([{ variant: 'austria', row: 'small', column: amount, theirs: '<= 250.00' }])
    expect(viewOf(joined, 'austria').rows[0]!.cells[amount]).toBe('<= 200.00')
    // they went back to the basis there
    expect(join(typed(draft, 'austria', 'small', '<= 200.00'), typed(draft, 'austria', 'small', draft.rows[0]!.cells[amount]!)).both).toEqual([{ variant: 'austria', row: 'small', column: amount, theirs: null }])
    // the same text is no conflict
    expect(join(typed(draft, 'austria', 'small', '<= 200.00'), typed(draft, 'austria', 'small', '<= 200.00')).both).toEqual([])
  })

  test('one takes a row out of the basis while the other one writes something into it for one country: it stays there', () => {
    const without: TableDraft = followBasis(draft, { ...draft, rows: draft.rows.filter(({ id }) => id !== 'large') }).draft
    for (const [mine, theirs] of [[without, typed(draft, 'belgium', 'large', '> 1000.00')], [typed(draft, 'belgium', 'large', '> 1000.00'), without]] as const) {
      const { draft: joined, both } = join(mine, theirs)
      expect(both).toEqual([])
      expect(joined.rows.map(({ id }) => id)).toEqual(['small', 'medium', 'late'])
      expect(viewOf(joined, 'belgium').rows.map(({ id, cells }) => [id, cells[amount]])).toEqual([['small', draft.rows[0]!.cells[amount]], ['medium', draft.rows[1]!.cells[amount]], ['large', '> 1000.00'], ['late', 'any']])
      expect(viewOf(joined, 'italy').rows.map(({ id }) => id)).toEqual(['small', 'medium', 'late'])
      expect(readDraft(rule, joined).variants).toEqual([])
    }
  })

  test('new and removed variants, their names and values', () => {
    const plus = (id: string, title: string, values: string[]): TableDraft => ({ ...draft, variants: { ...draft.variants!, of: [...draft.variants!.of, newVariant(id, title, values)] } })
    const minus = (id: string): TableDraft => ({ ...draft, variants: { ...draft.variants!, of: draft.variants!.of.filter((one) => one.id !== id) } })
    const ids = (of: TableDraft) => of.variants!.of.map(({ id }) => id)
    expect(ids(join(plus('sweden', 'Sweden', ['SE']), plus('norway', 'Norway', ['NO'])).draft).slice(-2)).toEqual(['norway', 'sweden'])
    // the same name for two different ones
    const twice = join(plus('north', 'Sweden', ['SE']), plus('north', 'Norway', ['NO']))
    expect(twice.draft.variants!.of.slice(-2)).toMatchObject([{ id: 'north', title: 'Norway' }, { id: 'north-2', title: 'Sweden' }])
    expect(ids(join(minus('italy'), minus('spain')).draft)).toEqual(ids(draft).filter((id) => id !== 'italy' && id !== 'spain'))
    // one takes out what the other one changed: it stays until somebody has looked
    expect(join(minus('italy'), typed(draft, 'italy', 'small', '1.00'))).toMatchObject({ both: [{ variant: 'italy', row: null, column: null, theirs: 'Italy' }] })
    expect(join(typed(draft, 'italy', 'small', '1.00'), minus('italy'))).toMatchObject({ both: [{ variant: 'italy', row: null, column: null, theirs: null }] })
    const italy = variantOf(draft, 'italy')
    const { draft: joined, both } = join(withVariant(draft, { ...italy, title: 'Italia', values: ['IT', 'SM'] }), withVariant(draft, { ...italy, title: 'Italy and San Marino', owner: 'role:italy' }))
    expect(both).toEqual([{ variant: 'italy', row: null, column: null, theirs: 'Italy and San Marino', part: 'title' }])
    expect(variantOf(joined, 'italy')).toMatchObject({ title: 'Italia', values: ['IT', 'SM'], owner: 'role:italy' })
    const by = (name: string): TableDraft => ({ ...draft, variants: { ...draft.variants!, by: name } })
    expect(join(by('customer.plan'), by('reason'))).toMatchObject({ draft: { variants: { by: 'customer.plan' } }, both: [{ row: null, column: null, part: 'by', theirs: 'reason' }] })
  })

  test('a table gets its first variant while somebody changes the rows, and columns change under the variants', () => {
    const { variants: _, ...plain } = draft
    const joined = joinDrafts({ columns, draft: plain }, { ...plain, variants: { by: 'customer.region', whenNone: 'basis', of: [newVariant('sweden', 'Sweden', ['SE'])] } }, { columns, draft: inBasis(plain, 'small', '<= 400.00') })
    expect(joined.both).toEqual([])
    expect(viewOf(joined.draft, 'sweden').rows[0]!.cells[amount]).toBe('<= 400.00')
    expect(joinDrafts({ columns, draft: plain }, plain, { columns, draft: plain }).draft.variants).toBeUndefined()
    // I renamed a row and took a column out, they changed Austria in both
    const place = columns.findIndex(({ name }) => name === 'role')
    const mine = removeColumn(columns, renameRow(draft, 0, 'tiny'), place)
    const { draft: other, both } = join(mine, typed(draft, 'austria', 'small', '<= 250.00'))
    expect(both).toEqual([])
    expect(variantOf(other, 'austria').changed.tiny!.cells).toEqual(columns.flatMap((_, index) => (index === place ? [] : [index === amount ? '<= 250.00' : null])))
  })
})

const CELLS = ['any', '1', '2', 'x', ''] as const
const TEXT = { type: 'string' } as const
const column = (kind: TableColumn['kind'], name: string): TableColumn => ({ kind, name, title: name, schema: TEXT, isRequired: true })
const NAMES = ['at', 'ch', 'fr'] as const

/** What a person does on the page, in the basis or in one variant. */
function changed(random: Random, { columns, draft: first }: DraftSide, withColumns: boolean): TableDraft {
  let draft = first
  for (let step = random(7); step > 0; step--) {
    const now = draft.columns ?? columns
    const cells = () => now.map(() => pick(random, CELLS))
    const id = random(3) === 0 ? null : pick(random, NAMES)
    const isThere = draft.variants?.of.some((one) => one.id === id) === true
    if (withColumns && random(5) === 0) {
      const [at, name] = [random(now.length), pick(random, ['b', 'e', 'f'])]
      const isTaken = (kind: TableColumn['kind']) => now.some((one) => one.kind === kind && one.name === name)
      const row = random(draft.rows.length || 1)
      switch (random(4)) {
        case 0: if (draft.rows[row] && !draft.rows.some((one) => one.id === name)) draft = renameRow(draft, row, name); break
        case 1: { const kind = pick(random, ['input', 'output'] as const); if (!isTaken(kind)) draft = addColumn(now, draft, { kind, name, schema: TEXT, isRequired: true }).draft; break }
        case 2: if (now.length > 1) draft = removeColumn(now, draft, at); break
        case 3: if (!isTaken(now[at]!.kind)) draft = changeColumn(now, draft, at, { ...now[at]!, name }); break
      }
      continue
    }
    if (id !== null && !isThere) {
      const variants = draft.variants ?? { by: 'region', whenNone: 'basis' as const, of: [] }
      draft = { ...draft, variants: { ...variants, of: [...variants.of, newVariant(id, id, [id])] } }
      continue
    }
    if (id !== null && random(12) === 0) {
      draft = { ...draft, variants: { ...draft.variants!, of: draft.variants!.of.filter((one) => one.id !== id) } }
      continue
    }
    let view = viewOf(draft, id)
    const { rows } = view
    const [place, at] = [random(rows.length || 1), random(now.length)]
    const row = rows[place]
    const taken = [...draft.rows, ...(draft.variants?.of.flatMap((one) => one.rows) ?? [])].map((one) => one.id)
    switch (random(6)) {
      case 0: case 1: if (row) view = { ...view, rows: rows.with(place, { ...row, cells: row.cells.with(at, pick(random, CELLS)) }) }; break
      case 2: view = { ...view, rows: rows.toSpliced(place, 0, { id: newRowIds(taken, 1)[0]!, cells: cells(), note: pick(random, ['', 'why']) }) }; break
      case 3: view = { ...view, rows: rows.toSpliced(place, 1) }; break
      case 4: if (row) view = { ...view, rows: rows.toSpliced(place, 1).toSpliced(random(rows.length), 0, row) }; break
      case 5: view = { ...view, otherwise: random(4) === 0 ? null : (view.otherwise ?? cells()).with(at, pick(random, CELLS)) }; break
    }
    draft = id === null ? followBasis(draft, { ...draft, rows: view.rows, otherwise: view.otherwise }).draft : fromView(draft, id, view)
  }
  return draft
}

function madeUp(random: Random): DraftSide {
  const columns = [...['a', 'b', 'c'].slice(0, 1 + random(3)).map((name) => column('input', name)), ...['a', 'd'].slice(0, 1 + random(2)).map((name) => column('output', name))]
  const cells = () => columns.map(() => pick(random, CELLS))
  const draft: TableDraft = { fits: pick(random, ['first', 'one']), rows: Array.from({ length: random(5) }, (_, index) => ({ id: `r${index}`, cells: cells(), note: '' })), otherwise: random(2) === 0 ? null : cells() }
  return { columns, draft: random(4) === 0 ? draft : changed(random, { columns, draft }, false) }
}

const seed = Number(process.env.JOIN_SEED ?? 20261231)
const same = (got: unknown, wanted: unknown, about: object) => {
  if (!isDeepStrictEqual(got, wanted)) expect({ ...about, got }).toEqual({ ...about, got: wanted } as never)
}
/** Every part as a whole table: what a person sees. */
const seen = (draft: TableDraft) => {
  const parts: [string | null, TableDraft][] = [null, ...(draft.variants?.of.map(({ id }) => id) ?? []).toSorted()].map((id) => [id, viewOf(draft, id)])
  return parts.map(([id, { rows, otherwise }]) => [id, rows.map(({ was: _, ...row }) => row), otherwise])
}

describe('in any way', () => {
  test('what somebody made of a variant is what the page shows next, in every row and cell', () => {
    const random = randomFrom(seed)
    for (let round = 0; round < 4_000; round++) {
      const { columns, draft } = madeUp(random)
      for (const { id } of draft.variants?.of ?? []) {
        const view = viewOf(draft, id)
        same(viewOf(fromView(draft, id, view), id), view, { draft, id })
        const cells = () => columns.map(() => pick(random, CELLS))
        const rows = view.rows.map((row) => (random(3) === 0 ? { ...row, cells: cells() } : row)).toSorted(() => random(3) - 1).filter(() => random(6) !== 0)
        const next = { ...view, rows: rows.toSpliced(random(rows.length + 1), 0, { id: 'new', cells: cells(), note: '' }), otherwise: random(3) === 0 ? null : cells() }
        const got = viewOf(fromView(draft, id, next), id)
        const texts = (rows: TableDraft['rows']) => rows.map(({ cells, note }) => JSON.stringify([cells, note]))
        // where the place of a row says nothing, they may stand in another order
        const order = (rows: string[]) => (draft.fits === 'first' ? rows : rows.toSorted())
        same([order(texts(got.rows)), got.otherwise], [order(texts(next.rows)), next.otherwise], { draft, id, next })
        same(new Set(got.rows.map((row) => row.id)).size, got.rows.length, { draft, id, next })
      }
    }
  })

  test('what one of them did alone comes out as they did it, and the same done twice is done once', () => {
    const random = randomFrom(seed + 1)
    let changes = 0
    for (let round = 0; round < 4_000; round++) {
      const before = madeUp(random)
      const next = changed(random, before, false)
      const theirs: DraftSide = { columns: before.columns, draft: next }
      for (const [mine, other] of [[next, before], [before.draft, theirs], [next, theirs]] as const) {
        const { draft, both } = joinDrafts(before, mine, other)
        same([seen(draft), both], [seen(next), []], { before, mine, theirs: other })
      }
      if (!isDeepStrictEqual(seen(next), seen(before.draft))) changes++
    }
    expect(changes).toBeGreaterThan(2_000)
  })

  test('whatever both do, every row stands once, every row is whole, and nothing points to a row that is gone', () => {
    const random = randomFrom(seed + 2)
    let listed = 0
    for (let round = 0; round < 20_000; round++) {
      const before = madeUp(random)
      const [mine, others] = [changed(random, before, true), changed(random, before, true)]
      const theirs: DraftSide = { columns: (others.columns ?? before.columns).map(({ was: _, ...one }) => one), draft: { fits: others.fits, rows: others.rows.map(({ was: _, ...row }) => row), otherwise: others.otherwise, ...(others.variants && { variants: others.variants }) } }
      const { draft, both } = joinDrafts(before, mine, theirs)
      const width = (draft.columns ?? theirs.columns).length
      const about = { before, mine, theirs }
      const ids = new Set(draft.rows.map(({ id }) => id))
      for (const one of draft.variants?.of ?? []) {
        const { rows, otherwise } = viewOf(draft, one.id)
        same([new Set(rows.map(({ id }) => id)).size, rows.every(({ cells }) => cells.length === width), otherwise === null || otherwise.length === width], [rows.length, true, true], about)
        same([...Object.keys(one.changed), ...one.without, ...one.rows.flatMap((row) => row.before ?? [])].filter((id) => !ids.has(id)), [], about)
        same(one.rows.filter(({ id }) => ids.has(id)), [], about)
        same(Object.values(one.changed).every(({ cells, before }) => cells.length === width && before.length === width), true, about)
      }
      same(new Set(draft.variants?.of.map(({ id }) => id)).size, draft.variants?.of.length ?? 0, about)
      listed += both.filter(({ variant }) => variant !== undefined).length
    }
    expect(listed).toBeGreaterThan(300)
  })
})
