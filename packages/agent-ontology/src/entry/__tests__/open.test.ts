import { describe, expect, test } from 'bun:test'
import { byRisk, changeContent, dropDraft, EMPTY_MAP, entryDigest, mergeDrafts, removeEntry, takeProposal, type BusinessMap, type Find, type MapEntry, type OpenPoint } from '../index.ts'
import type { EntryKind } from '../../kinds.ts'
import { approved, AT, content, done, draft, FINDER, LATER, LENA, TOM } from './helpers.ts'

const guess: OpenPoint = { kind: 'guess', code: 'way_back', field: 'undo', risk: 'high', text: 'Does "Cancel a refund" take it back completely?', value: 'cancel-refund', reason: 'Its path is POST /refunds/{refundId}/cancel.' }
const who: OpenPoint = { kind: 'question', code: 'who_approves', field: 'approval.by', risk: 'high', text: 'Who says yes?' }
const whole: OpenPoint = { kind: 'warning', code: 'two_ways', risk: 'middle', text: 'There are two ways to do this.' }

const service = (ref: string, place: string) => ({ kind: 'service' as const, ref, place })
const find = (kind: EntryKind, id: string, place: string, more: Record<string, unknown> = {}, open?: OpenPoint[], ref = 'ledgerly'): Find => ({ kind, content: { id, title: id, source: service(ref, place), ...more }, ...(open ? { open } : {}) })
const refund = (more: Record<string, unknown> = {}, open: OpenPoint[] = [guess, who, whole]) => find('action', 'create-refund', 'POST /refunds', { effect: 'final', undo: null, approval: { when: 'always' }, ...more }, open)
const merge = async (map: BusinessMap, finds: Find[], at = AT) => (await mergeDrafts(map, finds, FINDER, at)).map
const entry = (map: BusinessMap, kind: EntryKind, id: string): MapEntry => map.entries.find((one) => one.kind === kind && one.content.id === id)!

describe('what is open about an entry', () => {
  test('comes into the map with the find, and is no part of what somebody approves', async () => {
    const map = await merge(EMPTY_MAP, [refund()])
    expect(map.entries[0]!.open).toEqual([guess, who, whole])
    expect(await entryDigest(map.entries[0]!)).toBe(await entryDigest({ ...map.entries[0]!, open: [] } as MapEntry))
    expect('open' in (await merge(EMPTY_MAP, [refund({}, [])])).entries[0]!).toBe(false)
  })

  test('is answered for a field when a person writes this field, and stays for the others', async () => {
    const [found] = (await merge(EMPTY_MAP, [refund()])).entries
    const answered = done(changeContent(found!, { ...found!.content, approval: { when: 'always', by: 'role:finance-lead' } }, TOM, LATER))
    expect(answered.open).toEqual([guess, whole])
    const both = done(changeContent(answered, { ...answered.content, effect: 'reversible', undo: 'cancel-refund' }, TOM, LATER))
    expect(both.open).toEqual([whole])
    // A change beside it answers nothing.
    expect(done(changeContent(found!, { ...found!.content, title: 'Refund' }, TOM, LATER)).open).toEqual([guess, who, whole])
  })

  test('a program answers nothing by writing a field', () => {
    const before = { ...draft(), open: [who, whole] }
    expect(done(changeContent(before, { ...before.content, approval: { by: 'role:finance-lead' } }, FINDER, LATER)).open).toEqual([who, whole])
  })

  test('is gone when the owner approves, and when a draft is thrown away', async () => {
    const signed = await approved({ ...draft(), open: [whole] })
    expect('open' in signed).toBe(false)
    const beside = { ...done(changeContent(signed, { ...signed.content, title: 'Bill' }, FINDER, LATER)), open: [whole] }
    expect('open' in done(dropDraft(beside, LENA, LATER))).toBe(false)
  })

  test('follows the machine that corrects its own draft, and waits in the proposal beside the draft of a person', async () => {
    const map = await merge(EMPTY_MAP, [refund()])
    expect((await merge(map, [refund({}, [who])], LATER)).entries[0]).toMatchObject({ writtenAt: AT, open: [who] })
    expect((await merge(map, [refund({ title: 'Refund' }, [])], LATER)).entries[0]!.open).toBeUndefined()

    const mine = done(changeContent(map.entries[0]!, { ...map.entries[0]!.content, title: 'My refund', approval: { when: 'always', by: 'role:finance-lead' } }, TOM, LATER))
    const beside = (await merge({ ...map, entries: [mine] }, [refund({ title: 'Refund' }, [who])], LATER)).entries[0]!
    expect(beside.open).toEqual([guess, whole])
    expect(beside.proposals![0]!.open).toEqual([who])
    expect(takeProposal(beside, beside.proposals![0]!.digest, TOM, LATER)!.open).toEqual([who])
    // The same find again changes nothing about what the person answered.
    expect((await merge({ ...map, entries: [mine] }, [refund()], LATER)).entries[0]).toEqual(mine)
  })

  test('sorts by risk and keeps the order within one risk', () => {
    const low: OpenPoint = { ...who, risk: 'low' }
    expect([low, whole, who, guess].sort(byRisk)).toEqual([who, guess, whole, low])
  })
})

describe('ids of other entries in a find', () => {
  const finds = (ref: string): Find[] => [
    // The action comes before what it names.
    find('action', 'create-refund', 'POST /refunds', { object: 'refund', undo: null, check: { read: 'get-refund', expect: 'true' } }, [{ ...guess }], ref),
    find('action', 'cancel-refund', 'POST /refunds/{refundId}/cancel', { object: 'refund', undo: null }, undefined, ref),
    find('read', 'get-refund', 'GET /refunds/{refundId}', { object: 'refund' }, undefined, ref),
    find('object', 'refund', 'GET /refunds/{refundId}', {}, undefined, ref),
    find('link', 'refund-invoice', 'invoiceId', { from: { object: 'refund', fields: ['invoiceId'] }, to: { object: 'invoice', fields: ['id'] } }, undefined, ref),
  ]

  test('follow when the map gives the other entry another id', async () => {
    const one = await merge(EMPTY_MAP, finds('ledgerly'))
    const two = await merge(one, finds('billing'), LATER)
    expect(entry(one, 'action', 'create-refund').content).toMatchObject({ object: 'refund', check: { read: 'get-refund' } })
    expect(entry(two, 'action', 'create-refund-2').content).toMatchObject({ object: 'refund-2', undo: null, check: { read: 'get-refund-2', expect: 'true' } })
    expect(entry(two, 'action', 'create-refund-2').open).toEqual([{ ...guess, value: 'cancel-refund-2' }])
    expect(entry(two, 'read', 'get-refund-2').content['object']).toBe('refund-2')
    // "invoice" is not in the list, so it stays what the find says.
    expect(entry(two, 'link', 'refund-invoice-2').content).toMatchObject({ from: { object: 'refund-2', fields: ['invoiceId'] }, to: { object: 'invoice' } })
    // The first system is as it was, and both lists again change nothing.
    expect(two.entries.slice(0, one.entries.length)).toEqual(one.entries)
    expect(await merge(await merge(two, finds('billing'), LATER), finds('ledgerly'), LATER)).toEqual(two)
  })

  test('stay with the entry when its find changes, and point to an entry that a person took out', async () => {
    const both = await merge(await merge(EMPTY_MAP, finds('ledgerly')), finds('billing'))
    const changed = finds('billing').map((one) => ({ ...one, content: { ...one.content, title: `New ${one.content.title}` } }))
    expect(entry(await merge(both, changed, LATER), 'action', 'create-refund-2').content).toMatchObject({ title: 'New create-refund', object: 'refund-2' })
    const without = removeEntry(both, 'object', 'refund-2', TOM, LATER)
    if (!without.ok) throw new Error(without.message)
    const again = await mergeDrafts(without.map, changed, FINDER, LATER)
    expect(again.report.stayRemoved).toEqual(['object/refund-2'])
    expect(entry(again.map, 'read', 'get-refund-2').content['object']).toBe('refund-2')
  })
})
