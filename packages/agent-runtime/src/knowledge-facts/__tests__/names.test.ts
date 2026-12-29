import { describe, expect, test } from 'bun:test'
import { keyOf, looseOf, phrasesIn } from '../names.ts'

describe('Names of things', () => {
  test('are the same with other capital letters, spaces and signs around them', () => {
    for (const one of ['Nordwerk GmbH', ' nordwerk  gmbh ', '"Nordwerk GmbH"', '„NORDWERK GMBH“,', '(Nordwerk GmbH)', 'Nordwerk GmbH.']) expect(keyOf(one)).toBe('nordwerk gmbh')
    expect(keyOf('P-20')).not.toBe(keyOf('P 20'))
    expect(keyOf('Müller')).not.toBe(keyOf('Mueller'))
  })

  test('can mean the same thing when only the form of the company, a sign or a letter is written in another way', () => {
    const alike = [
      ['Nordwerk', 'Nordwerk GmbH', 'NORDWERK G.m.b.H.', 'Nordwerk GmbH & Co. KG', 'Nordwerk, Inc.'],
      ['P-20', 'P 20', 'p20'], ['Müller', 'Mueller', 'MÜLLER'], ['Straße 7', 'Strasse 7'], ['Café Zentral', 'Cafe-Zentral'],
    ]
    for (const names of alike) expect([names[0], new Set(names.map(looseOf)).size]).toEqual([names[0], 1])
    // two numbers beside each other stay two
    const apart = [['4-11', '411'], ['Halle 1 2', 'Halle 12'], ['Nordwerk', 'Nordwerke'], ['Alder AG', 'Alder Nord AG'], ['AG', 'KG'], ['+', '-']]
    for (const [one, other] of apart) expect([one, looseOf(one!) === looseOf(other!)]).toEqual([one, false])
  })

  test('that are nothing but the form of a company keep it, so that not all of them are one', () => {
    for (const one of ['GmbH', 'AG', 'Co.', 'Company']) expect(looseOf(one)).not.toBe('')
  })

  test('in a question are looked for the longest first, also with the ending of a language', () => {
    const phrases = phrasesIn('Which orders wait because of Esche & Söhne?')
    expect(phrases[0]).toMatchObject({ from: 0, to: 8 })
    expect(phrases.map(({ key }) => key)).toContain('esche & söhne')
    expect(phrasesIn("What does Nordwerk's owner say?").map(({ key }) => key)).toContain('nordwerk')
    expect(phrasesIn('Die Teile des Nordwerks').map(({ key }) => key)).toContain('nordwerk')
    expect(phrasesIn('?? !! ...')).toEqual([])
  })

  test('cost no more than so many tries, however long the question is', () => {
    const begun = performance.now()
    expect(phrasesIn('gmbh '.repeat(2_000)).length).toBeLessThanOrEqual(3_000)
    expect(looseOf(`${'a, & '.repeat(60)}gmbh`).length).toBeGreaterThan(0)
    expect(performance.now() - begun).toBeLessThan(500)
  })
})
