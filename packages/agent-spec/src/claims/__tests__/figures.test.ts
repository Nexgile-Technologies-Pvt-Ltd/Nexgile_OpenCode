import { describe, expect, test } from 'bun:test'
import { figuresNotIn } from '../index.ts'

const READ = [
  'You answer with figures, and you never guess one. Show the ten customers with the most turnover.',
  'What did we turn over last week?',
  'Last week (24–30 May 2027) we turned over €14,395.73, 12.5 % more than the week before, with 38 orders.',
  'And yesterday?',
]

describe('figures that stand in nothing that was read', () => {
  test.each([
    ['Yesterday (31 May 2027) we turned over €2,730.83.', ['€2,730.83']],
    ['Yesterday, Monday 31 May 2027, we turned over 2,660.86 EUR, about 18 % of last week.', ['2,660.86 EUR', '18 %']],
    ['Gestern waren es 2.318,40 € aus 7 Bestellungen.', ['2.318,40 €', '7']],
    ['Il y a eu 5 commandes hier.', ['5']],
    ['Umsatz gestern: 12,4 Mio. €', ['12,4']],
  ])('%s', (text, made) => expect(figuresNotIn(text, READ)).toEqual(made))

  test.each([
    'Last week it was 14.395,73 €, that is 12.5% more.',
    'Letzte Woche waren es 38 Bestellungen für EUR 14395.73.',
    'Do you mean:\n1. net turnover\n2) gross turnover?',
    'I cannot answer this from these tables. They hold the orders since 2025 and the last 24 months of complaints.',
    'Shall I show the top 10, the first 20 or all? Or the largest 5?',
    'Ich kann die letzten 12 zeigen, oder die 30 Tage bis zum 31. Mai 2027.',
    'That was before order O-000017.',
    'Two of them came back.',
    '',
  ])('nothing is wrong with: %s', (text) => expect(figuresNotIn(text, READ)).toEqual([]))

  test('without anything that was read each figure is made up, and each is named once', () => expect(figuresNotIn('It is 5 EUR. Yes, 5 EUR.', [])).toEqual(['5 EUR']))
})
