/** A step whose answer never came is done once, and the person hears the truth about it (SAF-1). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type StudioContentRulesPage } from '@nexgile/platform-client'
import type { StudioClient } from '../../home-store'
import { DONE, sure } from '../sure'

const lost = new PlatformApiError({ status: 0, code: 'network', message: 'x' })
const refusal = (code: 'conflict' | 'forbidden') => new PlatformApiError({ status: code === 'conflict' ? 409 : 403, code, message: 'x' })
const version = (more: object) => ({ version: { id: 'nine', state: 'draft', revision: 1, asked: null, approved: null, refused: null, backTo: null, ...more } })
const pageOf = (draft: object | null, newest: object | null = null) => ({ draft: draft && version(draft), newest: newest && version(newest) }) as unknown as StudioContentRulesPage
const clientWith = (page: StudioContentRulesPage | Error) => ({ call: async () => { if (page instanceof Error) throw page; return page } }) as unknown as StudioClient
const step = (failure: Error, page: StudioContentRulesPage | Error, isDone = DONE.ask('nine', 'Why.')) => sure(clientWith(page), 'acme', async () => { throw failure }, isDone)

describe('a step without an answer', () => {
  const asked = pageOf({ state: 'asked', asked: { words: 'Why.' } })
  test('was done: the page of now is its answer, also for a second press that hears of a conflict', async () => {
    expect(await step(lost, asked)).toBe(asked)
    expect(await step(refusal('conflict'), asked)).toBe(asked)
  })
  test('was not done, or nobody can say: the person hears of the failure', async () => {
    for (const page of [pageOf({}), pageOf({ state: 'asked', asked: { words: 'Somebody else asked.' } }), pageOf({ id: 'ten', state: 'asked', asked: { words: 'Why.' } }), pageOf(null), lost]) await expect(step(lost, page)).rejects.toBe(lost)
  })
  test('a refusal for another reason is told at once, without asking again', async () => {
    const failure = refusal('forbidden')
    await expect(step(failure, asked)).rejects.toBe(failure)
  })
  test('an answer that comes is the answer', async () => expect(await sure(clientWith(lost), 'acme', async () => asked, () => false)).toBe(asked))
})

test('what each step leaves behind', () => {
  const at = (of: object | null, newest: object | null = null) => pageOf(of, newest)
  const table: ReadonlyArray<readonly [string, boolean]> = [
    ['withdrawn', DONE.withdraw('nine')(at({}))], ['still asked', !DONE.withdraw('nine')(at({ state: 'asked' }))],
    ['thrown away', DONE.discard('nine')(at(null))], ['another draft', DONE.discard('nine')(at({ id: 'ten' }))], ['still there', !DONE.discard('nine')(at({}))], ['signed instead', !DONE.discard('nine')(at(null, { state: 'signed' }))],
    ['approved and signed', DONE.approve('nine', 'Read.')(at(null, { state: 'signed', approved: { words: 'Read. ' } }))], ['approved', DONE.approve('nine', 'Read.')(at({ state: 'approved', approved: { words: 'Read.' } }))],
    ['approved by somebody else', !DONE.approve('nine', 'Read.')(at(null, { state: 'signed', approved: { words: 'Fine.' } }))],
    ['refused', DONE.refuse('nine', 'No.')(at({ refused: { words: 'No.' } }))], ['not refused', !DONE.refuse('nine', 'No.')(at({ state: 'asked' }))],
    ['signed', DONE.sign('nine')(at(null, { state: 'signed' }))], ['not signed', !DONE.sign('nine')(at({ state: 'approved' }))],
    ['gone back', DONE.goBack(3)(at({ backTo: 3 }))], ['gone back to another one', !DONE.goBack(3)(at({ backTo: 2 }))], ['changed since', !DONE.goBack(3)(at({ backTo: 3, revision: 2 }))],
  ]
  for (const [what, isRight] of table) expect(isRight, what).toBe(true)
})
