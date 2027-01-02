/** Two versions of one copy of the company map (CMP-5) that are joined, as those of a branch and its project are. */
import { describe, expect, test } from 'bun:test'
import { joinTexts } from '../index.ts'

const FILE = 'ontology/numbers/turnover.yaml'
const [FIRST, SECOND, THIRD] = ['2027-01-04T09:00:00Z', '2027-01-05T09:00:00.120Z', '2027-02-04T07:00:00Z']
const copy = (at: string, { title = 'Turnover', also = '[sales]' } = {}) => `id: turnover\ntitle: ${title}\nalso: ${also}\ncompany_map: ${at}\nstate: draft\n`

describe('two people who took two later texts of the company map', () => {
  test('the later moment counts, whoever has it, and the words of both are joined', () => {
    const [theirs, mine] = [copy(SECOND, { title: 'Our turnover' }), copy(THIRD, { also: '[sales, income]' })]
    const both = { text: copy(THIRD, { title: 'Our turnover', also: '[sales, income]' }) }
    expect([joinTexts(FILE, copy(FIRST), theirs, mine), joinTexts(FILE, copy(FIRST), mine, theirs)]).toEqual([both, both])
    // the same moment, written in another way
    expect(joinTexts(FILE, copy(FIRST), copy('2027-01-05T09:00:00Z'), copy('"2027-01-05T10:00:00+01:00"'))).toEqual({ text: copy('2027-01-05T09:00:00Z') })
  })

  test('a word that both changed is asked, and nothing else', () => {
    expect(joinTexts(FILE, copy(FIRST), copy(SECOND, { title: 'Sales' }), copy(THIRD, { title: 'Income' }))).toEqual({ places: [{ path: ['title'], what: 'value', base: 'Turnover', theirs: 'Sales', mine: 'Income' }] })
  })

  test('what is no moment is asked, also where one of them made it an entry of the project', () => {
    const own = copy(FIRST).replace(`company_map: ${FIRST}\n`, '')
    for (const other of [copy('yesterday'), copy('7'), own]) expect(joinTexts(FILE, copy(FIRST), other, copy(THIRD))).toMatchObject({ places: [{ path: ['company_map'] }] })
  })

  test('a field of that name in another file is a value like every other one', () => {
    expect(joinTexts('workflows/refund.yaml', copy(FIRST), copy(SECOND), copy(THIRD))).toMatchObject({ places: [{ path: ['company_map'], what: 'value' }] })
  })
})
