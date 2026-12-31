/** The pieces around the table of a variant (STP-2) as HTML, and every sentence that they can say. In the browser: apps/web/e2e/studio/table-variants.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { besideBasis, choiceOf, columnsOf, draftOf, type BothChanged, type TableDraft } from '@nexgile/agent-spec/tables'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { answerTable } from '../../checking'
import { BothChangedList } from '../../Findings'
import { Grid, widthsOf } from '../../Grid'
import { at } from '../../keys'
import { givesIn } from '../../result-words'
import { Decision, valueFor } from '../../TryIt'
import { HeldValues, KeptRows, LeftOut, PartHead, RowInAll } from '../beside'
import { changeVariant, chooseBy, firstCell, heldIn, shownIn, variantIn } from '../edits'
import { PartMistakes } from '../PartMistakes'
import { VariantsCard } from '../VariantsCard'
import { choicesOf, choiceWords, isFound } from '../words'
import { madeUp } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => {
  const plain = text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
  // Every text of the page is a text, and none is the name of one
  expect(plain).not.toMatch(/\{\{|studio\.tables|undefined|\[object/)
  return plain
}
const { rule } = madeUp()
const columns = columnsOf(rule)
const draft = draftOf(rule)
const input = rule.input as never
const region = choiceOf({ input }, 'customer.region')
const [amount, result] = ['amount', 'result'].map((wanted) => columns.findIndex(({ name }) => name === wanted)) as [number, number]
const nothing = () => {}
const hrefOf = (part: string | null, row: string | null = null) => `/tables?variant=${part ?? ''}&row=${row ?? ''}`

describe('the list of the variants', () => {
  const show = (over: Partial<Parameters<typeof VariantsCard>[0]> = {}) => html(<VariantsCard draft={draft} part="austria" newsOf={() => ({ wrong: 0, things: 0, held: 0 })} hrefOf={hrefOf} mayEdit onChoice={nothing} onCompare={nothing} {...over} />)

  test('says of each one how much is different, and which one is shown', () => {
    expect(words(show())).toBe('Variants Basis 3 rows Austria 2 cells differ Switzerland 1 cell differs, 1 row more France 2 cells differ, 1 row left out No variant fits: the basis holds. Change Compare two variants')
    expect(show()).toMatch(/aria-current="true"[^>]*data-variant="austria"/)
    expect(show().match(/aria-current/g)).toHaveLength(1)
    // twelve and fewer are seen at once
    expect(show()).not.toContain('data-find-variant')
  })

  test('names mistakes, what the check found and values to look at, and who may only read is offered no change', () => {
    const page = words(show({ mayEdit: false, newsOf: (part) => ({ wrong: part === 'france' ? 2 : 0, things: part === null ? 1 : 0, held: part === 'austria' ? 1 : 0 }) }))
    expect(page).toContain('The check found one thing')
    expect(page).toContain('1 value to look at')
    expect(page).toContain('2 mistakes')
    expect(page).not.toContain('Change')
    expect(words(show({ draft: chooseBy(draft, { by: 'customer.region', whenNone: 'refuse' }) }))).toContain('No variant fits: the table refuses the case.')
  })

  test('one is found by its name, its values and its id, in any letters', () => {
    const [austria, , france] = draft.variants!.of
    expect([isFound(austria!, ' AUS'), isFound(austria!, 'at'), isFound(austria!, 'monaco'), isFound(france!, 'mc'), isFound(france!, '')]).toEqual([true, true, false, true, true])
    const many: TableDraft = { ...draft, variants: { ...draft.variants!, of: Array.from({ length: 13 }, (_, index) => ({ ...austria!, id: `v${index}`, title: `Country ${index}` })) } }
    expect(show({ draft: many })).toContain('data-find-variant')
  })
})

describe('what the shown part is', () => {
  const show = (part: string | null, over: Partial<Parameters<typeof PartHead>[0]> = {}) => html(<PartHead draft={draft} part={part} schema={region} owner="role:finance-head" things={0} wrong={0} state={null} mayEdit onEdit={nothing} {...over} />)

  test('whether it is right as a whole table, for whom it holds, and who approves it', () => {
    expect(words(show('austria'))).toBe('Austria checked as a whole table Approves: the role head-of-austria Holds for AT. Change this variant')
    // nobody is named, so whoever approves the basis
    expect(words(show('switzerland', { mayEdit: false }))).toBe('Switzerland checked as a whole table Approves: the role finance-head Holds for CH. Goods that are whole go back, too.')
    expect(words(show(null))).toContain('Basis checked as a whole table Approves: the role finance-head What you change here changes every variant')
    expect(words(show('france'))).toContain('Holds for FR and MC.')
    expect(words(show('austria', { things: 2 }))).toContain('The check found 2 things')
    expect(words(show('austria', { things: 2, wrong: 1 }))).toContain('1 mistake')
    // while it is looked at, nothing is said that may be wrong
    expect(words(show('austria', { things: null }))).toStartWith('Austria Approves')
  })

  test('mistakes of the variant itself lead to where they are repaired, and those of others to their part', () => {
    const show = (part: string | null, mayEdit = true) => html(<PartMistakes
      draft={draft} part={part} mayEdit={mayEdit} hrefOf={hrefOf} onChoice={nothing} onEdit={nothing} wrong={{ '': [1], austria: [1, 2], france: [] }}
      mistakes={[{ variant: 'austria', about: 'values', message: 'Two variants have AT.' }, { variant: null, about: 'by', message: 'This field is gone.' }] as never}
    />)
    expect(words(show('austria'))).toBe('Two variants have AT. Change this variant Other parts of this table need a repair Basis 1 mistake')
    expect(words(show(null))).toBe('This field is gone. How the variant is chosen Other parts of this table need a repair Austria 2 mistakes')
    expect(words(show('france', false))).toBe('Other parts of this table need a repair Basis 1 mistake Austria 2 mistakes')
    expect(html(<PartMistakes draft={draft} part={null} mayEdit hrefOf={hrefOf} onChoice={nothing} onEdit={nothing} wrong={{}} mistakes={[]} />)).toBe('')
  })
})

describe('beside the table', () => {
  test('one cell in all variants: who has the row, who leaves it out, and what is different', () => {
    const show = (row: string, column: number, part: string | null = null) => html(<RowInAll draft={draft} view={shownIn(draft, part)} columns={columns} part={part} row={row} column={column} hrefOf={hrefOf} />)
    expect(words(show('small', amount))).toBe('Row 1 in all variants Variant Amount Basis <= 500.00 Austria <= 300.00 Switzerland <= 500.00 France <= 500.00 Show only what is different')
    expect(words(show('whole', result))).toContain('Switzerland refuse France left out')
    expect(words(show('whole-small', result, 'switzerland'))).toContain('Row 3 in all variants Variant Result Basis does not have this row Austria does not have this row Switzerland pay')
    expect(words(show('otherwise', result))).toStartWith('All other cases in all variants')
    expect(show('small', amount).match(/data-row-own/g)).toHaveLength(1)
    // nothing is different, and nothing is offered to be hidden
    expect(words(show('small', result))).not.toContain('Show only')
  })

  test('the basis stands beside an own value, a row that only one variant has is marked, and an open group takes little room', () => {
    const show = (part: string) => {
      const [shown, beside] = [shownIn(draft, part), besideBasis(draft, part)]
      return html(<Grid label="x" describedBy="x" columns={columns} widths={widthsOf(columns, shown, beside)} draft={shown} marks={new Map()} flagged={new Set()} decided={new Set()} mayEdit beside={beside} area={at(2, 0)}
        onArea={nothing} onWrite={nothing} onTyping={nothing} onPaste={nothing} onHead={nothing} onCommand={nothing} initialRect={{ width: 1000, height: 400 }} />)
    }
    expect(words(show('austria'))).toContain('<= 300.00 basis: <= 500.00')
    expect(show('austria').match(/data-basis-cell/g)).toHaveLength(2)
    // the basis has changed one of the two cells since then
    expect(show('austria').match(/data-basis-changed/g)).toHaveLength(1)
    expect(show('switzerland').match(/data-row-own/g)).toHaveLength(1)
    expect(show('france')).toContain('basis: nothing')
    const shown = shownIn(draft, 'austria')
    const [alone, beside] = [widthsOf(columns, shown), widthsOf(columns, shown, besideBasis(draft, 'austria'))]
    expect(beside[amount]!).toBeGreaterThan(alone[amount]!)
    expect(alone[0]!).toBeLessThan(alone[amount]!)
  })

  test('somebody who opens a variant begins at the first cell that is different in it', () => {
    expect([null, 'austria', 'switzerland', 'france'].map((part) => firstCell(columns, draft, part))).toEqual([[0, amount], [0, amount], [2, amount], [3, result]])
  })

  test('own values under a changed basis, rows that are left out, and rows that stay in a variant', () => {
    const held = heldIn(draft, null)
    const show = (mayEdit: boolean) => words(html(<HeldValues held={held} draft={draft} columns={columns} mayEdit={mayEdit} onLook={nothing} onKeep={nothing} onTake={nothing} />))
    expect(show(true)).toBe('The basis changed where a variant has its own value Row 1 (small), Amount: the basis changed from “<= 400.00” to “<= 500.00”. Austria still has its own value, “<= 300.00”. Look Keep “<= 300.00” Take “<= 500.00”')
    expect(show(false)).toEndWith('Look')
    const more = html(<HeldValues held={Array.from({ length: 30 }, (_, row) => ({ ...held[0]!, row: `r${row}` }))} draft={draft} columns={columns} mayEdit onLook={nothing} onKeep={nothing} onTake={nothing} />)
    expect(more.match(/data-held="/g)).toHaveLength(10)
    expect(words(more)).toContain('Show 20 more')
    expect(words(html(<LeftOut draft={draft} part="france" mayEdit onTakeBack={nothing} />))).toBe('One row of the basis is left out here Row 3 (whole) any · any · no · refuse Take it back in')
    expect(html(<LeftOut draft={draft} part="austria" mayEdit onTakeBack={nothing} />)).toBe('')
    const keeps = (kept: { variant: string; row: string }[]) => words(html(<KeptRows kept={kept} draft={draft} onOut={nothing} onSeen={nothing} />))
    expect(keeps([{ variant: 'austria', row: 'small' }])).toBe('The row is out of the basis. Austria had something of its own in it and still has it. Take them out there too Leave them there')
    expect(keeps([{ variant: 'austria', row: 'small' }, { variant: 'austria', row: 'large' }, { variant: 'france', row: 'large' }])).toContain('They stay in Austria and France')
    expect(keeps(Array.from({ length: 8 }, (_, index) => ({ variant: `v${index}`, row: 'small' })))).toContain('8 variants had something of their own')
  })
})

describe('trying a variant', () => {
  const shape = input as Parameters<typeof valueFor>[1]
  test('the case begins with a value of the shown variant, and for the basis with one that no variant has', () => {
    expect(['austria', 'france', null].map((part) => valueFor(draft, shape, part, ''))).toEqual(['AT', 'FR', 'DE'])
    // what leads there already stays, in any letters
    expect([valueFor(draft, shape, 'france', 'mc'), valueFor(draft, shape, null, 'IT'), valueFor(draft, shape, null, 'AT')]).toEqual(['mc', 'IT', 'DE'])
    const open = { type: 'object', properties: { region: { type: 'string' } } } as never
    expect(valueFor(chooseBy(draft, { by: 'region', whenNone: 'basis' }), open, null, '')).toBe('')
    const { variants: _, ...plain } = draft
    expect(valueFor(plain, shape, null, 'x')).toBe('x')
  })

  test('says which variant decides and what the basis says, with the rows as this variant counts them', () => {
    const gives = givesIn(rule.output as never, 'one')
    const ask = (region: string, value: string, broken = true, from = draft) => {
      const { results, basis } = answerTable({ rule, draft: from, cases: [{ input: { customer: { region }, amount: value, broken }, at: '2027-03-01T12:00:00Z' }] })
      return words(html(<Decision result={results![0]} basis={basis?.[0]} gives={gives} draft={from} onShow={nothing} />))
    }
    expect(ask('AT', '420.00')).toBe('Row 2 (large) decides: Result: ask, Role: finance-head Show the row The variant Austria decides this case. In the basis: Row 1 (small) decides: Result: pay')
    expect(ask('CH', '60.00', false)).toContain('Row 4 (whole) decides: Result: refuse Show the row The variant Switzerland decides this case. The basis gives the same result.')
    expect(ask('IT', '420.00')).toContain('No variant fits this case, so the basis decides it.')
    expect(ask('IT', '420.00', true, chooseBy(draft, { by: 'customer.region', whenNone: 'refuse' }))).toStartWith('No variant fits: the table refuses the case.')
  })
})

describe('what two people changed in the variants', () => {
  const show = (one: Partial<BothChanged>, from = draft) => words(html(<BothChangedList both={[{ row: null, column: null, theirs: null, ...one }]} columns={columns} draft={from} onTheirs={nothing} onMine={nothing} onGo={nothing} />))
  test('is said with the variant and with what both wrote', () => {
    expect(show({ variant: 'austria', row: 'small', column: amount, theirs: '<= 250.00' })).toBe('Austria, small, Amount: you wrote “<= 300.00”, and somebody else wrote “<= 250.00”. Take theirs Keep mine')
    expect(show({ variant: 'austria', row: 'small', column: amount, theirs: null })).toContain('somebody else wrote “the same as the basis”')
    expect(show({ variant: 'austria', part: 'title', theirs: 'Wien' })).toStartWith('The name of Austria: you wrote “Austria”, and somebody else wrote “Wien”.')
    expect(show({ variant: 'france', part: 'values', theirs: 'FR\nMC\nCorsica, too' })).toStartWith('The values of France: you wrote “FR, MC”, and somebody else wrote “FR, MC, Corsica, too”.')
    expect(show({ variant: 'austria', part: 'owner', theirs: '' })).toContain('Who approves Austria: you wrote “the role head-of-austria”, and somebody else wrote “–”.')
    expect(show({ part: 'when_none', theirs: 'refuse' })).toStartWith('What holds when no variant fits: you wrote “The basis decides”, and somebody else wrote “The table refuses the case, and a person looks at it”.')
    expect(show({ part: 'by', theirs: 'broken' })).toStartWith('The field that chooses the variant: you wrote “customer.region”')
    expect(show({ variant: 'austria' })).toBe('You changed the variant Austria, and somebody else took it out. Take it out Keep it')
    expect(show({ variant: 'switzerland', row: 'whole-small', theirs: 'any' })).toContain('You took out the row whole-small of Switzerland, and somebody else changed it since then.')
  })
})

test('a yes or no is read as one, and every value of a list is offered', () => {
  expect(['true', 'No', 'maybe'].map((value) => choiceWords(i18n.t, { type: 'boolean' }, value))).toEqual(['Yes', 'No', 'maybe'])
  expect([choicesOf(region), choicesOf({ type: 'boolean' }), choicesOf({ type: 'string' }), choicesOf(null)]).toEqual([['DE', 'AT', 'CH', 'FR', 'MC', 'IT'], ['true', 'false'], [], []])
  expect(variantIn(changeVariant(draft, 'austria', { title: '', values: [], note: '', owner: '' }), 'austria')!.title).toBe('')
  expect(fieldPlaces(input).map(({ id }) => id)).toContain('customer.region')
})
