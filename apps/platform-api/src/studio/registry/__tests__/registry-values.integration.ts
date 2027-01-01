/**
 * BLD-3 (#2202) on PostgreSQL through platform-api: what people note about agents in their own words. The fields that an organisation fixes, who
 * changes which of them, two people at the same moment, a value that does not fit any more, a member who leaves, a project that is shut to somebody,
 * and notes that come in with a file. Run by `bun run test:platform studio/registry` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import {
  STUDIO_VALUES_LIMITS as V, StudioAgentNotes, StudioFieldKept, StudioFields, StudioRegistryConflict, StudioRegistryList, StudioValuesFileLooked, StudioValuesFileTaken, StudioValuesOffered, StudioValuesSet,
  type StudioAgentRef, type StudioFieldInput, type StudioProjectRight,
} from '@nexgile/platform-client'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { addMember, uniqueEmail, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { agent, names, OUTSIDE, registryWorld, type RegistryWorld } from './registry-world.ts'

setDefaultTimeout(60_000)

let r: RegistryWorld
let project: string
beforeAll(async () => { r = await registryWorld('registry-values') }, 120_000)
beforeEach(async () => {
  await r.empty()
  project = await r.project('Refunds', [agent('booker', 'Books'), agent('reader', 'Reads')])
})
afterAll(() => r?.w.close(), 60_000)

const ok = (answer: Answer, status = 200): Answer => {
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([status, expect.any(String)])
  return answer
}
const why = ({ status, body }: Answer): [number, unknown, unknown] => [status, body.error.code, body.error.details?.reason ?? body.error.details?.limit]
const says = ({ body }: Answer): string => body.error.message as string
const field = async (input: Partial<StudioFieldInput> & { name: string }, who = r.admin): Promise<StudioFieldKept> => StudioFieldKept.parse(ok(await r.call(who, 'POST', '/fields', { kind: 'text', ...input }), 201).body)
const fields = async (who = r.viewer) => StudioFields.parse(ok(await r.call(who, 'GET', '/fields')).body).fields
const book = (id = 'booker', of = project): StudioAgentRef => ({ projectId: of, agent: id })
const path = (of: StudioAgentRef): string => ('outsideId' in of ? `/outside/${of.outsideId}/notes` : `/agents/${of.projectId}/${of.agent}/notes`)
const notes = async (of = book(), who = r.viewer) => StudioAgentNotes.parse(ok(await r.call(who, 'GET', path(of))).body)
const noted = async (name: string, of = book()) => (await notes(of)).notes.find((note) => note.name === name)
const change = (of: StudioAgentRef, note: string, values: string[], revision = 0) => ({ of, note, values, revision })
const set = (who: Person, ...changes: Array<ReturnType<typeof change>>) => r.call(who, 'POST', '/values', { changes })
/** Whatever is there now. */
async function write(name: string, values: string[], of = book(), who = r.editor): Promise<void> {
  ok(await set(who, change(of, name, values, (await noted(name, of))?.revision ?? 0)))
}
const list = async (query: Record<string, string | readonly string[]> = {}, who = r.viewer): Promise<StudioRegistryList> => r.list(query, who)
const joined = async (role: 'admin' | 'editor' | 'viewer' = 'editor'): Promise<Person> => {
  const person = await r.w.signIn(uniqueEmail('joined'))
  await addMember(r.w, r.A, person, role)
  return person
}
const leaves = async (who: Person): Promise<void> => { expect((await r.w.call(r.owner, 'DELETE', `/api/v1/orgs/${r.A}/members/${who.userId}`)).status).toBe(204) }
const shut = async (id: string, people: ReadonlyArray<readonly [Person, StudioProjectRight]> = []): Promise<void> => {
  const ask = (method: string, rest: string, body: unknown) => r.w.call(r.editor, method, `/api/v1/orgs/${r.A}/studio/projects/${id}/access${rest}`, body)
  ok(await ask('PUT', '', { access: 'people', was: 'everyone' }))
  for (const [{ userId }, may] of people) ok(await ask('POST', '/people', { kind: 'person', id: userId, may }))
}

describe('a note of one agent', () => {
  test('is written, changed and taken away, with what it was before, who and when', async () => {
    expect(await notes()).toEqual({ notes: [], mayAdd: false, history: [] })
    expect((await notes(book(), r.editor)).mayAdd).toBe(true)
    expect(StudioValuesSet.parse(ok(await set(r.editor, change(book(), 'Asks before', ['Lena, when it is over 5,000 EUR']))).body)).toEqual({ changed: 1 })
    r.w.clock.now += 60_000
    ok(await set(r.admin, change(book(), 'asks  BEFORE', ['Nobody'], 1)))
    // the name stays as it was written first
    expect((await notes()).notes).toEqual([{
      field: null, name: 'Asks before', kind: 'text', choices: [], several: false, isRequired: false, changedBy: 'edit', mayChange: false, revision: 2,
      value: { values: ['Nobody'], person: null, problem: null, isCut: false, changedBy: { id: r.admin.userId, name: expect.any(String) }, changedAt: new Date(r.w.clock.now).toISOString() },
    }])
    ok(await set(r.editor, change(book(), 'Asks before', [], 2)))
    const { notes: left, history } = await notes()
    expect(left).toEqual([])
    expect(history.map(({ name, values, by }) => [name, values, by?.id])).toEqual([['Asks before', [], r.editor.userId], ['Asks before', ['Nobody'], r.admin.userId], ['Asks before', ['Lena, when it is over 5,000 EUR'], r.editor.userId]])
    expect(names(await list({ note: 'Asks before:' }))).toEqual(['Books', 'Reads'])
    // the record says that something was noted, and not what
    const told = await r.audits('studio.registry.noted')
    expect(told.slice(-3).map(({ actor }) => actor)).toEqual([r.editor.userId, r.admin.userId, r.editor.userId])
    expect(told.at(-1)!.details).toEqual({ agents: 1, projects: [project], what: ['notes'], notes: 1 })
    expect(JSON.stringify(told)).not.toMatch(/Asks before|Lena|Nobody/)
  })

  test('two people at the same moment: the second one hears whose note it is, and the same words twice are no mistake', async () => {
    ok(await set(r.editor, change(book(), 'Room', ['4711'])))
    const late = await set(r.admin, change(book(), 'Room', ['4712']))
    expect(why(late)).toEqual([409, 'conflict', 'changed'])
    expect(late.body.error.details).toMatchObject({ agents: [{ name: 'booker', by: { id: r.editor.userId } }], total: 1 })
    expect((await noted('Room'))?.value?.values).toEqual(['4711'])
    expect(StudioValuesSet.parse(ok(await set(r.admin, change(book(), 'Room', ['4711']))).body)).toEqual({ changed: 0 })
    const both = await Promise.all([set(r.editor, change(book(), 'Room', ['1'], 1)), set(r.admin, change(book(), 'Room', ['2'], 1))])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect((await notes()).history).toHaveLength(2)
  })

  test('a note that somebody took away can be noted again, by whoever sees nothing there, and with the number of before nobody writes over it', async () => {
    ok(await set(r.editor, change(book(), 'Room', ['4711'])))
    ok(await set(r.editor, change(book(), 'Room', [], 1)))
    ok(await set(r.admin, change(book(), 'Room', ['4712'])))
    expect(await noted('Room')).toMatchObject({ revision: 3, value: { values: ['4712'] } })
    expect(why(await set(r.editor, change(book(), 'Room', ['4713'], 1)))).toEqual([409, 'conflict', 'changed'])
    const late = await set(r.editor, change(book(), 'Room', ['4713']))
    expect(why(late)).toEqual([409, 'conflict', 'changed'])
    // it says what stands there now, and with that number the next try goes through
    const conflict = StudioRegistryConflict.parse(late.body.error.details)
    expect(conflict).toMatchObject({ total: 1, notes: [{ nth: 0, revision: 3, value: { values: ['4712'], changedBy: { id: r.admin.userId } } }] })
    ok(await set(r.editor, change(book(), 'Room', ['4713'], 3)))
  })

  test('letters of every writing, an emoji, markup and 2,000 characters stay as they are; more, nothing, hidden signs and a key are refused', async () => {
    const start = '漢字 Grüße 👩‍🚀 مرحبا <b>x</b> & "y"\n=1+1 '
    // a sign that takes two places is one
    const long = `${start}${'ß'.repeat(V.text - [...start].length)}`
    ok(await set(r.editor, change(book(), 'Ümläute 漢字', [long])))
    const one = (await noted('Ümläute 漢字'))!
    expect([one.value!.values, one.value!.isCut]).toEqual([[long], false])
    // the list shows its beginning
    const [row] = (await list({ search: 'Books', columns: ['note:ümläute 漢字'] })).items
    expect(row!.notes).toMatchObject([{ name: 'Ümläute 漢字', value: { isCut: true } }])
    expect([...row!.notes[0]!.value!.values[0]!]).toHaveLength(V.shown)
    const refused = async (name: string, values: string[]) => why(await set(r.editor, change(book(), name, values))).slice(0, 2)
    expect(await refused('Text', [`${long}y`])).toEqual([400, 'validation_failed'])
    expect(await refused('x'.repeat(V.name + 1), ['y'])).toEqual([400, 'validation_failed'])
    expect(await refused('  ', ['y'])).toEqual([400, 'validation_failed'])
    expect(await refused('Text', ['a\u202Eb'])).toEqual([400, 'validation_failed'])
    expect(await refused('a:b\u0000', ['y'])).toEqual([400, 'validation_failed'])
    expect(await refused('Text', ['one', 'two'])).toEqual([400, 'validation_failed'])
    const key = await set(r.editor, change(book(), 'Text', [`sk-ant-${'a1B2'.repeat(12)}`]))
    expect([...why(key), says(key).includes('sk-ant')]).toEqual([400, 'validation_failed', 'secret', false])
    expect((await notes()).notes).toHaveLength(1)
  })

  test('30 of its own, and not one more; one that has more already can be changed all the same', async () => {
    ok(await set(r.editor, ...Array.from({ length: V.own }, (_, n) => change(book(), `Note ${n}`, ['x']))))
    expect((await notes(book(), r.editor)).mayAdd).toBe(false)
    expect(why(await set(r.editor, change(book(), 'One more', ['x'])))).toEqual([422, 'limit_reached', 'studio_agent_notes'])
    ok(await set(r.editor, change(book(), 'Note 0', ['y'], 1)))
    // one goes and one comes in the same request
    ok(await set(r.editor, change(book(), 'Note 1', [], 1), change(book(), 'One more', ['x'])))
    expect(why(await set(r.editor, change(book(), 'Note 1', ['x'], 2)))).toEqual([422, 'limit_reached', 'studio_agent_notes'])
    // of another agent there is room, and a field is beside them
    ok(await set(r.editor, change(book('reader'), 'Note 1', ['x'])))
    await field({ name: 'Cost centre' })
    ok(await set(r.editor, change(book(), 'Cost centre', ['4100'])))
  })

  test('all or none: an agent that is not there, one that nobody named, the same note twice, a field that is gone', async () => {
    const good = change(book(), 'Room', ['1'])
    expect(why(await set(r.editor, good, change(book('nobody'), 'Room', ['1']))).slice(0, 2)).toEqual([404, 'not_found'])
    expect(why(await set(r.editor, good, change({ outsideId: Bun.randomUUIDv7() }, 'Room', ['1']))).slice(0, 2)).toEqual([404, 'not_found'])
    expect(why(await set(r.editor, good, change(book(), ' room ', ['2'])))).toEqual([400, 'validation_failed', 'twice'])
    expect(why(await set(r.editor, good, change(book(), Bun.randomUUIDv7(), ['2'])))).toEqual([400, 'validation_failed', 'no_field'])
    expect((await notes()).history).toEqual([])
    for (const of of [book('nobody'), { outsideId: Bun.randomUUIDv7() }, book('booker', Bun.randomUUIDv7())]) expect((await r.call(r.viewer, 'GET', path(of))).status).toBe(404)
  })

  test('an agent of another platform has notes and fields too, and they go with it', async () => {
    const outsideId = ok(await r.call(r.editor, 'POST', '/outside', OUTSIDE), 201).body.item.outside.id as string
    await field({ name: 'Cost centre', isRequired: true })
    await write('Cost centre', ['4100'], { outsideId })
    await write('Contract', ['Until spring'], { outsideId })
    expect((await notes({ outsideId })).notes.map(({ name, value }) => [name, value?.values])).toEqual([['Cost centre', ['4100']], ['Contract', ['Until spring']]])
    expect(names(await list({ note: 'Cost centre:4100' }))).toEqual(['Travel desk'])
    expect(names(await list({ incomplete: 'yes' }))).toEqual(['Books', 'Reads'])
    expect((await r.audits('studio.registry.noted')).at(-1)!.details).toEqual({ agents: 1, projects: [], what: ['notes'], notes: 1 })
    expect((await r.call(r.editor, 'DELETE', `/outside/${outsideId}`)).status).toBe(204)
    expect(await r.w.t.admin`select 1 from studio_registry_values where org_id = ${r.A}`).toHaveLength(0)
    expect(await r.w.t.admin`select 1 from studio_registry_value_history where org_id = ${r.A}`).toHaveLength(0)
  })
})

describe('the fields of the organisation', () => {
  test('are made, changed and deleted by Owners and Admins alone, each with a line in the record without its name', async () => {
    const module = await field({ name: 'SAP module', kind: 'choice', choices: ['FI', 'HR', 'MM'] })
    expect(module).toEqual({ id: expect.any(String), name: 'SAP module', kind: 'choice', choices: ['FI', 'HR', 'MM'], several: false, isRequired: false, changedBy: 'edit', revision: 1 })
    for (const who of [r.editor, r.viewer]) {
      expect(why(await r.call(who, 'POST', '/fields', { name: 'x', kind: 'text' })).slice(0, 2)).toEqual([403, 'forbidden'])
      expect((await r.call(who, 'PATCH', `/fields/${module.id}`, { name: 'x', kind: 'text', revision: 1 })).status).toBe(403)
      expect((await r.call(who, 'DELETE', `/fields/${module.id}`)).status).toBe(403)
    }
    const changed = ok(await r.call(r.owner, 'PATCH', `/fields/${module.id}`, { name: 'SAP part', kind: 'choice', choices: ['FI', 'HR', 'MM', 'SD'], several: true, isRequired: true, changedBy: 'answers', revision: 1 })).body
    expect(changed).toEqual({ ...module, name: 'SAP part', choices: ['FI', 'HR', 'MM', 'SD'], several: true, isRequired: true, changedBy: 'answers', revision: 2 })
    expect(why(await r.call(r.admin, 'PATCH', `/fields/${module.id}`, { name: 'Late', kind: 'text', revision: 1 }))).toEqual([409, 'conflict', 'field_changed'])
    // what is there already is no mistake, also with the old number
    expect((await r.call(r.admin, 'PATCH', `/fields/${module.id}`, { name: 'SAP part', kind: 'choice', choices: ['FI', 'HR', 'MM', 'SD'], several: true, isRequired: true, changedBy: 'answers', revision: 1 })).status).toBe(200)
    expect((await r.call(r.admin, 'DELETE', `/fields/${module.id}`)).status).toBe(204)
    expect((await r.call(r.admin, 'DELETE', `/fields/${module.id}`)).status).toBe(404)
    expect((await r.call(r.viewer, 'GET', `/values?note=${module.id}`)).status).toBe(404)
    expect((await r.call(r.admin, 'PATCH', `/fields/${module.id}`, { name: 'x', kind: 'text', revision: 2 })).status).toBe(404)
    const told = (await r.audits('studio.registry.field_changed')).slice(-3)
    expect(told.map(({ actor, details }) => [actor, details.change, details.kind, details.changedBy])).toEqual([[r.admin.userId, 'made', 'choice', 'edit'], [r.owner.userId, 'changed', 'choice', 'answers'], [r.admin.userId, 'deleted', 'choice', 'answers']])
    expect(JSON.stringify(told)).not.toMatch(/SAP|FI/)
  })

  test.each([
    ['a choice without choices', { name: 'x', kind: 'choice' }], ['choices of a text', { name: 'x', kind: 'text', choices: ['a'] }], ['the same choice twice', { name: 'x', kind: 'choice', choices: ['FI', 'fi '] }], ['several of a number', { name: 'x', kind: 'number', several: true }],
    ['101 choices', { name: 'x', kind: 'choice', choices: Array.from({ length: 101 }, (_, n) => `c${n}`) }], ['no name', { name: ' ', kind: 'text' }], ['a colon in the name', { name: 'a:b', kind: 'text' }], ['a kind that is none', { name: 'x', kind: 'colour' }],
    ['a key as a choice', { name: 'x', kind: 'choice', choices: [`sk-ant-${'a1B2'.repeat(12)}`] }],
  ])('400 for %s', async (_what, body) => {
    expect(why(await r.call(r.admin, 'POST', '/fields', body)).slice(0, 2)).toEqual([400, 'validation_failed'])
    expect(await fields()).toEqual([])
  })

  test('30 fields, no two with one name', async () => {
    for (let n = 0; n < V.fields; n++) await field({ name: `Field ${n}` })
    expect(why(await r.call(r.admin, 'POST', '/fields', { name: 'field  0', kind: 'text' }))).toEqual([409, 'conflict', 'name_taken'])
    expect(why(await r.call(r.admin, 'POST', '/fields', { name: 'One more', kind: 'text' }))).toEqual([422, 'limit_reached', 'studio_registry_fields'])
  })

  test('each kind takes what it is, in every way in which people write it, and says how it wants it otherwise', async () => {
    for (const input of [{ name: 'Cases', kind: 'number' }, { name: 'Checked', kind: 'day' }, { name: 'Module', kind: 'choice', choices: ['FI', 'HR', 'Sales, abroad'], several: true }, { name: 'One', kind: 'choice', choices: ['yes', 'no'] }, { name: 'Contact', kind: 'person' }] as const) await field(input as never)
    ok(await set(r.editor, change(book(), 'Cases', ['12.400,50']), change(book(), 'Checked', ['12.5.2026']), change(book(), 'Module', ['hr', 'Sales, abroad']), change(book(), 'One', ['YES']), change(book(), 'Contact', [r.viewer.userId])))
    expect((await notes()).notes.map(({ name, kind, value }) => [name, kind, value!.person?.id ?? value!.values])).toEqual([
      ['Cases', 'number', ['12400.5']], ['Checked', 'day', ['2026-05-12']], ['Module', 'choice', ['HR', 'Sales, abroad']], ['One', 'choice', ['yes']], ['Contact', 'person', r.viewer.userId],
    ])
    const refused = async (name: string, ...values: string[]) => { const answer = await set(r.editor, change(book('reader'), name, values)); return [...why(answer), says(answer)] }
    expect(await refused('Cases', 'many')).toEqual([400, 'validation_failed', 'no_number', '"Cases" is a number. Write it like 1250.5, without a word beside it.'])
    expect(await refused('Cases', '1,250')).toEqual([400, 'validation_failed', 'no_number', expect.any(String)])
    expect(await refused('Checked', '05/12/2026')).toEqual([400, 'validation_failed', 'no_day', '"Checked" is a day. Write it like 2026-05-12.'])
    expect(await refused('Checked', '2026-02-30')).toEqual([400, 'validation_failed', 'no_day', expect.any(String)])
    expect(await refused('Module', 'XX')).toEqual([400, 'validation_failed', 'no_choice', '"Module" has only these choices: FI, HR, Sales, abroad.'])
    expect(await refused('One', 'yes', 'no')).toEqual([400, 'validation_failed', 'one_choice', expect.any(String)])
    // somebody of another organisation is nobody here
    expect(await refused('Contact', r.c.members.B.owner.userId)).toEqual([400, 'validation_failed', 'no_member', expect.any(String)])
    expect((await notes(book('reader'))).history).toEqual([])

    const left = async (note: string | string[]) => names(await list({ note }))
    for (const note of ['Cases:12400..12401', 'Cases:12.400,5', 'Cases:*', 'Checked:2026-05-12..2026-05-12', 'Checked:..2026-06-30', 'Module:HR', 'Module:sales, abroad', 'Module:~abroad', `Contact:${r.viewer.userId}`, 'One:yes']) expect([note, await left(note)]).toEqual([note, ['Books']])
    for (const note of ['Cases:', 'Checked:', 'Module:', 'Contact:']) expect([note, await left(note)]).toEqual([note, ['Reads']])
    for (const note of ['Cases:..12400', 'Checked:2026-05-13..', 'Module:FI', 'Cases:!', 'Nothing:*']) expect([note, await left(note)]).toEqual([note, []])
    // of one note one is enough, of several each
    expect(await left(['Module:FI', 'Module:HR'])).toEqual(['Books'])
    expect(await left(['Module:HR', 'Cases:..5'])).toEqual([])
    expect((await list({ note: `Contact:${r.viewer.userId}` })).people).toEqual([{ id: r.viewer.userId, name: expect.any(String) }])
  })

  test('what agents noted before belongs to the field from then on; what does not fit is named and stays; without the field it is their own again', async () => {
    await write('sap module', ['fi'])
    await write('SAP Module', ['Finance and more'], book('reader'))
    const made = await field({ name: 'SAP module', kind: 'choice', choices: ['FI', 'HR'] })
    expect(await fields()).toMatchObject([{ filled: 2, empty: 0, misfits: 1 }])
    expect(await noted('SAP module')).toMatchObject({ field: made.id, value: { values: ['FI'], problem: null } })
    expect(await noted('SAP module', book('reader'))).toMatchObject({ field: made.id, value: { values: ['Finance and more'], problem: 'no_choice' } })
    expect(names(await list({ note: `${made.id}:!` }))).toEqual(['Reads'])
    expect((await list({ note: 'SAP module:FI' })).choices.notes).toEqual([{ note: made.id, field: made.id, name: 'SAP module', kind: 'choice', filled: 2, empty: 0, misfits: 1 }])

    // a choice is taken out: the value stays, is named, and is there again with the choice
    const put = (more: object, revision: number) => r.call(r.admin, 'PATCH', `/fields/${made.id}`, { name: 'SAP module', kind: 'choice', choices: ['HR'], revision, ...more })
    ok(await put({}, 1))
    expect(await noted('SAP module')).toMatchObject({ value: { values: ['fi'], problem: 'no_choice' } })
    // a new name goes with its values, and a name that agents have already is refused
    await write('Room', ['1'])
    expect(why(await put({ name: 'room' }, 2))).toEqual([409, 'conflict', 'name_taken'])
    ok(await put({ name: 'Module', choices: ['FI', 'HR'] }, 2))
    expect(await noted('Module')).toMatchObject({ value: { values: ['FI'], problem: null } })
    expect(await noted('SAP module')).toBeUndefined()
    // the days before are there under the new name
    expect((await notes()).history.map(({ name }) => name).toSorted()).toEqual(['Module', 'Room'])
    // as a number none of it fits, and nothing is lost
    ok(await put({ name: 'Module', kind: 'number', choices: [] }, 3))
    expect(await fields()).toMatchObject([{ misfits: 2 }])

    expect((await r.call(r.admin, 'DELETE', `/fields/${made.id}`)).status).toBe(204)
    expect((await notes()).notes.map(({ field, name, kind, value }) => [field, name, kind, value!.values])).toEqual([[null, 'Module', 'text', ['fi']], [null, 'Room', 'text', ['1']]])
    // a filter by its id finds nothing any more, and one by its name goes on
    expect([names(await list({ note: `${made.id}:*` })), names(await list({ note: 'Module:*' }))]).toEqual([[], ['Books', 'Reads']])
    // several values of one note: one is enough. Several notes: each of them
    expect([names(await list({ note: ['Module:fi', 'Module:Finance and more'] })), names(await list({ note: ['Module:*', 'Room:*'] }))]).toEqual([['Books', 'Reads'], ['Books']])

    // a note that became one of every agent is written as that one was, also when it is its own again
    await write('cost CENTRE', ['4100'], book('reader'))
    const cost = await field({ name: 'Cost centre' })
    expect((await r.call(r.admin, 'DELETE', `/fields/${cost.id}`)).status).toBe(204)
    expect((await notes(book('reader'))).notes.map(({ name }) => name)).toEqual(['Cost centre', 'Module'])
  })
})

describe('who may do what', () => {
  test('a field that asks for the owner of the agent, or for an Owner or Admin of the organisation', async () => {
    await field({ name: 'Free' })
    await field({ name: 'Of the owner', changedBy: 'answers' })
    await field({ name: 'Of the admins', changedBy: 'manages' })
    const other = await joined()
    await r.note(['Books'], { owner: { kind: 'person', id: other.userId } })
    const may = async (who: Person, of = book()) => (await notes(of, who)).notes.map(({ mayChange }) => mayChange)
    expect([await may(r.viewer), await may(r.editor), await may(other), await may(other, book('reader')), await may(r.admin)]).toEqual([[false, false, false], [true, false, false], [true, true, false], [true, false, false], [true, true, true]])
    const tried = async (who: Person, name: string) => (await set(who, change(book(), name, [who.userId], (await noted(name))!.revision))).status
    for (const [who, right] of [[r.viewer, [403, 403, 403]], [r.editor, [200, 403, 403]], [other, [200, 200, 403]], [r.admin, [200, 200, 200]], [r.owner, [200, 200, 200]]] as const) {
      const got = [await tried(who, 'Free'), await tried(who, 'Of the owner'), await tried(who, 'Of the admins')]
      expect(got).toEqual([...right])
    }
    const refused = await set(r.editor, change(book(), 'Free', ['x'], 99), change(book(), 'Of the admins', ['x'], 99))
    expect([refused.status, says(refused)]).toEqual([403, 'Only an Owner or an Admin changes "Of the admins".'])
  })

  test('another organisation finds nothing, changes nothing, and nothing of ours is in its own list', async () => {
    const made = await field({ name: 'Secret field' })
    await write('Secret field', ['secret value'])
    const other = r.c.members.B.owner
    const theirs = (method: string, rest: string, body?: unknown) => r.w.call(other, method, `/api/v1/orgs/${r.c.orgB.id}/studio/registry${rest}`, body)
    const file = { fileName: 'a.csv', content: Buffer.from('Agent,Secret field\nbooker,x\n').toString('base64') }
    const all: Array<[string, string, unknown?]> = [
      ['GET', '/fields'], ['POST', '/fields', { name: 'x', kind: 'text' }], ['PATCH', `/fields/${made.id}`, { name: 'x', kind: 'text', revision: 1 }], ['DELETE', `/fields/${made.id}`], ['GET', path(book())], ['GET', '/values?note=Secret%20field'],
      ['POST', '/values', { changes: [change(book(), 'Secret field', ['x'], 1)] }], ['POST', '/values-file/look', file], ['POST', '/values-file', { ...file, columns: ['Secret field'], seen: 'x' }],
    ]
    for (const [method, rest, body] of all) {
      const answer = await r.call(other, method, rest, body)
      expect([rest, answer.status, /secret value/.test(answer.text)]).toEqual([rest, 404, false])
    }
    for (const [method, rest, body] of [all[2]!, all[3]!, all[4]!, all[6]!]) expect([rest, (await theirs(method, rest, body)).status]).toEqual([rest, 404])
    for (const rest of ['/fields', '/values?note=Secret%20field', '?note=Secret%20field:*']) expect((await theirs('GET', rest)).text).not.toMatch(/secret value|Secret field"/)
    expect(await noted('Secret field')).toMatchObject({ value: { values: ['secret value'] } })
  })

  test('a project that is shut to somebody: no note, no value, no number of it, and a new name moves it all the same', async () => {
    const payroll = await r.project('Payroll', [agent('paymaster', 'Paymaster')])
    const made = await field({ name: 'Cost centre', isRequired: true })
    await write('Cost centre', ['9999 salaries'], book('paymaster', payroll))
    await write('Salary note', ['hidden'], book('paymaster', payroll))
    await write('Cost centre', ['4100'])
    const looks = await joined() // an Editor of the organisation, who may only look at this project
    await shut(payroll, [[r.viewer, 'look'], [looks, 'look']])
    // an Owner who is nobody in this project
    for (const text of [(await r.call(r.owner, 'GET')).text, (await r.call(r.owner, 'GET', '/fields')).text, (await r.call(r.owner, 'GET', '/values?note=Cost%20centre')).text, (await r.call(r.owner, 'GET', '/csv?columns=note:Cost%20centre')).text]) expect(text).not.toMatch(/9999|Salary note|Paymaster/)
    expect(await fields(r.owner)).toMatchObject([{ filled: 1, empty: 1 }])
    expect(StudioValuesOffered.parse((await r.call(r.owner, 'GET', '/values?note=Cost%20centre')).body)).toEqual({ values: [{ value: '4100', label: '4100', count: 1 }], isCut: false, waiting: 0 })
    expect((await r.call(r.owner, 'GET', path(book('paymaster', payroll)))).status).toBe(404)
    expect((await set(r.owner, change(book('paymaster', payroll), 'Cost centre', ['x'], 1))).status).toBe(404)
    // who may only look sees them and changes none
    expect((await notes(book('paymaster', payroll), r.viewer)).notes.map(({ mayChange }) => mayChange)).toEqual([false, false])
    expect((await notes(book('paymaster', payroll), looks)).notes.map(({ mayChange }) => mayChange)).toEqual([false, false])
    for (const name of ['Cost centre', 'Salary note', 'A new one']) expect((await set(looks, change(book('paymaster', payroll), name, ['x'], name === 'A new one' ? 0 : 1))).status).toBe(403)
    // and with one that they may change beside it, neither is written
    expect((await set(looks, change(book(), 'Cost centre', ['4200'], 1), change(book('paymaster', payroll), 'Cost centre', ['x'], 1))).status).toBe(403)
    expect(await noted('Cost centre')).toMatchObject({ value: { values: ['4100'] } })
    ok(await r.call(r.owner, 'PATCH', `/fields/${made.id}`, { name: 'Cost unit', kind: 'text', isRequired: true, revision: 1 }))
    expect((await notes(book('paymaster', payroll), r.editor)).notes.map(({ name, value }) => [name, value!.values])).toEqual([['Cost unit', ['9999 salaries']], ['Salary note', ['hidden']]])
    // a name that only agents have there is refused without a word of them
    const taken = await r.call(r.owner, 'PATCH', `/fields/${made.id}`, { name: 'Salary note', kind: 'text', revision: 2 })
    expect([...why(taken), says(taken).includes('Payroll')]).toEqual([409, 'conflict', 'name_taken', false])
  })

  test('a member who leaves stays as a value that does not fit, and is chosen by nobody any more', async () => {
    const leaver = await joined()
    await field({ name: 'Contact', kind: 'person' })
    await write('Contact', [leaver.userId])
    await leaves(leaver)
    expect(await noted('Contact')).toMatchObject({ value: { person: { id: leaver.userId }, problem: 'no_member' } })
    expect(names(await list({ note: 'Contact:!' }))).toEqual(['Books'])
    expect(why(await set(r.editor, change(book('reader'), 'Contact', [leaver.userId])))).toEqual([400, 'validation_failed', 'no_member'])
  })

  test('their own export says which notes name somebody and named them once, and a deleted account takes the name out of all of them', async () => {
    const guest = await joined()
    await field({ name: 'Contact', kind: 'person' })
    await write('Contact', [guest.userId])
    await write('Contact', [guest.userId], book('reader'))
    await write('Contact', [], book('reader'))
    const parts: Record<string, unknown> = {}
    await studioPersonalPart({ db: r.w.t.db, userId: guest.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: () => {} } as unknown as ExportPartContext)
    const at = new Date(r.w.clock.now).toISOString()
    expect(parts['studio-agents.json']).toEqual([{ orgId: r.A, answersFor: [], views: [], namedIn: expect.arrayContaining([{ projectId: project, agent: 'booker', note: 'Contact', isNow: true, at }, { projectId: project, agent: 'reader', note: 'Contact', isNow: false, at }]) }])
    await r.w.t.admin`delete from users where id = ${guest.userId}`
    expect(await noted('Contact')).toMatchObject({ value: null })
    expect((await notes()).history).toMatchObject([{ person: null, values: [] }])
    expect(names(await list({ note: 'Contact:' }))).toEqual(['Books', 'Reads'])
  })

  test('to do: the fields that must be there and are empty, for whoever answers for the agent', async () => {
    const [centre, due] = [await field({ name: 'Cost centre', isRequired: true }), await field({ name: 'Contract', kind: 'day', isRequired: true, changedBy: 'manages' })]
    await r.note(['Books'], { owner: { kind: 'person', id: r.editor.userId } })
    expect((await list({}, r.editor)).todo).toEqual({
      total: 1, agents: [{ of: book(), name: 'Books', project: 'Refunds', fields: [{ id: centre.id, name: 'Cost centre', kind: 'text', mayChange: true }, { id: due.id, name: 'Contract', kind: 'day', mayChange: false }] }],
    })
    expect(await list()).toMatchObject({ todo: { total: 0, agents: [] }, named: { incomplete: 2 } })
    await write('Cost centre', ['4100'])
    await write('Contract', ['2027-01-31'], book(), r.admin)
    expect(await list({}, r.editor)).toMatchObject({ todo: { total: 0 }, named: { incomplete: 1 } })
    expect(names(await list({ incomplete: 'yes' }))).toEqual(['Reads'])
    // an agent that comes now has them to fill in too
    await r.save(project, 1, { files: [agent('new', 'New')] })
    expect((await list()).named.incomplete).toBe(2)
  })

  test('the values that agents have are offered, the most used first, with a search', async () => {
    const more = await r.project('More', Array.from({ length: 60 }, (_, n) => agent(`a${n}`, `Agent ${n}`)))
    ok(await set(r.editor, ...Array.from({ length: 60 }, (_, n) => change(book(`a${n}`, more), 'Team', [n < 5 ? 'Zeta' : `Team ${n}`])), change(book(), 'Team', ['A long text\nof two lines'])))
    const offered = async (query: string) => StudioValuesOffered.parse(ok(await r.call(r.viewer, 'GET', `/values?${query}`)).body)
    const all = await offered('note=team')
    expect([all.values[0], all.values.length, all.isCut]).toEqual([{ value: 'Zeta', label: 'Zeta', count: 5 }, Math.min(V.offered, 56), 56 > V.offered])
    expect((await offered('note=Team&search=TEAM%2059')).values).toEqual([{ value: 'Team 59', label: 'Team 59', count: 1 }])
    const made = await field({ name: 'Size', kind: 'choice', choices: ['small', 'large'] })
    expect((await offered(`note=${made.id}`)).values).toEqual([{ value: 'large', label: 'large', count: 0 }, { value: 'small', label: 'small', count: 0 }])
  })
})

describe('notes out of a file', () => {
  const sheet = (...rows: string[][]): string => rows.map((cells) => cells.map((cell) => (/[",\n;]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(',')).join('\n')
  const upload = (text: string | Uint8Array, fileName = 'notes.csv') => ({ fileName, content: Buffer.from(text).toString('base64') })
  const look = async (file: ReturnType<typeof upload>, columns?: string[], who = r.editor) => StudioValuesFileLooked.parse(ok(await r.call(who, 'POST', '/values-file/look', { ...file, ...(columns && { columns }) })).body)
  const take = (file: ReturnType<typeof upload>, columns: string[], seen: string, who = r.editor) => r.call(who, 'POST', '/values-file', { ...file, columns, seen })

  test('50 rows of which three are wrong: a look says which and changes nothing, then 47 are taken in', async () => {
    const many = await r.project('Many', Array.from({ length: 50 }, (_, n) => agent(`a${n}`, `Agent ${n}`)))
    await field({ name: 'SAP module', kind: 'choice', choices: ['FI', 'HR'] })
    await field({ name: 'Checked', kind: 'day' })
    await write('SAP module', ['HR'], book('a1', many))
    const rows = Array.from({ length: 50 }, (_, n) => [`a${n}`, 'Many', n === 7 ? 'XX' : 'fi', n === 9 ? '05/12/2026' : '2026-05-12', `Words ${n}`])
    rows[20]![0] = 'nobody'
    const file = upload(sheet(['File name', 'Project', 'SAP module', 'Checked', 'Remark'], ...rows))
    const first = await look(file)
    expect(first.columns).toEqual([
      { name: 'File name', is: 'agent', isTaken: false }, { name: 'Project', is: 'project', isTaken: false }, { name: 'SAP module', is: 'note', isTaken: true }, { name: 'Checked', is: 'note', isTaken: true }, { name: 'Remark', is: 'new', isTaken: false },
    ])
    expect(first).toMatchObject({ rows: 50, right: 47, wrong: 3, agents: 47, changes: 94, writesOver: 1 })
    // the row is the one of the sheet, with the names of the columns as the first
    expect(first.wrongRows).toEqual([
      { row: 9, agent: 'a7', column: 'SAP module', value: 'XX', problem: 'no_choice' }, { row: 11, agent: 'a9', column: 'Checked', value: '05/12/2026', problem: 'no_day' }, { row: 22, agent: 'nobody', column: null, value: null, problem: 'no_agent' },
    ])
    expect(first.first[0]).toEqual({ agent: 'Agent 0', note: 'SAP module', before: null, after: 'FI' })
    expect((await notes(book('a0', many))).notes.every(({ value }) => value === null)).toBe(true)

    const columns = ['SAP module', 'Checked', 'Remark']
    const second = await look(file, columns)
    expect(second).toMatchObject({ changes: 141, right: 47 })
    // what was seen before is something else
    expect(why(await take(file, columns, first.seen!))).toEqual([409, 'conflict', 'other_values'])
    expect(StudioValuesFileTaken.parse(ok(await take(file, columns, second.seen!)).body)).toEqual({ changed: 141, agents: 47, wrong: 3 })
    expect((await notes(book('a1', many))).notes.map(({ name, value }) => [name, value!.values])).toEqual([['SAP module', ['FI']], ['Checked', ['2026-05-12']], ['Remark', ['Words 1']]])
    expect((await notes(book('a1', many))).history.map(({ byFile, values }) => [byFile, values])).toContainEqual([true, ['FI']])
    for (const id of ['a7', 'a9', 'a20']) expect((await notes(book(id, many))).history).toEqual([])
    expect((await r.audits('studio.registry.noted')).at(-1)!.details).toEqual({ agents: 47, projects: [many], what: ['notes'], notes: 141, byFile: true })
    // the same file again changes nothing
    expect(await look(file, columns)).toMatchObject({ changes: 0, right: 47, seen: null })
    expect(why(await take(file, columns, second.seen!))).toEqual([409, 'conflict', 'other_values'])
  })

  test('an agent with one name in two projects needs its project, one of another platform its name, and an empty cell changes nothing', async () => {
    await r.project('Second', [agent('booker', 'Books')])
    ok(await r.call(r.editor, 'POST', '/outside', OUTSIDE), 201)
    await write('Room', ['1'])
    const file = upload(sheet(['Agent', 'Project', 'Room'], ['booker', '', '2'], ['Books', 'refunds', ''], ['BOOKER', 'Second', '3'], ['Travel desk', '', '4'], ['booker', 'Second', '5'], ['', '', '6'], ['', '', ''], ['reader', 'Second', '7']))
    const looked = await look(file)
    expect(looked.wrongRows.map(({ row, problem }) => [row, problem])).toEqual([[2, 'several_agents'], [6, 'twice'], [7, 'no_name'], [9, 'no_agent']])
    expect(looked).toMatchObject({ rows: 7, right: 3, wrong: 4, changes: 2, agents: 2 })
    ok(await take(file, ['Room'], looked.seen!))
    expect((await noted('Room'))?.value?.values).toEqual(['1'])
    expect(names(await list({ note: ['Room:3', 'Room:4'] }))).toEqual(['Books', 'Travel desk'])
  })

  test('the file of the list itself comes back in, with an Excel workbook as well as with semicolons', async () => {
    await field({ name: 'Cases', kind: 'number' })
    await field({ name: 'Contact', kind: 'person' })
    await write('Cases', ['1250.5'])
    await write('Contact', [r.viewer.userId])
    const saved = ok(await r.call(r.viewer, 'GET', '/csv?columns=note:Cases&columns=note:Contact')).text
    const same = await look(upload(saved))
    expect([same.columns.filter(({ isTaken }) => isTaken).map(({ name }) => name), same.wrong, same.changes]).toEqual([['Cases', 'Contact'], 0, 0])
    // everything that the list writes itself is known, and offered to nobody as a new note
    expect(same.columns.filter(({ is }) => is === 'new' || is === 'no_name')).toEqual([])

    const german = await look(upload(`\uFEFFAgent;Cases;Contact\r\nreader;"1.250,75";${r.editor.email.toUpperCase()}\r\n`))
    expect([german.wrong, german.first]).toEqual([0, [{ agent: 'Reads', note: 'Cases', before: null, after: '1250.75' }, { agent: 'Reads', note: 'Contact', before: null, after: expect.any(String) }]])

    const workbook = excelFile({ sheets: [{ name: 'Notes', rows: [['Agent', 'Cases', 'Größe 漢字'], ['reader', 1250.75, 'groß & 漢']] }] })
    const [excel, columns] = [upload(workbook, 'notes.xlsx'), ['Cases', 'Größe 漢字']]
    const looked = await look(excel, columns)
    expect([looked.wrong, looked.first.map(({ note, after }) => [note, after])]).toEqual([0, [['Cases', '1250.75'], ['Größe 漢字', 'groß & 漢']]])
    ok(await take(excel, columns, looked.seen!))
    expect((await notes(book('reader'))).notes.map(({ name, value }) => [name, value?.values ?? null])).toEqual([['Cases', ['1250.75']], ['Contact', null], ['Größe 漢字', ['groß & 漢']]])
  })

  test.each(['comma', 'semicolon', 'semicolon_point'])('the saved list changes nothing when it comes back in, whatever stands in the notes (%s)', async (separator) => {
    const odd = ['+49 30 23125 0', '-', '- by hand', '=SUM(A1)', '@desk', "'=1", "'quoted'", '5.1', '1.2.0', '007', 'MAR-1', 'a, b; "c"', 'two\nlines', '1,250', '漢字 שלום 👩‍👩‍👧', '12345678901234567890']
    const many = await r.project('Odd', odd.map((_, n) => agent(`odd${n}`, `Odd ${n}`)))
    for (const [n, value] of odd.entries()) await write('Words', [value], book(`odd${n}`, many))
    for (const name of ['+Plus', 'Model', 'Platform', 'Tags', 'Name']) await write(name, [`of ${name}`])
    await field({ name: 'Amount', kind: 'number' })
    await field({ name: 'Towns', kind: 'choice', choices: ['Bath', 'Bath, Maine', 'York'], several: true })
    for (const [n, value] of ['1.125', '-12.345', '1250.5', '0.5'].entries()) await write('Amount', [value], book(`odd${n}`, many))
    await write('Towns', ['Bath, Maine', 'York'])
    const saved = ok(await r.call(r.editor, 'GET', `/csv?separator=${separator}`)).text
    const looked = await look(upload(saved))
    expect([looked.wrongRows, looked.first, looked.changes]).toEqual([[], [], 0])
  })

  test('what somebody did not change in the saved list is no mistake in it: one of two with the same name, a member who has left, a value of before, a field of somebody else', async () => {
    const [one, , gone, other] = [await joined(), await joined(), await joined(), await joined()]
    await field({ name: 'Contact', kind: 'person' })
    await field({ name: 'Backup', kind: 'person' })
    await field({ name: 'Of the owner', changedBy: 'answers' })
    await field({ name: 'Of the admins', changedBy: 'manages' })
    await write('Cases', ['about ten'])
    await field({ name: 'Cases', kind: 'number' })
    await write('Contact', [one.userId])
    await write('Backup', [gone.userId])
    await write('Of the owner', ['kept'], book(), r.admin)
    await write('Of the admins', ['kept'], book(), r.admin)
    await leaves(gone)
    const saved = ok(await r.call(other, 'GET', '/csv')).text
    const looked = await look(upload(saved), undefined, other)
    expect([looked.wrongRows, looked.first, looked.changes]).toEqual([[], [], 0])
  })

  test('a file changes nothing that its reader may not change over the page', async () => {
    await field({ name: 'Free' })
    await field({ name: 'Of the owner', changedBy: 'answers' })
    await field({ name: 'Of the admins', changedBy: 'manages' })
    const shutOff = await r.project('Shut', [agent('hidden', 'Hidden')])
    const seen = await r.project('Seen', [agent('looked', 'Looked at')])
    const other = await joined()
    await shut(shutOff)
    await shut(seen, [[other, 'look']])
    await r.note(['Books'], { owner: { kind: 'person', id: other.userId } })
    const file = upload(sheet(['Agent', 'Free', 'Of the owner', 'Of the admins'], ['booker', '1', '2', '3'], ['reader', '1', '2', '3'], ['hidden', '1', '', ''], ['looked', '1', '', '']))
    const looked = await look(file, undefined, other)
    expect(looked.columns.map(({ is }) => is)).toEqual(['agent', 'note', 'note', 'not_yours'])
    // an agent that is hidden is like one that is not there
    expect(looked.wrongRows.map(({ row, column, problem }) => [row, column, problem])).toEqual([[3, 'Of the owner', 'not_yours'], [4, null, 'no_agent'], [5, null, 'only_look']])
    ok(await take(file, ['Free', 'Of the owner', 'Of the admins'], looked.seen!, other))
    expect((await notes()).notes.map(({ value }) => value?.values ?? null)).toEqual([['1'], ['2'], null])
    expect((await notes(book('looked', seen), r.editor)).history).toEqual([])
    for (const path of ['/values-file/look', '/values-file']) expect((await r.call(r.viewer, 'POST', path, { ...file, ...(path === '/values-file' && { columns: ['Free'], seen: 'x' }) })).status).toBe(403)
  })

  test('somebody notes something between the look and the taking in: nothing is taken in, and the look can be done again', async () => {
    const file = upload(sheet(['Agent', 'Room'], ['booker', '2'], ['reader', '2']))
    const looked = await look(file, ['Room'])
    ok(await set(r.admin, change(book(), 'Room', ['3'])))
    expect(why(await take(file, ['Room'], looked.seen!))).toEqual([409, 'conflict', 'other_values'])
    expect(await noted('Room', book('reader'))).toBeUndefined()
    const again = await look(file, ['Room'])
    expect(again).toMatchObject({ changes: 2, writesOver: 1 })
    ok(await take(file, ['Room'], again.seen!))
  })

  test('a key, hidden signs, too many characters and a 31st note are named by their rows, and the key is shown nowhere', async () => {
    ok(await set(r.editor, ...Array.from({ length: V.own }, (_, n) => change(book(), `Note ${n}`, ['x']))))
    const more = await r.project('More', ['a', 'b', 'c'].map((id) => agent(id, `Agent ${id}`)))
    const key = `sk-ant-${'a1B2'.repeat(12)}`
    const answer = await r.call(r.editor, 'POST', '/values-file/look', { ...upload(sheet(['Agent', 'Remark'], ['a', key], ['b', 'a\u202Eb'], ['c', 'x'.repeat(V.text + 1)], ['booker', 'x'])), columns: ['Remark'] })
    expect(StudioValuesFileLooked.parse(ok(answer).body).wrongRows.map(({ agent: name, problem }) => [name, problem])).toEqual([['a', 'secret'], ['b', 'hidden_signs'], ['c', 'too_long'], ['booker', 'too_many']])
    expect(answer.text).not.toContain('sk-ant')
    expect((await notes(book('a', more))).notes).toEqual([])
  })

  test.each([
    ['a picture', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]), 'unreadable'], ['one column', 'Agent\nbooker\n', 'one_column'], ['only the names of the columns', 'Agent,Room\n', 'no_rows'], ['no column for the agent', 'Room,Floor\n1,2\n', 'no_agent_column'],
    ['too many columns', `${Array.from({ length: 101 }, (_, n) => `c${n}`).join(',')}\n${'x,'.repeat(100)}x\n`, 'too_many_columns'], ['too many rows', `Agent,Room\n${'booker,1\n'.repeat(10_001)}`, 'too_many_rows'],
  ])('400 for %s', async (_what, content, reason) => {
    expect(why(await r.call(r.editor, 'POST', '/values-file/look', upload(content)))).toEqual([400, 'validation_failed', reason])
  })
})
