import { describe, expect, test } from 'bun:test'
import { approve, canonicalText, changeContent, dropDraft, entryDigest, lastDayIsOver, markOutdated, recordChecks, usable, type Actor } from '../index.ts'
import { approved, AT, CHECKS, content, done, draft, LATER, LENA, table, tested, TODAY, TOM } from './helpers.ts'

describe('an approval', () => {
  test('is bound to the content that the person saw', async () => {
    const entry = await tested(draft())
    const seen = await entryDigest(entry)
    const changed = done(changeContent(entry, { ...entry.content, title: 'Bills' }, TOM, LATER))
    expect(await approve(changed, { by: LENA, at: LATER, today: TODAY, seen })).toMatchObject({ ok: false, code: 'content_changed' })
    expect(done(await approve(changed, { by: LENA, at: LATER, today: TODAY, seen: await entryDigest(changed) })).approved).toEqual({ by: 'person:lena@acme.test', at: LATER, digest: await entryDigest(changed), tested: false })
  })

  test('of a draft says that no automatic check was made, and of a tested entry that it was', async () => {
    expect((await approved(draft())).approved?.tested).toBe(false)
    expect((await approved(await tested(draft()))).approved?.tested).toBe(true)
  })

  test('of an outdated entry does not count checks that are older than the reason', async () => {
    const outdated = done(markOutdated(await approved(await tested(draft())), { by: CHECKS, at: LATER, reason: 'A type changed.' }))
    expect((await approved(outdated)).approved?.tested).toBe(false)
    const again = await tested(outdated, '2027-01-12T09:00:00Z')
    expect(again.state).toBe('outdated')
    expect((await approved(again)).approved?.tested).toBe(true)
  })

  test('needs the owner, by name or by role', async () => {
    const byName = draft('invoice', { owner: 'person:tom@acme.test' })
    expect((await approved(byName, TOM)).state).toBe('approved')
    expect(await approve(byName, { by: LENA, at: AT, today: TODAY, seen: await entryDigest(byName) })).toMatchObject({ ok: false, code: 'not_the_owner' })
    const nobody = draft('invoice', { owner: undefined })
    expect(await approve(nobody, { by: LENA, at: AT, today: TODAY, seen: await entryDigest(nobody) })).toMatchObject({ ok: false, code: 'no_owner' })
  })

  test('is refused when the last day was before today, and possible on the last day', async () => {
    const until = (day: string) => draft('invoice', { valid: { from: '2027-01-01', until: day } })
    const ask = async (entry: ReturnType<typeof until>) => await approve(entry, { by: LENA, at: AT, today: TODAY, seen: await entryDigest(entry) })
    expect(await ask(until('2027-01-09'))).toMatchObject({ ok: false, code: 'last_day_is_over' })
    expect(await ask(until('2027-01-10'))).toMatchObject({ ok: true })
  })

  test('is refused without a source', async () => {
    for (const source of [undefined, []]) {
      const entry = draft('invoice', { source })
      expect(await approve(entry, { by: LENA, at: AT, today: TODAY, seen: await entryDigest(entry) })).toMatchObject({ ok: false, code: 'no_source' })
    }
  })
})

describe('a change after the approval', () => {
  test('makes a draft, and the approved version stays in use until the next approval', async () => {
    const first = await approved(draft())
    const changed = done(changeContent(first, { ...first.content, title: 'Bills' }, TOM, LATER))
    expect(changed).toMatchObject({ state: 'draft', content: { title: 'Bills' }, inUse: { content: { title: 'invoice' }, approved: first.approved } })
    expect(changed.approved).toBeUndefined()
    expect(usable(changed, 'act', TODAY)).toEqual({ content: first.content, approved: first.approved! })
    const twice = done(changeContent(changed, { ...first.content, title: 'Bills and receipts' }, TOM, LATER))
    expect(twice.inUse?.content.title).toBe('invoice')
    const second = await approved(twice)
    expect(second.inUse).toBeUndefined()
    expect(usable(second, 'act', TODAY)?.content.title).toBe('Bills and receipts')
  })

  test('of nothing changes nothing, also when only the time of reading is new', async () => {
    const entry = await approved(draft())
    const readAgain = { ...entry.content, source: { ...table('public.invoice'), read_at: LATER } }
    expect(done(changeContent(entry, readAgain, CHECKS, LATER))).toBe(entry)
    expect(await entryDigest({ kind: 'object', content: readAgain })).toBe(await entryDigest(entry))
    expect(done(changeContent(entry, { ...entry.content, source: { ...table('public.invoice'), digest: `sha256:${'0'.repeat(64)}` } }, CHECKS, LATER)).state).toBe('draft')
  })

  test('can be thrown away by a person', async () => {
    const first = await approved(draft())
    const changed = done(changeContent(first, { ...first.content, title: 'Bills' }, TOM, LATER))
    expect(done(dropDraft(changed, TOM, LATER))).toMatchObject({ state: 'approved', content: first.content, approved: first.approved! })
    expect(dropDraft(changed, CHECKS, LATER)).toMatchObject({ code: 'not_a_person' })
    expect(dropDraft(first, TOM, LATER)).toMatchObject({ code: 'nothing_to_go_back_to' })
  })

  test('cannot give another id', () => {
    expect(changeContent(draft(), content('bill'), TOM, LATER)).toMatchObject({ ok: false, code: 'other_id' })
  })
})

describe('checks', () => {
  const ask = async (entry: ReturnType<typeof draft>, results: { name: string; outcome: 'passed' | 'failed' | 'not_run' }[]) => await recordChecks(entry, { digest: await entryDigest(entry), by: CHECKS, at: AT, results })
  test('make an entry tested only when all of them passed', async () => {
    expect(done(await ask(draft(), [{ name: 'a', outcome: 'passed' }, { name: 'b', outcome: 'passed' }])).state).toBe('tested')
    for (const results of [[], [{ name: 'a', outcome: 'failed' as const }], [{ name: 'a', outcome: 'passed' as const }, { name: 'b', outcome: 'not_run' as const }]]) {
      expect(done(await ask(draft(), results)).state).toBe('draft')
      expect(done(await ask(await tested(draft()), results)).state).toBe('draft')
    }
  })
  test('cannot make an entry without a source tested', async () => {
    for (const source of [undefined, []]) expect(await ask(draft('invoice', { source }), [{ name: 'a', outcome: 'passed' }])).toMatchObject({ ok: false, code: 'no_source' })
  })
  test('of an older content are refused', async () => {
    const entry = draft()
    const digest = await entryDigest(entry)
    const changed = done(changeContent(entry, { ...entry.content, title: 'Bills' }, TOM, AT))
    expect(await recordChecks(changed, { digest, by: CHECKS, at: AT, results: [{ name: 'a', outcome: 'passed' }] })).toMatchObject({ ok: false, code: 'content_changed' })
  })
  test('are for programs: a person approves instead', async () => {
    expect(await recordChecks(draft(), { digest: await entryDigest(draft()), by: LENA, at: AT, results: [{ name: 'a', outcome: 'passed' }] })).toMatchObject({ ok: false, code: 'not_a_program' })
  })
  test('that fail do not take an approval back', async () => {
    const entry = done(await ask(await approved(draft()), [{ name: 'a', outcome: 'failed' }]))
    expect(entry.state).toBe('approved')
    expect(entry.checks?.results).toHaveLength(1)
  })
})

describe('what an agent may use', () => {
  test('nothing of a draft or an outdated entry, words of a tested one, everything of an approved one', async () => {
    const entry = draft()
    expect([usable(entry, 'explain', TODAY), usable(entry, 'act', TODAY)]).toEqual([null, null])
    const checked = await tested(entry)
    expect([usable(checked, 'explain', TODAY), usable(checked, 'act', TODAY)]).toEqual([{ content: entry.content, approved: false }, null])
    const signed = await approved(checked)
    expect(usable(signed, 'act', TODAY)).toEqual({ content: entry.content, approved: signed.approved! })
    const stopped = done(markOutdated(signed, { by: CHECKS, at: AT, reason: 'The column is gone.' }))
    expect([usable(stopped, 'explain', TODAY), usable(stopped, 'act', TODAY)]).toEqual([null, null])
  })

  test('only from its first to its last day', async () => {
    const entry = await approved(draft('invoice', { valid: { from: '2027-01-05', until: '2027-01-20' } }))
    const on = (day: string) => usable(entry, 'act', day) !== null
    expect(['2027-01-04', '2027-01-05', '2027-01-20', '2027-01-21'].map(on)).toEqual([false, true, true, false])
    expect(['2027-01-20', '2027-01-21'].map((day) => lastDayIsOver(entry, day))).toEqual([false, true])
  })

  test('nothing of an outdated entry, also when the stored row still holds an approved version', async () => {
    const signed = await approved(draft())
    const stopped = done(markOutdated(signed, { by: CHECKS, at: AT, reason: 'The column is gone.' }))
    expect(usable({ ...stopped, inUse: { content: signed.content, approved: signed.approved! } }, 'act', TODAY)).toBeNull()
  })

  test('not the old version of a draft when that one was stopped', async () => {
    const first = await approved(draft())
    const changed = done(changeContent(first, { ...first.content, title: 'Bills' }, TOM, LATER))
    const stopped = done(markOutdated(changed, { by: CHECKS, at: LATER, reason: 'The column is gone.' }))
    expect(stopped).toMatchObject({ state: 'draft', content: { title: 'Bills' }, outdated: { reason: 'The column is gone.' } })
    expect(usable(stopped, 'act', TODAY)).toBeNull()
    expect((await approved(stopped)).outdated).toBeUndefined()
  })
})

test('the owner takes an approval back, somebody else does not', async () => {
  const entry = await approved(draft())
  const by = (who: Actor) => markOutdated(entry, { by: who, at: LATER, reason: 'We stopped refunds.' })
  expect(by(LENA)).toMatchObject({ ok: true, entry: { state: 'outdated' } })
  expect(by(TOM)).toMatchObject({ ok: false, code: 'not_the_owner' })
  const twice = done(markOutdated(done(by(LENA)), { by: CHECKS, at: LATER, reason: 'The column is gone.' }))
  expect(twice.outdated?.reason).toBe('We stopped refunds.')
})

describe('the text of a content', () => {
  test('does not depend on the order of the fields, and lists keep theirs', async () => {
    expect(canonicalText({ b: [2, 1], a: { y: null, x: true } })).toBe('{"a":{"x":true,"y":null},"b":[2,1]}')
    const { title, ...rest } = content('invoice')
    expect(await entryDigest({ kind: 'object', content: { ...rest, title } })).toBe(await entryDigest(draft()))
  })
  test('has a digest that stays the same in every version of this program', async () => {
    expect(await entryDigest({ kind: 'rule', content: { id: 'a', title: 'Größe 🧾 حد', limit: 5 } })).toBe('sha256:10aac3495e436a1a49f9ecfd99717f895d85583134420caa14ec4d4b9140b534') // also what `sha256sum` says of the text
  })
  test('says the kind too: the same words as a rule and as an action are two things', async () => {
    expect(await entryDigest({ kind: 'rule', content: content('a') })).not.toBe(await entryDigest({ kind: 'action', content: content('a') }))
  })
  test('leaves out the state and the approval, which the program writes', async () => {
    expect(await entryDigest({ kind: 'object', content: { ...content('invoice'), state: 'approved', approved: { by: 'x' } } })).toBe(await entryDigest(draft()))
  })
  test('refuses what would come back as something else', () => {
    for (const value of [Number.NaN, 0.1, 2 ** 53, 1n, new Date(0), new Map(), () => 1, Symbol('a'), 'a\uD800', { 'a\uD800': 1 }]) expect(() => canonicalText({ value })).toThrow('This value cannot stand in an entry')
    expect(canonicalText({ gone: undefined, a: 1 })).toBe('{"a":1}')
  })
})
