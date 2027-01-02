/**
 * "Please see the attached letter" (#2215, docs/agents/letters-in-files.md): what a letter says that came as a file stands before people as if the mail said
 * it, once with the mail and not twice, with the file in which it stands, on PostgreSQL. What no one outside has sent, and what is no letter, says nothing.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { FileOfCase } from '../../agent-step/index.ts'
import type { Json, JsonObject, RunScope } from '../../contracts/index.ts'
import { DangerDesk, LetterDangers } from '../../danger/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { StoredObservations } from '../../observations/index.ts'
import { lettersOfAnswer, lettersOfInput } from '../../person-requests/letters.ts'
import { AskDesk, LetterAsks } from '../../person-requests/index.ts'
import { AREA, DAY, PETRA, type RequestsWorld, requestsWorld } from '../../person-requests/__tests__/world.ts'
import { PromiseDesk, WantedDays } from '../../promises/index.ts'
import { deletePersonalData } from '../../record/index.ts'
import type { FileGiver } from '../../store/index.ts'
import { LettersInFiles } from '../index.ts'

let x: RequestsWorld
/** A Monday, ten o'clock in Berlin. */
let at: Date
let observations: StoredObservations
beforeEach(async () => {
  x = await requestsWorld()
  at = new Date('2027-01-04T09:00:00Z')
  observations = new StoredObservations({ store: x.w.t.store, keys: KEYS })
})
afterEach(() => x?.drop())

const parts = () => ({ store: x.w.t.store, clock: { now: () => at }, keys: KEYS, isOn: () => true, countsTests: false, timeZoneOf: () => 'Europe/Berlin' })
const content = { reveal: async ({ value }: { value: Json }) => ({ value }) as never }
const wantedParts = () => ({ ...parts(), content, worksOn: (_: string, day: string) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) })
const finders = () => ({ dangers: new LetterDangers(parts()), ownData: new LetterAsks(parts()), wanted: new WantedDays(wantedParts()) })
const letters = () => new LettersInFiles({ ...parts(), content, observations, ...finders() })
const reports = async () => (await new DangerDesk(parts()).list(AREA, { state: 'open', after: null, limit: 50 })).reports
const asked = async () => (await new AskDesk(parts()).list(AREA, { state: 'open', after: null, limit: 50 })).asks
const days = async () => (await new PromiseDesk(wantedParts()).list(AREA, { list: 'held', after: null, limit: 50 })).promises

const HURT = "The lamp has burnt my daughter's hand."
const DELETE = 'Please delete all my data.'
const LAWYER = 'If we do not hear from you by 12 January, we hand it to our lawyer.'
const paper = (text: string, { head = '', greeting = 'Dear Sir or Madam,', name = 'Rosa Beispiel' } = {}) => `${head}${head && '\n\n'}${greeting}\n\n${text}\n\nKind regards\n${name}`
const text = (...pages: string[]): FileOfCase => ({ kind: 'text', name: 'letter.pdf', parts: pages.map((page, index) => ({ place: `page ${index + 1}`, text: page })), notes: [], about: null }) as unknown as FileOfCase
const archive = (...files: Array<[name: string, ...pages: string[]]>): FileOfCase =>
  ({ ...text(...files.flatMap(([, ...pages]) => pages)), files: files.map(([name, ...pages]) => ({ name, parts: pages.length })) }) as unknown as FileOfCase

let count = 0
/** A file of this run. */
async function gives({ runId, caseId }: RunScope, by: FileGiver = { kind: 'api', id: 'shop' }, name = 'letter.pdf', addedAt = at): Promise<string> {
  const id = `file-00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`
  await x.w.sql`
    insert into files (area_id, id, state, name, type, size, received, digest, has_password, parts, given_as, given_by, looked_by, looked_at, added_at, run_id, case_id, field)
    values (${AREA}, ${id}, 'ready', ${name}, 'application/pdf', 5, 5, ${'0'.repeat(64)}, false, '[["a", 5]]'::jsonb, ${by.kind}, ${by.id}, 'test', ${addedAt}, ${addedAt}, ${runId}, ${caseId}, 'letter')`
  return id
}
const begins = async (scope: RunScope, input: JsonObject) => void (await x.w.sql`update runs set input = ${JSON.stringify({ inline: input })}::text::jsonb, created_at = ${at} where id = ${scope.runId}`)
const MAIL = { from: 'rosa@beispiel.test', fromName: 'Rosa Beispiel', subject: 'The lamp', text: 'Please see the attached letter.' }
/** A run that a mail with a letter has begun. */
async function mailed(more: JsonObject = {}): Promise<{ scope: RunScope; file: string }> {
  const scope = await x.addCase({ text: 'x' }, true)
  const file = await gives(scope)
  const input = { ...MAIL, letter: file, ...more }
  await begins(scope, input)
  // what the mail itself says is looked at when it comes
  const { dangers, ownData, wanted } = finders()
  const own = () => lettersOfInput(input, input, at)
  await dangers.keep(scope, dangers.find(AREA, () => own().map((one) => ({ ...one, names: [] }))), '')
  await ownData.keep(scope, ownData.find(AREA, own))
  await wanted.keep(scope, wanted.find(AREA, own))
  return { scope, file }
}
/** An agent has read a mail with its attached files. */
async function reads(scope: RunScope, output: Json) {
  const { observationId } = await observations.keep({ scope, tool: { kind: 'read', id: 'get-mail' }, input: {}, forPerson: null, at: at.toISOString(), version: null, output })
  const { dangers, ownData, wanted } = finders()
  const own = () => lettersOfAnswer(output)
  await dangers.keep(scope, dangers.find(AREA, () => own().map((one) => ({ ...one, names: [] }))), observationId)
  await ownData.keep(scope, ownData.find(AREA, own))
  await wanted.keep(scope, wanted.find(AREA, own))
  return observationId
}
const look = (scope: RunScope, id: string, file: FileOfCase, hide: (texts: string[]) => Promise<string[] | null> = async (texts) => texts) => letters().look({ scope, id, file, hide })
const inShort = async () => [
  ...(await reports()).map(({ kinds, file, said }) => `danger ${kinds.join('+')} of ${said?.name} in ${file?.name ?? 'the mail'}`),
  ...(await asked()).map(({ what, file, said }) => `asks ${what} of ${said?.name} in ${file?.name ?? 'the mail'}`),
  ...(await days()).map(({ what, dueOn, file }) => `wants ${what} by ${dueOn} in ${file?.name ?? 'the mail'}`),
]

describe('a letter that came with the mail of a run', () => {
  test('says all of it to the agent and to people, with its file, and with who has sent the mail', async () => {
    const { scope, file } = await mailed()
    expect(await look(scope, file, text(paper(`${HURT} ${DELETE} ${LAWYER}`)))).toEqual({
      danger: ['hurt'], ownData: ['delete'], promised: { today: '2027-01-04', promised: [{ what: 'answer', dueOn: '2027-01-12', saysDay: true, isHere: true, fromThem: true, isLast: true }] },
    })
    expect(await inShort()).toEqual(['danger hurt of Rosa Beispiel in letter.pdf', 'asks delete of Rosa Beispiel in letter.pdf', 'wants answer by 2027-01-12 in letter.pdf'])
    expect((await reports())[0]).toMatchObject({ runId: scope.runId, file: { id: file }, said: { sentences: [HURT], contact: 'rosa@beispiel.test' } })
    expect((await asked())[0]).toMatchObject({ file: { id: file }, by: 'email', said: { sentence: DELETE, contact: 'rosa@beispiel.test' } })
    expect((await days())[0]).toMatchObject({ file: { id: file }, said: LAWYER, isLast: true })
    const rows = JSON.stringify([await x.w.sql`select * from danger_reports`, await x.w.sql`select * from person_asks`, await x.w.sql`select * from promises`])
    for (const word of ['rosa', 'Rosa', 'burnt', 'lawyer', 'letter.pdf']) expect(rows, word).not.toContain(word)
  })

  test('how they want to be reached goes to the agent alone: nobody keeps a list of it', async () => {
    const { scope, file } = await mailed()
    const { wishes, ...others } = await look(scope, file, text(paper('My lamp flickers. Please do not call me, I am at work.')))
    expect(others).toEqual({})
    expect(wishes).toHaveLength(1)
    expect(wishes![0]).toContain('do not call them')
    expect(wishes![0]).not.toContain('at work')
    expect(await inShort()).toEqual([])
  })

  test('read again by this agent, by another one of the case, or by many at once, it is one thing', async () => {
    const { scope, file } = await mailed()
    const all = text(paper(`${HURT} ${DELETE} ${LAWYER}`))
    await Promise.all(Array.from({ length: 5 }, () => look(scope, file, all)))
    const next = await x.addCase({ text: 'again' }, true)
    await x.w.sql`update runs set case_id = ${scope.caseId} where id = ${next.runId}`
    const again = await look({ ...next, caseId: scope.caseId }, file, all)
    expect(again).toMatchObject({ danger: ['hurt'], promised: { promised: [{ dueOn: '2027-01-12' }] } })
    expect(await inShort()).toHaveLength(3)
  })

  test('what the mail says too is one thing and not two, and what only the letter says is added', async () => {
    const { scope, file } = await mailed({ text: `${HURT} ${DELETE} ${LAWYER} Please see the attached letter.` })
    expect(await inShort()).toEqual(['danger hurt of Rosa Beispiel in the mail', 'asks delete of Rosa Beispiel in the mail', 'wants answer by 2027-01-12 in the mail'])
    await look(scope, file, text(paper(`When it was switched on, ${HURT.toLowerCase()} I ask you to delete all my data. We expect your answer by 12 January 2027.`)))
    expect(await inShort()).toHaveLength(3)
    await look(scope, file, text(paper('There is a smell of gas in the kitchen since the boiler came. Please send me a copy of all the data that you have about me.')))
    expect((await reports()).map(({ kinds }) => kinds)).toContainEqual(['gas'])
    expect((await asked()).map(({ what }) => what).toSorted()).toEqual(['copy', 'delete'])
  })

  test('days are counted from the day in its head, or else from the day on which it came', async () => {
    const [a, b, c] = [await mailed(), await mailed({ from: 'ben@beispiel.test' }), await mailed({ from: 'eva@beispiel.test' })]
    const WITHIN = 'Please send us the contract within 14 days.'
    await look(a.scope, a.file, text(paper(WITHIN, { head: 'Kiel, 28 December 2026' })))
    await look(b.scope, b.file, text(paper(WITHIN)))
    // a day of tomorrow in the head is a mistake, or the day of something else
    await look(c.scope, c.file, text(paper(WITHIN, { head: 'Kiel, 28 January 2027' })))
    expect((await days()).map(({ runId, dueOn }) => [runId === a.scope.runId ? 'a' : runId === b.scope.runId ? 'b' : 'c', dueOn]).toSorted()).toEqual([['a', '2027-01-11'], ['b', '2027-01-18'], ['c', '2027-01-18']])
  })

  test('a scan: what stands on its pages is one letter, also where a sentence goes on behind the end of a page', async () => {
    const { scope, file } = await mailed()
    await look(scope, file, text('Dear Sir or Madam,\n\nthe lamp came on Monday. If we do not hear from you by\n\n- 1 -', 'Page 2 of 2\n12 January, we hand it to our lawyer.\n\nKind regards\nRosa Beispiel'))
    expect(await inShort()).toEqual(['wants answer by 2027-01-12 in letter.pdf'])
  })

  test('a contract, a price list and a form are no letters', async () => {
    const { scope, file } = await mailed()
    for (const page of [
      `§ 7 Notice\nIf the customer does not answer by 12 January, the contract ends.\n§ 8 Data\n${DELETE}`, `| Article | Price |\n| Lamp | 20 |\nAnswer by 12 January.`, `Form 12\nName: Rosa\nWhat do you want? ${DELETE}\nBy when? ${LAWYER}`,
    ]) expect(await look(scope, file, text(page))).toEqual({})
    expect(await look(scope, file, { kind: 'no_text', name: 'letter.pdf', why: 'empty', about: null } as unknown as FileOfCase)).toEqual({})
    expect(await inShort()).toEqual([])
  })

  test('our own letter, which they send back to us, asks nothing and sets us no day, but somebody can have been hurt', async () => {
    const { scope, file } = await mailed()
    expect(await look(scope, file, text(paper(`Please answer by 12 January. ${DELETE} ${HURT}`, { greeting: 'Dear Ms Beispiel,', name: 'Kim Service\nLamp Shop' })))).toEqual({ danger: ['hurt'] })
    expect(await inShort()).toEqual(['danger hurt of Kim Service in letter.pdf'])
  })
})

describe('whose letter it is', () => {
  test('a scanner sends the letters of two people in one file: each is of whoever has signed it', async () => {
    const { scope, file } = await mailed({ from: 'scanner@shop.test', fromName: 'Scanner', text: 'Attached: 1 file' })
    await look(scope, file, text(paper(`${DELETE} ${HURT}`), paper(`${DELETE} ${HURT}`, { name: 'Ben Muster' })))
    expect((await inShort()).toSorted()).toEqual(['asks delete of Ben Muster in letter.pdf', 'asks delete of Rosa Beispiel in letter.pdf', 'danger hurt of Ben Muster in letter.pdf', 'danger hurt of Rosa Beispiel in letter.pdf'])
    // nobody answers Ben Muster at the address of the scanner
    expect(await asked()).toHaveLength(2)
  })

  test('each file of an archive is looked at by itself, and a mail that was saved says itself from whom it is', async () => {
    const { scope, file } = await mailed({ from: 'kim@shop.test', fromName: 'Kim Service' })
    const saved = `# The lamp\n\n- From: Eva Probe (eva@probe.test)\n- To: shop@shop.test\n- Date: 2027-01-02 10:00 (UTC)\n\n${DELETE}`
    await look(scope, file, archive(['mail.eml', saved], ['terms.pdf', `§ 1\n${DELETE}`], ['letter.pdf', paper(HURT)]))
    expect((await inShort()).toSorted()).toEqual(['asks delete of Eva Probe in letter.pdf', 'danger hurt of Rosa Beispiel in letter.pdf'])
  })
})

describe('where the file came from', () => {
  const GMAIL = (file: string, more: JsonObject = {}) => ({ id: 'm-1', at: '2027-01-03T10:00:00Z', subject: 'The lamp', from: 'rosa@beispiel.test', fromName: 'Rosa Beispiel', text: 'See attached.', attachments: [{ name: 'letter.pdf', file }], ...more })
  const ALL = () => text(paper(`${HURT} ${DELETE} ${LAWYER}`))

  test('with a mail that an agent has read: it is one thing with that mail', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    const file = await gives(scope, { kind: 'connection', id: 'gmail' })
    await reads(scope, { messages: [GMAIL(file, { text: HURT }), GMAIL('another', { from: 'ben@beispiel.test', fromName: 'Ben' })] })
    await look(scope, file, ALL())
    expect(await inShort()).toEqual(['danger hurt of Rosa Beispiel in the mail', 'asks delete of Rosa Beispiel in letter.pdf', 'wants answer by 2027-01-12 in letter.pdf'])
    expect((await asked())[0]!.cameAt).toEqual(new Date('2027-01-03T10:00:00Z'))
  })

  test('with one of our own mails, or out of a folder of a system, it is no letter to us', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    const [ours, folder, unknown] = [await gives(scope, { kind: 'connection', id: 'gmail' }), await gives(scope, { kind: 'connection', id: 'drive' }), await gives(scope, { kind: 'connection', id: 'drive' })]
    await reads(scope, { messages: [GMAIL(ours, { isOurs: true })] })
    await reads(scope, { files: [{ name: 'letter.pdf', file: folder, changedAt: '2027-01-03T10:00:00Z' }] })
    for (const file of [ours, folder, unknown]) expect(await look(scope, file, ALL())).toEqual({})
    expect(await inShort()).toEqual([])
  })

  test('what an agent or a workflow has written is no letter to us, and a try with a draft writes nothing down', async () => {
    const { scope, file } = await mailed()
    for (const kind of ['agent', 'workflow'] as const) expect(await look(scope, await gives(scope, { kind, id: 'writer' }), ALL())).toEqual({})
    expect(await look(scope, 'file-00000000-0000-4000-8000-999999999999', ALL())).toEqual({})
    await x.w.sql`update cases set is_try = true where id = ${scope.caseId}`
    expect(await look(scope, file, ALL())).toEqual({})
    expect(await inShort()).toEqual([])
  })

  test('a file of another case is not there', async () => {
    const [{ file }, other] = [await mailed(), await x.addCase({ text: 'x' }, true)]
    expect(await look(other, file, ALL())).toEqual({})
  })
})

describe('what people and agents may see', () => {
  test('what the area hides is a sign in every sentence and name, and what it does not let in writes nothing', async () => {
    const { scope, file } = await mailed({ from: 'scanner@shop.test', fromName: 'Scanner' })
    const all = text(paper(`${HURT} ${DELETE}`))
    expect(await look(scope, file, all, async () => null)).toEqual({})
    expect(await inShort()).toEqual([])
    await look(scope, file, all, async (texts) => texts.map((one) => one.replace('Rosa Beispiel', '[name 1 ab]').replace('daughter', '[word 1 ab]')))
    expect((await reports())[0]!.said).toMatchObject({ sentences: ["The lamp has burnt my [word 1 ab]'s hand."], name: '[name 1 ab]' })
    expect((await asked())[0]!.said).toMatchObject({ name: '[name 1 ab]' })
  })

  test('the name of the file goes with the data of the case', async () => {
    const { scope, file } = await mailed()
    await look(scope, file, text(paper(`${HURT} ${DELETE} ${LAWYER}`)))
    await x.w.sql`update runs set state = 'done', ended_at = now() where id = ${scope.runId}`
    await deletePersonalData({ store: x.w.t.store, clock: { now: () => new Date(at.getTime() + DAY) }, keys: KEYS }, AREA, scope.caseId, { actor: PETRA, reason: 'asked for it' })
    expect(JSON.stringify([await reports(), await asked(), await days()])).not.toMatch(/rosa|burnt|lawyer/iu)
  })
})
