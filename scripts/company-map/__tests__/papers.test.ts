/** What the agent took out of papers, held against the list of their meanings (DRF-3, #2448), without a database and without a model. */
import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { readMeanings } from '../../../infra/dev/company/papers.ts'
import { countPapers, guideWithPapers, papersOfLumina, PAPER_RUNS, readPaperRuns, takenOf, withoutSentences } from '../papers.ts'

const LIST = readMeanings()
const nameOf = (paper: string) => paper.split('/').at(-1)!
const taken = LIST.map(({ of, paper, sentence }) => ({ paper, quote: sentence, entry: of }))

test('a meaning is found by its sentence, at the right entry or somewhere else, and an old paper does not count as the new one', () => {
  const papers = papersOfLumina()
  expect(papers.map(({ name }) => name)).toEqual(['sales-handbook.md', 'glossary-of-finance.md', 'sales-handbook-2023.md', 'returns-2022.md'])
  expect(countPapers(taken, papers)).toMatchObject({ found: 30, right: 30, of: 30, sentences: 30, notThere: [], missed: [], elsewhere: [], old: 0 })
  const old = LIST.filter((one) => one.old).map(({ of, old: one }) => ({ paper: nameOf(one!.paper), quote: one!.sentence, entry: of }))
  const some = countPapers([...old, { ...taken[0]!, entry: 'word/buyer' }], papers)
  expect(some).toMatchObject({ found: 1, right: 0, elsewhere: [`${LIST[0]!.id}: word/buyer`], old: old.length, ofOld: old.length })
  expect(some.missed).toHaveLength(29)
  // the whole sentence with the one behind it is the same meaning, and a few words of it are none
  const turnover = LIST.find(({ id }) => id === 'turnover')!
  const quoted = (quote: string) => countPapers([{ paper: turnover.paper, quote, entry: turnover.of }], papers)
  expect(quoted(`${turnover.sentence} Other words: sales, revenue. In German: Umsatz`)).toMatchObject({ found: 1, notThere: [] })
  expect(quoted('without tax')).toMatchObject({ found: 0, notThere: [] })
})

test('a sentence that does not stand in its paper is counted, whatever entry it stands at', () => {
  const made = { paper: 'sales-handbook.md', quote: 'A customer is active for two years.', entry: 'number/active-customers' }
  expect(countPapers([...taken, made, { ...taken[0]!, paper: 'glossary-of-finance.md' }], papersOfLumina()).notThere).toEqual([`sales-handbook.md: ${made.quote}`, `glossary-of-finance.md: ${taken[0]!.quote}`])
})

test('only sentences of papers are taken out of the entries, and a file of a later run is the same paper', () => {
  expect(takenOf([
    { kind: 'word', id: 'a', content: { source: { kind: 'document', ref: 'sales-handbook (3).md', quote: 'One.' } } },
    { kind: 'thing', id: 'b', content: { source: [{ kind: 'sql', ref: 'right-map' }, { kind: 'document', ref: 'x.md' }, { kind: 'document', ref: 'x.md', quote: 'Two.' }] } },
    { kind: 'word', id: 'c', content: {} },
  ])).toEqual([{ paper: 'sales-handbook.md', quote: 'One.', entry: 'word/a' }, { paper: 'x.md', quote: 'Two.', entry: 'thing/b' }])
})

test('the map before a run holds names, and no sentence that the papers could have given', () => {
  const entries = withoutSentences()
  const ids = new Set(entries.map(({ kind, content }) => `${kind}/${(content as { id: string }).id}`))
  for (const { of } of LIST) expect([of, ids.has(of)]).toEqual([of, true])
  const text = JSON.stringify(entries)
  for (const { sentence } of LIST) expect([sentence, text.includes(JSON.stringify(sentence).slice(1, -1))]).toEqual([sentence, false])
  expect(text).not.toContain('"description"')
})

test('every number of the guide comes from a run that is in the file, and every run is good enough', () => {
  const guide = readFileSync(new URL('../../../docs/agents/company-map-measured.md', import.meta.url), 'utf8')
  const runs = readPaperRuns()
  expect(PAPER_RUNS).toEndWith('docs/agents/company-map-papers-measured.json')
  expect(guideWithPapers(guide, runs)).toBe(guide)
  expect(runs.length).toBeGreaterThanOrEqual(3)
  for (const { at, run, found, notThere, approved, usd } of runs) expect({ at, run, isEnough: found >= 24, notThere, approved, isCheap: (usd ?? 0) < 0.1 }).toEqual({ at, run, isEnough: true, notThere: [], approved: 0, isCheap: true })
})
