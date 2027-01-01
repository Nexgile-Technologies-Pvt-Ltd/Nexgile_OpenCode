/** The kinds of values that a note about an agent can have (BLD-3): as people and files write them, and as a field reads what was there before. */
import { describe, expect, test } from 'bun:test'
import { noteFilter, noteFilterOf, StudioFieldInput, StudioNoteFilter, StudioNoteName, type StudioNoteAsk } from '@nexgile/platform-client'
import { dayOf, EMPTY, fit, FREE, numberOf, readAs, type Shape } from '../note-kinds.ts'

const MEMBER = '01934f5e-7a1b-7c3d-8e9f-000000000001'
const isMember = (id: string) => id === MEMBER
const of = (kind: Shape['kind'], more: Partial<Shape> = {}): Shape => ({ kind, choices: kind === 'choice' ? ['FI', 'HR', 'Lager, Süd'] : [], several: false, ...more })
const value = (shape: Shape, ...values: string[]) => {
  const fitted = fit(shape, values, isMember)
  return fitted.ok ? (fitted.kept.personId ?? fitted.kept.vals) : fitted.problem
}

describe('a number', () => {
  test.each([
    ['1250.5', '1250.5'], ['1250,5', '1250.5'], ['1,250.50', '1250.5'], ['1.250,50', '1250.5'], ['1 250,5', '1250.5'], ['1\u00A0250', '1250'], ["1'250.5", '1250.5'], ['1.250.000', '1250000'], ['1,250,000', '1250000'],
    ['0,125', '0.125'], ['007', '7'], ['-5', '-5'], ['−5', '-5'], ['-0', '0'], ['0.10', '0.1'], [' 12 ', '12'],
  ])('%s is %s', (text, number) => expect(numberOf(text)).toBe(number))
  test.each(['', 'abc', '500 EUR', '1e5', '1,25,000', '1..2', '1.2.3', '1,2.3.4', '1-2', '12345678901234567', '٣', '１２'])('%s is none', (text) => expect(numberOf(text)).toBeNull())
  test('1,250 is 1250 for some people and 1.25 for others, so it is refused and nobody has to find out later', () => expect(numberOf('1,250')).toBeNull())
})

describe('a day', () => {
  test.each([['2026-05-12', '2026-05-12'], ['2026-5-2', '2026-05-02'], ['12.5.2026', '2026-05-12'], ['12. 5. 2026', '2026-05-12'], ['2026-05-12 00:00:00', '2026-05-12'], ['2026-05-12T00:00:00Z', '2026-05-12'], ['29.02.2028', '2028-02-29']])('%s is %s', (text, day) => expect(dayOf(text)).toBe(day))
  test.each(['31.02.2026', '29.02.2027', '05/12/2026', '12 May 2026', '1.1.0001', '2026-13-01', '2026', 'soon', ''])('%s is none', (text) => expect(dayOf(text)).toBeNull())
})

describe('what is kept', () => {
  test('nothing for every kind, and a text as it is', () => {
    for (const kind of ['text', 'number', 'day', 'choice', 'person'] as const) expect(fit(of(kind), [], isMember)).toEqual({ ok: true, kept: EMPTY })
    expect(value(FREE, 'é'.repeat(2_000))).toEqual(['é'.repeat(2_000)])
    expect(value(FREE, 'a', 'b')).toBe('one_choice')
  })
  test('a choice as the field writes it, one or several, in the order of the field; one with a comma in it is one', () => {
    expect(value(of('choice'), 'fi')).toEqual(['FI'])
    expect(value(of('choice'), 'lager, süd')).toEqual(['Lager, Süd'])
    expect(value(of('choice'), 'FI, HR')).toBe('no_choice')
    expect(value(of('choice'), 'FI', 'HR')).toBe('one_choice')
    expect(value(of('choice', { several: true }), 'hr; FI')).toEqual(['FI', 'HR'])
    expect(value(of('choice', { several: true }), 'HR', 'Lager, Süd', 'hr')).toEqual(['HR', 'Lager, Süd'])
    expect(value(of('choice', { several: true }), 'FI, XX')).toBe('no_choice')
  })
  test('a person is a member', () => {
    expect(value(of('person'), MEMBER)).toBe(MEMBER)
    expect(value(of('person'), 'Eddie Editor')).toBe('no_member')
    expect(value(of('person'), MEMBER.replace(/1$/, '2'))).toBe('no_member')
  })
})

describe('what was there before a field was fixed, or changed', () => {
  const read = (shape: Shape, vals: string[], personId: string | null = null) => {
    const { kept, problem } = readAs(shape, { vals, personId }, isMember)
    return [kept.personId ?? kept.vals, problem]
  }
  test('it is read as the field wants it when it fits, and stays as it is with the reason when it does not', () => {
    expect(read(of('number'), ['1.250,50'])).toEqual([['1250.5'], null])
    expect(read(of('number'), ['500 EUR'])).toEqual([['500 EUR'], 'no_number'])
    expect(read(of('day'), ['12.5.2026'])).toEqual([['2026-05-12'], null])
    expect(read(of('day'), ['in May'])).toEqual([['in May'], 'no_day'])
    expect(read(of('choice'), ['fi'])).toEqual([['FI'], null])
    // the choice was taken out
    expect(read(of('choice', { choices: ['HR'] }), ['FI'])).toEqual([['FI'], 'no_choice'])
    expect(read(of('choice'), ['FI', 'HR'])).toEqual([['FI', 'HR'], 'one_choice'])
    expect(read(of('person'), ['Eddie'])).toEqual([['Eddie'], 'no_member'])
    expect(read(of('text'), ['500 EUR'])).toEqual([['500 EUR'], null])
  })
  test('a person who left is named, and one under a field that wants something else too', () => {
    expect(read(of('person'), [], MEMBER)).toEqual([MEMBER, null])
    expect(read(of('person'), [], 'gone')).toEqual(['gone', 'no_member'])
    expect(read(of('number'), [], MEMBER)).toEqual([MEMBER, 'no_number'])
    expect(read(of('text'), [], MEMBER)).toEqual([MEMBER, null])
  })
})

describe('a filter in the address', () => {
  const asks: StudioNoteAsk[] = [
    { is: 'empty' }, { is: 'there' }, { is: 'misfit' }, { is: 'words', text: 'data protection' }, { is: 'between', from: '10', to: null }, { is: 'between', from: null, to: '2026-05-12' }, { is: 'between', from: '-5', to: '7.5' },
    { is: 'exactly', text: 'FI' }, { is: 'exactly', text: '*' }, { is: 'exactly', text: '=x' }, { is: 'exactly', text: '~x' }, { is: 'exactly', text: '1..2' }, { is: 'exactly', text: 'a: b' }, { is: 'exactly', text: '!' }, { is: 'exactly', text: '..' },
  ]
  test('goes there and back', () => {
    for (const ask of asks) {
      const filter = noteFilter('Größe in m²', ask)
      expect([filter, StudioNoteFilter.safeParse(filter).success, noteFilterOf(filter)]).toEqual([filter, true, { note: 'Größe in m²', ask }])
    }
  })
  test('needs a name and a colon', () => {
    for (const wrong of ['FI', ':FI', ' :FI', '']) expect(StudioNoteFilter.safeParse(wrong).success).toBe(false)
  })
})

describe('a name and a field', () => {
  test('a name is one line without a colon', () => {
    expect(StudioNoteName.parse('  Größe   der Abteilung ')).toBe('Größe der Abteilung')
    for (const wrong of ['', ' ', 'a:b', 'a\nb', 'x'.repeat(101), 'a\u202Eb']) expect(StudioNoteName.safeParse(wrong).success).toBe(false)
  })
  test('only a choice has choices, each once', () => {
    const field = { name: 'SAP module', kind: 'choice', choices: ['FI', 'HR'] }
    expect(StudioFieldInput.parse(field)).toMatchObject({ several: false, isRequired: false, changedBy: 'edit' })
    for (const wrong of [{ choices: [] }, { choices: ['FI', 'fi'] }, { kind: 'day' }, { kind: 'text', choices: [], several: true }]) expect(StudioFieldInput.safeParse({ ...field, ...wrong }).success).toBe(false)
  })
})
