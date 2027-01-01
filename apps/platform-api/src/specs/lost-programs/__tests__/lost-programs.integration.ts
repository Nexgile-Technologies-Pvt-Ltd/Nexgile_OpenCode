/**
 * DBR-10 (#1021) against PostgreSQL, through the routes: what people record of a program whose source is lost.
 *
 * - Screens, buttons, messages and tried values, with pictures; what is still to be looked at, and setting it aside.
 * - Values are tried on a test system only: the marks of the real system count for every program of the project.
 * - The document says that the source is lost, its rules have the state `observed`, and none claims more than was seen. What
 *   is new later comes as suggestions, and a rule that somebody turned down does not come back.
 * - Two people at once, names, limits, who may do what, another organisation, the kill switch, and pictures.
 * - No name, address, value or message in a log, an audit entry, the activity or a notification.
 * Run by `bun run test:platform lost-programs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { LOST_PROGRAM_LIMITS, PROGRAM_FIELD_KINDS, WANTED_KINDS, type FeatureRuleList, type LostProgram, type WrittenProgramDocument } from '@nexgile/platform-client'
import * as model from '@nexgile/spec-model/program-screens'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { mp4, pad, png } from '../../__tests__/attachment-fixtures.ts'
import * as world from './lost-world.ts'
import { addScreen, aProgram, aProject, call, closeWorld, errorOf, field, get, good, openWorld, orgPath, P, screenBody, screenOf, TEST_ADDRESS, upload, uploadStart } from './lost-world.ts'

setDefaultTimeout(60_000)
const MESSAGE = 'Amount must be between 0.01 and 9999.99.'
const SECRETS = [MESSAGE, 'invoices.acme.test', 'live.acme.test', '9999.99', 'Customer 4711', 'The night shift knows', 'geheim-98']
beforeAll(() => openWorld('lost'), 120_000)
afterAll(async () => expect(await closeWorld(SECRETS)).toEqual([]), 60_000)
beforeEach(() => {
  world.w.clock.now += 3_601_000
})

const documentOf = async (id: string) => {
  const [d] = (await world.w.t.admin`select markdown, title, name, kind, spec_id as "specId" from spec_documents where id = ${id}`) as Array<{ markdown: string; title: string; name: string; kind: string; specId: string | null }>
  return d!
}
const rulesOf = async (documentId: string, who = P.viewer) => good<FeatureRuleList>(await world.w.call(who, 'GET', orgPath(`/documents/${documentId}/rules`)))
const suggestionsOf = async (documentId: string) =>
  (await world.w.t.admin`select id, note from spec_suggestions where document_id = ${documentId} and status = 'pending' order by created_at, id`) as Array<{ id: string; note: string }>
const settle = (id: string, what: 'accept' | 'reject') => world.w.call(P.editor, 'POST', orgPath(`/suggestions/${id}/${what}`))
const write = async (projectId: string, programId: string, who = P.editor) => good<WrittenProgramDocument>(await call(who, 'writeDocument', { projectId, programId }, {}), 201)
const tryIt = (at: { projectId: string; programId: string; screenId: string }, name: string, value: string, taken: boolean, answer: string | null = null, more: Record<string, unknown> = {}, who = P.editor) =>
  call(who, 'addTry', at, { field: name, value, taken, answer, ...more })

/** A program with two screens that a person described, and values that they tried. */
async function recorded(projectId: string) {
  const program = await aProgram(projectId)
  const at = { projectId, programId: program.id }
  const create = await addScreen(at, 'New invoice', {
    place: `${TEST_ADDRESS}new`,
    fields: [field('Customer', 'text', { maxLength: 6 }), field('Amount', 'number'), field('Terms', 'choice', { options: ['14 days', '30 days'] })],
    buttons: [{ name: 'Save', leadsTo: 'Invoice' }],
    messages: [{ text: 'Customer is missing.', when: 'Save is pressed without a customer' }],
  })
  const on = { ...at, screenId: create.id }
  for (const [value, taken, answer] of [['0', false, MESSAGE], ['0.01', true, null], ['9999.99', true, null], ['10000', false, MESSAGE], ['', false, MESSAGE]] as const) good(await tryIt(on, 'Amount', value, taken, answer), 201)
  await addScreen(at, 'Invoice', { buttons: [{ name: 'Print', leadsTo: null }] })
  return { at, on, program: await get(projectId, program.id) }
}

test('the kinds of fields and of things to look at are those of the model', () => {
  expect(PROGRAM_FIELD_KINDS).toEqual(model.PROGRAM_FIELD_KINDS)
  expect(WANTED_KINDS).toEqual(model.WANTED_KINDS)
  for (const k of ['nameChars', 'textChars', 'valueChars', 'fields', 'buttons', 'messages', 'options'] as const) expect([k, LOST_PROGRAM_LIMITS[k]]).toEqual([k, model.PROGRAM_LIMITS[k]])
})

describe('a program that people go through', () => {
  test('its screens count at once, and the list says what is still to be looked at', async () => {
    const { id: projectId } = await aProject()
    const empty = await aProgram(projectId)
    expect(empty).toMatchObject({ kind: 'web', version: 1, testAddress: TEST_ADDRESS, production: [], enabled: true, mayEdit: true, mayStart: true, onProduction: false, screens: [], rules: 0, document: null, session: null, wantedInAll: 1 })
    expect(empty.test!.by!.id).toBe(P.editor.userId)
    expect(empty.wanted.map((x) => x.kind)).toEqual(['start'])

    const { program } = await recorded(projectId)
    const screen = screenOf(program, 'New invoice')
    expect(screen).toMatchObject({ number: 1, version: 1, waits: false, checking: false, added: [], missing: [], byAgent: false, acceptedBy: { id: P.editor.userId } })
    expect(screen.tries.map((t) => [t.value, t.taken, t.waits, t.byAgent])).toEqual([['0', false, false, false], ['0.01', true, false, false], ['9999.99', true, false, false], ['10000', false, false, false], ['', false, false, false]])
    expect(program.wanted.map((x) => [x.kind, x.name])).toEqual([['empty', 'Customer'], ['empty', 'Terms'], ['leads', 'Print'], ['picture', 'New invoice'], ['picture', 'Invoice']])
    const list = good<{ programs: Array<Record<string, unknown>> }>(await call(P.viewer, 'list', { projectId }))
    expect(list.programs.find((p) => p.id === program.id)).toMatchObject({ screens: 2, waiting: 0, questions: 0, running: false, documentId: null })
  })

  test('an entry of the list is set aside with a reason, and comes back when that is taken away', async () => {
    const { id: projectId } = await aProject()
    const { at, program } = await recorded(projectId)
    const print = program.wanted.find((x) => x.kind === 'leads')!
    const aside = good(await call(P.editor, 'addNote', at, { kind: 'aside', key: print.key, text: 'It prints on paper.' }), 201)
    expect(aside.wanted.some((x) => x.key === print.key)).toBe(false)
    expect(aside.wantedInAll).toBe(program.wantedInAll - 1)
    // set aside twice is once, with the newest reason
    const twice = good(await call(P.editor2, 'addNote', at, { kind: 'aside', key: print.key, text: 'No printer here.' }), 201)
    expect(twice.notes.filter((n) => n.kind === 'aside').map((n) => [n.text, n.by!.id])).toEqual([['No printer here.', P.editor2.userId]])
    expect(errorOf(await call(P.editor, 'addNote', at, { kind: 'aside', key: 'screen:nowhere', text: 'x' })).slice(0, 2)).toEqual([404, 'not_found'])
    const back = good(await call(P.editor, 'deleteNote', { ...at, noteId: twice.notes[0]!.id }))
    expect(back.wanted.some((x) => x.key === print.key)).toBe(true)
  })

  test('wishes and questions: done, answered, open again', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId)).id }
    const wish = good(await call(P.editor, 'addNote', at, { kind: 'wish', text: 'The screen for refunds' }), 201).notes[0]!
    const asked = good(await call(P.editor, 'addNote', at, { kind: 'question', text: 'Why 9999.99?' }), 201).notes[1]!
    expect(good<{ programs: Array<{ questions: number }> }>(await call(P.viewer, 'list', { projectId })).programs[0]!.questions).toBe(1)
    const answered = good(await call(P.editor2, 'updateNote', { ...at, noteId: asked.id }, { done: true, answer: 'The night shift knows' }))
    expect(answered.notes.find((n) => n.id === asked.id)).toMatchObject({ answer: 'The night shift knows', doneBy: { id: P.editor2.userId } })
    // of a wish no answer is kept
    expect(good(await call(P.editor, 'updateNote', { ...at, noteId: wish.id }, { done: true, answer: 'x' })).notes.find((n) => n.id === wish.id)).toMatchObject({ answer: null, doneBy: { id: P.editor.userId } })
    const open = good(await call(P.editor, 'updateNote', { ...at, noteId: asked.id }, { done: false }))
    expect(open.notes.find((n) => n.id === asked.id)).toMatchObject({ answer: null, doneAt: null, doneBy: null })
  })

  test('two people answer the same question: the second reads that somebody was first, and no answer is lost', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId)).id }
    const asked = good(await call(P.editor, 'addNote', at, { kind: 'question', text: 'What happens to an old number?' }), 201).notes[0]!
    const of = { ...at, noteId: asked.id }
    const first = good(await call(P.editor, 'updateNote', of, { done: true, answer: 'It is never used again', seenDoneAt: asked.doneAt })).notes[0]!
    expect(errorOf(await call(P.editor2, 'updateNote', of, { done: true, answer: 'After ten years', seenDoneAt: asked.doneAt })).slice(0, 2)).toEqual([409, 'version_conflict'])
    // asking again takes the answer away, so it needs the answer that was read too
    expect(errorOf(await call(P.editor2, 'updateNote', of, { done: false, seenDoneAt: null })).slice(0, 2)).toEqual([409, 'version_conflict'])
    expect(good(await call(P.viewer, 'get', at)).notes[0]).toMatchObject({ answer: 'It is never used again', doneBy: { id: P.editor.userId } })
    // who has read the first answer may change it
    expect(good(await call(P.editor2, 'updateNote', of, { done: true, answer: 'Never, says the archive', seenDoneAt: first.doneAt })).notes[0]).toMatchObject({ answer: 'Never, says the archive', doneBy: { id: P.editor2.userId } })
  })

  test('a screen without anything waits for its words, and a picture alone is no rule', async () => {
    const { id: projectId } = await aProject()
    const program = await aProgram(projectId, { testAddress: null, isTest: false })
    expect(program).toMatchObject({ kind: 'pictures', test: null, mayStart: false })
    const at = { projectId, programId: program.id }
    const place = await addScreen(at, 'Green screen 12')
    expect(place).toMatchObject({ waits: true, acceptedAt: null })
    expect(errorOf(await call(P.editor, 'acceptScreen', { ...at, screenId: place.id }, { version: 1 }))).toEqual([409, 'conflict', 'screen_empty'])
    expect(errorOf(await call(P.editor, 'writeDocument', at, {}))).toEqual([409, 'conflict', 'nothing_new'])
    const filled = good(await call(P.editor2, 'updateScreen', { ...at, screenId: place.id }, { version: 1, ...screenBody('Green screen 12', { fields: [field('Code')] }) }))
    expect(filled.screens[0]).toMatchObject({ version: 2, waits: false, acceptedBy: { id: P.editor2.userId } })
    expect(filled.rules).toBe(1)
    // emptied again, nothing of it counts
    const emptied = good(await call(P.editor, 'updateScreen', { ...at, screenId: place.id }, { version: 2, ...screenBody('Green screen 12') }))
    expect([emptied.screens[0]!.waits, emptied.rules]).toEqual([true, 0])
  })
})

describe('the real system is never tried', () => {
  test('an address has to be called a test system, and a marked one is refused, whoever marked it', async () => {
    const { id: projectId } = await aProject()
    const create = (over: Record<string, unknown>) => call(P.editor, 'create', { projectId }, { name: `P ${crypto.randomUUID()}`, testAddress: TEST_ADDRESS, isTest: true, ...over })
    expect(errorOf(await create({ isTest: false }))).toEqual([409, 'conflict', 'not_a_test_system'])
    for (const testAddress of ['not an address', 'ftp://invoices.acme.test', 'javascript:alert(1)', 'https://anna:geheim-98@invoices.acme.test', 'mailto:a@b.test']) expect([testAddress, ...errorOf(await create({ testAddress }))]).toEqual([testAddress, 400, 'validation_failed', 'body.testAddress'])
    expect(errorOf(await create({ production: ['https://live.acme.test', 'nowhere at all'] }))).toEqual([400, 'validation_failed', 'body.production.1'])
    expect(errorOf(await create({ production: ['https://INVOICES.acme.test'] }))).toEqual([409, 'conflict', 'production_address'])
    // another program of the project marks it: the systems are the same
    await aProgram(projectId, { testAddress: null, isTest: false, production: ['*.live.acme.test', 'live.acme.test', 'LIVE.acme.test'] })
    expect(errorOf(await create({ testAddress: 'http://a.live.acme.test/x' }))).toEqual([409, 'conflict', 'production_address'])
    const { id: elsewhere } = await aProject()
    good(await call(P.editor, 'create', { projectId: elsewhere }, { name: 'Other', testAddress: 'http://a.live.acme.test/x', isTest: true }), 201)
  })

  test('a mark on the address that a program has is taken: from then on no value is tried there', async () => {
    const { id: projectId } = await aProject()
    const { at, on, program } = await recorded(projectId)
    const kinds = (p: LostProgram) => [...new Set(p.wanted.map((x) => x.kind))].sort()
    expect(kinds(program)).toEqual(expect.arrayContaining(['empty', 'picture']))
    const marking = await aProgram(projectId, { testAddress: null, isTest: false })
    good(await call(P.editor2, 'update', { projectId, programId: marking.id }, { version: 1, production: ['invoices.acme.test'] }))
    const now = await get(projectId, at.programId, P.editor)
    expect([now.onProduction, now.mayStart]).toEqual([true, false])
    // so none is asked for any more, and what can be looked at without one is
    expect(kinds(now)).toEqual(kinds(program).filter((k) => k !== 'empty' && k !== 'limit'))
    expect(now.wantedInAll).toBe(now.wanted.length)
    expect(errorOf(await tryIt(on, 'Amount', '1', true))).toEqual([409, 'conflict', 'production_address'])
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody('Live', { place: 'https://invoices.acme.test/live' })))).toEqual([409, 'conflict', 'production_address'])
    expect(errorOf(await call(P.editor, 'startSession', at, {}))).toEqual([409, 'conflict', 'production_address'])
    // the way through the menus is no address, and what was seen before stays
    good(await call(P.editor, 'addScreen', at, screenBody('Menu', { place: 'Menu 3, invoices.acme.test' })), 201)
    expect(now.screens.length).toBe(2)
  })

  test('a new address is said to be a test system again', async () => {
    const { id: projectId } = await aProject()
    const p = await aProgram(projectId)
    const at = { projectId, programId: p.id }
    expect(errorOf(await call(P.editor, 'update', at, { version: 1, testAddress: 'https://other.acme.test' }))).toEqual([409, 'conflict', 'not_a_test_system'])
    const moved = good(await call(P.editor2, 'update', at, { version: 1, testAddress: 'https://other.acme.test', isTest: true }))
    expect([moved.version, moved.test!.by!.id]).toEqual([2, P.editor2.userId])
    // the name alone changes nothing of who said it
    const named = good(await call(P.editor, 'update', at, { version: 2, name: 'Invoices, old', isTest: true }))
    expect([named.name, named.test!.by!.id]).toEqual(['Invoices, old', P.editor2.userId])
    const pictures = good(await call(P.editor, 'update', at, { version: 3, testAddress: null, isTest: false, about: null }))
    expect([pictures.kind, pictures.test, pictures.about]).toEqual(['pictures', null, null])
  })

  test('without a test system no value is tried', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId, { testAddress: null, isTest: false })).id }
    const s = await addScreen(at, 'Orders', { fields: [field('Amount', 'number')] })
    expect(errorOf(await tryIt({ ...at, screenId: s.id }, 'Amount', '1', true))).toEqual([409, 'conflict', 'not_a_test_system'])
    // a program on somebody's desktop may have a test system without an address
    good(await call(P.editor, 'update', at, { version: 1, isTest: true }))
    good(await tryIt({ ...at, screenId: s.id }, 'amount', '1', true), 201)
  })
})

describe('tried values', () => {
  test('belong to a field of the screen, and of a password only the length is kept', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId)).id }
    const s = await addScreen(at, 'Sign in', { fields: [field('User'), field('Password')] })
    const on = { ...at, screenId: s.id }
    expect(errorOf(await tryIt(on, 'Amount', '1', true))).toEqual([400, 'validation_failed', 'body.field'])
    const p = good(await tryIt(on, ' PASSWORD ', 'geheim-98', false, 'Wrong.'), 201)
    expect(p.screens[0]!.tries.map((t) => [t.field, t.value])).toEqual([['Password', '•••••••••']])
    expect(errorOf(await tryIt(on, 'User', 'a\nb', true))).toEqual([400, 'validation_failed', 'body.value'])
    expect(errorOf(await tryIt(on, 'User', 'x'.repeat(LOST_PROGRAM_LIMITS.valueChars + 1), true))).toEqual([400, 'validation_failed', 'body.value'])
    expect(errorOf(await tryIt(on, 'User', 'x', true, null, { pictureId: crypto.randomUUID() }))).toEqual([400, 'validation_failed', 'body.pictureId'])
    const gone = good(await call(P.editor2, 'deleteTry', { ...on, tryId: p.screens[0]!.tries[0]!.id }))
    expect(gone.screens[0]!.tries).toEqual([])
    expect((await call(P.editor, 'deleteTry', { ...on, tryId: p.screens[0]!.tries[0]!.id })).status).toBe(404)
  })

  test('the same value with the same outcome is kept once, and counts when a person says it too', async () => {
    const { id: projectId } = await aProject()
    const { on } = await recorded(projectId)
    const amounts = async () => (await get(projectId, on.programId)).screens[0]!.tries.filter((t) => t.value === '10000')
    good(await tryIt(on, 'Amount', '10000', false, MESSAGE), 201)
    expect(await amounts()).toHaveLength(1)
    // another answer to the same value is another thing that was seen
    good(await tryIt(on, 'Amount', '10000', false, 'Come back tomorrow.'), 201)
    expect(await amounts()).toHaveLength(2)
    // one of the agent's that still waits is not doubled: a person saw it as well
    await world.w.t.admin`update lost_program_tries set accepted = false, by_agent = true where screen_id = ${on.screenId} and answer = ${MESSAGE} and value = '10000'`
    good(await tryIt(on, 'Amount', '10000', false, MESSAGE), 201)
    expect((await amounts()).map((t) => t.waits)).toEqual([false, false])
  })

  test('other scripts, emoji and the longest value stay as they were typed', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId, { name: '請求書 💶' })).id }
    const s = await addScreen(at, 'حساب', { fields: [field('Größe "x" \\ {a,b}')], messages: [{ text: 'NULL', when: null }, { text: '{"a":1}', when: null }] })
    const longest = '💶'.repeat(LOST_PROGRAM_LIMITS.valueChars / 2)
    good(await tryIt({ ...at, screenId: s.id }, 'größe "x" \\ {a,b}', longest, true), 201)
    const now = await get(projectId, at.programId)
    expect([now.name, now.screens[0]!.name, now.screens[0]!.tries[0]!.value, now.screens[0]!.messages.map((m) => m.text)]).toEqual(['請求書 💶', 'حساب', longest, ['NULL', '{"a":1}']])
  })
})

describe('the document', () => {
  test('takes the project before the program, as whoever starts a session of it does: neither waits for the other', async () => {
    const { id: projectId } = await aProject()
    const { at } = await recorded(projectId)
    let made: ReturnType<typeof write> | undefined
    await world.w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from spec_projects where id = ${projectId} for no key update`
      made = write(projectId, at.programId)
      expect(await answeredOrWaiting(world.w, made)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      await theirs`select 1 from lost_programs where id = ${at.programId} for update`
    })
    expect((await made!).created).toBe(true)
  })

  test('says at its head that the source is lost, and each of its rules is observed and rests on what was seen', async () => {
    const { id: projectId } = await aProject()
    const { at, on, program } = await recorded(projectId)
    const made = await write(projectId, at.programId)
    expect([made.created, made.rules, made.program.document]).toEqual([true, program.rules, { id: made.documentId, name: made.name, title: program.name, waiting: 0 }])
    const doc = await documentOf(made.documentId)
    expect([doc.kind, doc.specId, doc.title]).toEqual(['feature', null, program.name])
    const lines = doc.markdown.split('\n').filter((l) => l.trim())
    expect(lines[1]).toBe(`> The source of “${program.name}” is lost. What stands here was seen on its screens, from outside, and not read in code: rely on it less. What nobody saw is not said.`)
    const rules = await rulesOf(made.documentId)
    expect(rules.items.map((r) => r.text)).toEqual([
      'The screen has the field “Customer”: text, at most 6 characters.',
      'The screen has the field “Amount”: a number.',
      `“Amount” cannot be left empty: the program answers “${MESSAGE}”.`,
      `“Amount” takes 0.01 and refuses 0 with “${MESSAGE}”.`,
      `“Amount” takes 9999.99 and refuses 10000 with “${MESSAGE}”.`,
      'The screen has the field “Terms”: a choice of “14 days”, “30 days”.',
      '“Save” leads to “Invoice”.',
      'The program shows “Customer is missing.”. Trigger: Save is pressed without a customer.',
      'The screen has the button “Print”.',
    ])
    expect(rules.items.map((r) => r.certainty!.state)).toEqual(rules.items.map(() => 'observed'))
    expect(rules.certainty).toEqual({ read: 0, concluded: 0, observed: 9, confirmed: 0, withoutEvidence: 0 })
    // what it rests on: the screen, and the program's own words
    const sources = good<{ items: Array<Record<string, any>> }>(await world.w.call(P.viewer, 'GET', orgPath(`/documents/${made.documentId}/sources`))).items
    expect(sources).toHaveLength(9)
    const limit = sources.find((s) => String(s.quote).startsWith('"Amount": "0.01" taken'))!
    expect(limit).toMatchObject({ kind: 'observation', observation: { program: { id: at.programId, name: program.name }, screen: { id: on.screenId, number: 1, name: 'New invoice' } } })
    // a person who knows it better confirms one
    const first = rules.items[0]!
    good(await world.w.call(P.editor, 'PUT', orgPath(`/documents/${made.documentId}/rules/${first.id}/confirmation`), { text: first.text }))
    expect((await rulesOf(made.documentId)).certainty).toMatchObject({ observed: 8, confirmed: 1 })
    expect(errorOf(await call(P.editor, 'writeDocument', at, {}))).toEqual([409, 'conflict', 'nothing_new'])
  })

  test('what is seen later is suggested, one suggestion for a screen, and what was turned down does not come back', async () => {
    const { id: projectId } = await aProject()
    const { at, on } = await recorded(projectId)
    const made = await write(projectId, at.programId)
    const before = (await documentOf(made.documentId)).markdown
    good(await tryIt(on, 'Customer', '', false, 'Customer is missing.'), 201)
    await addScreen(at, 'Refunds', { messages: [{ text: 'No refunds on Sunday.', when: null }] })
    expect((await get(projectId, at.programId)).document!.waiting).toBe(2)
    const more = await write(projectId, at.programId, P.editor2)
    expect([more.created, more.documentId, more.rules]).toEqual([false, made.documentId, 2])
    // nothing in the document changed by itself
    expect((await documentOf(made.documentId)).markdown).toBe(before)
    const [one, two, ...none] = await suggestionsOf(made.documentId)
    expect(none).toEqual([])
    expect([one!.note, two!.note]).toEqual([expect.stringContaining('New invoice'), expect.stringContaining('Refunds')])
    // offered once: they wait for an answer now
    expect(errorOf(await call(P.editor, 'writeDocument', at, {}))).toEqual([409, 'conflict', 'nothing_new'])
    good(await settle(one!.id, 'accept'))
    good(await settle(two!.id, 'reject'))
    const rules = await rulesOf(made.documentId)
    expect(rules.items.map((r) => r.text)).toContain('“Customer” cannot be left empty: the program answers “Customer is missing.”.')
    expect(rules.certainty).toMatchObject({ observed: 10, withoutEvidence: 0 })
    expect((await documentOf(made.documentId)).markdown).not.toContain('Refunds')
    expect((await get(projectId, at.programId)).document!.waiting).toBe(0)
    expect(errorOf(await call(P.editor, 'writeDocument', at, {}))).toEqual([409, 'conflict', 'nothing_new'])
    // all at once is remembered as well; what the one who suggested it takes back is offered again
    for (const name of ['Rebates', 'Reminders']) await addScreen(at, name, { fields: [field('Percent', 'number')] })
    await write(projectId, at.programId)
    const [rebates, reminders] = await suggestionsOf(made.documentId)
    good(await world.w.call(P.editor2, 'POST', orgPath(`/documents/${made.documentId}/suggestions/decide`), { decision: 'reject', ids: [rebates!.id] }))
    good(await world.w.call(P.editor, 'POST', orgPath(`/suggestions/${reminders!.id}/withdraw`)))
    const later = await write(projectId, at.programId)
    expect([later.rules, (await suggestionsOf(made.documentId)).map((s) => s.note.split(': ')[1])]).toEqual([1, ['Reminders']])
  })

  test('a deleted document is written again from the start; an approved one is opened again first', async () => {
    const { id: projectId } = await aProject()
    const { at } = await recorded(projectId)
    const made = await write(projectId, at.programId)
    await addScreen(at, 'Refunds', { fields: [field('Reason')] })
    await world.w.t.admin`update spec_documents set lock = 'approved' where id = ${made.documentId}`
    expect(errorOf(await call(P.editor, 'writeDocument', at, {}))).toEqual([409, 'conflict', 'document_locked'])
    await world.w.t.admin`update spec_documents set lock = 'none' where id = ${made.documentId}`
    good(await world.w.call(P.owner, 'DELETE', orgPath(`/documents/${made.documentId}`)), 204)
    const now = await get(projectId, at.programId)
    expect([now.document, now.rules]).toEqual([null, 10])
    const again = await write(projectId, at.programId)
    expect([again.created, again.documentId === made.documentId, again.rules]).toEqual([true, false, 10])
  })

  test('a deleted program leaves its document, and what a rule rested on still says it', async () => {
    const { id: projectId } = await aProject()
    const { at } = await recorded(projectId)
    const made = await write(projectId, at.programId)
    expect((await call(P.editor, 'delete', at)).status).toBe(204)
    expect((await call(P.viewer, 'get', at)).status).toBe(404)
    const rules = await rulesOf(made.documentId)
    expect(rules.certainty).toMatchObject({ observed: 9 })
    const sources = good<{ items: Array<Record<string, any>> }>(await world.w.call(P.viewer, 'GET', orgPath(`/documents/${made.documentId}/sources`))).items
    expect(sources[0]).toMatchObject({ kind: 'observation', observation: { program: null, screen: null }, name: expect.stringContaining('New invoice') })
  })

  test('two people press the button at once: one document is made', async () => {
    const { id: projectId } = await aProject()
    const { at } = await recorded(projectId)
    const both = await Promise.all([call(P.editor, 'writeDocument', at, {}), call(P.editor2, 'writeDocument', at, {})])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    expect(((await world.w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })
})

describe('two people, names and limits', () => {
  test('the second change of the same screen is told, and changes nothing', async () => {
    const { id: projectId } = await aProject()
    const { on } = await recorded(projectId)
    good(await call(P.editor, 'updateScreen', on, { version: 1, ...screenBody('New invoice', { fields: [field('Amount', 'number')] }) }))
    const late = await call(P.editor2, 'updateScreen', on, { version: 1, ...screenBody('New invoice') })
    expect([late.status, late.body.error.code, late.body.error.details.version]).toEqual([409, 'version_conflict', 2])
    expect(errorOf(await call(P.editor2, 'update', on, { version: 7, name: 'x' })).slice(0, 2)).toEqual([409, 'version_conflict'])
    // an accepted screen is accepted once
    expect(good(await call(P.editor2, 'acceptScreen', on, { version: 2 })).screens[0]).toMatchObject({ version: 2, acceptedBy: { id: P.editor.userId } })
  })

  test('a name is there once: of a program, a screen, a field, a button, a message', async () => {
    const { id: projectId } = await aProject()
    const p = await aProgram(projectId, { name: 'Billing' })
    expect(errorOf(await call(P.editor, 'create', { projectId }, { name: 'BILLING', testAddress: null, isTest: false }))).toEqual([409, 'conflict', 'name_taken'])
    const at = { projectId, programId: p.id }
    const first = await addScreen(at, 'Orders', { fields: [field('A')] })
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody(' orders ')))).toEqual([409, 'conflict', 'screen_name_taken'])
    const other = await addScreen(at, 'Customers')
    expect(errorOf(await call(P.editor, 'updateScreen', { ...at, screenId: other.id }, { version: 1, ...screenBody('ORDERS') }))).toEqual([409, 'conflict', 'screen_name_taken'])
    good(await call(P.editor, 'updateScreen', { ...at, screenId: first.id }, { version: 1, ...screenBody('ORDERS', { fields: [field('A')] }) }))
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody('X', { fields: [field('A'), field('a')] })))).toEqual([400, 'validation_failed', 'body.fields.1.name'])
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody('X', { buttons: [{ name: 'Go', leadsTo: null }, { name: 'GO', leadsTo: null }] })))).toEqual([400, 'validation_failed', 'body.buttons.1.name'])
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody('X', { messages: [{ text: 'No.', when: null }, { text: 'No.', when: 'x' }] })))).toEqual([400, 'validation_failed', 'body.messages.1.text'])
    for (const name of ['', '   ', 'x'.repeat(201), 'a\u0000b', 'a\nb', 'a\u202Eb']) expect([name.length, (await call(P.editor, 'addScreen', at, screenBody(name))).status]).toEqual([name.length, 400])
  })

  test('a deleted screen gives its name back, and its number to nobody', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId)).id }
    const one = await addScreen(at, 'Orders', { fields: [field('A')] })
    good(await call(P.editor, 'deleteScreen', { ...at, screenId: one.id }))
    expect((await call(P.editor, 'deleteScreen', { ...at, screenId: one.id })).status).toBe(404)
    expect((await addScreen(at, 'Orders', { fields: [field('A')] })).number).toBe(2)
  })

  test('a double click with the same key makes one screen', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId)).id }
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    const [a, b] = [await call(P.editor, 'addScreen', at, screenBody('Orders'), world.w, headers), await call(P.editor, 'addScreen', at, screenBody('Orders'), world.w, headers)]
    expect([a.status, b.status, a.body.screenId === b.body.screenId]).toEqual([201, 201, true])
  })

  test('the limits of a project, a program and a screen', async () => {
    const { id: projectId } = await aProject()
    const at = { projectId, programId: (await aProgram(projectId)).id }
    const s = await addScreen(at, 'Orders', { fields: [field('A')] })
    const L = LOST_PROGRAM_LIMITS
    const admin = world.w.t.admin
    await admin`insert into lost_programs (id, org_id, project_id, name, kind, created_at, updated_at) select gen_random_uuid(), ${world.A}, ${projectId}, 'P' || i, 'pictures', now(), now() from generate_series(2, ${L.programs}) i`
    await admin`insert into lost_program_screens (id, org_id, project_id, program_id, number, name, name_key, entry, waits, by_agent, created_at, updated_at) select gen_random_uuid(), ${world.A}, ${projectId}, ${at.programId}, i, 'S' || i, 's' || i, '{"fields":[],"buttons":[],"messages":[]}', true, false, now(), now() from generate_series(2, ${L.screens}) i`
    await admin`insert into lost_program_tries (id, org_id, project_id, screen_id, field, value, taken, accepted, by_agent, created_at) select gen_random_uuid(), ${world.A}, ${projectId}, ${s.id}, 'A', i::text, true, true, false, now() from generate_series(1, ${L.tries}) i`
    await admin`insert into lost_program_notes (id, org_id, project_id, program_id, kind, text, by_agent, created_at) select gen_random_uuid(), ${world.A}, ${projectId}, ${at.programId}, 'wish', 'x' || i, false, now() from generate_series(1, ${L.notes}) i`
    expect(errorOf(await call(P.editor, 'create', { projectId }, { name: 'One more', testAddress: null, isTest: false }))).toEqual([422, 'limit_reached', 'lost_programs'])
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody('One more')))).toEqual([422, 'limit_reached', 'lost_program_screens'])
    expect(errorOf(await tryIt({ ...at, screenId: s.id }, 'A', 'x', true))).toEqual([422, 'limit_reached', 'lost_program_tries'])
    expect(errorOf(await call(P.editor, 'addNote', at, { kind: 'wish', text: 'One more' }))).toEqual([422, 'limit_reached', 'lost_program_notes'])
    // the longest program is still answered
    const all = await get(projectId, at.programId)
    expect([all.screens.length, all.notes.length, all.screens[0]!.tries.length]).toEqual([L.screens, L.notes, L.tries])
    expect(errorOf(await call(P.editor, 'addScreen', at, screenBody('X', { fields: Array.from({ length: L.fields + 1 }, (_, i) => field(`F${i}`)) })))).toEqual([400, 'validation_failed', 'body.fields'])
  })
})

describe('who may', () => {
  test('people of the project read; who edits its documents writes; nobody else finds it', async () => {
    const { id: projectId } = await aProject()
    const { at, on } = await recorded(projectId)
    for (const who of [P.viewer, P.commenter]) {
      const seen = await get(projectId, at.programId, who)
      expect([seen.mayEdit, seen.mayStart]).toEqual([false, false])
      const writes: Array<[Parameters<typeof call>[1], Record<string, string>, unknown]> = [
        ['create', at, { name: 'x', testAddress: null, isTest: false }], ['update', at, { version: 1, name: 'x' }], ['delete', at, undefined], ['addScreen', at, screenBody('x')], ['updateScreen', on, { version: 1, ...screenBody('x') }],
        ['deleteScreen', on, undefined], ['acceptScreen', on, { version: 1 }], ['addTry', on, { field: 'Amount', value: '1', taken: true, answer: null }], ['addNote', at, { kind: 'wish', text: 'x' }], ['startSession', at, {}], ['stopSession', at, {}], ['writeDocument', at, {}],
      ]
      for (const [name, where, body] of writes) expect([name, (await call(who, name, where as never, body)).status]).toEqual([name, 403])
    }
    for (const who of [P.owner, P.admin]) expect((await get(projectId, at.programId, who)).mayEdit).toBe(true)
    for (const who of [P.stranger, P.outsider]) expect([(await call(who, 'get', at)).status, (await call(who, 'list', at)).status, (await call(who, 'addScreen', at, screenBody('x'))).status]).toEqual([404, 404, 404])
    expect((await call(null, 'get', at)).status).toBe(401)
    expect((await get(projectId, at.programId)).screens).toHaveLength(2)
  })

  test('an id of another project or program is not found', async () => {
    const [one, two] = [await aProject(), await aProject()]
    const { at, on } = await recorded(one.id)
    const other = await aProgram(one.id)
    expect((await call(P.editor, 'get', { projectId: two.id, programId: at.programId })).status).toBe(404)
    expect((await call(P.editor, 'deleteScreen', { ...on, programId: other.id })).status).toBe(404)
    expect((await call(P.editor, 'addTry', { ...on, programId: other.id }, { field: 'Amount', value: '1', taken: true, answer: null })).status).toBe(404)
    for (const programId of ['nothing', 'x y', '%00']) expect([400, 404]).toContain((await call(P.editor, 'get', { projectId: one.id, programId })).status)
  })

  test('while it is turned off, what is there is read and deleted, and nothing is written', async () => {
    const { id: projectId } = await aProject()
    const { at, on } = await recorded(projectId)
    const seen = good(await call(P.editor, 'get', at, undefined, world.off))
    expect([seen.enabled, seen.mayEdit, seen.mayStart, seen.screens.length]).toEqual([false, true, false, 2])
    expect(good<{ enabled: boolean }>(await call(P.editor, 'list', at, undefined, world.off)).enabled).toBe(false)
    for (const [name, where, body] of [['create', at, { name: 'x', testAddress: null, isTest: false }], ['addScreen', at, screenBody('x')], ['acceptScreen', on, { version: 1 }], ['addTry', on, { field: 'Amount', value: '1', taken: true, answer: null }], ['startSession', at, {}], ['writeDocument', at, {}]] as const) {
      expect([name, ...errorOf(await call(P.editor, name, where, body, world.off))]).toEqual([name, 403, 'feature_disabled', 'specs.lost_programs'])
    }
    expect(errorOf(await uploadStart(P.editor, projectId, on.screenId, { name: 'a.png', type: 'image/png', body: png(10, 10) }, world.off)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    good(await call(P.editor, 'stopSession', at, {}, world.off))
    good(await call(P.editor, 'deleteScreen', on, undefined, world.off))
    expect((await call(P.editor, 'delete', at, undefined, world.off)).status).toBe(204)
  })
})

describe('pictures of a screen', () => {
  test('a picture and a recording belong to the screen, and a try names one of them', async () => {
    const { id: projectId } = await aProject()
    const { at, on } = await recorded(projectId)
    const picture = await upload(P.editor, projectId, on.screenId, { name: 'Customer 4711.png', type: 'image/png', body: png(640, 480) })
    const film = await upload(P.editor2, projectId, on.screenId, { name: 'walk.mp4', type: 'video/mp4', body: mp4() })
    const now = await get(projectId, at.programId)
    expect(screenOf(now, 'New invoice').pictures.map((p) => [p.id, p.contentType])).toEqual([[picture, 'image/png'], [film, 'video/mp4']])
    expect(now.wanted.filter((x) => x.kind === 'picture').map((x) => x.name)).toEqual(['Invoice'])
    const tried = good(await tryIt(on, 'Amount', '5', true, null, { pictureId: picture }), 201)
    expect(screenOf(tried, 'New invoice').tries.at(-1)).toMatchObject({ pictureId: picture })
    const other = screenOf(now, 'Invoice')
    expect(errorOf(await call(P.editor, 'updateScreen', { ...on, screenId: other.id }, { version: 1, ...screenBody('Invoice', { fields: [field('No', 'number')] }) }))[0]).toBe(200)
    expect(errorOf(await tryIt({ ...on, screenId: other.id }, 'No', '5', true, null, { pictureId: picture }))).toEqual([400, 'validation_failed', 'body.pictureId'])
    // who reads the project opens it, and nobody else
    expect([302, 303, 307, 200]).toContain((await world.w.call(P.viewer, 'GET', orgPath(`/attachments/${picture}`))).status)
    for (const who of [P.stranger, P.outsider]) expect((await world.w.call(who, 'GET', orgPath(`/attachments/${picture}`))).status).toBe(404)
    // the uploader takes it away: the try stays, without it
    good(await world.w.call(P.editor, 'DELETE', orgPath(`/attachments/${picture}`)), 204)
    const after = screenOf(await get(projectId, at.programId), 'New invoice')
    expect([after.pictures.map((p) => p.id), after.tries.at(-1)!.pictureId]).toEqual([[film], null])
  })

  test('other kinds of file, other people and a screen that is gone are refused', async () => {
    const { id: projectId } = await aProject()
    const { on } = await recorded(projectId)
    const image = { name: 'a.png', type: 'image/png', body: png(10, 10) }
    for (const type of ['application/pdf', 'text/plain', 'text/html', 'image/svg+xml']) expect([type, (await uploadStart(P.editor, projectId, on.screenId, { name: 'a.bin', type, body: pad(20) })).status >= 400]).toEqual([type, true])
    expect((await uploadStart(P.editor, projectId, on.screenId, { name: 'a.pdf', type: 'application/pdf', body: pad(20) })).status).toBe(415)
    expect((await uploadStart(P.viewer, projectId, on.screenId, image)).status).toBe(403)
    expect((await uploadStart(P.commenter, projectId, on.screenId, image)).status).toBe(403)
    expect((await uploadStart(P.stranger, projectId, on.screenId, image)).status).toBe(404)
    expect((await uploadStart(P.editor, projectId, crypto.randomUUID(), image)).status).toBe(404)
    const id = await upload(P.editor, projectId, on.screenId, image)
    good(await call(P.editor2, 'deleteScreen', on))
    expect((await world.w.call(P.editor, 'GET', orgPath(`/attachments/${id}`))).status).toBe(404)
    const [row] = (await world.w.t.admin`select deleted_at is not null as gone from spec_attachments where id = ${id}`) as Array<{ gone: boolean }>
    expect(row!.gone).toBe(true)
  })
})

test('each change is in the audit log and the activity, in ids and counts', async () => {
  const { id: projectId } = await aProject()
  const { at, on, program } = await recorded(projectId)
  good(await call(P.editor, 'deleteTry', { ...on, tryId: program.screens[0]!.tries[0]!.id }))
  const note = good(await call(P.editor, 'addNote', at, { kind: 'question', text: 'Why 9999.99?' }), 201).notes[0]!
  good(await call(P.editor, 'updateNote', { ...at, noteId: note.id }, { done: true, answer: 'The night shift knows' }))
  good(await call(P.editor, 'updateNote', { ...at, noteId: note.id }, { done: false }))
  good(await call(P.editor, 'deleteNote', { ...at, noteId: note.id }))
  // the same entry set aside again is the same note
  const print = program.wanted.find((x) => x.kind === 'leads')!
  for (const text of ['It prints on paper.', 'No printer here.']) good(await call(P.editor, 'addNote', at, { kind: 'aside', key: print.key, text }), 201)
  const aside = (await get(projectId, at.programId)).notes[0]!
  good(await call(P.editor, 'update', at, { version: 1, production: ['live.acme.test'] }))
  good(await call(P.editor, 'updateScreen', on, { version: 1, ...screenBody('New invoice', { fields: [field('Amount', 'number')] }) }))
  const made = await write(projectId, at.programId)
  good(await call(P.editor, 'deleteScreen', on))
  expect((await call(P.owner, 'delete', at)).status).toBe(204)
  const rows = await world.auditOf(at.programId)
  const ids = { project_id: projectId, program_id: at.programId }
  expect(rows.map((r) => [r.action.slice('specs.lost_program.'.length), r.details])).toEqual([
    ['created', { ...ids, kind: 'web', test_system: true, production_addresses: 0 }],
    ['screen_changed', { ...ids, screen_id: on.screenId, change: 'added', fields: 3, buttons: 1, messages: 1 }],
    ...Array.from({ length: 5 }, () => ['screen_changed', { ...ids, screen_id: on.screenId, change: 'value_added', fields: 3, buttons: 1, messages: 1 }]),
    ['screen_changed', { ...ids, screen_id: expect.any(String), change: 'added', fields: 0, buttons: 1, messages: 0 }],
    ['screen_changed', { ...ids, screen_id: on.screenId, change: 'value_deleted', fields: 3, buttons: 1, messages: 1 }],
    ...['added', 'settled', 'reopened', 'deleted'].map((change) => ['note_changed', { ...ids, note_id: note.id, kind: 'question', change }]),
    ...[1, 2].map(() => ['note_changed', { ...ids, note_id: aside.id, kind: 'aside', change: 'added' }]),
    ['updated', { ...ids, test_address_changed: false, test_system: true, production_addresses: 1 }],
    ['screen_changed', { ...ids, screen_id: on.screenId, change: 'changed', fields: 1, buttons: 0, messages: 0 }],
    ['document_written', { ...ids, document_id: made.documentId, created: true, rules: made.rules }],
    ['screen_changed', { ...ids, screen_id: on.screenId, change: 'deleted', fields: 1, buttons: 0, messages: 0 }],
    ['deleted', { ...ids, screens: 1 }],
  ])
  const activity = (await world.w.t.admin`select verb from spec_activity where project_id = ${projectId} and object_type = 'lost_program' order by id`) as Array<{ verb: string }>
  expect(activity.map((a) => a.verb)).toEqual(rows.map((r) => r.action))
})
