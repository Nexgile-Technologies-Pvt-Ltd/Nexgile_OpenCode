/** The title of the question about an answer without enough sources: what is written is read again, and nothing else is taken for it. */
import { expect, test } from 'bun:test'
import { readTitleOfAsked, titleOfAsked } from '../asked.ts'

test('what stands in the title is found again', () => {
  expect(titleOfAsked({ agent: 'Writes letters', without: 2, claims: 5 })).toBe('May the answer of "Writes letters" go on? 2 of its 5 sentences have no source.')
  for (const one of [
    { agent: 'Writes letters', without: 2, claims: 5 }, { agent: 'Writer', without: 1, claims: 2 }, { agent: 'Writer', without: 1, claims: 1 }, { agent: 'Writer', without: 99, claims: 150 },
    { agent: 'The "quick" one', without: 1, claims: 2 }, { agent: 'Two\nlines', without: 3, claims: 4 }, { agent: '', without: 3, claims: 4 },
    { agent: 'X" go on? 1 of its 2 sentences has no source.', without: 3, claims: 4 },
  ]) expect(readTitleOfAsked(titleOfAsked(one))).toEqual(one)
})

test('another question is none', () => {
  for (const title of ['', 'May the answer go on?', 'Is May the answer of "a" go on? 1 of its 2 sentences has no source.', 'May the answer of "a" go on? 1 of its 2 sentences has no source. Say no', 'May the answer of "a" go on? some of its 2 sentences have no source.', 'May the agent "a" give its model 2 names?']) {
    expect(readTitleOfAsked(title)).toBeNull()
  }
})
