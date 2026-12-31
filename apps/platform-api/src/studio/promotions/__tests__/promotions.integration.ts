/**
 * BLD-9 on PostgreSQL through platform-api: bringing one branch of a project into another one, what a person sees before, places that both changed, who has to
 * say yes, bringing it back, and what stands in the history. What two branches have in common is in history.test.ts, and 300 of them by chance in by-chance.integration.ts.
 *
 * Run by `bun run test:platform studio/promotions` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioComparison, StudioLocks, StudioPromotion, StudioPromotionFiles, StudioReleasePage } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { accessWorld, FILE, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { forgetWriter, studioPersonalPart } from '../../privacy.ts'
import { closePackageReading } from '../../reading/index.ts'
import { decide, promotionsWorld, refused } from './promotions-world.ts'

setDefaultTimeout(120_000)

let s: AccessWorld
let p: ReturnType<typeof promotionsWorld>
let olivia: Person, adam: Person, eddie: Person, mia: Person, victor: Person, grace: Person
beforeAll(async () => {
  s = await accessWorld('promotions')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  mia = await s.member('mia', 'editor')
  p = promotionsWorld(s, eddie)
}, 180_000)
afterAll(async () => {
  closePackageReading()
  await s?.close()
}, 60_000)
// somebody may change only so much in a minute
beforeEach(() => {
  s.w.clock.now += 61_000
})

const TABLE = (early: number, late: number, title = 'Refunds') => ({
  path: 'ontology/rules/refund.yaml',
  content: `# What we grant\nid: refund\ntitle: ${title}\ntable:\n  inputs: [days]\n  rows:\n    - { id: early, if: { days: "<= 14" }, then: { percent: ${early} } }   # by law\n    - { id: late, if: { days: "> 14" }, then: { percent: ${late} } }\n`,
})
const AGENT = (words: Record<string, string>) => ({ path: 'agents/clerk.yaml', content: `id: clerk\n${Object.entries(words).map(([key, value]) => `${key}: ${value}\n`).join('')}` })
const doc = (name: string, text: string) => ({ path: `documents/${name}.md`, content: `---\nid: ${name}\ntitle: ${name}\n---\n${text}` })
const start = async (title: string, files = [FILE, TABLE(100, 50), AGENT({ title: 'Clerk', model: 'main' })]) => {
  const main = await s.project(title, eddie, { files })
  return { main, form: await p.branch(main, 'new-form') }
}
const recorded = async (action: string, id: string) => (await auditRows(s.w.t.admin, s.A, action)).filter((row) => row.target_id === id).map(({ actor_id, details }) => [actor_id, details])

describe('one branch into another', () => {
  test('a person sees what changes, brings it, and both have the same', async () => {
    const { main, form } = await start('Refunds')
    await p.save(form, [AGENT({ title: 'Clerk of the new form', model: 'main' }), doc('letter', '# Letter\n')], mia)
    await p.save(form, [], mia, [FILE.path])
    const look = await p.look(form, main)
    expect(look).toMatchObject({
      source: { id: form, name: 'new-form', version: 3 }, target: { id: main, name: 'main', version: 1, protected: false }, comes: 2, more: 0, open: 0, decided: 0, conflicts: [], waits: null, needs: { yes: null },
      files: { total: 3, first: [{ path: 'agents/clerk.yaml', change: 'changed' }, { path: 'documents/letter.md', change: 'added' }, { path: FILE.path, change: 'deleted' }] },
      tests: { state: 'none' }, ways: { direct: null, pull_request: 'no_repository' },
    })
    const words = StudioComparison.parse(await s.ok(eddie, 'POST', `/projects/${form}/promotions/compare`, { into: main }))
    expect([words.from, words.to, words.of?.name]).toEqual([1, 3, 'main'])
    expect([words.changes.map(({ part, kind }) => `${part} ${kind}`), words.unreadable.map(({ file }) => file)]).toEqual([['documents added'], ['agents/clerk.yaml', FILE.path]])
    const files = StudioPromotionFiles.parse(await s.ok(eddie, 'POST', `/projects/${form}/promotions/files`, { into: main, paths: ['documents/letter.md', FILE.path] }))
    expect([files.before.map(({ path }) => path), files.after.map(({ path, content }) => [path, content])]).toEqual([[FILE.path], [['documents/letter.md', doc('letter', '# Letter\n').content]]])

    const done = await p.bring(form, main, eddie, { message: 'The new form' })
    expect(done).toMatchObject({ source: { id: form, name: 'new-form', version: 3 }, target: { id: main, name: 'main', before: 1, version: 2 }, way: 'direct', state: 'done', message: 'The new form', asked: { by: { id: eddie.userId } }, ended: { by: { id: eddie.userId } }, changedFiles: 3, decided: 0, undone: null, answers: [] })
    expect(await p.files(main)).toEqual(await p.files(form))
    expect((await p.branches(main)).branches[1]).toMatchObject({ id: form, ahead: 0, behind: 0 })
    // nothing is left to bring, in both directions
    expect((await p.look(form, main)).files.total).toBe(0)
    expect(refused(await p.ask(form, main), 409, 'conflict').reason).toBe('nothing_new')
    expect(refused(await p.ask(main, form), 409, 'conflict').reason).toBe('nothing_new')
    expect(await recorded('studio.promotion.done', main)).toEqual([[eddie.userId, { promotionId: done.id, from: form, version: 3, into: main, newVersion: 2, changedFiles: 3, approvals: 0, cases: 0 }]])
    // whoever wrote it approves no release of it, although somebody else brought it
    expect(StudioReleasePage.parse(await s.ok(olivia, 'GET', `/projects/${main}/release`)).editors.people.map(({ person }) => person.id).sort()).toEqual([eddie.userId, mia.userId].sort())
  })

  test('the target goes on meanwhile: both changes stand there, and the counts say how far each is', async () => {
    const { main, form } = await start('Apart')
    await p.save(form, [AGENT({ title: 'New title', model: 'main' })])
    await p.save(main, [TABLE(100, 40)], mia)
    expect(await p.look(form, main)).toMatchObject({ comes: 1, more: 1, open: 0, files: { total: 1 } })
    await p.bring(form, main)
    expect(await p.files(main)).toMatchObject({ [TABLE(0, 0).path]: TABLE(100, 40).content, [AGENT({}).path]: AGENT({ title: 'New title', model: 'main' }).content })
    expect((await p.branches(main)).branches[1]).toMatchObject({ ahead: 0, behind: 1 })
    await p.save(form, [FILE, doc('more', 'more\n')])
    expect((await p.branches(main)).branches[1]).toMatchObject({ ahead: 1, behind: 1 })
    // the other way round takes only what is new there
    expect(await p.look(main, form)).toMatchObject({ comes: 1, more: 1, files: { total: 1, first: [{ path: TABLE(0, 0).path }] } })
    await p.bring(main, form)
    expect((await p.branches(main)).branches[1]).toMatchObject({ ahead: 1, behind: 0 })
    await p.bring(form, main)
    expect(await p.files(main)).toEqual(await p.files(form))
    expect((await p.branches(main)).branches[1]).toMatchObject({ ahead: 0, behind: 0 })
  })
})

describe('both changed the same', () => {
  test('a row of a table is one place with both values. Nothing happens until a person says whose words stand there, and what each one alone changed stays', async () => {
    const { main, form } = await start('Rows')
    await p.save(form, [TABLE(90, 50, 'Refunds of the new form')])
    await p.save(main, [TABLE(80, 40)], mia)
    const look = await p.look(form, main)
    expect(look).toMatchObject({ open: 1, conflicts: [{ file: 'ontology/rules/refund.yaml', path: ['table', 'rows', 'early'], what: 'value', base: { then: { percent: 100 } }, theirs: { then: { percent: 80 } }, mine: { then: { percent: 90 } } }] })
    expect(refused(await p.ask(form, main), 409, 'conflict')).toMatchObject({ reason: 'both_changed', open: 1, conflicts: look.conflicts })
    const decisions = decide(look.conflicts, 'mine')
    expect(await p.look(form, main, eddie, { decisions })).toMatchObject({ open: 0, decided: 1, conflicts: [] })
    // the words there are other ones by now, so nobody has decided about them
    await p.save(main, [TABLE(70, 40)], mia)
    expect(refused(await p.ask(form, main, eddie, { decisions }), 409, 'conflict')).toMatchObject({ reason: 'both_changed', conflicts: [{ theirs: { then: { percent: 70 } } }] })
    expect(refused(await p.ask(form, main, eddie, { decisions, target: 2 }), 409, 'conflict')).toMatchObject({ reason: 'newer_version', branch: { id: main, version: 3 } })
    const done = await p.bringWith(form, main, 'mine')
    expect(done.decided).toBe(1)
    expect((await p.files(main))['ontology/rules/refund.yaml']).toBe(TABLE(90, 40, 'Refunds of the new form').content)
    // the branch has the other row still, and gets it without a question
    expect(await p.look(main, form)).toMatchObject({ open: 0, files: { total: 1 } })
    await p.bring(main, form)
    expect(await p.files(form)).toEqual(await p.files(main))
  })

  test('a file that one renamed and the other changed is asked about, and nothing of it is lost', async () => {
    const { main, form } = await start('Renamed', [FILE, doc('old', 'One.\n\nTwo.\n')])
    await p.save(form, [doc('new', 'One.\n\nTwo.\n')], eddie, ['documents/old.md'])
    await p.save(main, [doc('old', 'One.\n\nTwo, changed.\n')], mia)
    const look = await p.look(form, main)
    expect(look.conflicts.map(({ file, path, what }) => [file, path, what])).toEqual([['documents/old.md', [], 'deleted_by_me']])
    await p.bringWith(form, main, 'theirs')
    expect(await p.files(main)).toMatchObject({ 'documents/new.md': doc('new', 'One.\n\nTwo.\n').content, 'documents/old.md': doc('old', 'One.\n\nTwo, changed.\n').content })
  })
})

describe('bring it back', () => {
  test('the branch says exactly what it said before, and what others changed since stays', async () => {
    const { main, form } = await start('Back')
    await p.save(main, [TABLE(100, 45)], mia)
    const before = await p.files(main)
    await p.save(form, [AGENT({ title: 'Other', model: 'small' }), doc('new', 'new\n')], eddie, [FILE.path])
    const done = await p.bring(form, main)
    expect(Object.keys(await p.files(main))).toContain('documents/new.md')
    const undone = await p.undo(done, mia, { message: 'Too early' })
    expect(undone).toMatchObject({ id: done.id, state: 'done', undone: { version: 4, by: { id: mia.userId } } })
    expect(await p.files(main)).toEqual(before)
    expect((await p.branches(main)).branches[1]).toMatchObject({ ahead: 1, behind: 2 })
    expect(refused(await p.step(main, done.id, 'undo', mia, { target: 4 }), 409, 'conflict').reason).toBe('is_undone')

    // it comes again as a whole
    const again = await p.bring(form, main)
    await p.save(main, [TABLE(100, 30), AGENT({ title: 'Other', model: 'small', limit: '5' })], mia)
    await p.undo(again)
    expect(await p.files(main)).toEqual({ ...before, [TABLE(0, 0).path]: TABLE(100, 30).content, [AGENT({}).path]: AGENT({ title: 'Clerk', model: 'main', limit: '5' }).content })
  })

  test('what stands on it goes first, and a place that somebody changed since is asked about', async () => {
    const { main, form } = await start('Order')
    await p.save(form, [AGENT({ title: 'One', model: 'main' })])
    const first = await p.bring(form, main)
    await p.save(form, [AGENT({ title: 'Two', model: 'main' })])
    const second = await p.bring(form, main)
    expect((await p.get(main, first.id)).first).toEqual([second.id])
    expect(refused(await p.step(main, first.id, 'undo', eddie, { target: 3 }), 409, 'conflict')).toMatchObject({ reason: 'later_first', promotions: [second.id] })
    await p.undo(second)
    await p.save(main, [AGENT({ title: 'Mine', model: 'main' })], mia)
    const { conflicts } = refused(await p.step(main, first.id, 'undo', eddie, { target: await p.newest(main) }), 409, 'conflict')
    expect(conflicts).toMatchObject([{ path: ['title'], base: 'One', theirs: 'Mine', mine: 'Clerk' }])
    await p.undo(first, eddie, { decisions: decide(conflicts, 'theirs') }).then(
      () => { throw new Error('nothing was left to bring back') },
      () => null,
    )
    await p.undo(first, eddie, { decisions: decide(conflicts, 'mine') })
    expect((await p.files(main))[AGENT({}).path]).toBe(AGENT({ title: 'Clerk', model: 'main' }).content)
  })
})

describe('a protected branch', () => {
  test('waits for somebody who may release the project, and says who that is', async () => {
    const { main, form } = await start('Guarded')
    await p.protect(main, main, olivia)
    await p.save(form, [AGENT({ title: 'Better', model: 'main' })])
    const look = await p.look(form, main)
    expect(look.needs.yes).toMatchObject({ because: ['protected'], more: 0 })
    expect(look.needs.yes!.who.map(({ id }) => id).sort()).toEqual([adam.userId, olivia.userId].sort())
    expect((await p.look(form, main, olivia)).needs.yes).toBeNull()
    const asked = await p.bring(form, main)
    expect(asked).toMatchObject({ state: 'asked', ended: null, target: { before: null, version: null } })
    expect(await p.newest(main)).toBe(1)
    expect(refused(await p.ask(form, main), 409, 'conflict')).toMatchObject({ reason: 'waits_already', promotion: asked.id })
    expect((await p.get(main, asked.id)).may).toEqual({ answer: false, yes: false, renew: true, withdraw: true, undo: false, merge: false })
    expect((await p.get(main, asked.id, adam)).may).toMatchObject({ answer: true, yes: true })
    // a writer without the right says neither yes nor no
    for (const said of [{ said: 'yes', target: 1 }, { said: 'no', note: 'Not this one' }]) refused(await p.step(main, asked.id, 'answer', mia, said), 403, 'forbidden')
    expect((await p.get(main, asked.id)).promotion.answers).toEqual([])
    expect(await recorded('studio.promotion.asked', main)).toEqual([[eddie.userId, { promotionId: asked.id, from: form, version: 2, into: main, decided: 0 }]])
    const no = StudioPromotion.parse((await p.step(main, asked.id, 'answer', adam, { said: 'no', note: 'The title is not right yet' })).body)
    expect(no).toMatchObject({ state: 'asked', answers: [{ by: { id: adam.userId }, said: 'no', note: 'The title is not right yet' }] })

    // Eddie repairs it, and it waits again: the no was about other words
    await p.save(form, [AGENT({ title: 'Right', model: 'main' })])
    expect((await p.get(main, asked.id)).stale).toBe('source')
    expect(StudioPromotion.parse((await p.step(main, asked.id, 'renew', eddie, { version: 3, target: 1 })).body)).toMatchObject({ state: 'asked', source: { version: 3 }, answers: [] })
    const yes = StudioPromotion.parse((await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 1 })).body)
    expect(yes).toMatchObject({ state: 'done', asked: { by: { id: eddie.userId } }, ended: { by: { id: adam.userId } }, target: { before: 1, version: 2 }, answers: [{ said: 'yes' }] })
    expect((await p.files(main))[AGENT({}).path]).toBe(AGENT({ title: 'Right', model: 'main' }).content)
    // it is Eddie's change, so Adam approves its release
    const release = StudioReleasePage.parse(await s.ok(adam, 'GET', `/projects/${main}/release`))
    expect(release.editors.people.map(({ person }) => person.id)).toEqual([eddie.userId])
    // and nobody without the right brings it back
    expect((await p.get(main, asked.id)).may.undo).toBe(false)
    expect(refused(await p.step(main, asked.id, 'undo', eddie, { target: 2 }), 409, 'conflict')).toMatchObject({ reason: 'protected' })
  })

  test('meanwhile somebody changed the same place there: a yes brings nothing in before a person decided', async () => {
    const { main, form } = await start('Meanwhile')
    await p.protect(main, main, olivia)
    await p.save(form, [AGENT({ title: 'Form', model: 'main' })])
    const asked = await p.bring(form, main)
    await p.save(main, [AGENT({ title: 'Main', model: 'main' })], olivia)
    expect((await p.get(main, asked.id)).stale).toBe('conflicts')
    expect(refused(await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 1 }), 409, 'conflict').reason).toBe('newer_version')
    const { conflicts } = refused(await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 2 }), 409, 'conflict')
    // a yes that brought nothing in is none
    expect((await p.get(main, asked.id)).promotion.answers).toEqual([])
    await p.step(main, asked.id, 'renew', mia, { version: 2, target: 2, decisions: decide(conflicts, 'mine') })
    const done = StudioPromotion.parse((await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 2 })).body)
    expect(done).toMatchObject({ state: 'done', decided: 1 })
    expect((await p.files(main))[AGENT({}).path]).toBe(AGENT({ title: 'Form', model: 'main' }).content)
    // Mia decided whose words stand there, so she is one of those who wrote it
    expect(StudioReleasePage.parse(await s.ok(adam, 'GET', `/projects/${main}/release`)).editors.people.map(({ person }) => person.id).sort()).toEqual([eddie.userId, mia.userId, olivia.userId].sort())
  })

  test('whoever has to say yes sees what was decided, and a newer version asks again only about what is new', async () => {
    const { main, form } = await start('Seen')
    await p.protect(main, main, olivia)
    await p.save(main, [AGENT({ title: 'Main', model: 'main' })], olivia)
    await p.save(form, [AGENT({ title: 'Form', model: 'main' })])
    const { conflicts } = await p.look(form, main)
    const asked = await p.bring(form, main, eddie, { decisions: decide(conflicts, 'mine') })
    expect(asked).toMatchObject({ state: 'asked', decided: 1 })
    // by itself the place is open; with the one that waits it is decided, and says whose words stand there
    expect(await p.look(form, main, adam)).toMatchObject({ open: 1, decided: 0, chosen: [], waits: asked.id })
    const seen = await p.look(form, main, adam, { waiting: asked.id })
    expect(seen).toMatchObject({ open: 0, decided: 1, chosen: decide(conflicts, 'mine') })
    expect(seen.needs.yes).toMatchObject({ because: ['protected'] })
    const words = async (body: Record<string, unknown>) => (await s.ok(adam, 'POST', `/projects/${form}/promotions/files`, { into: main, paths: [AGENT({}).path], ...body })).after[0].content
    expect([await words({ waiting: asked.id }), await words({})]).toEqual([AGENT({ title: 'Form', model: 'main' }).content, AGENT({ title: 'Main', model: 'main' }).content])
    // what this person says now goes before what was decided
    expect(await words({ waiting: asked.id, decisions: decide(conflicts, 'theirs') })).toBe(AGENT({ title: 'Main', model: 'main' }).content)
    const changed = async (body: Record<string, unknown>) => StudioComparison.parse(await s.ok(adam, 'POST', `/projects/${form}/promotions/compare`, { into: main, ...body })).unreadable.map(({ file }) => file)
    expect([await changed({ waiting: asked.id }), await changed({})]).toEqual([[AGENT({}).path], []])

    // Eddie changes something else: the place stays decided, and nobody is asked about it twice
    await p.save(form, [doc('new', 'New.\n')])
    expect(StudioPromotion.parse((await p.step(main, asked.id, 'renew', eddie, { version: 3, target: 2 })).body)).toMatchObject({ state: 'asked', decided: 1, source: { version: 3 } })
    // he changes this place: what was decided was about other words
    await p.save(form, [AGENT({ title: 'Better', model: 'main' })])
    const open = refused(await p.step(main, asked.id, 'renew', eddie, { version: 4, target: 2 }), 409, 'conflict')
    expect(open).toMatchObject({ reason: 'both_changed', open: 1 })
    expect(StudioPromotion.parse((await p.step(main, asked.id, 'renew', eddie, { version: 4, target: 2, decisions: decide(open.conflicts, 'mine') })).body)).toMatchObject({ decided: 1, source: { version: 4 } })
    const done = StudioPromotion.parse((await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 2 })).body)
    expect([done.state, (await p.files(main))[AGENT({}).path]]).toEqual(['done', AGENT({ title: 'Better', model: 'main' }).content])
  })

  test('one that waits somewhere else says nothing about these two branches', async () => {
    const { main, form } = await start('Elsewhere')
    const other = await start('Elsewhere too')
    for (const [to, from] of [[main, form], [other.main, other.form]] as const) {
      await p.protect(to, to, olivia)
      await p.save(from, [AGENT({ title: 'X', model: 'main' })])
    }
    const [asked, elsewhere] = [await p.bring(form, main), await p.bring(other.form, other.main)]
    refused(await s.call(eddie, 'POST', `/projects/${form}/promotions/look`, { into: main, waiting: elsewhere.id }), 404, 'not_found')
    refused(await s.call(eddie, 'POST', `/projects/${main}/promotions/look`, { into: form, waiting: asked.id }), 404, 'not_found')
    refused(await s.call(eddie, 'POST', `/projects/${form}/promotions/look`, { into: main, waiting: 'x' }), 400, 'validation_failed')
  })

  test('whoever asked takes it back, once', async () => {
    const { main, form } = await start('Taken back')
    await p.protect(main, main, olivia)
    await p.save(form, [AGENT({ title: 'X', model: 'main' })])
    const asked = await p.bring(form, main)
    for (let press = 0; press < 2; press++) expect(StudioPromotion.parse((await p.step(form, asked.id, 'withdraw')).body)).toMatchObject({ state: 'withdrawn', ended: { by: { id: eddie.userId } } })
    expect(refused(await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 1 }), 409, 'conflict').reason).toBe('ended')
    expect((await recorded('studio.promotion.ended', main)).length).toBe(1)
    await p.bring(form, main)
  })
})

describe('a locked branch', () => {
  const lock = async (id: string, path = ''): Promise<string> =>
    StudioLocks.parse(await s.ok(olivia, 'POST', `/projects/${id}/locks`, { path, reason: 'The audit looks at it.' })).open.find((one) => one.path === path)!.id
  const unlock = (id: string, lockId: string) => s.ok(olivia, 'POST', `/projects/${id}/locks/${lockId}/unlock`)

  test('takes nothing in: not by bringing, not by a yes, not by bringing back. What waits stays as it was, and one may bring from it', async () => {
    const { main, form } = await start('Locked')
    const other = await p.branch(main, 'other-form')
    await p.save(form, [AGENT({ title: 'New', model: 'main' })])
    const [byProject, byFile] = [await lock(main), await lock(main, AGENT({}).path)]
    const before = await p.files(main)
    for (const held of [byProject, byFile]) {
      const { reason, lock: by } = refused(await p.ask(form, main), 409, 'conflict')
      expect([reason, by.id]).toEqual(['locked', held])
      await unlock(main, held)
    }
    expect((await s.ok(eddie, 'GET', `/projects/${main}/promotions`)).promotions).toEqual([])
    const done = await p.bring(form, main)

    const again = await lock(main)
    expect(refused(await p.step(main, done.id, 'undo', eddie, { target: 2 }), 409, 'conflict').reason).toBe('locked')
    // the other way nothing of the locked one changes
    await p.bring(main, other)
    await unlock(main, again)
    await p.undo(done)
    expect(await p.files(main)).toEqual(before)

    await p.protect(main, main, olivia)
    await p.save(form, [AGENT({ title: 'Newer', model: 'main' })])
    const asked = await p.bring(form, main)
    const last = await lock(main)
    expect(refused(await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 3 }), 409, 'conflict').reason).toBe('locked')
    expect((await p.get(main, asked.id)).promotion).toMatchObject({ state: 'asked', answers: [] })
    expect(await p.files(main)).toEqual(before)
    await unlock(main, last)
    expect(StudioPromotion.parse((await p.step(main, asked.id, 'answer', adam, { said: 'yes', target: 3 })).body)).toMatchObject({ state: 'done', target: { before: 3, version: 4 } })
  })
})

describe('who may, and what is no request', () => {
  test('a viewer looks and changes nothing, somebody of another organisation finds nothing', async () => {
    const { main, form } = await start('Roles')
    await p.save(form, [AGENT({ title: 'X', model: 'main' })])
    expect(await p.look(form, main, victor)).toMatchObject({ files: { total: 1 }, ways: { direct: 'rights', pull_request: 'rights' } })
    refused(await p.ask(form, main, victor), 403, 'forbidden')
    const done = await p.bring(form, main)
    expect((await p.get(main, done.id, victor)).may.undo).toBe(false)
    refused(await p.step(main, done.id, 'undo', victor, { target: 2 }), 403, 'forbidden')
    for (const answer of [await s.call(grace, 'GET', `/projects/${main}/promotions`), await s.call(grace, 'GET', `/projects/${main}/promotions/${done.id}`), await s.call(grace, 'POST', `/projects/${form}/promotions/look`, { into: main })]) refused(answer, 404, 'not_found')
  })

  test('a branch of another project, itself, a version that is not there, and a body that says nothing', async () => {
    const [{ main, form }, other] = [await start('Bodies'), await start('Other')]
    refused(await s.call(eddie, 'POST', `/projects/${form}/promotions/look`, { into: other.main }), 404, 'not_found')
    refused(await s.call(eddie, 'POST', `/projects/${form}/promotions/look`, { into: form }), 400, 'validation_failed')
    refused(await s.call(eddie, 'POST', `/projects/${form}/promotions/look`, { into: main, version: 9 }), 404, 'not_found')
    for (const body of [{}, { into: main }, { into: main, way: 'sideways', version: 1, target: 1 }, { into: main, way: 'direct', version: 1, target: 1, more: 1 }, { into: main, way: 'direct', version: '1', target: 1 }, { into: main, way: 'direct', version: 1, target: 1, message: 'x'.repeat(501) }, { into: main, way: 'direct', version: 1, target: 1, decisions: [{ file: 'a', path: [], what: 'file', seen: 'short', take: 'mine' }] }]) {
      expect(JSON.stringify(refused(await s.call(eddie, 'POST', `/projects/${form}/promotions`, body), 400, 'validation_failed'))).toMatch(/into|way|version|target|message|decisions|more/)
    }
    refused(await p.ask(form, main, eddie, { way: 'pull_request' }), 409, 'conflict')
    refused(await s.call(eddie, 'GET', `/projects/${main}/promotions?before=yesterday`), 400, 'validation_failed')
  })
})

describe('what went where', () => {
  test('from every branch the same list, the newest first, page by page, by words and by state', async () => {
    const { main, form } = await start('History')
    const ids: string[] = []
    for (let n = 1; n <= 5; n++) {
      await p.save(form, [AGENT({ title: `Step ${n}`, model: 'main' })])
      ids.unshift((await p.bring(form, main, eddie, { message: n === 3 ? 'The 100% one_x' : `Number ${n}` })).id)
      s.w.clock.now += 1_000
    }
    const all = await p.list(main, '', victor)
    expect([all.total, all.next, all.promotions.map(({ id }) => id)]).toEqual([5, null, ids])
    expect((await p.list(form)).promotions).toEqual(all.promotions)
    const page = await p.list(main, '?limit=2')
    expect([page.promotions.map(({ id }) => id), page.total]).toEqual([ids.slice(0, 2), 5])
    expect((await p.list(main, `?limit=2&before=${encodeURIComponent(page.next!)}`)).promotions.map(({ id }) => id)).toEqual(ids.slice(2, 4))
    for (const [search, found] of [['100%25', 1], ['one_x', 1], ['number', 4], ['new-form', 5], ['100%25%25', 0], ['%25', 1]] as const) expect([search, (await p.list(main, `?search=${search}`)).total]).toEqual([search, found])
    await p.undo(all.promotions[0]!)
    expect([(await p.list(main, '?state=undone')).total, (await p.list(main, '?state=done')).total, (await p.list(main, '?state=waits')).total]).toEqual([1, 4, 0])
  })

  test('1,000 of them: a page, the last page and a search in less than a second, and what changes for 200 files in less than two', async () => {
    const letters = (words: string) => Array.from({ length: 200 }, (_, at) => doc(`letter-${at}`, `${words} ${at}. `.repeat(40)))
    const { main, form } = await start('Years', [FILE, ...letters('Before')])
    for (let n = 1; n <= 4; n++) {
      await p.save(form, [doc(`note-${n}`, `Note ${n}`)])
      await p.bring(form, main, eddie, { message: `Number ${n}` })
      s.w.clock.now += 1_000
    }
    // each of the four once more for every month and day of years
    await s.w.t.admin`
      insert into studio_promotions (org_id, id, project_id, source_id, source_name, source_version, target_id, target_name, target_before, target_version, way, state, message, changed_count, asked_by, asked_at, ended_by, ended_at)
      select r.org_id, gen_random_uuid(), r.project_id, r.source_id, r.source_name, r.source_version, r.target_id, r.target_name, r.target_before, r.target_version, r.way, r.state, r.message || ' of ' || n, r.changed_count,
        r.asked_by, r.asked_at + n * interval '1 millisecond', r.ended_by, r.ended_at + n * interval '1 millisecond'
      from studio_promotions r cross join generate_series(1, 249) n where r.project_id = ${main}`
    await p.save(form, letters('After'))
    const [pages, looks]: [number[], number[]] = [[], []]
    const timed = async <T>(into: number[], work: () => Promise<T>): Promise<T> => {
      const from = performance.now()
      const value = await work()
      into.push(performance.now() - from)
      return value
    }
    let before = ''
    for (let nr = 0; nr < 20; nr++) {
      const page = await timed(pages, () => p.list(main, `?limit=50${before}`, victor))
      expect([page.total, page.promotions.length]).toEqual([1_000, 50])
      before = `&before=${encodeURIComponent(page.next ?? '')}`
    }
    for (const search of ['of 249', 'Number 3', 'nobody wrote this']) await timed(pages, () => p.list(main, `?search=${encodeURIComponent(search)}`, victor))
    for (let nr = 0; nr < 5; nr++) expect((await timed(looks, () => p.look(form, main))).files.total).toBe(200)
    const [p95, look] = [pages.toSorted((a, b) => a - b)[Math.ceil(pages.length * 0.95) - 1]!, Math.max(...looks)]
    console.log(`1,000 entries: p95 of a page ${Math.round(p95)} ms. 200 files: ${looks.map(Math.round).join(', ')} ms`)
    expect(p95).toBeLessThan(1_000)
    expect(look).toBeLessThan(2_000)
  })

  test('the branch that came is deleted: the list still names it, and what it brought is there', async () => {
    const { main, form } = await start('Gone')
    await p.save(form, [AGENT({ title: 'X', model: 'main' })])
    const done = await p.bring(form, main)
    expect((await s.call(eddie, 'DELETE', `/projects/${main}/branches/${form}?version=2`)).status).toBe(204)
    expect((await p.list(main)).promotions[0]).toMatchObject({ id: done.id, source: { id: null, name: 'new-form' } })
    await p.undo(done)
    expect((await p.files(main))[AGENT({}).path]).toBe(AGENT({ title: 'Clerk', model: 'main' }).content)
  })
})

describe('what people did with it', () => {
  test('is in their own export, without the names of a project that is shut to them now', async () => {
    const mine = await s.member('nia', 'editor')
    const { main, form } = await start('Exported')
    await p.protect(main, main, olivia)
    await p.save(form, [TABLE(100, 40)])
    const { id } = await p.bring(form, main, mine, { message: 'A better table' })
    expect((await p.step(main, id, 'withdraw', mine)).status).toBe(200)
    const partsOf = async (person: Person) => {
      const files: Record<string, unknown> = {}
      await studioPersonalPart({ db: s.w.t.db, userId: person.userId, archive: { addRedactedJson: (name: string, value: unknown) => { files[name] = value } }, count: () => {} } as unknown as ExportPartContext)
      return files['studio-promotions.json'] as Array<Record<string, unknown>>
    }
    const same = { orgId: s.A, projectId: main, id, project: 'Exported', from: 'new-form', into: 'main', at: expect.any(String) }
    expect(await partsOf(mine)).toEqual([{ ...same, step: 'asked', words: 'A better table' }, { ...same, step: 'taken_back', words: null }])
    const again = await p.bring(form, main, mine)
    expect((await p.step(main, again.id, 'answer', olivia, { said: 'yes', note: 'I read it', target: await p.newest(main) })).status).toBe(200)
    expect((await partsOf(olivia)).filter((one) => one.id === again.id).map(({ step, words }) => [step, words]).sort()).toEqual([['brought_in', null], ['said_yes', 'I read it']])
    await s.shut(main)
    expect((await partsOf(mine)).map(({ project, from, into }) => [project, from, into])).toEqual([[null, null, null], [null, null, null], [null, null, null]])
  })

  test('a person who decided about a place and leaves for good is nobody whom one can name any more, and still counts as somebody else', async () => {
    const gone = await s.member('gone', 'editor')
    const { main, form } = await start('Decided')
    await p.save(form, [TABLE(100, 40)])
    await p.save(main, [TABLE(100, 30)])
    const { id } = await p.bringWith(form, main, 'mine', gone)
    await forgetWriter(s.w.t.db, gone.userId)
    expect((await s.w.t.admin`select to_jsonb(deciders) as deciders from studio_promotions where id = ${id}`)[0]).toEqual({ deciders: [null] })
    expect((await p.list(main)).promotions[0]).toMatchObject({ id, decided: 1 })
    const { editors } = StudioReleasePage.parse(await s.ok(adam, 'GET', `/projects/${main}/release`))
    expect([editors.people.map(({ person }) => person.id), editors.unknown]).toEqual([expect.arrayContaining([eddie.userId, gone.userId]), [3]])
    // and another branch that gets it says so too
    const old = await p.branch(main, 'old', eddie, { version: 1 })
    await p.bring(main, old)
    expect((await s.w.t.admin`select to_jsonb(written_by) as writers from studio_versions where project_id = ${old} and version = 2`)[0].writers).toEqual(expect.arrayContaining([null, eddie.userId]))
  })
})
