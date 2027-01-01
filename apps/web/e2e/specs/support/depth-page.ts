/**
 * The page of numbers for a test of the browser (MSR-4): made-up nights, written as `bun run specs:depth report` writes them.
 * Called with the folder that the pages go into.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { madeUpNight, manyNights } from '../../../../../scripts/__tests__/fixtures/nights.ts'
import { judgeRelease } from '../../../../../scripts/specs-depth/gate.ts'
import { pack, unpack } from '../../../../../scripts/specs-depth/nights/pack.ts'
import type { Night } from '../../../../../scripts/specs-depth/nights/shape.ts'
import { nightsPage } from '../../../../../scripts/specs-depth/page.ts'
import { NUMBER_IDS, TARGETS, type NumberId } from '../../../../../scripts/specs-depth/targets.ts'

/** How far a number is from one night to the next in the made-up nights: 30 runs, two of them in one night, and one night without a run. */
function nights(): Night[] {
  const easier = TARGETS.map((t) => (t.number === 'criteriaPerRequirement' ? { ...t, value: 6, words: '6 or more' } : t))
  const all = manyNights(30, (i) => ({
    // the target was another one until 10 January, and one number is new since then
    ...(i < 10 ? { targets: easier, unknown: ['wrongStatements'] as const } : {}),
    ...(i === 29
      ? {
          amounts: { mistakesFound: [[15, 20], [14, 20]] as const },
          commit: 'dc802b56930000',
          since: { run: 'before', commit: 'abc1234def', count: 2, commits: [{ sha: '1234567', title: 'A button is green again', agent: false }, { sha: 'dc802b5', title: 'Shorter instructions <b>for</b> the agent', agent: true }] },
        }
      : {}),
  })).filter((_, i) => i !== 26)
  // of one mistake nobody knows whether it was noticed: the judge had no money left
  const last = all.at(-1)!
  const lost = { counts: false, words: 'Who may read an invoice', run: 'invoice', id: '150', why: 'not judged: the budget of $3 for judging is used up' }
  last.evidence = pack(Object.fromEntries(NUMBER_IDS.map((id: NumberId) => [id, [...unpack(last.evidence!, id), ...(id === 'mistakesFound' ? [lost] : [])]])))
  return [...all.slice(0, 5), madeUpNight({ at: '2027-01-05T20:00:00.000Z', by: 'hand' }), ...all.slice(5)]
}

if (import.meta.main) {
  const dir = process.argv[2]!
  mkdirSync(dir, { recursive: true })
  const all = nights()
  const now = Date.parse('2027-01-30T08:00:00Z')
  const page = (last: Night, before: Night | null, of: Night[], broken: Array<{ file: string; why: string }> = []) => nightsPage({ nights: of, broken }, judgeRelease({ last, before, isMeasured: true, now }))
  const failed = madeUpNight({ at: '2027-01-30T02:14:00.000Z', amounts: { mistakesFound: null, casesAnswered: null }, parts: all.at(-1)!.parts.map((p) => (p.part === 'existing' ? { ...p, state: 'failed', at: 'write', why: 'The provider reported a billing problem on the account.', code: 'billing_error' } : p)) })
  writeFileSync(join(dir, 'thirty.html'), await page(all.at(-1)!, all.at(-9)!, all, [{ file: '20270127-021400-0000.json.gz', why: 'it is no whole file' }]))
  writeFileSync(join(dir, 'first.html'), await page(all[0]!, null, [all[0]!]))
  writeFileSync(join(dir, 'failed.html'), await page(failed, null, [failed]))
  writeFileSync(join(dir, 'none.html'), await nightsPage({ nights: [], broken: [] }, judgeRelease({ last: null, before: null, isMeasured: false, now })))
  console.log(JSON.stringify({ runs: all.length }))
}
