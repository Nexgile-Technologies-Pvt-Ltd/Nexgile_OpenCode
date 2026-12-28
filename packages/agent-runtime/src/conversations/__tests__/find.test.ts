/** Words that a person looks for in their conversations: how they are compared, and what is shown of the place. */
import { describe, expect, test } from 'bun:test'
import { foundIn, wordsOfSearch } from '../find.ts'

const find = (search: string, title: string | null, ...texts: string[]) => foundIn(wordsOfSearch(search), title, texts)

describe('the words of a search', () => {
  test('small and capital letters, accents and the order do not count, and each word is there once', () => {
    expect(wordsOfSearch('  Müller  INVOICE müller\tMULLER ')).toEqual(['muller', 'invoice'])
    for (const search of ['muller', 'MÜLLER', 'Mu\u0308ller', 'paid müll']) expect(find(search, null, 'Frau Müller has paid.')).toBe('Frau Müller has paid.')
    // letters that have no other one inside stay what they are
    expect(find('straße', 'Neue Straße 7')).toBeNull()
    expect(find('strasse', 'Neue Straße 7')).toBeUndefined()
    expect(find('发票', '第一张发票')).toBeNull()
  })

  test('all have to be there, some in the title and some in what was said', () => {
    expect(find('chairs came', 'Chairs that never came', 'x')).toBeNull()
    expect(find('chairs lost', 'Chairs that never came', 'The delivery is lost.')).toBe('The delivery is lost.')
    expect(find('chairs table', 'Chairs that never came', 'The delivery is lost.')).toBeUndefined()
    expect(find('lost paid', null, 'The delivery is lost.', 'The invoice was paid.')).toBe('The delivery is lost.')
    expect(find('a', null)).toBeUndefined()
  })
})

describe('what is shown of the place', () => {
  test('some words before and behind it in one line, without the signs of sources', () => {
    const long = `${'before '.repeat(30)}the marzipan of INV-7\n\n| a | table |${' behind'.repeat(40)}`
    const shown = find('marzipan', null, long)!
    expect(shown).toStartWith('…before ')
    expect(shown).toContain('the marzipan of INV-7 | a | table | behind')
    expect(shown).toEndWith('behind…')
    expect(shown.length).toBeLessThanOrEqual(122)
    expect(find('paid', null, 'It was paid [source 1].')).toBe('It was paid.')
  })

  test('one word of 5,000 letters, emoji at the edges and a place at the very end leave no broken sign', () => {
    const wall = `${'x'.repeat(2_000)}needle${'y'.repeat(3_000)}`
    expect(find('needle', null, wall)).toContain('needle')
    expect(find('needle', null, wall)!.length).toBeLessThanOrEqual(130)
    const foxes = '🦊'.repeat(200)
    for (const text of [`${foxes}needle${foxes}`, `${foxes} needle`, `needle ${foxes}`]) {
      const shown = find('needle', null, text)!
      expect(shown).toContain('needle')
      expect(shown.isWellFormed()).toBe(true)
    }
  })
})
