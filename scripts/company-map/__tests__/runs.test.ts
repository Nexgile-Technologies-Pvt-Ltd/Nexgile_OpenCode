/** The file with every measurement, and the guide that is made of it (PRV-2, #2477). */
import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { readUnanswerable, wordsIn } from '../../../infra/dev/company/questions.ts'
import { answered, type Result } from '../count.ts'
import { GUIDE, guideWith, knewOf, mistakesIn, mistakesOf, proposalsOf, readRuns, tableOf, type Run } from '../runs.ts'

const run = (more: Partial<Run> = {}): Run => ({
  at: '2027-01-02 10:00', commit: 'abc', model: 'scripted', way: 'tables', run: 1, number: 7,
  counts: {
    one: { right: 9, of: 10 }, two: { right: 0, of: 70 }, three: { right: 0, of: 20 }, refusal: { right: 20, of: 20 }, wrongSilent: 1, wrongWarned: 0, open: 90, failed: 0,
    rights: { right: 4, of: 5, tooMuch: 1 }, whys: { meaning: 1, link: 0, plan: 90, question_back: 0, number: 0, rights: 0, away: 0 },
  },
  seconds: { all: 4, half: 0.1, most: 0.2 }, calls: 300, usd: 0, mistakes: { 'open, plan': ['a', 'b'], 'wrong, meaning, old_copy': ['c'] }, ...more,
})

test('every number of the guide comes from a run that is in the file', () => {
  const guide = readFileSync(GUIDE, 'utf8')
  expect(guideWith(guide, readRuns())).toBe(guide)
})
test('no run is left out: each measurement has its first run, and the next ones after it', () => {
  const runs = readRuns()
  expect(runs.length).toBeGreaterThan(0)
  const last = new Map<string, number>()
  for (const { model, run: n, at, ...knew } of runs) {
    const key = `${model} ${knewOf(knew)}`
    expect({ at, key, n }).toEqual({ at, key, n: n === 1 ? 1 : (last.get(key) ?? 0) + 1 })
    last.set(key, n)
  }
})
test('a run in the file is a whole one, and its counts fit together', () => {
  const nobodyKnows = new Set(readUnanswerable().map(({ id }) => id))
  // in another language those that somebody has written in it
  const wholeOf = (language: Run['language']): [number, number] => { const ids = language ? [...wordsIn(language).keys()] : null; const open = ids?.filter((id) => nobodyKnows.has(id)).length ?? 20; return [(ids?.length ?? 120) - open, open] }
  for (const { at, counts, mistakes, only, seconds, model, usd, language } of readRuns()) {
    const whole = wholeOf(language)
    expect({ at, only, of: [answered(counts).of, counts.refusal.of] }).toEqual({ at, only: undefined, of: whole })
    const bad = whole[0] + whole[1] - answered(counts).right - counts.refusal.right
    expect({
      at, verdicts: counts.wrongSilent + counts.wrongWarned + counts.open + counts.failed, whys: Object.values(counts.whys).reduce((sum, n) => sum + n, 0), listed: Object.values(mistakes).flat().filter((id) => !id.includes('(')).length,
    }).toEqual({ at, verdicts: bad, whys: bad, listed: bad })
    // the scripted measurement has to be quick enough for every change
    if (model === 'scripted') expect({ at, isQuick: seconds.all < 300, usd }).toEqual({ at, isQuick: true, usd: 0 })
  }
})
test('the file holds ids, words of ours and numbers, and no text of a question or an answer', () => {
  for (const { mistakes } of readRuns()) for (const [kind, ids] of Object.entries(mistakes)) for (const text of [kind, ...ids]) expect(text).toMatch(/^[a-z0-9_, ()-]{1,90}$/)
})

test('the table has the newest first, and says when nobody asked with fewer rights', () => {
  const lines = tableOf([run(), run({ at: '2027-01-03 10:00', counts: { ...run().counts, rights: { right: 0, of: 0, tooMuch: 0 } } })]).split('\n')
  expect(lines).toHaveLength(4)
  expect(lines[2]).toBe('| 2027-01-03 | `abc` | `scripted` | tables | 1 | 9 of 10 | 0 of 70 | 0 of 20 | 20 of 20 | 1 | 0 | 90 | 0 | not asked | 0.2 s | 0.00 |')
  expect(lines[3]).toContain('| 4 of 5, 1 saw too much |')
  expect(new Set(lines.map((line) => line.split('|').length)).size).toBe(1)
})
test('a run in another language says so in the table, and its mistakes stand by themselves', () => {
  const all = [run({ way: 'map', mistakes: { 'open, plan': ['in-english'] } }), run({ way: 'map', language: 'de', mistakes: { 'open, plan': ['in-german'] } }), run({ way: 'map', language: 'ja', mistakes: {} })]
  expect(tableOf(all).split('\n').slice(2).map((line) => line.split(' | ')[3])).toEqual(['map, asked in Japanese', 'map, asked in German', 'map'])
  const text = mistakesOf(all)
  for (const head of ['### `scripted`, map, 2027-01-02', '### `scripted`, map, asked in German, 2027-01-02', '### `scripted`, map, asked in Japanese, 2027-01-02']) expect(text).toContain(head)
  for (const id of ['`in-english`', '`in-german`']) expect(text).toContain(id)
})
test('mistakes come together by their reason, with the runs in which they came', () => {
  const owner = 'owner@acme.test'
  const mistakes = mistakesIn([
    { id: 'b', person: owner, verdict: 'wrong', why: 'meaning', trap: 'tests', isWarned: true, kind: 'one' }, { id: 'a', person: 'member@acme.test', verdict: 'wrong', why: 'rights', trap: null, isWarned: false, kind: 'one' },
    { id: 'c', person: owner, verdict: 'right', why: null, trap: null, isWarned: false, kind: 'one' },
  ] satisfies Result[], owner)
  expect(mistakes).toEqual({ 'wrong, meaning, tests, with a warning': ['b'], 'wrong, rights': ['a (member)'] })
  const text = mistakesOf([run({ mistakes: { 'open, plan': ['old'] } }), run({ mistakes }), run({ run: 2, mistakes: { 'wrong, meaning, tests, with a warning': ['b'] } }), run({ run: 3, mistakes: {} })])
  expect(text).toContain('| wrong, with a warning | meaning | `tests` | 1 | `b` 2 |')
  expect(text).toContain('| wrong | rights |  | 1 | `a (member)` 1 |')
  expect(text).not.toContain('`old`')
  expect(mistakesOf([run({ mistakes: {} })])).toContain('Nothing was wrong.')
})
test('the share of right proposals is never rounded up', () => {
  const none = { proposed: 0, right: 0, found: 0, of: 0, wrong: [], missing: [] }
  const proposals = { counts: { tables: { proposed: 30, right: 22, found: 22, of: 22, wrong: ['crm: old'], missing: [] }, links: none, things: none, keys: none, links_across: none, pairs: none }, right: 799, proposed: 1000, seconds: 3 }
  const text = proposalsOf([run({ proposals }), run({ model: 'other' })])
  expect(text).toContain('**799 of 1000 proposals are right before a person looks (79 of 100)**')
  expect(text).toContain('| Tables | 22 of 30 | 22 of 22 | `crm: old` |  |')
  expect(text).not.toContain('other')
})
