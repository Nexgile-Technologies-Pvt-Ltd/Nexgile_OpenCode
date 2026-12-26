/** SCP-10: names of variants, the variant in an address, and the form of the project's list. */
import { describe, expect, test } from 'bun:test'
import { en } from '../../__tests__/fixtures'
import { areRecoded, chosenWith, codesGone, formDiffers, formOf, listOfForm, markWords, mergedForm, namesOf, newDimension, newRow, oneName, rowsIn, searchWithVariant, variantOfSearch, variantsProblem, writtenMarkWords, type DimensionForm } from '../model'
import { COUNTRIES, EDITIONS } from './fixtures'

const listed = (form: readonly DimensionForm[]) => form.map((d) => [d.name, ...d.variants.map((v) => `${v.code}=${v.name}`)])
const t = (key: string, values?: Record<string, unknown>) => en(key, values as Record<string, string>)

describe('for whom something is, in words', () => {
  test('names in the order of the project; a code it has no more stays readable', () => {
    expect(namesOf(['at', 'DE', 'IT'], COUNTRIES)).toEqual(['Germany', 'Austria', 'IT'])
    expect(oneName(['PRO', 'DE'], EDITIONS)).toBe('Germany · Professional')
    expect(oneName([], EDITIONS)).toBe('')
  })
  test('a mark, and the same as the history of a test case keeps it', () => {
    expect(markWords(null, COUNTRIES, t)).toBe('For all variants')
    expect(markWords({ kind: 'only', codes: ['AT', 'DE'] }, COUNTRIES, t)).toBe('Only Germany and Austria')
    expect(markWords({ kind: 'not', codes: ['CH'] }, COUNTRIES, t)).toBe('All but Switzerland')
    expect(['', 'DE, AT', 'not CH'].map((written) => writtenMarkWords(written, COUNTRIES, t))).toEqual(['For all variants', 'Only Germany and Austria', 'All but Switzerland'])
  })
})

describe('the variant in an address', () => {
  test('is read as the project writes it, and only when the project has it', () => {
    expect(variantOfSearch('?thread=1&variant=pro,de', EDITIONS)).toEqual(['DE', 'PRO'])
    for (const search of ['', '?variant=', '?variant=IT', '?variant=DE,AT', '?variant=PRO,XX']) expect(variantOfSearch(search, EDITIONS)).toEqual([])
    // a project without variants
    expect(variantOfSearch('?variant=DE', [])).toEqual([])
  })
  test('goes in beside what else stands there, and out again', () => {
    expect(searchWithVariant('?thread=1', ['DE', 'PRO'])).toBe('?thread=1&variant=DE,PRO')
    expect(searchWithVariant('?variant=DE&thread=1', ['AT'])).toBe('?thread=1&variant=AT')
    expect(searchWithVariant('?variant=DE', [])).toBe('')
    expect(variantOfSearch(searchWithVariant('', ['日本']), [{ name: 'Land', variants: [{ code: '日本', name: 'Japan' }] }])).toEqual(['日本'])
  })
  test('another choice in one dimension keeps the other', () => {
    expect(chosenWith(['DE', 'PRO'], 0, 'AT', EDITIONS)).toEqual(['AT', 'PRO'])
    expect(chosenWith(['PRO'], 0, 'AT', EDITIONS)).toEqual(['AT', 'PRO'])
    expect(chosenWith(['DE', 'PRO'], 0, null, EDITIONS)).toEqual(['PRO'])
  })
})

describe('the form of the list', () => {
  test('says the list it was made from; an empty row at the end is none', () => {
    const form = formOf(EDITIONS)
    form[0]!.variants.push(newRow())
    expect(listOfForm(form)).toEqual({ dimensions: EDITIONS.map((d) => ({ ...d, variants: [...d.variants] })), faults: [] })
    expect(formDiffers(form, EDITIONS)).toBe(false)
    expect(rowsIn(form)).toBe(6)
    form[0]!.variants[0]!.name = 'Germany (all)'
    expect(formDiffers(form, EDITIONS)).toBe(true)
  })
  test('says at the first row over the limit that a project can have 50', () => {
    const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => newRow(`C${from + i}`, `Customer ${from + i}`))
    expect(listOfForm([{ key: 1, name: 'Customer', variants: rows(30) }, { key: 2, name: 'Edition', variants: rows(20, 30) }]).faults).toEqual([])
    const form: DimensionForm[] = [{ key: 1, name: 'Customer', variants: rows(30) }, { key: 2, name: 'Edition', variants: rows(30, 30) }]
    expect(listOfForm(form).faults).toEqual([{ field: `c${form[1]!.variants[20]!.key}`, key: 'specs.variants.list.full', values: { max: 50 } }])
  })
  test('names what is wrong at its field', () => {
    const form: DimensionForm[] = [
      { key: 9001, name: ' ', variants: [{ key: 9002, code: 'DE', name: 'Germany' }, { key: 9003, code: '', name: 'Austria' }, { key: 9004, code: 'de', name: 'Again' }, { key: 9005, code: 'A;B', name: 'x' }, { key: 9006, code: 'not', name: 'y' }, { key: 9013, code: 'ALL', name: 'Everybody' }, { key: 9016, code: 'D-2', name: ' germany ' }] },
      { key: 9007, name: 'Edition', variants: [{ key: 9008, code: '', name: '' }] },
      { key: 9009, name: 'edition', variants: [{ key: 9010, code: 'PRO', name: '' }, { key: 9014, code: 'P2', name: '' }, { key: 9015, code: 'P3', name: 'Germany' }] },
      { key: 9011, name: 'x'.repeat(200), variants: [{ key: 9012, code: 'C'.repeat(200), name: 'n'.repeat(400) }] },
    ]
    expect(listOfForm(form).faults.map((f) => [f.field, f.key.split('.').at(-1)])).toEqual([
      ['d9001', 'required'],
      ['c9003', 'required'],
      ['c9004', 'repeatedCode'],
      ['c9005', 'code'],
      ['c9006', 'codeWord'],
      ['c9013', 'codeWord'],
      ['n9016', 'repeatedName'],
      ['c9008', 'noVariant'],
      ['d9009', 'repeated'],
      ['n9010', 'required'],
      ['n9014', 'required'],
      ['d9011', 'tooLong'],
      ['c9012', 'tooLong'],
      ['n9012', 'tooLong'],
    ])
    expect(newDimension().variants).toHaveLength(1)
  })
  test('codes that go are named; one written in another case has not gone', () => {
    const after = [{ name: 'Country', variants: [{ code: 'de', name: 'Germany' }, { code: 'FR', name: 'France' }] }]
    expect(codesGone(EDITIONS, after)).toEqual(['AT', 'CH', 'STD', 'PRO'])
  })
  test('somebody else was first: their change comes in, and what was typed here stays', () => {
    const form = formOf(COUNTRIES)
    // typed here: a new country, and another name for France
    form[0]!.variants.push(newRow('IT', 'Italy'))
    form[0]!.variants[2]!.name = 'France métropolitaine'
    // saved by somebody else: Spain added, Austria and France taken away, and a second list
    const now = [{ name: 'Country', variants: [COUNTRIES[0]!.variants[0]!, COUNTRIES[0]!.variants[3]!, { code: 'ES', name: 'Spain' }] }, EDITIONS[1]!]
    expect(listed(mergedForm(form, COUNTRIES, now))).toEqual([
      ['Country', 'DE=Germany', 'FR=France métropolitaine', 'CH=Switzerland', 'IT=Italy', 'ES=Spain'],
      ['Edition', 'STD=Standard', 'PRO=Professional'],
    ])
    // the same country typed on both sides is there once
    form[0]!.variants.push(newRow('es', 'España'))
    expect(listed(mergedForm(form, COUNTRIES, now))[0]).toEqual(['Country', 'DE=Germany', 'FR=France métropolitaine', 'CH=Switzerland', 'IT=Italy', 'es=España'])
    // all of it taken away meanwhile
    expect(mergedForm(formOf(COUNTRIES), COUNTRIES, [])).toEqual([])
  })
  test('a variant with another code is not removed', () => {
    const recoded = [{ name: 'Country', variants: COUNTRIES[0]!.variants.map((v) => (v.code === 'AT' ? { ...v, code: 'AUT' } : v)) }]
    expect(areRecoded(codesGone(COUNTRIES, recoded), COUNTRIES, recoded)).toBe(true)
    const without = [{ name: 'Country', variants: recoded[0]!.variants.filter((v) => v.code !== 'FR') }]
    expect(areRecoded(codesGone(COUNTRIES, without), COUNTRIES, without)).toBe(false)
    expect(areRecoded([], COUNTRIES, COUNTRIES)).toBe(false)
  })
  test('another name that somebody else gave comes in too; one that was typed here stays', () => {
    const now = [{ name: 'Market', variants: COUNTRIES[0]!.variants.map((v) => (v.code === 'AT' || v.code === 'FR' ? { ...v, name: `${v.name} (new)` } : v)) }]
    const form = formOf(COUNTRIES)
    form[0]!.variants.find((v) => v.code === 'FR')!.name = 'France métropolitaine'
    expect(listed(mergedForm(form, COUNTRIES, now))).toEqual([['Market', 'DE=Germany', 'AT=Austria (new)', 'FR=France métropolitaine', 'CH=Switzerland']])
    // a list that got its name here takes what they added to it
    form[0]!.name = 'Land'
    expect(listed(mergedForm(form, COUNTRIES, [{ ...now[0]!, variants: [...now[0]!.variants, { code: 'ES', name: 'Spain' }] }])).map((l) => [l[0], l.at(-1)])).toEqual([['Land', 'ES=Spain']])
  })
  test('a refusal says whether somebody else was first', () => {
    expect(variantsProblem(Object.assign(new Error('x'), { status: 409, code: 'version_conflict' }))).toEqual({ key: 'specs.variants.errors.stale', stale: true })
    expect(variantsProblem(Object.assign(new Error('x'), { status: 403, code: 'forbidden' })).stale).toBeUndefined()
  })
})
