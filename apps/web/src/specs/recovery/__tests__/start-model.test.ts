/** WHL-6: what the page of the start knows, asks and sends. */
import { describe, expect, test } from 'bun:test'
import type { RecoveryStart } from '@nexgile/platform-client'
import { asksOf, chosenCode, chosenInForm, codeFor, faultsOf, firstAnswers, keepAnswers, keptAnswers, leaveKey, missingFor, oldSystemsOf, runBody, stillThere } from '../start-model'
import { APP_CODE, DESCRIPTION, DOCUMENTS, manyDocuments, OLD_CODE, SCAN, SHOP_CODE, START, STARTS } from './start-fixtures'
import { TWO_MODELS } from './tree-fixtures'

const NO_WORDS = { words: null, unusedOn: false }
const isAmount = (typed: string) => /^\d+(\.\d+)?$/.test(typed) && Number(typed) > 0
const faults = (start: RecoveryStart, over: Partial<ReturnType<typeof firstAnswers>> = {}) => faultsOf(start, { ...firstAnswers(start, 'Outdoor shop'), ...over }, isAmount)

describe('what is asked', () => {
  test('nothing that is known already: one repository and no document leave the purpose and the budget', () => {
    expect(asksOf(STARTS.one, { maySetBudget: true }, null)).toEqual({ purpose: true, code: 'known', text: 'none', budget: true, model: false })
    expect(asksOf(STARTS.one, { maySetBudget: false }, TWO_MODELS)).toEqual({ purpose: true, code: 'known', text: 'none', budget: false, model: true })
  })
  test('several repositories and documents are to choose; what cannot be left out is only said', () => {
    expect(asksOf(STARTS.several, { maySetBudget: true }, null)).toMatchObject({ code: 'choose', text: 'choose' })
    expect(asksOf({ ...START, read: [DESCRIPTION, SCAN] }, { maySetBudget: true }, null)).toMatchObject({ text: 'known' })
  })
  test('without code there is no old system to read, and nobody is asked for one', () => {
    expect(asksOf(STARTS.new, { maySetBudget: true }, null)).toMatchObject({ purpose: false, code: 'none', text: 'choose' })
  })
  test('what is missing comes first: a source, an agent, a machine for the code', () => {
    expect(missingFor(STARTS.one)).toEqual([])
    expect(missingFor(STARTS.nothing)).toEqual(['source'])
    expect(missingFor(STARTS.noAgent)).toEqual(['agent'])
    expect(missingFor(STARTS.noMachines)).toEqual(['machines'])
    // documents alone are read without a machine
    expect(missingFor(STARTS.new)).toEqual([])
    expect(missingFor(STARTS.allMissing)).toEqual(['source', 'agent'])
  })
})

describe('what stands there first', () => {
  test('the code of an old system is no part of the product', () => {
    const first = firstAnswers(STARTS.several, 'Outdoor shop')
    expect(first).toMatchObject({ purpose: 'product', withoutCode: [OLD_CODE.id], withoutText: [], budget: '', name: '' })
    expect(chosenCode(STARTS.several, first)).toEqual([APP_CODE, SHOP_CODE])
    expect(firstAnswers(STARTS.one, 'Outdoor shop').name).toBe('Outdoor shop')
  })
  test('a project whose code all belongs to old systems starts with that purpose', () => {
    const start = { ...START, repositories: [OLD_CODE] }
    expect(firstAnswers(start, 'Outdoor shop')).toMatchObject({ purpose: 'old', withoutCode: [], name: '' })
    // one repository belongs to one old system at most
    expect(codeFor(start, 'old')).toEqual([])
    expect(faults(start, { name: 'Another one' })).toEqual(['code'])
  })
  test('each old system is named once, in the order of the names', () => {
    const other = { ...APP_CODE, oldSystem: { id: 'x', name: 'Billing' } }
    expect(oldSystemsOf({ repositories: [OLD_CODE, { ...SHOP_CODE, oldSystem: OLD_CODE.oldSystem }, other] }).map((s) => s.name)).toEqual(['Billing', 'Order desk'])
  })
})

describe('what is wrong with the answers', () => {
  test('no code of several, no text of a product without code, too much left out, an amount that is none', () => {
    expect(faults(STARTS.several)).toEqual([])
    expect(faults(STARTS.several, { withoutCode: STARTS.several.repositories.map((r) => r.id) })).toEqual(['code'])
    // what is no longer in its Git connection counts as long as other code is there
    const [app, old, shop] = STARTS.several.repositories
    expect(faults(STARTS.gone)).toEqual(['codeGone'])
    expect(faults(STARTS.gone, { purpose: 'old', name: 'Order desk' })).toEqual(['codeGone'])
    expect(faults({ ...STARTS.several, repositories: [{ ...app!, isGone: true }, old!, shop!] })).toEqual([])
    expect(faults({ ...STARTS.several, repositories: [{ ...app!, isGone: true }, old!, shop!] }, { withoutCode: [old!.id, shop!.id] })).toEqual(['codeGone'])
    // the description stays, whatever is left out
    expect(faults(STARTS.new, { withoutText: DOCUMENTS.map((d) => leaveKey(d.leave!)) })).toEqual([])
    const noDescription = { ...STARTS.new, read: DOCUMENTS }
    expect(faults(noDescription, { withoutText: DOCUMENTS.map((d) => leaveKey(d.leave!)) })).toEqual(['text'])
    // with code there may be none
    expect(faults({ ...START, read: DOCUMENTS }, { withoutText: DOCUMENTS.map((d) => leaveKey(d.leave!)) })).toEqual([])
    const many = manyDocuments(600)
    expect(faults({ ...START, read: many }, { withoutText: many.slice(0, 501).map((d) => leaveKey(d.leave!)) })).toEqual(['tooMany'])
    expect(faults(STARTS.one, { budget: 'much' })).toEqual(['budget'])
    expect(faults(STARTS.one, { budget: ' ' })).toEqual([])
  })
  test('an old system needs a name, and no budget is asked of it', () => {
    expect(faults(STARTS.one, { purpose: 'old', name: '  ' })).toEqual(['name'])
    expect(faults(STARTS.one, { purpose: 'old', name: 'n'.repeat(500) })).toEqual(['nameLong'])
    expect(faults(STARTS.one, { purpose: 'old', name: 'Order desk', budget: 'much' })).toEqual([])
  })
})

describe('what is sent', () => {
  const first = (start: RecoveryStart) => firstAnswers(start, 'Outdoor shop')
  test('nothing that nobody chose', () => {
    expect(runBody(STARTS.one, first(STARTS.one), NO_WORDS)).toEqual({ withTests: false, withCovered: false })
    expect(runBody(STARTS.new, first(STARTS.new), NO_WORDS)).toEqual({})
  })
  test('the code that is read, the documents that are not, the budget and the word', () => {
    const answers = { ...first(STARTS.several), withoutText: [leaveKey(DOCUMENTS[0]!.leave!), leaveKey(DOCUMENTS[2]!.leave!)], budget: '12.5', withTests: true, withUnused: true, model: { word: 'strong' as const, mayBeWeaker: true } }
    expect(runBody(STARTS.several, answers, { words: TWO_MODELS, unusedOn: true })).toEqual({
      withTests: true, withCovered: false, withUnused: true, repositoryIds: [APP_CODE.id, SHOP_CODE.id],
      leaveOut: { files: [DOCUMENTS[0]!.id!], sources: [DOCUMENTS[2]!.id!] }, budgetUsd: 12.5, model: 'strong', mayBeWeaker: true,
    })
    expect(runBody(STARTS.several, answers, NO_WORDS)).not.toHaveProperty('model')
    expect(runBody(STARTS.several, answers, NO_WORDS)).not.toHaveProperty('withUnused')
  })
})

describe('what stays when the page is loaded again', () => {
  const store = () => {
    const kept = new Map<string, string>()
    return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
  }
  const of = { userId: 'u1', projectId: 'p1' }
  const first = firstAnswers(STARTS.several, 'Outdoor shop')
  test('the answers, each person and project for itself, until they are sent', () => {
    const s = store()
    const answers = { ...first, budget: '7', withoutText: ['file:a'], purpose: 'old' as const, name: 'Order desk' }
    keepAnswers(of, answers, s)
    expect(keptAnswers(of, first, s)).toEqual(answers)
    expect(keptAnswers({ ...of, projectId: 'p2' }, first, s)).toEqual(first)
    expect(keptAnswers({ ...of, userId: 'u2' }, first, s)).toEqual(first)
    keepAnswers(of, null, s)
    expect(s.kept.size).toBe(0)
  })
  test('what is broken or strange is as if nothing was kept', () => {
    for (const text of ['', '{', 'null', '7', '[]']) {
      const s = { ...store(), getItem: () => text }
      expect(keptAnswers(of, first, s).purpose).toBe('product')
    }
    expect(keptAnswers(of, first, { ...store(), getItem: () => { throw new Error('not allowed') } })).toEqual(first)
    expect(() => keepAnswers(of, first, { ...store(), setItem: () => { throw new Error('full') } })).not.toThrow()
    expect(keptAnswers(of, first, null)).toEqual(first)
    expect(keptAnswers(of, first, { ...store(), getItem: () => JSON.stringify({ purpose: 'x', withoutCode: [1, 'a'], model: { word: 'large' } }) })).toMatchObject({ purpose: 'product', withoutCode: ['a'], model: { word: 'recommended', mayBeWeaker: false } })
  })
  test('what is gone by now is forgotten; the same answers stay the same object', () => {
    const answers = { ...first, withoutCode: [OLD_CODE.id, 'gone'], withoutText: ['file:gone'] }
    expect(stillThere(answers, STARTS.several)).toMatchObject({ withoutCode: [OLD_CODE.id], withoutText: [] })
    expect(stillThere(first, STARTS.several)).toBe(first)
    expect(stillThere({ ...first, purpose: 'old' }, STARTS.new).purpose).toBe('product')
  })
})

test('#2231: what stood in the form when somebody else started a run: whether anything was chosen, and the limit', () => {
  const kept = new Map<string, string>()
  const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
  const of = { userId: 'u1', projectId: 'p1' }
  const first = firstAnswers(STARTS.several, 'Outdoor shop')
  const chosen = (over: Partial<typeof first>, start = STARTS.several) => {
    keepAnswers(of, { ...firstAnswers(start, 'Outdoor shop'), ...over }, store)
    return chosenInForm(of, start, 'Outdoor shop', store)
  }
  expect(chosenInForm(of, STARTS.several, 'Outdoor shop', store)).toEqual({ isAny: false, budgetUsd: null })
  // touched and put back is nothing chosen
  expect(chosen({})).toEqual({ isAny: false, budgetUsd: null })
  expect(chosen({ budget: '3' })).toEqual({ isAny: true, budgetUsd: 3 })
  expect(chosen({ budget: '12,50' })).toEqual({ isAny: true, budgetUsd: 12.5 })
  expect(chosen({ budget: 'ten' })).toEqual({ isAny: true, budgetUsd: null })
  expect(chosen({ withoutText: ['file:a'] })).toEqual({ isAny: true, budgetUsd: null })
  // the start of an old system has no budget: one that was typed before is not meant for it
  expect(chosen({ purpose: 'old', budget: '3' })).toEqual({ isAny: true, budgetUsd: null })
})
