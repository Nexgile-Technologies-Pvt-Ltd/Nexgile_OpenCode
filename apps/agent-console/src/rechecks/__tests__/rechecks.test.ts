/** Runs that people look at again (docs/agents/rechecks.md): the address that says which ones are meant, the limits of the Runtime, and the words in both languages. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { textsOf } from '../../i18n/all.ts'
import { filterOf } from '../../runs/filter.ts'
import { askedOf, beginPath } from '../address.ts'
import { recheckPath, rechecksPath } from '../paths.ts'
import { doneOf, isOutcome, isState, leftOf, LONGEST_NOTE, MOST_TOGETHER, nameIn, OUTCOMES, progressText, type Recheck, refusedKey, seenOf, STATES } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const askedIn = (path: string) => askedOf(new URL(path, 'http://x').searchParams)
const { paths } = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/runtime-openapi.json'), 'utf8'))
const bodyOf = (path: string) => paths[`/api/v1/areas/{area}/rechecks${path}`].post.requestBody.content['application/json'].schema.properties
const recheck = (over: object = {}) => ({ runs: 1400, hidden: 100, counts: { open: 50, working: 2, fine: 1000, repaired: 200, stays: 48 }, ...over }) as unknown as Recheck

describe('the address of the page that begins one', () => {
  test('says which runs: those of the filter, or ticked ones, each once', () => {
    const filter = filterOf(new URLSearchParams('last=24h&state=failed'))
    expect(askedIn(beginPath('a b', { filter }))).toEqual({ runs: null, filter })
    expect(beginPath('a b', { runs: ['r1', 'r2'] })).toBe('areas/a%20b/runs/recheck?runs=r1%2Cr2')
    expect(askedIn('/x?runs=r1,,%20r2,r1').runs).toEqual(['r1', 'r2'])
    expect(askedIn('/x?runs=,').runs).toBeNull()
  })
  test('has no more ids in it than the Runtime takes', () => {
    const most = bodyOf('').runs.maxItems
    expect(askedIn(`/x?runs=${Array.from({ length: most + 1 }, (_, at) => `r${at}`).join()}`).runs).toHaveLength(most)
  })
  test('of a recheck has more in it only when there is more', () => {
    expect([rechecksPath('a b'), recheckPath('finance', 'one'), recheckPath('finance', 'one', { run: 'r 1', state: 'open' })]).toEqual(['areas/a%20b/runs/rechecks', 'areas/finance/runs/rechecks/one', 'areas/finance/runs/rechecks/one?run=r+1&state=open'])
  })
})

test('the page has the limits and the results of the Runtime', () => {
  const { runs, note, outcome } = bodyOf('/{recheck}/decide')
  expect([MOST_TOGETHER, LONGEST_NOTE]).toEqual([runs.maxItems, note.maxLength])
  // null takes the result back
  expect(outcome.enum).toEqual([...OUTCOMES, null])
  const asked = paths['/api/v1/areas/{area}/rechecks/{recheck}/runs'].get.parameters.find(({ name }: { name: string }) => name === 'state')
  expect([...STATES].sort()).toEqual(asked.schema.enum.toSorted())
  expect([isOutcome('fine'), isOutcome('open'), isOutcome(null), isState('working'), isState('toString')]).toEqual([true, false, false, true, false])
})

describe('the words', () => {
  test('how far it is, without the cases that the person may not see', () => {
    expect([seenOf(recheck()), doneOf(recheck()), leftOf(recheck())]).toEqual([1300, 1248, 52])
    expect([en, de].map((texts) => progressText(texts, recheck()))).toEqual(['1,248 of 1,300 looked at', '1.248 von 1.300 nachgeprüft'])
  })
  test('a result has another word than each other one', () => {
    for (const { t } of [en, de]) expect(new Set(STATES.map((state) => t(`rechecks.state.${state}`))).size).toBe(STATES.length)
  })
  test('why the Runtime did not do it', () => {
    const REASONS = ['nothing', 'too_many', 'over', 'changed_meanwhile', 'left', 'no_filter']
    for (const { t } of [en, de]) expect(new Set(REASONS.map((reason) => t(refusedKey({ reason })!))).size).toBe(REASONS.length)
    for (const reason of [null, 'constructor', 'something_new']) expect(refusedKey({ reason })).toBeNull()
  })
  test('a person whose name nobody knows any more is somebody, and signs that turn a line around do nothing', () => {
    expect(nameIn(en, { name: null })).toBe(en.t('shell.somebody'))
    expect(nameIn(en, { name: 'Ada\u202e' })).not.toContain('\u202e')
  })
})
