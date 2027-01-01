/**
 * BLD-9 on PostgreSQL: what comes along when a branch is brought into another, beside the files. Approvals of the business map hold where the words are the
 * same and come back when it is brought back; test cases with what people decided, and the marked cases of a step, come once, also by way of a third branch.
 *
 * Run by `bun run test:platform studio/promotions/__tests__/along` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { classesWorld, type ClassesWorld } from '../../classes/__tests__/classes-world.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { ENTRIES, HEAD, releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'
import { promotionsWorld } from './promotions-world.ts'

setDefaultTimeout(120_000)

let r: ReleasesWorld
let c: ClassesWorld
let p: ReturnType<typeof promotionsWorld>
let q: ReturnType<typeof promotionsWorld>
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  ;[r, c] = await Promise.all([releasesWorld('promotions-along'), classesWorld('promotions-classes')])
  A = r.m.c.members.A
  p = promotionsWorld({ call: (who, method, rest, body) => r.m.w.call(who, method, `/api/v1/orgs/${r.m.c.orgA.id}/studio${rest}`, body) }, A.editor)
  q = promotionsWorld({ call: (who, method, rest, body) => c.j.m.w.call(who, method, `/api/v1/orgs/${c.j.m.c.orgA.id}/studio${rest}`, body) }, c.A.editor)
}, 180_000)
// somebody may change only so much in a minute
beforeEach(() => {
  for (const one of [r.m, c.j.m]) one.w.clock.now += 61_000
})
afterAll(async () => {
  closePackageReading()
  await Promise.all([r?.m.w.close(), c?.j.m.w.close()])
}, 60_000)

let names = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: along-${++names}`) } : file))
const RULE = { key: 'rule/refund-allowed', path: 'ontology/rules/refund-allowed.yaml' }
const INVOICE = { key: 'object/invoice', path: 'ontology/objects/invoice.yaml' }
const APPROVED = Object.fromEntries(ENTRIES.map((key) => [key, 'approved']))
const states = async (id: string): Promise<Record<string, string>> => Object.fromEntries((await r.m.map(id, '?state=all')).entries.map((one) => [`${one.kind}/${one.id}`, one.state]))
const title = async (id: string, { path }: { path: string }, to: string): Promise<number> => p.save(id, [{ path, content: (await r.m.file(id, path))!.replace(/^title: .*$/m, `title: ${to}`) }])
const given = async (id: string, { key }: { key: string }) => (await r.m.entry(id, key)).approvals.given.map(({ person }) => person?.id)
const details = async (action: string, id: string): Promise<Array<Record<string, any>>> => (await auditRows(r.m.w.t.admin, r.m.c.orgA.id, action)).filter((row) => row.target_id === id).map((row) => row.details as Record<string, any>)

describe('approvals of the business map', () => {
  test('hold in the other branch for the same words, with who gave them, and come back when it is brought back', async () => {
    const main = await r.approved(named())
    const form = await p.branch(main, 'new-form')
    const before = await r.m.entry(main, RULE.key)
    await title(form, RULE, 'A better rule')
    await title(form, INVOICE, 'A better invoice')
    later()
    await r.m.approve(form, RULE.key, A.owner)
    // the rule comes as its person approved it, the invoice waits as it does there
    const [rule, invoice] = [(await states(form))[RULE.key], (await states(form))[INVOICE.key]]
    expect([rule, invoice === 'approved']).toEqual(['approved', false])
    const done = await p.bring(form, main)
    expect(await states(main)).toEqual({ ...APPROVED, [INVOICE.key]: invoice! })
    expect((await r.m.entry(main, RULE.key)).history[0]).toMatchObject({ decision: 'approve', person: { id: A.owner.userId } })
    expect((await details('studio.promotion.done', main)).at(-1)).toMatchObject({ promotionId: done.id, changedFiles: 2, approvals: 1 })

    // back again: the words of before with the approvals of before. Those of the invoice stayed in use all the time, so one is given back
    const undone = await p.undo(done, A.editor)
    expect(await states(main)).toEqual(APPROVED)
    const after = await r.m.entry(main, RULE.key)
    const [first] = before.history
    const again = after.history.find((one) => one.decision === 'approve' && one.version === undone.undone!.version)
    expect([after.digest, again?.digest, again?.person?.id, again?.at]).toEqual([before.digest, before.digest!, first!.person!.id, first!.at])
    expect(await details('studio.promotion.undone', main)).toEqual([{ promotionId: done.id, into: main, newVersion: undone.undone!.version, changedFiles: 2, decided: 0, approvals: 1 }])
    // the branch keeps its own
    expect((await states(form))[RULE.key]).toBe('approved')
  })

  test('words that became others on the way wait for a person, and what somebody took out over there is not approved again', async () => {
    const main = await r.approved(named())
    const form = await p.branch(main, 'new-form')
    await title(form, RULE, 'A better rule')
    await r.m.approve(form, RULE.key, A.admin)
    // main changes something else in the same file, so the words are those of neither of the two
    const content = (await r.m.file(main, RULE.path))!
    expect(content).toContain('5000.00')
    await p.save(main, [{ path: RULE.path, content: content.replace('5000.00', '4000.00') }])
    const done = await p.bring(form, main)
    const mixed = (await r.m.file(main, RULE.path))!
    expect([mixed.includes('title: A better rule'), mixed.includes('4000.00')]).toEqual([true, true])
    expect((await states(main))[RULE.key]).not.toBe('approved')
    expect(await given(main, RULE)).toEqual([])
    expect((await details('studio.promotion.done', main)).at(-1)).toMatchObject({ approvals: 0 })
    // it was approved for none of the words that stood there before, so bringing it back approves nothing
    await p.undo(done, A.editor)
    expect((await states(main))[RULE.key]).not.toBe('approved')
    expect((await details('studio.promotion.undone', main)).at(-1)).toMatchObject({ approvals: 0 })
  })
})

const later = (): void => {
  for (const one of [r.m, c.j.m]) one.w.clock.now += 120_000
}

describe('test cases', () => {
  const sets = async (id: string): Promise<Array<{ id: string; title: string; counts: Record<string, number> }>> => {
    const answer = await r.call(A.admin, 'GET', id, '/tests')
    expect(answer.status).toBe(200)
    return answer.body.sets
  }
  const cases = async (id: string): Promise<string[]> => {
    const all = await Promise.all((await sets(id)).map(async (set) => (await r.call(A.admin, 'GET', id, `/tests/sets/${set.id}/cases`)).body.cases.map((one: { id: string; locked: boolean }) => `${set.title}/${one.id}/${one.locked}`)))
    return all.flat().sort()
  }

  /** Another case out of the file of the past, as `lockedCases` reads it. */
  const past = async (id: string, set: string, row: string): Promise<void> => {
    const reading = { input: { amount: { column: 'Amount' }, status: { column: 'Status' } }, decision: { allowed: { column: 'Allowed' } }, writing: { decimal: '.', days: 'ymd' }, personal: {} }
    const content = Buffer.from(`Amount;Status;Allowed\n${row}\n`).toString('base64')
    const { read } = (await r.call(A.admin, 'POST', id, `/tests/sets/${set}/past/look`, { content, reading })).body
    expect((await r.call(A.admin, 'POST', id, `/tests/sets/${set}/past`, { content, reading, seen: read.seen })).status).toBe(200)
  }

  test('come with what people decided and with their lock, once, also after it was brought back and by way of a third branch', async () => {
    const main = await r.approved(named())
    const [form, other] = [await p.branch(main, 'new-form'), await p.branch(main, 'other')]
    later()
    const locked = await r.lockedCases(form)
    await title(form, INVOICE, 'A better invoice')
    expect([locked.length, (await sets(main)).length]).toEqual([2, 0])
    const done = await p.bring(form, main)
    const there = await cases(form)
    expect([there.length, await cases(main)]).toEqual([2, there])
    expect((await r.call(A.admin, 'GET', main, '/tests/files?part=locked')).body.tests).toEqual(locked)
    // somebody who may not see locked ones does not see them on the other branch either
    expect((await r.call(A.editor, 'GET', main, '/tests/files?part=locked')).status).toBe(403)
    expect((await details('studio.promotion.done', main)).at(-1)).toMatchObject({ cases: 2 })

    await p.undo(done, A.editor)
    expect(await cases(main)).toEqual(there)
    later()
    await p.bring(form, main)
    expect(await cases(main)).toEqual(there)
    // from a third branch that has them from the first
    await p.bring(form, other)
    await title(other, RULE, 'A rule of the other')
    await p.bring(other, main)
    expect([await cases(main), await cases(other)]).toEqual([there, there])
    expect((await sets(main)).length).toBe(1)
  })

  test('nothing stays behind: not what was there before main was taken in, and not what came by way of a third branch', async () => {
    const main = await r.approved(named())
    const [form, other] = [await p.branch(main, 'new-form'), await p.branch(main, 'other')]
    later()
    await r.lockedCases(form)
    const there = await cases(form)
    later()
    // the usual way: first what is new in main, then the branch itself
    await title(main, INVOICE, 'An invoice of main')
    await p.bring(main, form)
    await title(form, RULE, 'A rule of the form')
    later()
    // main and the other one meet after the cases were made and before the other one has them
    await p.save(other, [{ path: 'documents/other.md', content: '---\nid: other\ntitle: Other\n---\nText.\n' }])
    await p.bring(other, main)
    later()
    await p.bring(form, other)
    expect(await cases(other)).toEqual(there)
    later()
    await p.bring(other, main)
    expect(await cases(main)).toEqual(there)
  })

  test('a case that is new in a set of both comes, and a set that somebody deleted over there does not come again', async () => {
    const main = await r.approved(named())
    const form = await p.branch(main, 'new-form')
    later()
    await r.lockedCases(form)
    await title(form, INVOICE, 'A better invoice')
    later()
    await p.bring(form, main)
    const [[mine], [theirs]] = [await sets(form), await sets(main)]
    later()
    await past(form, mine!.id, '7000.00;paid;false')
    await title(form, INVOICE, 'A still better invoice')
    await p.bring(form, main)
    const there = await cases(form)
    expect([there.length, await cases(main), (await sets(main)).map(({ id }) => id)]).toEqual([3, there, [theirs!.id]])
    expect((await r.call(A.admin, 'DELETE', main, `/tests/sets/${theirs!.id}`)).status).toBe(204)
    later()
    await title(form, INVOICE, 'The best invoice')
    await p.bring(form, main)
    expect([await sets(main), await cases(form)]).toEqual([[], there])
  })

  test('what somebody decided about a case comes too, unless somebody decided about it over there', async () => {
    const main = await r.approved(named())
    const form = await p.branch(main, 'new-form')
    later()
    const locked = await r.lockedCases(form)
    const [set] = await sets(form)
    const all = (await r.call(A.admin, 'GET', form, `/tests/sets/${set!.id}/cases`)).body.cases as Array<{ id: string }>
    expect((await r.call(A.admin, 'POST', form, `/tests/sets/${set!.id}/locks`, { cases: all.map(({ id }) => id), locked: false })).status).toBe(200)
    expect(locked.length).toBe(2)
    await title(form, INVOICE, 'A better invoice')
    later()
    await p.bring(form, main)
    const [theirs] = await sets(main)
    const casesOf = async (id: string, of: string) => (await r.call(A.admin, 'GET', id, `/tests/sets/${of}/cases`)).body.cases as Array<{ id: string; state: string; note: string; revision: number }>
    const said = async (id: string, of: string) => Object.fromEntries((await casesOf(id, of)).map((one) => [one.id, `${one.state}: ${one.note}`]))
    const leaveOut = async (id: string, of: string, one: string, note: string) => {
      const { revision } = (await casesOf(id, of)).find((row) => row.id === one)!
      const answer = await r.call(A.admin, 'POST', id, `/tests/sets/${of}/cases/${one}`, { who: 'nobody', note, revision })
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    }
    later()
    await leaveOut(form, set!.id, all[0]!.id, 'Not of today')
    await leaveOut(form, set!.id, all[1]!.id, 'Said in the form')
    await leaveOut(main, theirs!.id, all[1]!.id, 'Said in main')
    later()
    await title(form, INVOICE, 'A still better invoice')
    await p.bring(form, main)
    expect(await said(main, theirs!.id)).toEqual({ [all[0]!.id]: 'left_out: Not of today', [all[1]!.id]: 'left_out: Said in main' })
    // main has seen what the branch said about the second one and kept its own words, so these hold in both now
    await title(main, RULE, 'A rule of main')
    later()
    await p.bring(main, form)
    expect(await said(form, set!.id)).toEqual(await said(main, theirs!.id))
  })
})

describe('marked cases of a step', () => {
  const words = async (id: string): Promise<string[]> => (await c.state(id)).cases.map(({ excerpt, class: said }) => `${excerpt}: ${said}`).sort()

  const note = (name: string) => [{ path: `documents/${name}.md`, content: `---\nid: ${name}\ntitle: ${name}\n---\nText.\n` }]

  test('come with their classes, once, also after it was brought back and by way of a third branch', async () => {
    const main = await c.project()
    await c.letters(main, ['order'])
    const [form, other] = [await q.branch(main, 'new-form'), await q.branch(main, 'other')]
    const first = await words(main)
    later()
    await c.add(form, [{ of: 'A letter of the new form', class: 'question' }, { of: 'Another letter of the new form', class: null }])
    await q.save(form, note('form'))
    const all = await words(form)
    expect([first.length, all.length]).toEqual([1, 3])
    later()
    const done = await q.bring(form, main)
    expect(await words(main)).toEqual(all)
    // the text can be read there, so it is encrypted for its new id
    const one = (await c.state(main)).cases.find(({ class: said }) => said === 'question')!
    expect((await c.mark(main, one.id, 'other', 'question')).of).toBe('A letter of the new form')
    await c.mark(main, one.id, 'question', 'other')

    await q.undo(done)
    later()
    await q.bring(form, main)
    expect(await words(main)).toEqual(all)
    await q.bring(form, other)
    expect(await words(other)).toEqual(all)
    await q.save(other, note('other'))
    later()
    await q.bring(other, main)
    expect(await words(main)).toEqual(all)
  })

  test('nothing stays behind that was there before main was taken in, a mark goes along, and one that somebody made over there stays', async () => {
    const main = await c.project()
    await c.letters(main, ['order', 'order', 'order'])
    const [one, two, three] = (await c.state(main)).cases.map(({ excerpt }) => excerpt).sort()
    const form = await q.branch(main, 'new-form')
    const mark = async (id: string, excerpt: string, to: string) => {
      const found = (await c.state(id)).cases.find((letter) => letter.excerpt === excerpt)!
      await c.mark(id, found.id, to, found.class)
    }
    later()
    await c.add(form, [{ of: 'Only in the form', class: 'question' }])
    await mark(form, one!, 'other')
    await mark(form, two!, 'other')
    await mark(main, two!, 'question')
    later()
    await q.save(main, note('main'))
    await q.bring(main, form)
    // the branch marked it after main had it, so main's word about the second one does not write over it
    expect(await words(form)).toEqual([`${one}: other`, `${two}: other`, `${three}: order`, 'Only in the form: question'].sort())
    await q.save(form, note('form'))
    later()
    await q.bring(form, main)
    expect(await words(main)).toEqual([`${one}: other`, `${two}: other`, `${three}: order`, 'Only in the form: question'].sort())
  })
})
