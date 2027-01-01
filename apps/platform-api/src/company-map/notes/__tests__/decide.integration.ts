/** CMP-6 (#2438): who decides which of two texts is right, who hears of it, and what nobody gets to see on the way. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { CompanyNote, CompanyNoteChoice } from '@nexgile/platform-client'
import { type NotesWorld, notesWorld } from './notes-world.ts'

const [IN_90, IN_12] = ['A customer with a paid order in the last 90 days.', 'A customer with a paid order in the last 12 months.']
let n: NotesWorld
let sales: string
beforeAll(async () => {
  n = await notesWorld()
  sales = (await n.connect('Sales')).id
}, 60_000)
beforeEach(() => n.clear())
afterAll(() => n?.close(), 60_000)

/** A note of the member that counts as the entry, and a term of the editor that says something else. */
async function two(): Promise<{ note: { id: string }; term: CompanyNote }> {
  const note = await n.note(sales, 'active customer', IN_90)
  await n.read()
  await n.approve('word/active-customer')
  await n.sql`delete from notifications`
  const term = await n.term('active customer', IN_12)
  await n.read()
  const row = await n.row(term)
  expect([row.state, row.may]).toEqual(['differs', { decide: true, ask: true }])
  return { note, term: row }
}

test('the entry is right: the term belongs to it from then on, nothing of the two changes, and both writers hear of it', async () => {
  const { term } = await two()
  const before = await n.entry('word/active-customer')
  const now = await n.decide(term, 'entry')
  expect([now.state, now.decided?.by?.id, now.version]).toEqual(['taken_over', n.P.admin.userId, term.version! + 1])
  const after = await n.entry('word/active-customer')
  expect([after.digest, after.revision, after.state]).toEqual([before.digest, before.revision, 'approved'])
  const payload = { right: 'entry', actorName: expect.any(String), word: 'active customer', entry: { kind: 'word', id: 'active-customer' } }
  expect(await n.told(n.P.editor)).toEqual([{ type: 'company_map.note_decided', payload: { ...payload, isYours: true } }])
  expect(await n.told(n.P.member)).toEqual([{ type: 'company_map.note_decided', payload: { ...payload, isYours: false } }])
  expect(await n.told(n.P.admin)).toEqual([])
  expect(await n.audited()).toEqual([{ action: 'company_map.note_decided', actor: 'user', details: { entry: 'word/active-customer', from: 'term', right: 'entry' } }])
  // and it stays so: nobody compares them again while neither of them changes
  expect((await n.read()).read).toBe(0)
})

test('the term is right: its words are a draft of the entry, what counts stays until somebody else approves it, and then the two are one', async () => {
  const { term } = await two()
  const now = await n.decide(term, 'this')
  expect(now.state).toBe('proposed')
  const draft = await n.entry('word/active-customer')
  expect([draft.state, draft.counts, draft.content.description, draft.content.title]).toEqual(['draft', true, IN_12, 'active customer'])
  expect(draft.origins.map(({ ref }) => ref)).toEqual(['Note on the database sales', 'sales', 'Term of Specs, project SHOP'])
  expect(draft.approved?.changes.length).toBeGreaterThan(0)
  // whoever wrote the words, and whoever put them in, is a writer of this draft
  const mine = await n.entry('word/active-customer', n.P.admin)
  expect(mine.blocks).toContain('you_wrote')
  const approved = await n.refused(n.app.call(n.P.owner, 'POST', n.at('/entries/word/active-customer'), { decision: 'approve', seen: draft.digest, revision: draft.revision }))
  expect(approved).toBe('200')
  await n.read()
  expect((await n.row({ id: term.of })).state).toBe('taken_over')
  // the note that it was made of says something else now
  expect((await n.list('&state=differs')).items.map(({ from, differsBy }) => [from, differsBy])).toEqual([])
})

test('both are right: nobody asks again, and the page says it', async () => {
  const { term } = await two()
  expect((await n.decide(term, 'both')).state).toBe('own')
  await n.read()
  expect((await n.row({ id: term.of })).state).toBe('own')
  // a decision can be changed: it names the version that the person saw
  const row = await n.row({ id: term.of })
  expect((await n.decide(row, 'entry', n.P.owner)).state).toBe('taken_over')
})

test('whoever decides otherwise afterwards leaves no draft of the words behind, unless somebody has worked on it since', async () => {
  for (const right of ['both', 'entry'] as const) {
    const { term } = await two()
    const before = await n.entry('word/active-customer')
    await n.decide(term, 'this')
    expect((await n.entry('word/active-customer')).content.description).toBe(IN_12)
    expect((await n.decide(await n.row({ id: term.of }), right)).state).toBe(right === 'both' ? 'own' : 'taken_over')
    const after = await n.entry('word/active-customer')
    expect([after.state, after.digest, after.proposed]).toEqual(['approved', before.digest, false])
    // the second decision holds: it is not read and not asked again
    expect([(await n.read()).read, (await n.row({ id: term.of })).state]).toEqual([0, right === 'both' ? 'own' : 'taken_over'])
    // and it can be changed again: the same words are a draft once more, although they were turned down
    expect((await n.decide(await n.row({ id: term.of }), 'this')).state).toBe('proposed')
    const again = await n.entry('word/active-customer')
    expect([again.state, again.counts, again.content.description]).toEqual(['draft', true, IN_12])
    await n.clear()
  }
  const { term } = await two()
  await n.decide(term, 'this')
  const draft = await n.entry('word/active-customer')
  expect(await n.refused(n.app.call(n.P.owner, 'POST', n.at('/entries/word/active-customer'), { decision: 'change', revision: draft.revision, content: { ...draft.content, also: ['buyer'] } }))).toBe('200')
  await n.decide(await n.row({ id: term.of }), 'both')
  const left = await n.entry('word/active-customer')
  expect([left.state, left.content.description]).toEqual(['draft', IN_12])
})

test('somebody turned the draft down: the two say different things again, and whoever says anew that the term is right gets its draft', async () => {
  const { term } = await two()
  await n.decide(term, 'this')
  const draft = await n.entry('word/active-customer')
  expect(await n.refused(n.app.call(n.P.owner, 'POST', n.at('/entries/word/active-customer'), { decision: 'reject', revision: draft.revision, means: 'back', note: 'We count 90 days.' }))).toBe('200')
  await n.read()
  const row = await n.row({ id: term.of })
  expect(row.state).toBe('differs')
  expect((await n.decide(row, 'this')).state).toBe('proposed')
  const again = await n.entry('word/active-customer')
  expect([again.state, again.content.description, again.counts]).toEqual(['draft', IN_12, true])
})

test('the words of somebody who may approve are not approved by them, and whoever decides about their own text gets no message of it', async () => {
  await n.note(sales, 'active customer', IN_90)
  await n.read()
  await n.approve('word/active-customer')
  const term = await n.term('active customer', IN_12, { who: n.P.owner, project: await n.project('SHOP', 'organisation', n.P.owner) })
  await n.read()
  await n.decide(await n.row(term), 'this')
  const draft = await n.entry('word/active-customer', n.P.owner)
  expect(draft.blocks).toContain('you_wrote')
  for (const who of [n.P.owner, n.P.admin]) expect(await n.refused(n.app.call(who, 'POST', n.at('/entries/word/active-customer'), { decision: 'approve', seen: draft.digest, revision: draft.revision }))).toBe('409 conflict you_wrote')
  await n.sql`delete from notifications`
  await n.decide(await n.row(term), 'entry', n.P.owner)
  expect([await n.told(n.P.owner), (await n.told(n.P.member)).length]).toEqual([[], 1])
})

test('whoever may approve and may not ask every source of the entry does not see it, and decides nothing about it', async () => {
  const closed = (await n.connect('Ledger')).id
  await n.change(closed, { audience: { of: 'people', people: [n.P.admin.userId, n.P.owner.userId] } })
  await n.note(sales, 'active customer', IN_90)
  await n.read()
  await n.approve('word/active-customer')
  // the words of the closed database are right: the entry stands on both of them from then on
  const theirs = await n.note(closed, 'active customer', 'A customer with a paid order in the last 30 days.', n.P.owner)
  await n.read()
  await n.decide(await n.row(theirs), 'this')
  const term = await n.term('active customer', IN_12)
  await n.read()
  await n.withRights(n.P.viewer, ['company_map.approve'], async () => {
    const row = await n.row(term, n.P.viewer)
    expect([row.state, row.entry, row.may]).toEqual(['none', null, { decide: false, ask: false }])
    const { id, version } = await n.row(term)
    for (const right of ['entry', 'this', 'both'] as const) expect(await n.refused(n.decideAs(n.P.viewer, id!, right, version!))).toBe('409 conflict out')
  })
  // about an entry that they see they decide as everybody with the right does
  const word = await n.term('churn', 'Customers who leave within 30 days.')
  await n.read()
  await n.approve('word/churn')
  const other = await n.term('churn', 'Customers who leave within 60 days.', { project: null })
  await n.read()
  await n.withRights(n.P.viewer, ['company_map.approve'], async () => expect((await n.decide(await n.row(other, n.P.viewer), 'entry', n.P.viewer)).state).toBe('taken_over'))
  expect([(await n.row(term)).state, (await n.row(term)).may.decide, (await n.row(word)).state]).toEqual(['differs', true, 'taken_over'])
})

test('only whoever may approve decides, about what they saw, and nobody finds out more by trying', async () => {
  const { term } = await two()
  for (const who of [n.P.editor, n.P.member]) expect(await n.refused(n.decideAs(who, term.id!, 'entry', term.version!))).toBe('403 forbidden')
  expect(await n.refused(n.decideAs(n.P.viewer, term.id!, 'entry', term.version!))).toBe('403 forbidden')
  expect(await n.refused(n.decideAs(n.P.admin, term.id!, 'entry', term.version! + 1))).toBe('409 conflict version_conflict')
  expect(await n.refused(n.decideAs(n.P.admin, Bun.randomUUIDv7(), 'entry', 1))).toBe('404 not_found')
  for (const body of [{}, { right: 'neither', expectedVersion: 1 }, { right: 'entry' }, { right: 'entry', expectedVersion: 0 }]) expect(await n.refused(n.app.call(n.P.admin, 'POST', n.at(`/notes/${term.id}`), body))).toBe('400 validation_failed')
  expect(await n.refused(n.app.call(n.outsider, 'POST', n.at(`/notes/${term.id}`), { right: 'entry', expectedVersion: 1 }))).toBe('404 not_found')
  expect(await n.refused(n.app.call(null as never, 'POST', n.at(`/notes/${term.id}`), { right: 'entry', expectedVersion: 1 }))).toBe('401 unauthenticated')
  expect((await n.row({ id: term.of })).state).toBe('differs')
  expect([await n.told(n.P.editor), await n.audited()]).toEqual([[], []])
})

test('two people decide at the same moment: one of them hears that the other was faster, and nothing is there twice', async () => {
  for (let round = 0; round < 5; round++) {
    await n.clear()
    const { term } = await two()
    const rights: CompanyNoteChoice[] = ['this', 'entry', 'this', 'both']
    const all = await Promise.all(rights.map((right, index) => n.refused(n.decideAs(index % 2 ? n.P.admin : n.P.owner, term.id!, right, term.version!))))
    expect(all.filter((one) => one === '200')).toHaveLength(1)
    expect(all.filter((one) => one === '409 conflict version_conflict')).toHaveLength(3)
    expect(await n.keys()).toEqual(['word/active-customer'])
    expect(await n.audited()).toHaveLength(1)
    expect(await n.told(n.P.editor)).toHaveLength(1)
  }
}, 30_000)

test('its entry was taken out meanwhile: there is nothing to decide, and the page says why', async () => {
  const { term } = await two()
  const { revision } = await n.entry('word/active-customer')
  await n.ok(n.app.call(n.P.admin, 'POST', n.at('/entries/word/active-customer'), { decision: 'take_out', revision }))
  expect(await n.refused(n.decideAs(n.P.admin, term.id!, 'entry', term.version!))).toBe('409 conflict out')
  const row = await n.row({ id: term.of })
  expect([row.state, row.why, row.entry, row.may]).toEqual(['none', 'turned_down', null, { decide: false, ask: false }])
})

test('the one who wrote it is asked once a day, by name, and never somebody who has left', async () => {
  const { term } = await two()
  expect(await n.refused(n.askAs(n.P.viewer, term.id!))).toBe('403 forbidden')
  // one's own term is no question to anybody
  expect([(await n.row({ id: term.of }, n.P.editor)).may.ask, await n.refused(n.askAs(n.P.editor, term.id!))]).toEqual([false, '409 conflict gone'])
  expect(await n.refused(n.askAs(n.P.member, term.id!))).toBe('200')
  expect(await n.told(n.P.editor)).toEqual([{ type: 'company_map.note_asked', payload: { word: 'active customer', actorName: expect.any(String), entry: { kind: 'word', id: 'active-customer' } } }])
  expect((await n.row({ id: term.of })).asked?.by?.id).toBe(n.P.member.userId)
  expect(await n.refused(n.askAs(n.P.admin, term.id!))).toBe('409 conflict asked')
  n.w.clock.now += 24 * 3_600_000 + 1_000
  expect(await n.refused(n.askAs(n.P.admin, term.id!))).toBe('200')
  expect(await n.audited()).toHaveLength(2)
  n.w.clock.now += 24 * 3_600_000 + 1_000
  await n.sql`delete from memberships where org_id = ${n.A} and user_id = ${n.P.editor.userId}`
  expect(await n.refused(n.askAs(n.P.admin, term.id!))).toBe('409 conflict gone')
  await n.sql`insert into memberships (org_id, user_id, role) values (${n.A}, ${n.P.editor.userId}, 'editor')`
})

test('an entry over a source that somebody may not ask: their term says nothing of it, and no message does either', async () => {
  const closed = (await n.connect('Payroll')).id
  await n.change(closed, { audience: { of: 'people', people: [n.P.member.userId, n.P.admin.userId] } })
  await n.note(closed, 'active customer', IN_90)
  await n.read()
  const term = await n.term('active customer', IN_12)
  await n.read()
  const [managers, theirs] = [await n.row(term), await n.row(term, n.P.editor)]
  expect([managers.state, managers.differsBy]).toEqual(['differs', '12 months'])
  expect([theirs.state, theirs.why, theirs.entry, theirs.id, theirs.differsBy, theirs.version, theirs.isCompared]).toEqual(['none', null, null, null, null, null, false])
  // the id of the row, which somebody gave them, leads nowhere either
  expect([await n.refused(n.askAs(n.P.editor, managers.id!)), await n.known('active customer', n.P.editor), (await n.known('active customer', n.P.member))?.id]).toEqual(['409 conflict out', null, 'active-customer'])
  expect(await n.refused(n.app.call(n.P.admin, 'POST', n.at(`/notes/${managers.id}/ask`), {}))).toBe('200')
  // asked about their own words, with nothing about the entry
  expect(await n.told(n.P.editor)).toEqual([{ type: 'company_map.note_asked', payload: { word: 'active customer', actorName: expect.any(String), entry: null } }])
  await n.decide(await n.row(term), 'entry')
  expect(await n.told(n.P.editor)).toHaveLength(1)
  expect(JSON.stringify(await n.list('', n.P.editor))).not.toMatch(/90 days|Payroll|active-customer/)
})
