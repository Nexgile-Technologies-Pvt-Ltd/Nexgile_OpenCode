/** What somebody does to the variants of a decision table on its page (STP-2), without a browser. */
import { describe, expect, test } from 'bun:test'
import { columnsOf, draftOf, readDraft, viewOf, type BothChanged, type TableDraft } from '@nexgile/agent-spec/tables'
import { answerTable } from '../../checking'
import { removeRows, write } from '../../edits'
import { withTable } from '../../rule-file'
import {
  acrossVariants, addVariant, changeVariant, chooseBy, compareParts, heldIn, ownerFrom, partView, removeVariant, shownIn, takeBack, takeTheirs, valuesOf, variantId, variantIn, withoutKept, withShown, wrongIn, type VariantSaid,
} from '../edits'
import { madeUp } from './made-up'

const file = madeUp()
const { rule } = file
const columns = columnsOf(rule)
const draft = draftOf(rule)
const [amount, broken, result, role] = ['amount', 'broken', 'result', 'role'].map((wanted) => columns.findIndex(({ name }) => name === wanted)) as [number, number, number, number]
const italy: VariantSaid = { title: 'Italy', values: ['IT'], note: '', owner: '' }
/** Somebody types into the part that the page shows. */
const typed = (whole: TableDraft, part: string | null, row: number, column: number, text: string) => withShown(whole, part, write({ columns, draft: shownIn(whole, part) }, [{ row, column, text }], []), columns)
const rowsOf = (whole: TableDraft, part: string | null) => shownIn(whole, part).rows.map(({ id, cells }) => `${id}: ${cells.slice(1).join(' | ')}`)

describe('one part of a table on the page', () => {
  test('a variant is shown as a whole table, and the basis with its variants', () => {
    expect(rowsOf(draft, 'austria')).toEqual(['small: <= 300.00 | yes | pay | ', 'large: > 300.00 | yes | ask | finance-head', 'whole: any | no | refuse | '])
    expect(rowsOf(draft, 'switzerland').map((row) => row.split(':')[0])).toEqual(['small', 'large', 'whole-small', 'whole'])
    expect(shownIn(draft, null)).toBe(draft)
    // a variant that is gone since then shows the basis
    expect(rowsOf(draft, 'nobody')).toEqual(rowsOf(draft, null))
  })

  test('the same table is handed out again until something in it is different', () => {
    const view = partView()
    const first = view(draft, 'austria')
    expect(view(draft, 'austria')).toBe(first)
    expect(view(draft, 'france')).not.toBe(first)
    expect(view(typed(draft, null, 0, amount, '<= 600.00').draft, 'austria')).not.toBe(first)
  })

  test('what is typed into a variant stays in it, and what is typed into the basis reaches all that say nothing else', () => {
    const inAustria = typed(draft, 'austria', 0, amount, '<= 200.00').draft
    expect(rowsOf(inAustria, 'austria')[0]).toBe('small: <= 200.00 | yes | pay | ')
    for (const part of [null, 'switzerland', 'france']) expect([part, rowsOf(inAustria, part)]).toEqual([part, rowsOf(draft, part)])
    const inBasis = typed(draft, null, 0, amount, '<= 600.00').draft
    expect(['austria', 'switzerland', 'france'].map((part) => rowsOf(inBasis, part)[0])).toEqual(['small: <= 300.00 | yes | pay | ', 'small: <= 600.00 | yes | pay | ', 'small: <= 600.00 | yes | pay | '])
  })

  test('a cell that says the same as the basis in another way of writing is none of its own', () => {
    const next = typed(typed(draft, 'switzerland', 1, amount, '> 700').draft, 'switzerland', 1, amount, '> 500').draft
    expect(variantIn(next, 'switzerland')!.changed).toEqual(variantIn(draft, 'switzerland')!.changed)
    expect(rowsOf(next, 'switzerland')[1]).toBe('large: > 500.00 | yes | ask | finance-head')
    expect(variantIn(typed(draft, 'france', 1, broken, 'true').draft, 'france')!.changed).toEqual({})
    // 500 and 5000 are two amounts, and a word is the same only in the same letters
    expect(rowsOf(typed(draft, 'france', 1, amount, '> 5000').draft, 'france')[1]).toContain('> 5000')
    expect(rowsOf(typed(draft, 'france', 1, role, 'Finance-Head').draft, 'france')[1]).toContain('Finance-Head')
  })

  test('a row that goes out of the basis stays where a variant said something about it, until somebody takes it out there too', () => {
    const { draft: next, kept } = withShown(draft, null, removeRows(draft, { from: 0, to: 0 }), columns)
    expect(kept).toEqual([{ variant: 'austria', row: 'small' }])
    expect(rowsOf(next, 'austria')[0]).toBe('small: <= 300.00 | yes | pay | ')
    expect(rowsOf(next, 'france').map((row) => row.split(':')[0])).toEqual(['large'])
    expect(rowsOf(withoutKept(next, kept), 'austria').map((row) => row.split(':')[0])).toEqual(['large', 'whole'])
    // a variant that somebody deleted in between is no reason to stop
    expect(withoutKept(removeVariant(next, 'austria'), kept).variants!.of).toHaveLength(2)
  })

  test('a row that a variant leaves out comes back with what the basis says', () => {
    expect(rowsOf(takeBack(draft, 'france', 'whole'), 'france').at(-1)).toBe('whole: any | no | refuse | ')
    expect(takeBack(draft, 'nobody', 'whole')).toBe(draft)
    const without = withShown(draft, 'austria', removeRows(shownIn(draft, 'austria'), { from: 2, to: 2 }), columns).draft
    expect(variantIn(without, 'austria')!.without).toEqual(['whole'])
    expect(rowsOf(without, null)).toEqual(rowsOf(draft, null))
  })
})

describe('the variants themselves', () => {
  test('a new one says nothing itself, or what another one says, and has a name that no other has', () => {
    const { draft: next, id } = addVariant(draft, italy, { by: 'amount' })
    expect(id).toBe('italy')
    // what chooses the variant was said before, and does not change on the way
    expect(next.variants!.by).toBe('customer.region')
    expect(rowsOf(next, 'italy')).toEqual(rowsOf(draft, null))
    const like = addVariant(next, { ...italy, title: 'Italy', values: ['SM'] }, { by: '', like: 'austria' })
    expect(like.id).toBe('italy-2')
    expect(rowsOf(like.draft, 'italy-2')).toEqual(rowsOf(draft, 'austria'))
    // a change of one of the two is none of the other
    expect(rowsOf(typed(like.draft, 'italy-2', 0, amount, '<= 1.00').draft, 'austria')).toEqual(rowsOf(draft, 'austria'))
    expect(variantId('Basis', draft.variants)).not.toBe('basis')
    expect(variantId('日本', draft.variants)).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  test('the first variant makes the table one with variants, and without its last one it is a plain table again', () => {
    const { variants: _, ...plain } = draft
    const { draft: next } = addVariant(plain, italy, { by: 'customer.region' })
    expect(next.variants).toMatchObject({ by: 'customer.region', whenNone: 'basis', of: [{ id: 'italy', values: ['IT'] }] })
    expect(readDraft(rule, next).table!.variants!.of).toMatchObject([{ id: 'italy', title: 'Italy', values: ['IT'], state: 'draft' }])
    expect(removeVariant(next, 'italy')).toEqual(plain)
    expect(removeVariant(plain, 'italy')).toEqual(plain)
  })

  test('its name, its values, its note and who approves it, and how a variant is chosen', () => {
    const next = changeVariant(draft, 'austria', { title: 'Österreich', values: ['AT', 'IT'], note: 'With South Tyrol.', owner: '' })
    expect(variantIn(next, 'austria')).toEqual({ ...variantIn(draft, 'austria')!, title: 'Österreich', values: ['AT', 'IT'], note: 'With South Tyrol.', owner: '' })
    expect(chooseBy(next, { by: 'broken', whenNone: 'refuse' }).variants).toEqual({ ...next.variants!, by: 'broken', whenNone: 'refuse' })
    const { variants: _, ...plain } = draft
    expect(chooseBy(plain, { by: 'broken', whenNone: 'refuse' })).toEqual(plain)
    expect(changeVariant(draft, 'nobody', italy)).toBe(draft)
  })

  test('what somebody types as values and as who approves it', () => {
    expect(valuesOf('AT\n\n  at \nÅland\nA\u030Aland\nIT')).toEqual(['AT', 'Åland', 'IT'])
    expect(valuesOf(' \n ')).toEqual([])
    expect([ownerFrom(''), ownerFrom('role:x'), ownerFrom('Head of Austria'), ownerFrom('anna@acme.test'), ownerFrom(' person:anna@acme.test ')]).toEqual(['', 'role:x', 'role:head-of-austria', 'person:anna@acme.test', 'person:anna@acme.test'])
  })

  test('what is wrong with it is said by what it is', () => {
    const about = (said: Partial<VariantSaid>, own: string | null = null, by = 'customer.region') => wrongIn({ ...italy, ...said }, { variants: draft.variants, own, input: rule.input as never }, by)
    expect(about({})).toEqual({})
    expect(about({ title: '  ', values: [] })).toEqual({ title: 'empty', values: { why: 'empty' } })
    expect(about({ title: 'x'.repeat(5000) })).toEqual({ title: 'long' })
    expect(about({ values: Array.from({ length: 5000 }, (_, index) => String(index)) })).toEqual({ values: { why: 'many' } })
    // in any letters, and with the name of the one that has it
    expect(about({ values: ['IT', 'at'] })).toEqual({ values: { why: 'taken', value: 'at', by: 'Austria' } })
    expect(about({ values: ['AT'] }, 'austria')).toEqual({})
    expect(about({ owner: 'role:Not an id' })).toEqual({ owner: 'wrong' })
    const whole = { type: 'object', properties: { store: { type: 'integer' } } } as const
    const store = (values: string[]) => wrongIn({ ...italy, values }, { variants: undefined, own: null, input: whole as never }, 'store')
    expect([store(['12', '-3']), store(['12', 'twelve']), store(['1.5'])]).toEqual([{}, { values: { why: 'not_whole' } }, { values: { why: 'not_whole' } }])
  })
})

describe('beside the table', () => {
  test('one cell in all variants says who has something of its own, and who does not have the row', () => {
    const said = (row: string, column: number) => acrossVariants(draft, row, column).map(({ part, text, isOwn }) => [part, text, isOwn])
    expect(said('small', amount)).toEqual([[null, '<= 500.00', false], ['austria', '<= 300.00', true], ['switzerland', '<= 500.00', false], ['france', '<= 500.00', false]])
    expect(said('whole', result)).toEqual([[null, 'refuse', false], ['austria', 'refuse', false], ['switzerland', 'refuse', false], ['france', null, true]])
    expect(said('whole-small', result)).toEqual([[null, null, false], ['austria', null, false], ['switzerland', 'pay', true], ['france', null, false]])
    expect(said('otherwise', role)).toEqual([[null, null, false], ['austria', null, false], ['switzerland', null, false], ['france', 'head-of-france', true]])
    // behind the last column is the note
    expect(said('small', columns.length).map(([, text]) => text)).toEqual(['', '', '', ''])
  })

  test('where a variant holds against a cell that the basis changed, with what it was', () => {
    expect(heldIn(draft, null)).toEqual([{ variant: 'austria', title: 'Austria', row: 'small', column: amount, was: '<= 400.00', now: '<= 500.00', own: '<= 300.00' }])
    expect(heldIn(draft, 'austria')).toHaveLength(1)
    expect(heldIn(draft, 'france')).toEqual([])
    // the basis goes back to what it was, and nothing is to be looked at
    expect(heldIn(typed(draft, null, 0, amount, '<= 400.00').draft, null)).toEqual([])
  })

  test('two parts are compared row by row, in the order of the first one, and only what is different is listed', () => {
    const between = (one: string | null, other: string | null) => compareParts(draft, one, other).map(({ row, one: mine, other: theirs, columns: places }) => [row, mine?.number ?? null, theirs?.number ?? null, places])
    expect(between(null, 'austria')).toEqual([['small', 1, 1, [amount]], ['large', 2, 2, [amount]]])
    // of a row that only one of the two has, every cell with something in it
    expect(between('switzerland', 'france')).toEqual([['whole-small', 3, null, [0, amount, broken, result]], ['whole', 4, null, [0, amount, broken, result]], ['otherwise', null, 3, [result, role]]])
    expect(between('france', 'switzerland').map(([row, mine, theirs]) => [row, mine, theirs])).toEqual([['whole-small', null, 3], ['whole', null, 4], ['otherwise', 3, null]])
    expect(between('austria', 'austria')).toEqual([])
  })
})

describe('a place that somebody else changed too', () => {
  const take = (one: Partial<BothChanged>, from = draft) => takeTheirs(from, { row: null, column: null, theirs: null, ...one })
  test('their value takes the place of mine, in a cell, a note and a row that only the variant has', () => {
    expect(rowsOf(take({ variant: 'austria', row: 'small', column: amount, theirs: '<= 250.00' }), 'austria')[0]).toBe('small: <= 250.00 | yes | pay | ')
    expect(rowsOf(take({ variant: 'switzerland', row: 'whole-small', column: amount, theirs: '<= 60.00' }), 'switzerland')[2]).toBe('whole-small: <= 60.00 | no | pay | ')
    expect(viewOf(take({ variant: 'switzerland', row: 'whole-small', column: columns.length, theirs: 'New' }), 'switzerland').rows[2]!.note).toBe('New')
    expect(viewOf(take({ variant: 'austria', row: 'small', column: columns.length, theirs: 'New' }), 'austria').rows[0]!.note).toBe('New')
    expect(shownIn(take({ variant: 'france', row: 'otherwise', column: role, theirs: 'board' }), 'france').otherwise!.at(-1)).toBe('board')
  })

  test('where they went back to the basis, the cell is the one of the basis, and a row without anything of its own is no change any more', () => {
    const next = take({ variant: 'austria', row: 'small', column: amount, theirs: null })
    expect(rowsOf(next, 'austria')[0]).toBe('small: <= 500.00 | yes | pay | ')
    expect(Object.keys(variantIn(next, 'austria')!.changed)).toEqual(['large'])
    expect(variantIn(take({ variant: 'france', row: 'otherwise', column: null, theirs: null }), 'france')!.otherwise).toBeNull()
  })

  test('a name, values with a comma in them, how the variants are chosen, a row and a whole variant that they took out', () => {
    expect(variantIn(take({ variant: 'austria', part: 'title', theirs: 'Wien' }), 'austria')!.title).toBe('Wien')
    expect(variantIn(take({ variant: 'austria', part: 'values', theirs: 'AT\nVienna, Graz' }), 'austria')!.values).toEqual(['AT', 'Vienna, Graz'])
    expect(take({ part: 'by', theirs: 'broken' }).variants).toMatchObject({ by: 'broken', whenNone: 'basis' })
    expect(take({ part: 'when_none', theirs: 'refuse' }).variants).toMatchObject({ by: 'customer.region', whenNone: 'refuse' })
    expect(rowsOf(take({ variant: 'switzerland', row: 'whole-small' }), 'switzerland').map((row) => row.split(':')[0])).toEqual(['small', 'large', 'whole'])
    expect(take({ variant: 'austria' }).variants!.of.map(({ id }) => id)).toEqual(['switzerland', 'france'])
    expect(take({ variant: 'nobody', row: 'small', column: amount, theirs: 'x' })).toBe(draft)
  })
})

describe('what the worker answers', () => {
  const answer = (over: Partial<Parameters<typeof answerTable>[0]> = {}) => answerTable({ rule, draft, cases: null, ...over })
  const at = '2027-02-01T10:00:00.000Z'

  test('each variant is looked at as a whole table, and the basis on its own', () => {
    const { findings, parts } = answer({ each: true })
    expect([findings.mistakes, findings.variants, findings.table !== null]).toEqual([[], [], true])
    expect([...parts!]).toEqual([['austria', { things: 0, isFinished: true }], ['switzerland', { things: 0, isFinished: true }], ['france', { things: 0, isFinished: true }]])
    // Austria pays up to 250.00 and asks above 300.00: between them nobody decides, and only there
    const holed = typed(draft, 'austria', 0, amount, '<= 250.00').draft
    expect([...answer({ draft: holed, each: true }).parts!].map(([id, { things }]) => [id, things])).toEqual([['austria', 1], ['switzerland', 0], ['france', 0]])
    expect(answer({ draft: holed, part: 'austria' }).findings.check!.gaps).toHaveLength(1)
    expect(answer({ draft: holed }).findings.check!.gaps).toEqual([])
    const { variants: _, ...plain } = draft
    expect(answer({ draft: plain, each: true }).parts).toBeNull()
  })

  test('a case is decided by its variant, and beside it stands what the basis says', () => {
    const asked = (region: string | undefined, value: string) => ({ input: { ...(region !== undefined && { customer: { region } }), amount: value, broken: true }, at })
    const { results, basis } = answer({ cases: [asked('AT', '400.00'), asked('IT', '400.00'), asked(undefined, '400.00')] })
    expect(results!.map((one) => [one.variant, one.ok && one.row, one.ok && one.output])).toEqual([['austria', 'large', { result: 'ask', role: 'finance-head' }], [null, 'small', { result: 'pay' }], [null, 'small', { result: 'pay' }]])
    expect(basis!.map((one) => one.ok && one.row)).toEqual(['small', 'small', 'small'])
    const { variants: _, ...plain } = draft
    const alone = answer({ draft: plain, cases: [asked('AT', '400.00')] })
    expect([alone.basis ?? null, alone.results![0]!.variant]).toEqual([null, undefined])
    // with a mistake in one cell of one variant nobody says what the table decides
    expect(answer({ draft: typed(draft, 'austria', 0, amount, 'cheap').draft, cases: [asked('AT', '400.00')] }).results).toBeNull()
  })
})

describe('the file after a change', () => {
  const saved = (next: TableDraft) => withTable(file, readDraft(rule, next).table!)

  test('a change of one variant leaves what others approved, and its own approval is gone', () => {
    const { rule: next, text } = saved(typed(draft, 'austria', 0, amount, '<= 200.00').draft)
    expect([next.state, next.approved]).toEqual(['approved', rule.approved])
    expect(next.table.variants!.of.map(({ id, state }) => [id, state])).toEqual([['austria', 'draft'], ['switzerland', 'draft'], ['france', 'draft']])
    expect(next.table.variants!.of[0]!.approved).toBeUndefined()
    expect(text).toContain('# Agreed with Vienna')
    // the lines of the other variants are the very same
    const from = (content: string) => content.slice(content.indexOf('- id: switzerland'), content.indexOf('state: approved\nsource'))
    expect(from(text)).toBe(from(file.text))
  })

  test('a change of the basis needs whoever approves the basis, and leaves the approval of the variants alone where they stay the same', () => {
    const { rule: next } = saved(typed(draft, null, 2, result, 'ask').draft)
    expect([next.state, next.approved]).toEqual(['draft', undefined])
  })

  test('a new variant, one with other values, and one that is gone are for whoever approves the basis', () => {
    for (const next of [addVariant(draft, italy, { by: '' }).draft, changeVariant(draft, 'austria', { ...variantIn(draft, 'austria')!, values: ['AT', 'IT'] }), removeVariant(draft, 'france'), changeVariant(draft, 'austria', { ...variantIn(draft, 'austria')!, owner: 'role:somebody' })]) {
      expect(saved(next).rule.state).toBe('draft')
    }
    // a table that nobody changed keeps everything
    expect(saved(draft).rule).toEqual(rule)
    expect(saved(draft).text).toBe(file.text)
  })
})
