/**
 * Whom a note on a picture can name, who hears of it, and how many notes are open (FLW-8) on PostgreSQL through platform-api. Run by
 * `bun run test:platform studio/notes`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioNotePeople, StudioProject, StudioProjectList, StudioSaved, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { closePackageReading } from '../../reading/index.ts'

setDefaultTimeout(120_000)

const KEY = 'studio.gaps.flw'
let s: AccessWorld
let [olivia, eddie, victor, mia] = [] as unknown as [Person, Person, Person, Person]
let own = ''
async function open(isOpen: boolean): Promise<void> {
  await s.w.t.admin`delete from feature_flags where key = ${KEY}`
  await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${KEY}, ${{ enabled: isOpen, ...(isOpen && { percent: 100 }) }}::jsonb, now(), 'test')`
  await s.w.deps.flags.refresh()
}
beforeAll(async () => {
  s = await accessWorld('notes')
  const { owner, editor, viewer } = s.c.members.A
  ;[olivia, eddie, victor] = [owner, editor, viewer]
  mia = await s.member('mia', 'editor')
  await s.w.t.admin`update users set display_name = 'Eddie Editor' where id = ${eddie.userId}`
  await s.w.t.admin`update users set display_name = 'Victor ] Vié 🧾' where id = ${victor.userId}`
  own = 'Eddie Editor'
  await open(true)
}, 180_000)
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.w.t.admin`delete from notifications`
  await open(true)
})
afterAll(async () => {
  closePackageReading()
  await s?.close()
}, 60_000)

const names = (...people: Person[]) => people.map(({ userId }) => `@[Somebody](user:${userId})`).join(' ')
const note = (id: string, text: string, more: Record<string, unknown> = {}): StudioFileInput => ({
  path: `notes/${id}.yaml`, content: JSON.stringify({ id, text, at: { workflow: 'pay', x: 1, y: 2 }, by: own, on: '2026-12-28', ...more }, null, 2),
})
const project = async (id: string, who = eddie) => StudioProject.parse(await s.ok(who, 'GET', `/projects/${id}`))
const save = async (id: string, files: StudioFileInput[], who = eddie, deleted: string[] = []) => {
  const answer = await s.call(who, 'POST', `/projects/${id}/versions`, { base: (await project(id, who)).version, files, deleted })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioSaved.parse(answer.body)
}
const told = async () => (await s.w.t.admin`select user_id::text as who, payload from notifications where type = 'studio.note.named' order by created_at, user_id`) as Array<{ who: string; payload: Record<string, unknown> }>
const whoIsTold = async () => (await told()).map(({ who }) => who).sort()
const find = async (id: string, q = '', who = eddie) => StudioNotePeople.parse(await s.ok(who, 'GET', `/projects/${id}/notes/people?q=${encodeURIComponent(q)}`)).people
const refused = async (who: Person | null, id: string, q = '') => {
  const { status, body } = await s.call(who, 'GET', `/projects/${id}/notes/people${q}`)
  return [status, body.error.code, body.error.details?.reason ?? null]
}

describe('whom a note can name', () => {
  test('everybody in the organisation while the project is open to all, and only those who are let in when it is not', async () => {
    const id = await s.project('Bills')
    const everybody = (await find(id)).map((one) => one.id)
    expect(everybody).toEqual(expect.arrayContaining([olivia, eddie, victor, mia].map(({ userId }) => userId)))
    for (const other of Object.values(s.c.members.B)) expect(everybody).not.toContain(other.userId)
    expect(await find(id, 'EDDIE ed')).toEqual([{ id: eddie.userId, name: 'Eddie Editor' }])
    expect((await find(id, 'Vié 🧾')).map((one) => one.id)).toEqual([victor.userId])
    // what searches for everything in SQL is only a letter here
    for (const q of ['%', '_', '\\', "'; drop table users; --"]) expect(await find(id, q)).toEqual([])

    await s.shut(id, [[victor, 'look']])
    expect((await find(id)).map((one) => one.id).sort()).toEqual([eddie.userId, victor.userId].sort())
    expect(await find(id, 'mia')).toEqual([])
  })

  test('a Viewer, a person of another organisation, somebody shut out, nobody at all, and with the switch off: nobody is named', async () => {
    const id = await s.project('Bills')
    expect(await refused(victor, id)).toEqual([403, 'forbidden', null])
    expect((await refused(s.c.members.B.owner, id))[0]).toBe(404)
    expect((await refused(null, id))[0]).toBe(401)
    expect((await refused(eddie, Bun.randomUUIDv7()))[0]).toBe(404)
    expect((await refused(eddie, id, `?q=${'a'.repeat(101)}`))[0]).toBe(400)
    await s.shut(id)
    expect((await refused(mia, id))[0]).toBe(404)
    await open(false)
    expect((await refused(eddie, id))[0]).toBe(403)
    await open(true)
    await s.ok(eddie, 'DELETE', `/projects/${id}`)
    expect((await refused(eddie, id))[0]).toBe(404)
  })
})

describe('who hears of it', () => {
  test('whoever is named, once for each note, and never the person who wrote it', async () => {
    const id = await s.project('Bills')
    const first = `Is the limit right? ${names(olivia, eddie, victor)}`
    await save(id, [note('limit', first)])
    expect(await whoIsTold()).toEqual([olivia.userId, victor.userId].sort())
    expect((await told())[0]!.payload).toEqual({ projectId: id, noteId: 'limit', name: 'Bills', actorName: own })
    // Its words are only read beside the picture
    expect(JSON.stringify(await told())).not.toContain('limit right')

    await s.w.t.admin`delete from notifications`
    await save(id, [note('limit', `${first} Please look today.`, { colour: 'red' })])
    await save(id, [note('limit', first, { answers: [{ text: `${names(olivia)} yes`, by: own, on: '2026-12-29' }] })])
    expect(await told()).toEqual([])
    // Mia is new in it, in an answer, and Olivia by another note
    await save(id, [note('limit', first, { answers: [{ text: `${names(olivia)} yes`, by: own, on: '2026-12-29' }, { text: `${names(mia)} and you?`, by: own, on: '2026-12-29' }] }), note('other', names(olivia))])
    expect((await told()).map(({ who, payload }) => [who, payload.noteId]).sort()).toEqual([[mia.userId, 'limit'], [olivia.userId, 'other']].sort())
  })

  test('nobody who cannot see the project: shut out, of another organisation, gone, or made up', async () => {
    const id = await s.project('Bills')
    await s.shut(id, [[victor, 'look']])
    const made = '0193f1a0-0000-7000-8000-000000000009'
    await save(id, [note('a', `${names(mia, victor, s.c.members.B.owner)} @[Nobody](user:${made}) @[Broken](user:not-an-id)`)])
    expect(await whoIsTold()).toEqual([victor.userId])
  })

  test('not from a file that somebody takes in: its authors asked long ago', async () => {
    const id = await s.project('Bills')
    await save(id, [note('theirs', names(olivia), { by: 'Petra Müller', on: '2025-01-05' })])
    expect(await told()).toEqual([])
    // Somebody who names another person in the text of a colleague means it now
    await save(id, [note('theirs', `${names(olivia)} ${names(victor)}`, { by: 'Petra Müller', on: '2025-01-05' })])
    expect(await whoIsTold()).toEqual([victor.userId])
  })

  test('not for a save that stores nothing, for a note that nobody can read, for another file, or with the switch off', async () => {
    const id = await s.project('Bills')
    await save(id, [{ path: 'notes/broken.yaml', content: `id: broken\ntext: ["${names(olivia)}"]\nat: 7\n` }, { path: 'skills/ask/SKILL.md', content: `---\nname: ask\ndescription: Ask somebody\n---\nAsk ${names(olivia)}\n` }])
    expect(await told()).toEqual([])
    await open(false)
    await save(id, [note('off', names(olivia))])
    await open(true)
    expect(await told()).toEqual([])
    const again = await save(id, [note('off', names(olivia))])
    expect([again.saved, await told()]).toEqual([false, []])
  })

  test('a save with many notes tells of twenty, and a save that is refused of none', async () => {
    const id = await s.project('Bills')
    const { version } = await project(id)
    await save(id, Array.from({ length: 25 }, (_, n) => note(`n-${n}`, names(olivia))))
    const rows = await told()
    const notes = new Set(rows.map(({ payload }) => payload.noteId))
    expect(rows.every(({ who }) => who === olivia.userId)).toBe(true)
    expect(notes.size).toBeLessThanOrEqual(20)
    await s.w.t.admin`delete from notifications`
    // Mia changes the same note from an older version
    const late = await s.call(mia, 'POST', `/projects/${id}/versions`, { base: version, files: [note('n-1', `Another text ${names(victor)}`)], deleted: [] })
    expect([late.status, await told()]).toEqual([409, []])
  })
})

describe('how many notes are open', () => {
  const count = async (id: string, who = victor) => StudioProjectList.parse(await s.ok(who, 'GET', '/projects')).projects.find((one) => one.id === id)?.openNotes

  test('the list of projects counts the open ones, however their files are written', async () => {
    const id = await s.project('Bills')
    expect(await count(id)).toBeUndefined()
    const plain = (name: string, more: string): StudioFileInput => ({ path: `notes/${name}.yaml`, content: `id: ${name}\ntext: |\n  The case is\n  closed: no, it is not.\nat: { workflow: pay, x: 1, y: 2 }\nby: ${own}\non: 2026-12-28\n${more}` })
    await save(id, [
      note('open', 'It says "closed": no.'), note('shut', 'Done', { closed: { by: own, on: '2026-12-29' } }), plain('text', ''), plain('text-shut', `closed: { by: ${own}, on: 2026-12-29 }\n`),
      plain('quoted', `"closed" : { by: ${own}, on: 2026-12-29 }\r\n`),
    ])
    expect(await count(id)).toBe(2)
    await save(id, [plain('text', `closed: { by: ${own}, on: 2026-12-29 }\n`)])
    expect(await count(id)).toBe(1)
    await save(id, [], eddie, ['notes/open.yaml'])
    expect(await count(id)).toBeUndefined()
  })

  test('nobody gets a number of a project that is shut to them, and nobody one while the switch is off', async () => {
    const id = await s.project('Bills')
    await save(id, [note('one', 'One')])
    await open(false)
    expect(await count(id)).toBeUndefined()
    await open(true)
    expect(await count(id)).toBe(1)
    await s.shut(id)
    expect(await count(id)).toBeUndefined()
    expect(await count(id, eddie)).toBe(1)
  })
})
