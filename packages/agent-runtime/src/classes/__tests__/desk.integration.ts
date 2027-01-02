/** Which class counts for a text that is about to leave (GRD-3). Whoever does not say whose text it is, is asked as if it had the highest class that a rule names: a new way out that forgets to say it gives nothing away. */
import type { ClassRules } from '@nexgile/agent-spec/classes'
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { keysInUse, renewOnce } from '../../keys/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { classOfRun, putClassPrints, type Store } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ClassDesk, forModelOf, OF_NO_CASE, whoseTexts, withTextsOf } from '../index.ts'

const KEYS: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const PROTECTED: ClassRules = { scheme: 'pspf', rules: [{ from: 'protected', roles: ['case-officer'], models: { connections: ['own-au'] }, systems: ['archive'] }] }
const clock = { now: () => new Date('2026-12-02T10:00:00Z') } as never

let t: TestStore
let store: Store
let releaseId: string
let rules: ClassRules[] = []
let desk: ClassDesk
beforeAll(async () => {
  t = await createTestStore()
  store = t.store
  releaseId = await addTestRelease(store, 'finance')
  desk = new ClassDesk({ store, clock, keys: KEYS, rulesOf: (area) => (area === 'finance' ? rules : []) })
})
afterAll(() => t.drop())
beforeEach(() => void (rules = [PROTECTED]))

/** Without the parts that other tests have left. */
const forgetParts = async () => {
  const owner = new SQL(t.ownerUrl, { max: 1 })
  await owner`delete from class_prints`
  await owner.close()
}
const newRun = async (to?: 'official' | 'protected' | 'secret'): Promise<{ runId: string; caseId: string }> => {
  const runId = await addTestRun(store, 'finance', { releaseId })
  const { caseId } = (await store.inArea('finance', (tx) => classOfRun(tx, runId)))!
  if (to) await desk.raise('finance', caseId, { class: to, source: 'text', mark: 'the letter' })
  return { runId, caseId }
}

describe('the class of a text', () => {
  test('is the one of its case, and an unknown run has the highest that a rule names', async () => {
    const [plain, official, closed] = [await newRun(), await newRun('official'), await newRun('secret')]
    const of = (runId: string) => desk.classOf('finance', { runId })
    expect([await of(plain.runId), await of(official.runId), await of(closed.runId), await of('a run of nobody')]).toEqual([null, 'official', 'secret', 'protected'])
    rules = [{ ...PROTECTED, unmarked: 'official-sensitive' }]
    expect([await of(plain.runId), await of(official.runId)]).toEqual(['official-sensitive', 'official'])
  })

  test('nobody has said whose it is: the highest, and a word at the beginning of the work holds for everything below it', async () => {
    const { runId } = await newRun('official')
    expect(await desk.classOf('finance', {})).toBe('protected')
    expect(await withTextsOf({ runId }, () => desk.classOf('finance', {}))).toBe('official')
    expect(await withTextsOf(OF_NO_CASE, () => desk.classOf('finance', {}))).toBeNull()
    // who says it for one text is not asked for the others
    expect(await withTextsOf(OF_NO_CASE, () => desk.classOf('finance', { runId }))).toBe('official')
    expect(await withTextsOf({ runId }, () => desk.classOf('finance', OF_NO_CASE))).toBeNull()
    // the role of the model that reads the answer changes nothing about whose text it is
    expect(await withTextsOf({ runId }, () => forModelOf('sorting', async () => [whoseTexts().reader, await desk.classOf('finance', {})]))).toEqual(['sorting', 'official'])
  })

  test('of several cases is the highest one, and what the text itself has is never forgotten', async () => {
    const [plain, official, closed] = [await newRun(), await newRun('official'), await newRun('protected')]
    const of = (...cases: Array<{ caseId: string }>) => desk.classOf('finance', { textsOf: cases.map(({ caseId }) => caseId) })
    expect([await of(), await of(plain), await of(plain, official), await of(official, closed, plain)]).toEqual([null, null, 'official', 'protected'])
    expect(await desk.classOf('finance', { runId: official.runId, ofClass: 'secret' })).toBe('secret')
    expect(await desk.classOf('finance', { runId: closed.runId, ofClass: 'official' })).toBe('protected')
    expect(await withTextsOf({ textsOf: [], ofClass: 'secret' }, () => desk.classOf('finance', {}))).toBe('secret')
  })

  test('is asked nowhere without rules', async () => {
    const { runId } = await newRun('protected')
    rules = []
    expect([await desk.classOf('finance', { runId }), await desk.classOf('finance', {}), await desk.whyNoSystem('finance', {}, 'mail'), await desk.whyNoModel('finance', {}, { name: 'far' })]).toEqual([null, null, null, null])
    expect(await desk.classOf('sales', {})).toBeNull()
  })
})

test('who may have it: the model and the system that the rule names, and the others hear why not', async () => {
  const [plain, closed] = [await newRun(), await newRun('protected')]
  const why = async (of: { runId?: string }) => [
    await desk.whyNoModel('finance', of, { name: 'own-au' }), await desk.whyNoModel('finance', of, { name: 'far' }), await desk.whyNoSystem('finance', of, 'archive'), await desk.whyNoSystem('finance', of, 'mail'),
  ].map((one) => one !== null)
  expect(await why({ runId: plain.runId })).toEqual([false, false, false, false])
  expect(await why({ runId: closed.runId })).toEqual([false, true, false, true])
  // a way out that has forgotten to say whose text it is
  expect(await why({})).toEqual([false, true, false, true])
  expect(await desk.whyNoSystem('finance', closed, 'mail')).toContain('PROTECTED')
  expect(await store.inArea('finance', (tx) => desk.whyNotIn(tx, closed.caseId, 'mail'))).toContain('PROTECTED')
  expect(await store.inArea('finance', (tx) => desk.whyNotIn(tx, plain.caseId, 'mail'))).toBeNull()
  expect([await desk.staysInCase('finance', plain), await desk.staysInCase('finance', closed), await desk.staysInCase('finance', {})]).toEqual([false, true, true])
  expect([...(await store.inArea('finance', (tx) => desk.closedRuns(tx, [plain.runId, closed.runId, null])))]).toEqual([closed.runId])
})

describe('the class of a file', () => {
  const digest = () => crypto.randomUUID().replaceAll('-', '').padEnd(64, '0')
  const of = async (texts: readonly string[] | null, stated: 'official' | 'secret' | null = null, bytes = digest()) => {
    const said = await desk.classOfFile('finance', bytes, texts, stated)
    return said && [said.class, said.from]
  }

  test('is what stands in it, what a person has said when that is higher, and none without both', async () => {
    expect(await of(['PROTECTED\n\nAbout the harbour'])).toEqual(['protected', 'text'])
    expect(await of(['PROTECTED\n\nAbout the harbour'], 'official')).toEqual(['protected', 'text'])
    expect(await of(['PROTECTED\n\nAbout the harbour'], 'secret')).toEqual(['secret', 'person'])
    expect(await of(['About the harbour'], 'official')).toEqual(['official', 'person'])
    expect(await of(['About the harbour'])).toBeNull()
    expect(await of([])).toBeNull()
  })

  test('that nobody can read is the highest that a rule names, until a person says another one', async () => {
    expect(await of(null)).toEqual(['protected', 'not_read'])
    expect(await of(null, 'official')).toEqual(['official', 'person'])
    rules = [{ scheme: 'pspf', rules: [{ from: 'official-sensitive', systems: [] }, { from: 'secret', systems: [] }] }]
    expect(await of(null)).toEqual(['secret', 'not_read'])
  })

  test('is the one of the file that it is a copy of, and of the text that a part of it comes from', async () => {
    const letter = 'The convoy with the parts for the harbour leaves on the fourth of May at six, and nobody but the harbour master knows the way that it takes.'
    const bytes = digest()
    const first = (await desk.classOfFile('finance', bytes, [`PROTECTED\n\n${letter}`]))!
    await store.inArea('finance', (tx) => putClassPrints(tx, 'the first file', first, first.prints))
    expect(await of(null, null, bytes)).toEqual(['protected', 'copy'])
    expect(await of([`A mail to a friend.\n\n${letter}`])).toEqual(['protected', 'copy'])
    expect(await of([`A mail to a friend.\n\n${letter}`], 'official')).toEqual(['protected', 'copy'])
    expect(await of(['A mail to a friend about the convoy and the harbour.'])).toBeNull()
  })

  test('has parts that are known again with the key of their time, which is needed as long as the text is there', async () => {
    const next = new Uint8Array(32).fill(8)
    const [BOTH, NEW]: RuntimeKeys[] = [{ current: 'next', keys: new Map([['next', next], ...KEYS.keys]) }, { current: 'next', keys: new Map([['next', next]]) }]
    const deskWith = (keys: RuntimeKeys) => new ClassDesk({ store, clock, keys, rulesOf: () => rules })
    const PLANS = {
      before: 'The bridge over the river is closed on every second Sunday in June, because the new pillars are poured and nobody may stand near them.',
      between: 'The radar on the hill is switched off from the first to the third of August, while the engineers of the maker change its bearing and its cable.',
    }
    const keep = async (id: 'before' | 'between', keys: RuntimeKeys) => {
      const said = (await deskWith(keys).classOfFile('finance', digest(), [`PROTECTED\n\n${PLANS[id]}`]))!
      await store.inArea('finance', (tx) => putClassPrints(tx, id, said, said.prints))
    }
    const classWith = async (keys: RuntimeKeys, id: 'before' | 'between') => (await deskWith(keys).classOfFile('finance', digest(), [`A mail to a friend.\n\n${PLANS[id]}`]))?.class ?? null
    const textsOf = async (name: string) => (await keysInUse({ store, keys: BOTH! })).find((one) => one.name === name)?.needs.class_print ?? 0
    const renew = () => renewOnce({ store, keys: BOTH!, renewSession: () => null }, { notOpened: () => {} })
    await forgetParts()

    await keep('before', KEYS)
    await keep('between', BOTH!)
    expect([await textsOf('test'), await textsOf('next')]).toEqual([2, 1])
    // what the first key knows too needs the old one no more; the other text does, and nobody says that the key can go
    await renew()
    expect([await textsOf('test'), await textsOf('next')]).toEqual([1, 1])
    expect([await classWith(BOTH!, 'before'), await classWith(BOTH!, 'between')]).toEqual(['protected', 'protected'])
    // whoever takes it away all the same lets a part of the text out: that is what it is needed for
    expect([await classWith(NEW!, 'before'), await classWith(NEW!, 'between')]).toEqual([null, 'protected'])
    // when somebody looks at the text again, or it is gone, the old key can go
    await keep('before', BOTH!)
    await renew()
    expect([await textsOf('test'), await textsOf('next'), await classWith(NEW!, 'before')]).toEqual([0, 2, 'protected'])
    await forgetParts()
  })

  test('has no part that is known again when nothing follows from its class, and there is none without rules', async () => {
    const said = (await desk.classOfFile('finance', digest(), ['OFFICIAL\n\nThe office is closed on Friday and opens again on Monday at nine in the morning.\n\nOFFICIAL']))!
    expect([said.class, said.prints.length]).toEqual(['official', 1])
    rules = []
    expect(await of(null)).toBeNull()
  })
})
