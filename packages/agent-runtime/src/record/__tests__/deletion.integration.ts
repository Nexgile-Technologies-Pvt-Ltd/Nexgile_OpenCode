/** What goes from the record, and what stays (RTM-8): the personal data of a case, and the records whose time is over. */
import type { SQL } from 'bun'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { type Body, closeBody } from '../../case-tests/body.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { DangerDesk, LetterDangers } from '../../danger/index.ts'
import { LetterAsks } from '../../person-requests/index.ts'
import { Promises } from '../../promises/index.ts'
import {
  addApproval,
  addConversation,
  addDecision,
  addMemoryEntry,
  noteMemoryCalls,
  addMemoryProposal,
  addNotices,
  addAskedRound,
  addAskedTask,
  addOffer,
  addWebhook,
  putCallBack,
  setTaskAnswers,
  beginTalk,
  addObservation,
  addOutside,
  addQuestion,
  addQuestionFile,
  addRun,
  addEventArrival, addEventMessage, addStart, addStepInBase,
  addSheetVersion,
  addSummary,
  addTurn,
  addWrittenFile,
  answerTurn,
  askWorkers,
  changeKept,
  addContext,
  changeRunTags,
  deleteRunRecords,
  endApproval,
  endQuestion,
  endTriggerEvent,
  FolderObjects,
  getArea,
  getCase,
  getRun,
  giveFilesToRun,
  hideValues,
  holdBudget,
  holdKept,
  holdMemory,
  type InboxTimes,
  keepTriggerEvent,
  listCleanUps,
  markRecordsDeleted,
  noteOutsideWord,
  moveRun,
  openStore,
  putFileLink,
  putKeptEntry,
  putPageWait,
  putPerson,
  putRight, putSourceAnswer,
  putTrigger,
  sha256,
  startStep,
  takeCase,
  takeFromBudget,
  talkBecame,
  waitForConnection,
  waitForTalk,
  raiseClass, askLowerClass, endClassChange,
} from '../../store/index.ts'
import { CaseIsOpen, cleanUp, type DeletionOptions, deleteOldRecords, deletePersonalData, deleteValuesOfRuns, type ForgettingEngine, setRecordDays } from '../deletion.ts'
import { TalkTexts } from '../../conversations/texts.ts'
import { closeWords } from '../../quality/reasons.ts'
import { markRun } from '../../quality/words.ts'
import { exportCase } from '../case-copy.ts'
import { exportRecords } from '../export.ts'
import { findCases, type FoundCase } from '../find.ts'
import { keepRecords } from '../keeper.ts'
import { RecordLists } from '../lists.ts'
import { personText } from '../person-text.ts'
import { readCaseKey } from '../run-record.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type CheckOptions, verifyArea, verifyRecord } from '../verify.ts'
import { whileRestored } from '../../store/testing/index.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

const DAY_MS = 86_400_000
const ADA = 'Ada Example'
/** So long that it lies in the object store. */
const LONG = `${ADA} ${'wrote a long letter. '.repeat(5000)}`
const signer = createRecordSigner(new Uint8Array(32).fill(3))
const by = { actor: { kind: 'person', id: 'operator-1' }, reason: 'Request 17' } as const

let w: RecordWorld
let copiesFolder: string
let copies: FolderObjects
let check: CheckOptions
let forgotten: string[]
let options: DeletionOptions & { engine: ForgettingEngine }
beforeEach(async () => {
  w = await recordWorld({ connections: 10 })
  // the database goes by its own clock
  w.clock.at = Date.now() - 100 * DAY_MS
  await w.storeByTheClockOfTheTest()
  copiesFolder = await mkdtemp(join(tmpdir(), 'nexgile-lists-'))
  copies = new FolderObjects(copiesFolder)
  check = { store: w.t.store, verifier: createRecordVerifier([signer.publicKey]), copies }
  forgotten = []
  options = { store: w.t.store, clock: w.clock, keys: w.keys, engine: { forget: async (runId) => (forgotten.push(runId), true) } }
  await w.t.store.asAdministrator((tx) => putPerson(tx, { id: 'sam', issuer: 'https://id.example.com', subject: 's-1', email: 'sam@example.com', name: 'Sam', at: w.clock.now() }))
  await w.t.store.inArea('finance', async (tx) => {
    await addOffer(tx, { address: 'refund', kind: 'workflow', package: 'refunds', name: 'refund', isOn: true, by: 'sam', at: w.clock.now() })
    await addWebhook(tx, { id: 'partner-host', kind: 'host', address: 'partner.test', events: [], workflows: null, withOutput: false, by: 'sam', at: w.clock.now() })
  })
})
afterEach(async () => {
  await w.drop()
  await rm(copiesFolder, { recursive: true, force: true })
})

const keep = (area = 'finance') => keepRecords({ ...options, signer, copies }, area)
/** On a list and copied, and nothing is deleted. */
const signed = async () => {
  const lists = new RecordLists({ store: w.t.store, clock: w.clock, signer, copies })
  await lists.sign('finance')
  await lists.copy('finance')
}
const setDays = (recordDays: number | null, area = 'finance') => setRecordDays(options, area, recordDays)
/** Until when the key of the case holds back a second start, in days from today. The case itself was made on a day that is always the same. */
const setKeyUntil = async (days: number, ...scopes: RunScope[]) => {
  for (const { caseId } of scopes) await w.sql`update cases set key_until = now() + ${days} * interval '1 day' where id = ${caseId}`
}
/** The run is over: its row and its last event say so. */
async function end(scope: RunScope): Promise<void> {
  await w.t.store.inArea(scope.areaId, (tx) => moveRun(tx, scope.runId, { from: ['running'], to: 'done', output: { inline: ADA }, at: w.clock.now() }))
  await w.record.append({ scope, eventKey: 'run.finished:0', actor: { kind: 'workflow', id: 'refund' }, event: { type: 'run.finished', v: 1, result: 'done', output: ADA, problem: null, costUsd: '0' } })
}
const claimOf = (scope: RunScope, order = scope.runId) => ({ scope, requestKey: 'refund/1', actionId: 'book-refund', key: [ADA, order], input: { to: ADA, text: LONG }, keyIsSent: true, limits: [] })

/** A file for a run to begin with. */
async function handedIn(areaId: string, bytes: Uint8Array): Promise<string> {
  const files = new Files({ store: w.t.store, keys: w.keys, clock: w.clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => expect(error).toBeNull() })
  const giver = { kind: 'person', id: 'sam' } as const
  const begun = await files.begin({ areaId, by: giver, name: `${ADA}.txt`, size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  const received = await files.receive({ areaId, id: begun.file.id, by: giver, from: 0, bytes: (async function* () { yield bytes })() })
  if (received.kind === 'refused') throw new Error(received.message)
  return (await files.whenLookedAt(areaId, received.file, 10_000)).id
}

/** The run answers the next message of the conversation of its case. The first one begins it. */
async function talk(scope: RunScope, number: number, said: string, answered: string): Promise<void> {
  const { store } = w.t
  const { areaId, runId, caseId } = scope
  const [at, texts] = [w.clock.now(), new TalkTexts(store.objects)]
  await store.inArea(areaId, async (tx) => {
    const key = (await readCaseKey(w.keys, tx, scope))!
    const { releaseId } = (await getRun(tx, runId))!
    const conversationId = `talk-${caseId}`
    if (number === 1) await addConversation(tx, { id: conversationId, personId: 'sam', package: 'refunds', agent: 'reader', caseId, firstRunId: runId, releaseId, title: await texts.closeTitle(scope, key, said), beginKey: conversationId, keepMs: 1000 * DAY_MS, at })
    await addTurn(tx, { conversationId, number, runId, key: `digest ${number}`, body: 'digest', said: await texts.closeSaid(scope, key, { text: said }), at, isNewer: false })
    await answerTurn(tx, { runId, answered: await texts.closeAnswer(scope, key, { text: answered, sources: [{ number: 1, title: `Letter of ${ADA}`, tool: 'read:get-letter', receipt: 'seen-1' }] }), tokens: 7, at })
    const sheet = await texts.closeSheet(scope, key, { title: null }, { kind: 'document', text: `Beside the chat: ${said}` })
    await addSheetVersion(tx, { conversationId, number: number === 1 ? null : 1, kind: 'document', by: 'agent', basedOn: number === 1 ? null : number - 1, isForAll: true, runId, turn: number, requestKey: `${runId}/show`, ...sheet, digest: 'e'.repeat(64), size: 20, rests: ['seen-1'], at, mostSheets: 50, mostVersions: 200 })
    await addSummary(tx, {
      conversationId, isForAll: false, basedOn: number === 1 ? null : number - 1, upTo: number, waiting: [], messages: number, by: 'agent', isCorrected: false, runId, rests: ['seen-1'], at, oldestAt: at,
      body: await texts.closeSummary(scope, key, { points: [{ text: `In short: ${said}`, turns: [number], at: at.toISOString() }], kept: [{ turn: number, by: 'person', words: `${said} INV-1`, values: ['INV-1'], at: at.toISOString() }], acts: [] }),
    })
  })
}

/** A letter and a list for Ada, and the letter once more: what a step that writes files keeps (FIL-4). */
async function wroteFiles({ areaId, runId, caseId }: RunScope): Promise<void> {
  const { store } = w.t
  for (const [number, name] of [`Letter to ${ADA}.docx`, `Orders of ${ADA}.xlsx`, `Letter to ${ADA}.docx`].entries()) {
    const [id, bytes] = [`file-${crypto.randomUUID()}`, new TextEncoder().encode(`${ADA} ${number}`)]
    const part = { name: `written-${id}`, size: bytes.length }
    await store.objects.put(`${areaId}/files/${id}/${part.name}`, bytes)
    const kept = await store.inArea(areaId, (tx) => addWrittenFile(tx, {
      id, name, type: 'application/octet-stream', size: bytes.length, hasPassword: false, lookedBy: null, givenBy: { kind: 'workflow', id: 'refund' }, addedAt: w.clock.now(), digest: sha256(bytes), parts: [part],
      dataKey: { ciphertext: new Uint8Array(60), keyId: 'test' }, runId, caseId, step: `write-${number}`, requestKey: `write-${number}`, template: null, madeFrom: null, holds: null, told: null,
    }, { files: 9, bytes: 10_000 }))
    expect(kept).toMatchObject({ kind: 'kept', isNew: true, file: { version: number === 2 ? 2 : 1 } })
  }
}

/** What a judge wrote about a call in a run, and in a round. */
const ABOUT = { call: 'It asked for Hal Lamont', round: 'It never greets Ida Lamont', recheck: 'Called Jo Lamont once more' }
/** A judge and a person have written about a run that is over. */
async function judged({ areaId, runId, caseId }: RunScope, reason: string, why: string): Promise<void> {
  const { store } = w.t
  await w.sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, chosen_at, ended_at) values (${areaId}, ${runId}, 'reader', 'refunds', '2026-12-01', '1.0.0', 'sample', '1', 'judged', 2, true, now(), now())`
  const bytes = await store.inArea(areaId, async (tx) => closeWords(store.objects, { areaId, runId }, { agent: 'reader', judge: 'judge:polite' }, await readCaseKey(w.keys, tx, { areaId, caseId }), reason))
  await w.sql`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, reason, at) values (${areaId}, ${runId}, 'reader', 'judge:polite', 'Polite', 2, 1, 5, 4, ${bytes}, ${w.clock.now()})`
  const at = w.clock.now()
  const readKey = async () => (await store.inArea(areaId, (tx) => readCaseKey(w.keys, tx, { areaId, caseId })))!
  // and about one call in it (EVA-3)
  const piece = `c/${runId}/1`
  const ofCall = await closeWords(store.objects, { areaId, runId }, { piece, judge: 'judge:polite' }, await readKey(), ABOUT.call)
  await w.sql`insert into quality_pieces (area_id, id, kind, run_id, event, tool, came, agent, package, day, version, why, place, state, score, is_low, chosen_at, ended_at) values (${areaId}, ${piece}, 'call', ${runId}, 1, 'read:get-letter', 'done', 'reader', 'refunds', '2026-12-01', '1.0.0', 'sample', '1', 'judged', 2, true, now(), now())`
  await w.sql`insert into quality_piece_scores (area_id, piece_id, judge, title, result, least, most, good_from, reason, at) values (${areaId}, ${piece}, 'judge:polite', 'Polite', 2, 1, 5, 4, ${ofCall}, ${at})`
  // and in a round that somebody asked for (EVA-4)
  const round = crypto.randomUUID()
  const inRound = await closeWords(store.objects, { areaId, runId }, { round, agent: 'reader', judge: 'judge:refunds/polite' }, await readKey(), ABOUT.round)
  await w.sql`insert into quality_rounds (area_id, id, name, made_by_kind, made_by, asked_at, chosen, found, runs, works, agents) values (${areaId}, ${round}, 'A round', 'person', 'sam', ${at}, '{}', 1, 1, 1, '[]')`
  await w.sql`insert into quality_round_judges (area_id, round_id, judge, place, asked, title, least, most, good_from) values (${areaId}, ${round}, 'judge:refunds/polite', 0, '{}', 'Polite', 1, 5, 4)`
  await w.sql`insert into quality_round_works (area_id, round_id, run_id, agent, package, version, kind, place, state, score, is_low, ended_at) values (${areaId}, ${round}, ${runId}, 'reader', 'refunds', '1.0.0', 'run', 1, 'judged', 2, true, ${at})`
  await w.sql`insert into quality_round_scores (area_id, round_id, run_id, agent, judge, title, result, least, most, good_from, reason, at) values (${areaId}, ${round}, ${runId}, 'reader', 'judge:refunds/polite', 'Polite', 2, 1, 5, 4, ${inRound}, ${at})`
  // it waited at a stop, and somebody said how it goes on (#2215)
  await w.sql`insert into held_runs (area_id, stop_id, run_id, release, passes, by_id, reason, asked_at, done_at) values (${areaId}, ${crypto.randomUUID()}, ${runId}, 'same', true, 'sam', 'Her letter cannot wait.', ${at}, ${at})`
  // in the middle of the letter they asked something about their own data (#2215)
  const asks = new LetterAsks({ store, clock: w.clock, keys: w.keys, isOn: () => true, timeZoneOf: () => 'Europe/Berlin' })
  await asks.keep({ areaId, caseId, runId }, asks.find(areaId, () => [{ text: 'Please delete all my data, for Kay Lamont.', at: null, by: 'email', sender: `${runId}@example.test`, name: 'Kay Lamont', contact: 'kay@example.test' }]))
  // and an answer has promised them something by a day (#2215)
  const promises = new Promises({ store, clock: w.clock, keys: w.keys, isOn: () => true, timeZoneOf: () => 'Europe/Berlin', worksOn: () => true, content: { reveal: async ({ value }) => ({ value }) as never } })
  await store.inArea(areaId, (tx) => promises.writeAnswer(tx, { areaId, caseId, runId }, promises.ofAnswer(areaId, 'We will call Kay Lamont tomorrow.'), []))
  // and it says that a lamp has burnt them, and somebody has noted what they did (#2215)
  const dangers = new LetterDangers({ store, clock: w.clock, keys: w.keys, isOn: () => true })
  await dangers.keep({ areaId, caseId, runId }, dangers.find(areaId, () => [{ text: 'The lamp has burnt my hand, says Kay Lamont.', at: null, by: 'email', sender: `${runId}@example.test`, name: 'Kay Lamont', contact: 'kay@example.test' }]), 'o-1')
  const desk = new DangerDesk({ store, clock: w.clock, keys: w.keys })
  for (const { id, runId: of } of (await desk.list(areaId, { state: 'open', after: null, limit: 50 })).reports) if (of === runId) await desk.decide(areaId, id, { was: 'open', state: 'looked_after', note: 'I have called Kay Lamont.' }, { kind: 'person', id: 'sam' })
  // somebody has looked at it again and wrote what they did (#2215)
  const list = crypto.randomUUID()
  await w.sql`insert into start_lists (area_id, id, name, start, package, workflow, made_by, made_at, in_their_name, columns, lines, state, since, next_at) values (${areaId}, ${list}::uuid, 'Letters of December', 'refunds.refund.by-hand', 'refunds', 'refund', 'sam', ${w.clock.now()}, false, '[]', 1, 'over', ${w.clock.now()}, ${w.clock.now()})`
  await w.sql`insert into start_list_lines (area_id, list_id, line, state, run_id, tried_at) values (${areaId}, ${list}::uuid, 2, 'begun', ${runId}, ${w.clock.now()})`
  const recheck = crypto.randomUUID()
  await w.sql`insert into rechecks (area_id, id, name, why, made_by, made_at, chosen, runs) values (${areaId}, ${recheck}, 'Letters of December', 'The answers named a wrong day.', 'sam', ${at}, '{}', 1)`
  await w.sql`insert into recheck_runs (area_id, recheck_id, run_id, place, outcome, note, decided_by, decided_at) values (${areaId}, ${recheck}, ${runId}, 1, 'repaired', ${await closeWords(store.objects, { areaId, runId }, { recheck }, await readKey(), ABOUT.recheck)}, 'sam', ${at})`
  expect(await markRun({ store, keys: w.keys, clock: w.clock, releases: { load: () => Promise.resolve(null) } }, areaId, { runId, personId: 'sam', mark: { isGood: false, why } })).toBe(true)
}

/** A test out of the case (QUA-3), with what stands behind a made-up name, and a key that a person took out. */
async function caseTest({ areaId, runId, caseId, releaseDigest }: RunScope, state: 'sent' | 'draft', { real, why = null }: { real: string; why?: string | null }): Promise<string> {
  const { store } = w.t
  await w.sql`insert into people (id, issuer, subject, email, name, created_at) values ('mia', 'https://id.example.com', 's-2', 'mia@example.com', 'Mia', now()) on conflict do nothing`
  const id = crypto.randomUUID()
  const pieces = [{ real, made: 'Nadia Example', kind: 'person', id: 0 }, { real: 'sk-made-up', made: 'xx-made-up', kind: 'secret', id: 1 }, { real: '2026-11-03', made: '2026-12-08', kind: 'date', id: 2 }]
  const body = { made: { shape: {}, data: { note: 'as it was' }, state: { pieces } }, notes: [], judges: [], right: null, why, asks: [], file: null } as unknown as Body
  const bytes = await closeBody(store, { areaId, runId }, id, (await store.inArea(areaId, (tx) => readCaseKey(w.keys, tx, { areaId, caseId })))!, body)
  const [by, at] = state === 'sent' ? ['sam', w.clock.now()] : [null, null]
  await w.sql`insert into case_tests (area_id, id, run_id, package, version, release_digest, state, body, made_by, made_at, changed_at, asked_by, asked_at, agreed_by, agreed_at, sent_at) values (${areaId}, ${id}, ${runId}, 'refunds', '1.0.0', ${releaseDigest}, ${state}, ${bytes}, 'sam', ${w.clock.now()}, now(), ${by}, ${at}, ${by && 'mia'}, ${at}, ${at})`
  return id
}

async function inSet({ areaId, runId }: RunScope, state: 'sent' | 'draft', test: string): Promise<void> {
  const [set, by, at] = [crypto.randomUUID(), ...(state === 'sent' ? ['sam', w.clock.now()] : [null, null])]
  await w.sql`insert into case_sets (area_id, id, name, package, made_by, made_at, changed_at, chosen, plan, found, able, runs, state, asked_by, asked_at, agreed_by, agreed_at, sent_at) values (${areaId}, ${set}::uuid, 'Letters of December', 'refunds', 'sam', now(), now(), '{}', 'lot', 1, 1, 1, ${state}, ${by}, ${at}, ${by && 'mia'}, ${at}, ${at})`
  await w.sql`update case_tests set set_id = ${set}::uuid where area_id = ${areaId} and id = ${test}::uuid`
  await w.sql`insert into case_set_runs (area_id, set_id, run_id, place, state, test_id, says, workflow, version, result, touched, asks) values (${areaId}, ${set}::uuid, ${runId}, 1, 'made', ${test}::uuid, 'wrong', 'refund', '1.0.0', 'refunded', array['rule:refund-allowed'], true)`
}

/** A run that is over, with something in every table that holds what a run did. */
async function fullRun(): Promise<RunScope> {
  const { store } = w.t
  const scope = await w.newRun()
  const { areaId, runId, caseId } = scope
  const at = w.clock.now()
  const until = new Date(at.getTime() + 1000 * DAY_MS)
  // a run that another one has started has a name of its own
  await w.sql`update runs set subject = ${`${ADA} ${runId}`}, search_subject = lower(${`${ADA} ${runId}`}) where id = ${runId}`
  await w.record.append(step(scope, 'read'))
  await w.record.append(finished(scope, 'read', { customer: ADA }))
  await w.record.append(finished(scope, 'write', { letter: LONG }))
  // large and not personal
  const long = finished(scope, 'look', null)
  await w.record.append({ ...long, event: { ...long.event, observationIds: Array.from({ length: 2000 }, (_, i) => `observation-${i}-${'x'.repeat(30)}`) } as typeof long.event })

  const ledger = new PostgresLedger({ store, now: w.clock.now, keys: w.keys })
  const claim = await ledger.claim(claimOf(scope))
  if (claim.kind !== 'claimed') throw new Error(claim.kind)
  await ledger.send(areaId, claim.attempt.attemptId)
  await ledger.settle(areaId, claim.attempt.attemptId, { state: 'unknown', problem: { code: 'no_answer', message: `no answer about ${ADA}` } })
  await ledger.answer(areaId, claim.attempt.attemptId, { person: 'sam', saw: 'not_happened', where: 'the list', words: `nothing for ${ADA}` })

  const file = new TextEncoder().encode(`a letter of ${ADA}`)
  await store.objects.put(`${areaId}/runs/${runId}/${sha256(file)}`, file)
  const began = await handedIn(areaId, file)
  const letter = await store.keep(areaId, `runs/${runId}`, { mail: LONG })
  const times: InboxTimes = { askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null }
  await store.inArea(areaId, async (tx) => {
    await putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
    await keepTriggerEvent(tx, { id: `event-${runId}`, triggerId: 'form', key: `mail of ${ADA} ${runId}`, digest: 'd', at })
    await endTriggerEvent(tx, `event-${runId}`, { runId, at })
    await giveFilesToRun(tx, [{ id: began, field: 'letter' }], { runId, caseId })
    await addEventMessage(tx, 'form', { id: `message-${runId}`, at, size: 9, body: new TextEncoder().encode(ADA), ciphertext: new Uint8Array(1), keyId: 'k' })
    await addEventArrival(tx, 'form', { id: `arrival-${runId}`, at, messageId: `message-${runId}`, part: 1, event: 'order.returned', eventId: `mail of ${ADA}`, outcome: 'started', why: null, place: null, field: null, status: 202, times: 1, secret: 1, runId, cameAs: null, againOf: null, by: null, isExample: false })
    await addStart(tx, { runId, triggerId: 'form', forPerson: 'sam', accessKey: 'key-1', content: { found: [{ kind: 'email', rule: 'hide', count: 1, paths: ['/mail'] }] }, at, waits: false })
    await putRight(tx, caseId, 'invoice', { runId, step: 'read', agentId: 'reader', givenTo: 'clerk', givenStep: 'read/clerk/1' }, at)
    await holdBudget(tx, { runId, key: 'case' }, at)
    await takeFromBudget(tx, { runId, key: 'case' }, { id: `call-${runId}`, usd: 1_000_000, tokens: 10, until: at })
    await putSourceAnswer(tx, {
      package: 'refunds', agent: 'reader', field: `days ${runId}`, between: [{ key: 'handbook:1', version: '1.0' }, { key: 'handbook:2', version: '1.0' }], right: null, note: `because of ${ADA}`, person: 'sam', at, runId,
      said: [{ title: 'A', address: null, owner: 'support', quote: '14 days' }, { title: 'B', address: null, owner: 'support', quote: '30 days' }],
    })
    await startStep(tx, { runId, key: 'read', step: 'read', kind: 'agent', input: letter, at })
    await addObservation(tx, { id: `seen-${runId}`, runId, tool: { kind: 'read', id: 'get-customer' }, input: { name: ADA }, forPerson: null, at, version: '3', digest: 'd', kept: { digest: 'd', size: 1, keyId: 'k', until: at }, documents: [{ page: `knowledge/letters/${ADA}`, version: '3', holdsFor: null }] })
    const talk = { id: `talk-${runId}`, turn: 1 }
    await beginTalk(tx, { ...talk, connection: 'freight', skill: 'find-shipment', agent: 'Freight agent', runId, work: `work-${runId}`, isWrite: false, messageId: `said-${runId}`, address: { url: 'https://freight.partner.test/a2a', binding: 'JSONRPC', version: '1.0', tenant: null }, endsAt: at, callBackDigest: null }, at)
    await talkBecame(tx, talk, { state: 'at_work', taskId: `the shipment of ${ADA}`, contextId: ADA }, at)
    await waitForTalk(tx, talk, { runId, requestKey: 'read/1' }, `wait-${runId}`)
    // an agent of another platform has asked for this run
    await addAskedTask(tx, { runId, address: 'refund', key: 'partner', personId: 'sam', contextId: `context of ${ADA}`, messageId: `message of ${ADA}`, conversationId: `talk-with-${runId}`, turnId: '1', begunAt: at })
    await addContext(tx, { address: 'refund', key: 'partner', personId: 'sam', contextId: `context of ${ADA} ${runId}` }, { conversationId: `talk-with-${runId}`, at })
    await setTaskAnswers(tx, runId, [{ message: `answer of ${ADA}`, to: `question-${runId}` }])
    await putCallBack(tx, { runId, id: ADA, webhookId: 'partner-host', url: `https://partner.test/${runId}`, secrets: { ciphertext: new TextEncoder().encode(ADA), keyId: 'k' } }, at)
    await waitForConnection(tx, { connection: 'freight', kind: 'a2a', isMissing: true }, { runId, requestKey: 'read/1' }, `connection-${runId}`, new Date())
    await putPageWait(tx, { id: `pages-${runId}`, fileId: `letter-${runId}`, runId, pages: [1, 2], askedAt: at }, 'draft/letter')
    await addAskedRound(tx, { runId, requestKey: 'read/1', retries: 0 }, { round: 1, asks: { requests: { who: { method: 'elicitation/create', params: { message: `Is it ${ADA}?` } } }, digests: { who: 'd' }, state: `about ${ADA}` }, at })
    // a text has said a class, and somebody wants a lower one
    await raiseClass(tx, caseId, { mark: `text ${sha256(file)}`, class: 'protected', rank: 3, source: 'text', runId }, at)
    await askLowerClass(tx, { id: `lower-${runId}`, of: { caseId }, runId, from: 'protected', to: null, reason: `${ADA} is made up`, askedBy: 'sam', at })
    await endClassChange(tx, `lower-${runId}`, { decision: 'rejected', by: 'ada', note: `Who says that of ${ADA}?`, at })
    await hideValues(tx, { caseId, tag: 'abcde', values: [{ kind: 'email', digests: ['d'], ciphertext: new Uint8Array([1]), keyId: 'k' }], at })
    await addApproval(tx, { ...times, id: `approval-${runId}`, runId, requestKey: 'refund/1', digest: 'd', rule: 'r', title: `Refund to ${ADA}`, effect: 'final', amount: null, request: letter, role: 'operator', standIn: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0 })
    await addDecision(tx, { id: `no-${runId}`, approvalId: `approval-${runId}`, person: 'sam', answer: 'no', reason: `${ADA} has it already`, wanted: null, role: 'operator', ownReason: null, saw: `Refund to ${ADA}`, seenDigest: 'd', asStandIn: false, at })
    await endApproval(tx, `approval-${runId}`, { state: 'refused', reason: `${ADA} has it already`, at })
    await addQuestion(tx, { ...times, id: `question-${runId}`, runId, requestKey: 'ask', title: `Who is ${ADA}?`, request: letter, role: 'operator', toPeople: null, standIn: null, about: null })
    await addQuestionFile(tx, { id: `file-${runId}`, questionId: `question-${runId}`, personId: 'sam', field: 'photo', name: `${ADA}.jpg`, type: 'image/jpeg', digest: sha256(file), size: file.length, addedAt: at })
    // somebody outside whom Sam has added, and who has said no in their own row
    const added = { given: { email: `${ADA}@weber.test`, name: ADA, language: 'en', group: ADA, like: 0 }, by: 'sam', insteadOf: null } as const
    await addOutside(tx, { id: `outside-${runId}`, about: 'question', aboutId: `question-${runId}`, place: 0, at, endsAt: until, is: { link: { ciphertext: new Uint8Array(40), keyId: 'k' }, remindAt: until }, enough: 1, group: ADA, added })
    await noteOutsideWord(tx, { id: `outside-${runId}`, runId }, { said: 'no', answer: letter })
    await endQuestion(tx, { id: `question-${runId}`, runId, about: null }, { state: 'answered', answer: letter, reason: null, at })
    await addNotices(tx, { about: 'approval', id: `approval-${runId}` }, 'asked', ['sam'], at)
    const asked = { id: `call-${runId}`, runId, question: 'tax', step: 'tax', connection: 'prices', name: 'computeTax', version: '1', kind: 'read', input: { ciphertext: new TextEncoder().encode(ADA), keyId: 'k' }, outputSchema: null, endsWithRun: true, files: null, at } as const
    await askWorkers(tx, asked, { repeatKey: ADA, timeoutMs: 1_000, beginBy: null })
    await putFileLink(tx, { digest: sha256(new TextEncoder().encode(runId)), runId, fileId: `file-${runId}`, requestKey: 'send/1', connection: 'archive', account: 'archive', at, endsAt: until })
    // both cases write into one memory, each an entry of its own
    const memory = await holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: ['c-17'], tryCase: null }, `memory-${runId}`)
    await addMemoryEntry(tx, memory!.id, { text: `${ADA} wants letters on paper`, by: { runId, requestKey: 'remember/1' }, at, until }, null)
    await noteMemoryCalls(tx, [{ by: 'agent', package: 'refunds', agent: 'reader', run: { id: runId, requestKey: 'remember/1' }, memory: memory!.id, did: 'kept', count: 1, entries: [{ memory: memory!.id, number: 1, version: 1 }] }], at)
    // and what a model has found in the case waits for a yes
    await addMemoryProposal(tx, memory!.id, { id: `proposal-${runId}`, runId, requestKey: 'propose/1', caseId, kind: 'wishes', text: `${ADA} wants mails`, sentence: `Please write mails to ${ADA}.`, place: 'letter', said: 'd', keepMs: 1_000, overAt: null, against: null, at, expiresAt: until })
    // a workflow keeps one value for the next run, and which letters it has seen
    for (const [name, value] of [['last', ADA], ['seen', null]] as const) {
      const kept = (await holdKept(tx, { package: 'refunds', workflow: 'refund', name, keys: [''], tryCase: null }, { id: `${name}-value`, at, until }))!
      if (value === null) await putKeptEntry(tx, kept.id, `digest of ${runId}`, { at, until, runId, requestKey: 'put/1' })
      else await changeKept(tx, kept, { does: 'set', value, before: kept.value, after: value, by: { runId, requestKey: 'set/1' }, at, until })
    }
    await changeRunTags(tx, runId, { add: [`call ${ADA}`], remove: [], by: 'sam', at })
    await addStepInBase(tx, { runId, step: 'keep', caseId, workId: runId, base: 'solutions', change: 1, needs: null, package: 'refunds', workflow: 'refund', documents: [{ name: `ticket of ${ADA}`, title: `Letter of ${ADA}`, what: 'put', wasThere: false }], waits: false }, at)
  })
  await talk(scope, 1, `${ADA} asks`, `${ADA} was told`)
  await end(scope)
  await judged(scope, `It does not greet ${ADA}`, `${ADA} called again`)
  // a test out of it is in Studio, and somebody makes another one
  // the one is in a set that Studio has, and the other in one that somebody still looks at (EVA-6)
  for (const state of ['sent', 'draft'] as const) await inSet(scope, state, await caseTest(scope, state, { real: ADA }))
  const group = crypto.randomUUID()
  await w.sql`insert into wrong_groups (area_id, id, package, name, cause, made_at) values (${scope.areaId}, ${group}, 'refunds', ${`Forgets the day ${group}`}, 'rule', now())`
  await w.sql`insert into wrong_cases (area_id, id, package, kind, run_id, at, group_id) values (${scope.areaId}, ${crypto.randomUUID()}, 'refunds', 'mark', ${scope.runId}, now(), ${group})`
  // what a service has answered to a schedule
  await w.sql`insert into schedule_calls (area_id, id, trigger_id, run_id, at, took_ms, status, begins) values (${areaId}, ${`call-${runId}`}, 'form', ${runId}, ${at}, 12, 200, ${`{"customer":"${ADA}"}`})`
  return scope
}

/** The tables that hold what a run or a case did, with the column that leads there. */
const TABLES: Record<string, string> = {
  start_list_lines: 'x.run_id = $run',
  cases: 'x.id = $case',
  hidden_values: 'x.case_id = $case',
  case_classes: 'x.case_id = $case',
  class_marks: 'x.run_id = $run',
  class_changes: 'x.run_id = $run',
  case_signs: 'x.case_id = $case',
  runs: 'x.id = $run',
  run_steps: 'x.run_id = $run',
  run_events: 'x.run_id = $run',
  unsent_events: 'x.run_id = $run',
  event_waits: 'x.run_id = $run',
  heard_events: 'x.run_id = $run',
  stopped_runs: 'x.run_id = $run',
  action_attempts: 'x.run_id = $run',
  observations: 'x.run_id = $run',
  asked_back: 'x.run_id = $run',
  a2a_talks: 'x.run_id = $run',
  a2a_tasks: 'x.run_id = $run',
  a2a_call_backs: 'x.run_id = $run',
  a2a_waits: 'x.run_id = $run',
  connection_waits: 'x.run_id = $run',
  page_waits: 'x.run_id = $run',
  worker_calls: 'x.run_id = $run',
  computers: 'x.run_id = $run',
  workbenches: 'x.run_id = $run',
  workbench_parts: 'x.run_id = $run',
  workbench_repositories: 'x.run_id = $run',
  workbench_changes: 'x.run_id = $run',
  leaving_results: 'x.run_id = $run',
  documents_read: 'x.run_id = $run',
  files_met: 'x.run_id = $run',
  file_links: 'x.run_id = $run',
  schedule_starts: 'x.run_id = $run',
  schedule_calls: 'x.run_id = $run',
  run_series: 'x.id = $run or x.run_id = $run',
  run_tries: 'x.run_id = $run',
  things_done: 'x.run_id = $run',
  start_rounds: 'x.run_id = $run',
  action_numbers: 'x.run_id = $run',
  agent_memory_calls: 'x.run_id = $run',
  agent_memory_entries: 'x.run_id = $run',
  agent_memory_proposals: 'x.run_id = $run',
  kept_changes: 'x.run_id = $run',
  kept_entries: 'x.run_id = $run',
  knowledge_from_runs: 'x.run_id = $run',
  run_news: 'x.run_id = $run',
  run_releases: 'x.run_id = $run',
  run_news_unnumbered: 'x.run_id = $run',
  run_webhooks: 'x.run_id = $run',
  webhook_calls: 'x.run_id = $run',
  run_facts: 'x.run_id = $run',
  run_uses: 'x.run_id = $run',
  model_calls: 'x.run_id = $run',
  run_tags: 'x.run_id = $run',
  usage_runs: 'x.run_id = $run',
  approvals: 'x.run_id = $run',
  questions: 'x.run_id = $run',
  trigger_events: 'x.run_id = $run',
  event_arrivals: 'x.run_id = $run',
  event_messages: "x.id = 'message-' || $run",
  starts: 'x.run_id = $run',
  conversations: 'x.case_id = $case',
  conversation_turns: 'x.run_id = $run',
  conversation_summaries: 'x.run_id = $run',
  conversation_sheets: 'x.run_id = $run',
  record_list_runs: 'x.run_id = $run',
  question_files: 'x.question_id in (select id from questions where run_id = $run)',
  files: 'x.run_id = $run',
  read_pages: 'x.run_id = $run',
  page_pieces: 'x.run_id = $run',
  outside_people: 'x.approval_id in (select id from approvals where run_id = $run) or x.question_id in (select id from questions where run_id = $run)',
  access_questions: 'x.question_id in (select id from questions where run_id = $run)',
  recovery_questions: 'x.question_id in (select id from questions where run_id = $run)',
  decisions: 'x.approval_id in (select id from approvals where run_id = $run) or x.question_id in (select id from questions where run_id = $run)',
  notices: "x.about_id in ('approval-' || $run, 'question-' || $run)",
  write_rights: 'x.run_id = $run',
  budgets: 'x.run_id = $run',
  budget_calls: 'x.run_id = $run',
  budget_runs: 'x.run_id = $run',
  budget_turns: 'x.run_id = $run',
  calls_at_work: 'x.run_id = $run',
  budget_rests: 'x.run_id = $run',
  quality_runs: 'x.run_id = $run',
  quality_scores: 'x.run_id = $run',
  quality_pieces: 'x.run_id = $run',
  quality_piece_scores: 'x.piece_id in (select id from quality_pieces where run_id = $run)',
  quality_round_works: 'x.run_id = $run',
  quality_round_scores: 'x.run_id = $run',
  run_marks: 'x.run_id = $run',
  held_runs: 'x.run_id = $run',
  person_asks: 'x.run_id = $run',
  promises: 'x.run_id = $run',
  letters_out: 'x.run_id = $run',
  danger_reports: 'x.run_id = $run',
  danger_places: 'x.run_id = $run',
  recheck_runs: 'x.run_id = $run',
  answers_not_right: 'x.run_id = $run',
  rule_finds: 'x.run_id = $run',
  case_tests: 'x.run_id = $run',
  case_set_runs: 'x.run_id = $run',
  wrong_cases: 'x.run_id = $run',
  source_answers: 'x.run_id = $run',
  try_worlds: 'x.case_id = $case',
  amounts_in_parts: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
  known_places: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
  left_there: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
  letters_in: 'x.run_id = $run',
  letters_waiting: 'x.run_id = $run',
  messages_to_one: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
  taken_hours: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
  limit_reservations: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
}
const whereOf = (table: string, scope: RunScope): string => TABLES[table]!.replaceAll('$run', `'${scope.runId}'`).replaceAll('$case', `'${scope.caseId}'`)
async function rowsOf(scope: RunScope): Promise<Record<string, string[]>> {
  const rows: Record<string, string[]> = {}
  for (const table of Object.keys(TABLES)) rows[table] = ((await w.sql.unsafe(`select to_jsonb(x)::text as row from ${table} x where ${whereOf(table, scope)} order by 1`)) as Array<{ row: string }>).map(({ row }) => row)
  return rows
}
async function filesWith(text: string, folder = w.t.folder): Promise<string[]> {
  const names = await readdir(folder, { recursive: true, withFileTypes: true })
  const files = names.filter((name) => name.isFile()).map((name) => join(name.parentPath, name.name))
  const found: string[] = []
  for (const file of files) if ((await readFile(file)).includes(text)) found.push(file)
  return found
}

/** As each version of the program does it, since there is a function for it in the database. */
const asOlder = (scope: RunScope, work: (sql: SQL) => Promise<unknown>) =>
  w.sql.begin(async (sql) => {
    await sql`select set_config('agent_runtime.area_id', ${scope.areaId}, true), set_config('role', 'nexgile_agents', true)`
    await work(sql)
  })
/** The tables in which more is left after the one than after the other: a row, or a value in one of its columns. */
function differences(ours: Record<string, string[]>, theirs: Record<string, string[]>): string[] {
  const shape = (rows: string[]): string => JSON.stringify(rows.map((row) => Object.entries(JSON.parse(row) as Record<string, unknown>).map(([name, value]) => `${name}: ${value === null ? 'null' : /^(\[deleted\]|deleted )/.test(String(value)) ? 'deleted' : 'set'}`).join()).sort())
  return Object.keys(TABLES).filter((table) => shape(ours[table]!) !== shape(theirs[table]!))
}
/** What the functions of the database leave to the program, and why nothing stays after a step back. */
const LEFT_TO_PROGRAM = {
  action_attempts: 'the key of a call becomes a digest, and only the program has the secret for it: every version does that',
  agent_memory_calls: 'since migration 0228',
  agent_memory_entries: 'since migration 0069',
  agent_memory_proposals: 'since migration 0130',
  knowledge_from_runs: 'since migration 0177',
}
const RECORD_LEFT_TO_PROGRAM = {
  runs: 'the event of the area that names the deletion',
  action_attempts: LEFT_TO_PROGRAM.action_attempts,
  knowledge_from_runs: LEFT_TO_PROGRAM.knowledge_from_runs,
  write_rights: 'since migration 0030',
  budgets: 'since migration 0030',
  budget_calls: 'goes with its budget',
  wrong_cases: 'since migration 0136',
}

/** Columns that no person's data is in, and why. A new column of a table above is either emptied or gets a line here. */
const NOT_PERSONAL: Record<string, string> = {
  'case_classes.*': 'a class such as PROTECTED, and since when',
  'class_marks.class': 'a class',
  'class_marks.before': 'a class',
  'class_marks.source': 'a word of ours: what has said it',
  'class_marks.set_aside_by': 'an id',
  'class_changes.from_class': 'a class',
  'class_changes.to_class': 'a class',
  'class_changes.asked_by': 'who did something',
  'class_changes.decided_by': 'who did something',
  'class_changes.decision': 'a word of ours',
  'source_answers.package': 'of the package',
  'case_tests.package': 'of the package',
  'wrong_cases.package': 'of the package',
  'wrong_cases.test_id': 'of the package',
  'wrong_cases.agent': 'of the package',
  'wrong_cases.version': 'of the package',
  'wrong_cases.kind': 'a word of ours',
  'wrong_cases.severity': 'a word of ours',
  'case_tests.version': 'of the package',
  'case_tests.release_digest': 'of the package',
  'case_tests.state': 'a word of ours',
  'case_tests.problem': 'a word of ours, or of Studio',
  'case_tests.made_by': 'who did something',
  'case_tests.asked_by': 'who did something',
  'case_tests.returned_by': 'who did something',
  'danger_reports.kinds': 'words of ours',
  'danger_reports.in_file': 'the id of a file',
  'person_asks.in_file': 'the id of a file',
  'promises.in_file': 'the id of a file',
  'danger_reports.came_by': 'a word of ours',
  'danger_reports.sender': 'a digest with a key of the Runtime',
  'danger_reports.words': 'a digest with a key of the Runtime',
  'danger_reports.state': 'a word of ours',
  'danger_reports.decided_by': 'who did something',
  'danger_places.read_in': 'an id of ours',
  'danger_places.names': 'digests with a key of the Runtime',
  'danger_places.others': 'digests with a key of the Runtime',
  'person_asks.what': 'a word of ours',
  'letters_out.package': 'a name of the package',
  'letters_out.workflow': 'a name of the package',
  'letters_out.connection': 'a name of the area',
  'letters_out.place': 'a digest with a key of the Runtime',
  'letters_out.prints': 'digests with a key of the Runtime',
  'letters_out.back_prints': 'digests with a key of the Runtime',
  'letters_out.not_asked': 'a word of ours',
  'letters_out.state': 'a word of ours',
  'letters_out.why': 'a word of ours',
  'letters_out.decision': 'a word of ours',
  'letters_out.decided_by': 'who did something',
  'promises.what': 'a word of ours',
  'promises.state': 'a word of ours',
  'promises.decided_by': 'who did something',
  'promises.prints': 'digests with a key of the Runtime',
  'promises.package': 'a name of the package',
  'promises.workflow': 'a name of the package',
  'promises.planned_by': 'the id of an action',
  'person_asks.came_by': 'a word of ours',
  'person_asks.also_in': 'ids of runs', 'person_asks.alone_in': 'ids of runs',
  'person_asks.state': 'a word of ours',
  'person_asks.decided_by': 'who did something',
  'person_asks.mark': 'a digest with a key of the Runtime',
  'person_asks.words': 'a digest with a key of the Runtime',
  'held_runs.release': 'a word of ours',
  'held_runs.by_id': 'who did something',
  'held_runs.problem': 'a word of ours',
  'held_runs.problem_step': 'the name of a step in the package',
  'recheck_runs.outcome': 'a word of ours',
  'recheck_runs.decided_by': 'who did something',
  'recheck_runs.held_by': 'who did something',
  'case_set_runs.state': 'a word of ours',
  'case_set_runs.reason': 'a word of ours',
  'case_set_runs.says': 'a word of ours',
  'case_set_runs.notes': 'words of ours',
  'case_set_runs.touched': 'of the package',
  'case_set_runs.workflow': 'of the package',
  'case_set_runs.version': 'of the package',
  'case_set_runs.result': 'of the package',
  'case_set_runs.same_as': 'the number of another run',
  'case_tests.agreed_by': 'who did something',
  'source_answers.agent': 'of the package',
  'source_answers.field': 'of the package',
  'source_answers.first_source': 'the number of a page or of a rule',
  'source_answers.first_version': 'the number of a version',
  'source_answers.second_source': 'as first_source',
  'source_answers.second_version': 'as first_version',
  'source_answers.right_source': 'one of the two',
  'source_answers.said': 'titles and passages of documents of the company, as approved_pages has them, and nothing of the case',
  'source_answers.answered_by': 'who did something',
  'schedule_starts.*': 'what became of a time of a schedule, in words of ours',
  'schedule_calls.problem': 'a word of ours',
  'rule_finds.*': 'names of rules, of the package and of its agents, and words of ours: no word of a text',
  'run_series.*': 'when a run is tried again, and why no more, in words of ours',
  'agent_memory_calls.*': 'names of the package and of memories, and words of ours: no text of an entry and nothing that was asked',
  'run_tries.*': 'the runs, how each ended in a word of ours, and the names of the step and of the connection',
  'cases.*': 'names of the package and of runs; the key is replaced and the data key is gone',
  'case_signs.*': 'letters and numbers by which values were replaced',
  'runs.package': 'of the package',
  'runs.workflow': 'of the package',
  'runs.door_agent': 'of the package',
  'runs.state': 'a word of ours',
  'runs.started_by_kind': 'a word of ours',
  'runs.started_by': 'who did something is what the record is for',
  'runs.door_keys': 'the ids of the access keys that asked in it: who did something',
  'runs.cleanup_due': 'a word of ours',
  'runs.output_rests': 'numbers of observations, whose own rows are emptied',
  'run_facts.*': 'what the row of the run has, and names of the package and of models',
  'run_uses.*': 'names of the package and of models, and how often, how long and for how much',
  'model_calls.*': 'names of a role and of models, with how long they took and how many words and tokens they wrote',
  'usage_runs.*': 'names of agents and of models, with the month and the day that count the run',
  'runs.mail_sender': 'a word of ours: nothing proves the sender of the email, or it is somebody else',
  'approvals.mail_sender': 'a word of ours',
  'observations.mail_sender': 'a word of ours',
  'runs.asked_by': 'the places in packages that asked for it: names of steps, of agents and of the releases above it',
  'runs.parent_step': 'the name of a step or of a call of an agent, of the package, and which item or round',
  'runs.repeats_from': 'the names of steps, of the package, and which item or round',
  'runs.connections': 'with which connections of the settings its agents work: names of the area and of the package',
  'runs.cost_centre': 'the id of one of the cost centres in the settings of the area: a text of the case that is none of them does not count',
  'run_steps.key': 'the names of steps, of the package',
  'run_steps.taken_from': 'the id of a run',
  'run_steps.step': 'as the key',
  'run_steps.kind': 'a word of ours',
  'run_steps.state': 'a word of ours',
  'run_steps.waits_because': 'a word of ours, such as `in_use`',
  'runs.event_digest': 'of an event, which holds encrypted bytes',
  'run_events.type': 'a word of ours',
  'run_events.actor_kind': 'a word of ours',
  'run_events.details': 'the event without its personal data, which cannot be changed. events.test.ts looks at each field that may stand here',
  'run_events.details_digest': 'as the details',
  'run_events.private': 'encrypted, and the key is destroyed',
  'run_events.actor_called_by': 'the agent that asked, of the package',
  'run_events.actor_key': 'the id of the access key of the call: who did something',
  'run_events.key': 'names the step, the call and what happened',
  'run_events.release_digest': 'of the package',
  'run_events.previous_digest': 'of an event, which holds encrypted bytes',
  'run_events.digest': 'of an event, which holds encrypted bytes',
  'event_waits.*': 'the row goes when its run is over, and a case with an open run is not forgotten',
  'heard_events.*': 'a step of the package, and a digest that only a key of the installation makes: after 30 days the row is gone',
  'stopped_runs.*': 'as event_waits',
  'unsent_events.*': 'names of a receiver and of runs',
  'action_attempts.request_key': 'names the step and the call',
  'action_attempts.action': 'of the package',
  'action_attempts.key': 'made once more with a key that is not in the database (forgotten.integration.ts)',
  'action_attempts.reads_as': 'made with a key that is not in the database (ledger/__tests__/reads-alike.integration.ts)',
  'action_attempts.release_digest': 'of the package',
  'action_attempts.effect': 'a word of ours',
  'action_attempts.agent': 'of the package',
  'action_attempts.connection': 'of the installation',
  'action_attempts.state': 'a word of ours',
  'action_attempts.receipt': 'the number of a booking in the business system, which still has to be found there',
  'action_attempts.settled_by': 'a word of ours',
  'action_attempts.noted_by': 'who did something',
  'action_attempts.waits_for': 'the number of a task of ours',
  'action_attempts.makes_up_for': 'the number of an action of ours',
  'asked_back.request_key': 'names the step and the call',
  'asked_back.observation_id': 'the number of a read',
  'observations.decided_in': 'names the step',
  'observations.tool_kind': 'a word of ours',
  'observations.tool': 'of the package',
  'observations.for_person': 'for which employee it was read',
  'observations.version': 'the number of a version',
  'observations.kept_digest': 'of encrypted bytes',
  'approvals.request_key': 'names the step and the call',
  'approvals.role': 'of the installation',
  'approvals.stand_in_role': 'of the installation',
  'approvals.state': 'a word of ours',
  'approvals.clock': 'a word of ours',
  'approvals.rule': 'of the package',
  'approvals.effect': 'a word of ours',
  'approvals.far_above': 'how many were asked for before, and the highest and the middle one of them: numbers alone, of other cases',
  'approvals.amount': 'how much was decided, for the record of the decision',
  'approvals.currency': 'as the amount',
  'approvals.not_by': 'employees who may not decide',
  'approvals.own_allowed': 'of the package',
  'approvals.wanted_by': 'employees who wanted it',
  'approvals.last_step': 'a word of ours',
  'approvals.handed_over_by': 'who did something',
  'approvals.used_by': 'names the call',
  'questions.request_key': 'names the step and the call',
  'questions.role': 'of the installation',
  'questions.stand_in_role': 'of the installation',
  'questions.same_as': 'a digest of the versions of two documents and the names of fields, and of nothing that the case says',
  'questions.clock': 'a word of ours',
  'questions.state': 'a word of ours',
  'questions.asked_by': 'who did something',
  'questions.to_people': 'employees who were asked',
  'questions.last_step': 'a word of ours',
  'access_questions.*': 'which employee was asked to connect which system',
  'recovery_questions.*': 'names of a restore, of a question and of an action, and a word of ours',
  'decisions.answer': 'a word of ours',
  'decisions.role': 'of the installation',
  'decisions.channel': 'the name of a chat program',
  'trigger_events.state': 'a word of ours',
  'event_arrivals.event': 'what kind of thing happened, as the other system calls it',
  'event_arrivals.outcome': 'a word of ours',
  'event_arrivals.why': 'a word of ours',
  'event_arrivals.place': 'where in a message, from the settings of the address',
  'event_arrivals.field': 'of the package',
  'event_arrivals.again_of': 'the number of a line',
  'event_arrivals.by': 'who did something',
  'starts.*': 'names of a start, of an employee and of a key; what the checks found has kinds, numbers and the names of fields',
  'record_list_runs.*': 'names of runs, and digests',
  'kept_entries.*': 'which entries a workflow has seen, as digests: the next run needs them after this one is deleted, and they go when their time is over (docs/agents/kept-values.md)',
  'notices.*': 'who was told, and when',
  'outside_people.id': 'a number',
  'outside_people.same_as': 'as id',
  'outside_people.instead_of': 'as id',
  'outside_people.state': 'a word of ours',
  'outside_people.why': 'a word of ours',
  'outside_people.enough': 'a word of ours, or a number',
  'outside_people.said': 'yes or no',
  'outside_people.added_by': 'who did something',
  'outside_people.ended_by': 'who did something',
  'outside_people.key_id': 'which key of the installation',
  'outside_people.link': 'the encrypted secret of a link: random numbers',
  'outside_people.code_hash': 'a digest of random numbers',
  'outside_people.session_hash': 'a digest of random numbers',
  'amounts_in_parts.*': 'how much went out without a yes, and for whom only as a digest that nobody can make without a secret of the program',
  'known_places.*': 'when something went to a place, and which place and for whom only as digests that nobody can make without a secret of the program',
  'left_there.*': 'when something was left at a record of a business system, which fields the package has for it, and what stands in them and at which record only as digests that nobody can make without a secret of the program',
  'letters_waiting.*': 'who wrote a letter and which numbers stood in it, only as digests with a key of the installation: they go with the personal data of its case, and after thirty days',
  'letters_in.*': 'who wrote a letter and what stood in it, only as digests with a key of the installation: they go with the personal data of its case, and after thirty days',
  'messages_to_one.*': 'who got something from an agent, only as a digest with a key of the installation, and when: it goes after two days',
  'taken_hours.*': 'from when until when an appointment of an agent is, and in whose calendar only as a digest with a key of the installation: it goes after a day',
  'limit_reservations.*': 'how much of a limit was used',
  'write_rights.*': 'names of agents, of steps and of an object of the business map, all of the package',
  'budgets.*': 'how much of a budget was used',
  'budget_calls.*': 'as budgets',
  'budget_runs.*': 'names of the package, who started the run, which is what the record is for, and how much it may use',
  'budget_turns.*': 'as budgets, of a call that is on its way',
  'calls_at_work.*': 'the event of a call of a model that is on its way, as model.called has it: names of the package and of a model, numbers and times',
  'budget_rests.*': 'names of a step and of a budget, and how much of it was used: it goes a day after its time',
  'run_news.*': 'that a run has an event of this type, and when. What stands in it is read from the record',
  'run_news_unnumbered.*': 'as run_news, with the digest that the event has in the record and how it ended',
  'things_done.*': 'a digest with a key of the installation of what an action has worked on in another system, numbers and times: it goes after a day',
  'start_rounds.*': 'as things_done, of what the start is about',
  'start_list_lines.*': 'of which line of a table it is the run: a number. What stood in the line is deleted when its run begins',
  'run_releases.*': 'which releases of other packages the run uses, and in our words why there is none',
  'run_webhooks.*': 'the address of the program that wants to hear of the run',
  'webhook_calls.*': 'which event a program was told of, and what its server answered: a number or a word of ours',
}
/** What a search for a person does not read: it stands in another column of the same row, or is the address of a system for tests.
 * The note of a recheck is encrypted, and no plain word is read there: "is found where somebody said it" looks for a real one. */
/** `person_asks.said` and `promises.said`, `danger_reports.said`: a sentence of a letter, and the letter stands in the run. `letters_out.said`: an address that the action was asked with. `danger_reports.note`: what somebody did about it. */
const NOT_LOOKED_AT = ['action_attempts.input_canonical', 'approvals.never_by', 'class_marks.mark', 'danger_reports.note', 'danger_reports.said', 'letters_out.said', 'person_asks.said', 'promises.said', 'questions.never_by', 'recheck_runs.note', 'runs.search_subject', 'try_worlds.place', 'try_worlds.url', 'try_worlds.urls']
/** A digest beside its value goes with it. Any other needs a line: whoever has it can try values until one fits. */
const isKept = (table: string, column: string): boolean => /(^|_)(id|undoes|about_approval)$/.test(column) || `${table}.*` in NOT_PERSONAL || `${table}.${column}` in NOT_PERSONAL

describe('the personal data of a case', () => {
  test('is gone from every table, the object store and the engine, and the record still holds', async () => {
    const [scope, other] = [await fullRun(), await fullRun()]
    await keep()
    const before = await rowsOf(other)
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])

    const rows = await rowsOf(scope)
    for (const table of Object.keys(TABLES)) expect([table, rows[table]!.filter((row) => row.includes('Ada'))]).toEqual([table, []])
    expect(JSON.parse(rows.runs![0]!)).toMatchObject({ subject: null, search_subject: null })
    expect(rows.hidden_values).toEqual([])
    expect(rows.question_files).toEqual([])
    expect(rows.files).toEqual([])
    expect(rows.worker_calls).toEqual([])
    expect(rows.computers).toEqual([])
    expect(rows.file_links).toEqual([])
    expect(rows.agent_memory_entries).toEqual([])
    expect(rows.agent_memory_proposals).toEqual([])
    // that something was kept still counts, and what went with the case, and nothing says which run it was
    expect(rows.agent_memory_calls).toEqual([])
    expect((await w.sql`select did, why, count from agent_memory_calls where run_id is null order by did`).map((row: object) => ({ ...row }))).toEqual([{ did: 'deleted', why: 'case', count: 1 }, { did: 'kept', why: '', count: 1 }])
    // the history of a kept value no longer says what this run did. What the next run needs is still there
    expect(rows.kept_changes).toEqual([])
    expect(rows.kept_entries).toHaveLength(1)
    expect([...(await w.sql`select value from kept_values where name = 'last'`)] as unknown[]).toEqual([{ value: ADA }])
    expect([rows.run_tags, rows.knowledge_from_runs]).toEqual([[], []])
    // what the other system sent goes. That something came, and what became of it, stays for its 30 days
    expect([rows.event_messages, rows.event_arrivals!.map((row) => JSON.parse(row))]).toEqual([[], [expect.objectContaining({ event_id: null, message_id: null, event: 'order.returned', outcome: 'started' })]])
    expect([rows.a2a_talks, rows.a2a_waits, rows.connection_waits, rows.page_waits]).toEqual([[], [], [], []])
    // what an agent of another platform called its messages, and where it wanted to hear of the task
    expect([rows.a2a_tasks, rows.a2a_call_backs]).toEqual([[], []])
    expect((await w.sql`select context_id from a2a_contexts where conversation_id = ${`talk-with-${scope.runId}`}`).length).toBe(0)
    expect([rows.quality_runs, rows.quality_scores, rows.quality_pieces, rows.quality_piece_scores, rows.quality_round_works, rows.quality_round_scores, rows.run_marks]).toEqual([[], [], [], [], [], [], []])
    // how a round went as a whole is still there: no word of anybody is in it
    expect((await w.sql`select 1 from quality_rounds`).length).toBe(2)
    // that a test was given out, by whom and when, is still there, and not what was in it
    expect(rows.case_tests!.map((row) => JSON.parse(row))).toEqual([expect.objectContaining({ state: 'sent', body: null, asked_by: 'sam', agreed_by: 'mia' })])
    // the test that Studio does not have is out of its set, and the reason says why
    expect(rows.case_set_runs!.map((row) => JSON.parse(row)).sort((a, b) => (a.state < b.state ? -1 : 1))).toEqual([expect.objectContaining({ state: 'left_out', reason: 'deleted', test_id: null, says: null, touched: [], asks: false }), expect.objectContaining({ state: 'made', reason: null, result: 'refunded' })])
    expect([rows.conversations, rows.conversation_turns, rows.conversation_summaries, rows.conversation_sheets]).toEqual([[], [], [], []])
    const files = await filesWith('Ada')
    expect(files.filter((file) => file.includes(scope.runId))).toEqual([])
    expect(await readdir(join(w.t.folder, 'finance', 'runs'))).toEqual([other.runId])
    expect(await readdir(join(w.t.folder, 'finance', 'files'))).toHaveLength(1)
    expect(forgotten).toEqual([scope.runId])
    // who decided, what and when is still there
    expect(JSON.parse(rows.decisions![0]!)).toMatchObject({ person_id: 'sam', answer: 'no', reason: '[deleted]', role: 'operator' })
    expect(JSON.parse(rows.action_attempts![0]!)).toMatchObject({ state: 'failed', error: { code: 'person_saw_nothing', message: '[deleted]' }, proof: { actor: { kind: 'person', id: 'sam' }, saw: '[deleted]' } })

    expect(await verifyRecord(check, scope)).toEqual({ events: 5, notListed: 0, isDeleted: false, problem: null })
    const events = await w.record.read({ ...scope, after: 0, limit: 10 })
    expect(events.map((event) => event.personalDataDeleted ?? false)).toEqual([false, true, true, true, true])
    // the other case is as it was
    expect(await rowsOf(other)).toEqual(before)
    expect(files.filter((file) => file.includes(other.runId)).length).toBe(3)
    expect((await w.record.read({ ...other, after: 1, limit: 1 }))[0]!.event).toMatchObject({ output: { customer: ADA } })

    // a second time changes nothing, and says it once
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])
    expect((await w.sql`select actor_id, details from area_events where type <> 'danger.decided'`).map((row: object) => ({ ...row }))).toEqual([{ actor_id: 'operator-1', details: { case: scope.caseId, runs: 1, reason: 'Request 17' } }])
    // and that somebody has looked after a letter that says that somebody was hurt, of each of the two
    expect(await verifyArea(check, 'finance')).toMatchObject({ runs: 2, deletedRuns: 0, events: 10, areaEvents: 3, problems: [] })
    expect(await deletePersonalData(options, 'finance', 'nowhere', by)).toBeNull()
    expect(await deletePersonalData(options, 'sales', other.caseId, by)).toBeNull()
  })

  test('goes to the same extent when an older version of the program deletes it, which calls the function of the database and knows none of the tables that came later', async () => {
    const [ours, theirs] = [await fullRun(), await fullRun()]
    await keep()
    expect(await deletePersonalData(options, 'finance', ours.caseId, by)).toEqual([ours.runId])
    await asOlder(theirs, (sql) => sql`select forget_case(${theirs.caseId})`)
    await cleanUp(options, 'finance')
    expect(differences(await rowsOf(ours), await rowsOf(theirs))).toEqual(Object.keys(LEFT_TO_PROGRAM))
  })

  test('is emptied in every column that is not known as harmless', async () => {
    const [scope, second] = [await fullRun(), await fullRun()]
    const columns = (await w.sql`
      select table_name as "table", column_name as "column", data_type as type, is_nullable = 'YES' as "isNullable" from information_schema.columns
      where table_schema = 'public' and data_type in ('text', 'jsonb', 'json', 'bytea', 'ARRAY') order by 1, 2`) as Array<{ table: string; column: string; type: string; isNullable: boolean }>
    // a new table that points to a run or a case belongs into TABLES. The question of a knowledge base is one that people ask again and again, and none of a run
    const linked = new Set((await w.sql`select distinct table_name as name from information_schema.columns where table_schema = 'public' and column_name in ('run_id', 'case_id', 'approval_id', 'question_id', 'attempt_id') and not (column_name = 'question_id' and table_name in ('knowledge_marks', 'knowledge_measured', 'knowledge_group_measured'))`).map((row: { name: string }) => row.name))
    expect([...linked].filter((name) => !(name as string in TABLES))).toEqual([])

    /** What a search for a person looks for (../find.ts): a word that only this column has. */
    const words = new Map<string, string>()
    // the rows of these go as a whole
    const marked = columns.filter(({ table, column }) => table in TABLES && !isKept(table, column) && !['event_messages', 'hidden_values', 'question_files', 'files', 'a2a_talks', 'a2a_tasks', 'a2a_call_backs', 'a2a_waits', 'connection_waits', 'page_waits', 'read_pages', 'page_pieces', 'worker_calls', 'computers', 'workbenches', 'workbench_parts', 'workbench_repositories', 'workbench_changes', 'leaving_results', 'file_links', 'documents_read', 'files_met', 'agent_memory_entries', 'agent_memory_proposals', 'kept_changes', 'run_tags', 'knowledge_from_runs', 'conversations', 'conversation_turns', 'quality_runs', 'quality_scores', 'quality_pieces', 'quality_piece_scores', 'quality_round_works', 'quality_round_scores', 'run_marks', 'answers_not_right', 'conversation_summaries', 'conversation_sheets', 'case_tests', 'action_numbers'].includes(table))
    for (const { table, column } of marked) words.set(`${table}.${column}`, `q${words.size}q`)
    /** A value lies in the row, or its digest and size do. */
    const markAll = (where: RunScope, asDigests: boolean) =>
      // no trigger and no foreign key: only the checks of the values
      w.sql.begin(async (sql) => {
        await sql`set local session_replication_role = replica`
        for (const { table, column, type } of marked) {
          const mark = `MARK ${asDigests ? 'of another ' : ''}${words.get(`${table}.${column}`)}`
          const value = type === 'text' ? `'${mark}'` : type === 'ARRAY' ? `array['${mark}']` : type === 'bytea' ? `'${mark}'::bytea` : `'{"code":"c","message":"${mark}","saw":"${mark}"}'`
          const digest = columns.find((other) => other.table === table && other.column === `${column}_digest` && other.isNullable)
          const whole = columns.find((other) => other.table === table && `${other.column}_digest` === column && other.isNullable)
          if (asDigests ? digest : whole) continue
          const rest = asDigests ? whole && `, "${whole.column}" = null, ${whole.column}_size = 1` : digest && `, ${digest.column} = null, ${column}_size = null`
          await sql.unsafe(`update ${table} x set "${column}" = ${value}${rest ?? ''} where ${whereOf(table, where)}`)
        }
      })
    await markAll(scope, false)

    // whoever looks for a person finds the case by each of them, else nobody would know that it has to be deleted
    const sought = [...words].filter(([name]) => !/digest$/.test(name))
    const found: FoundCase[] = []
    await findCases(options, 'finance', sought.map(([, word]) => personText(word)), { found: (one) => void found.push(one), notRead: () => {} })
    const seen = new Set(found.find(({ caseId }) => caseId === scope.caseId)?.texts)
    expect(sought.filter((_, i) => !seen.has(i)).map(([name]) => name)).toEqual(NOT_LOOKED_AT)

    await markAll(second, true)
    for (const digest of ['approvals.digest', 'approvals.request_digest', 'decisions.seen_digest', 'observations.digest', 'runs.input_digest']) expect([...words.keys()]).toContain(digest)
    for (const place of [scope, second]) {
      expect(JSON.stringify(await rowsOf(place)).split('MARK').length).toBeGreaterThan(25)
      await deletePersonalData(options, 'finance', place.caseId, by)
      const rows = await rowsOf(place)
      const left = [...words.keys()].filter((name) => {
        const [table, column] = name.split('.') as [string, string]
        return rows[table]!.some((row) => JSON.stringify((JSON.parse(row) as Record<string, unknown>)[column] ?? null).includes('MARK'))
      })
      expect(left).toEqual([])
    }
  })

  test('is found where somebody said it in a conversation, and the copy of the case has every word', async () => {
    // another one, in which nobody of them is
    await fullRun()
    const run = await w.newRun()
    await w.record.append(finished(run, 'read', null))
    await talk(run, 1, 'My neighbour Bo Lamont asks', 'Cy Lamont knows')
    await end(run)
    const found: FoundCase[] = []
    const look = (...words: string[]) => findCases(options, 'finance', words.map(personText), { found: (one) => void found.push(one), notRead: () => {} })
    await look('Bo Lamont')
    await look('Cy Lamont')
    const row = { in: 'row', runId: run.runId } as const
    expect(found.map(({ caseId, places }) => [caseId, places])).toEqual([[run.caseId, [{ ...row, what: 'title', name: `talk-${run.caseId}` }, { ...row, what: 'message', name: '1' }, { ...row, what: 'summary', name: '1' }, { ...row, what: 'sheet', name: '1, version 1' }]], [run.caseId, [{ ...row, what: 'reply', name: '1' }]]])

    const lines: string[] = []
    await exportCase(options, run, (line) => void lines.push(line))
    expect(lines.map((line) => JSON.parse(line) as { kind: string }).filter(({ kind }) => kind === 'message')).toMatchObject([
      { by: 'person', person: 'sam', number: 1, text: 'My neighbour Bo Lamont asks', title: 'My neighbour Bo Lamont asks', sources: [], conversation: `talk-${run.caseId}` }, { by: 'agent', text: 'Cy Lamont knows', sources: [{ title: `Letter of ${ADA}` }] },
    ])
    expect(lines.map((line) => JSON.parse(line) as { kind: string }).filter(({ kind }) => kind === 'summary')).toEqual([
      expect.objectContaining({ conversation: `talk-${run.caseId}`, person: 'sam', number: 1, upTo: 1, by: 'agent', holds: { points: [expect.objectContaining({ text: 'In short: My neighbour Bo Lamont asks' })], kept: [expect.objectContaining({ values: ['INV-1'] })], acts: [] } }),
    ])

    expect(lines.map((line) => JSON.parse(line) as { kind: string }).filter(({ kind }) => kind === 'sheet')).toEqual([
      { kind: 'sheet', areaId: 'finance', runId: run.runId, conversation: `talk-${run.caseId}`, person: 'sam', sheet: 1, version: 1, by: 'agent', at: w.clock.now().toISOString(), title: null, holds: { kind: 'document', text: 'Beside the chat: My neighbour Bo Lamont asks' } },
    ] as never)

    // and what a judge or a person has written about the run
    await judged(run, 'It does not answer Di Lamont', 'Ed Lamont called again')
    found.length = 0
    await look('Di Lamont')
    await look('Ed Lamont')
    await look('Hal Lamont')
    await look('Ida Lamont')
    await look('Jo Lamont')
    // the first case has the same words about its call and in its round
    const its = found.filter(({ caseId }) => caseId === run.caseId)
    expect(its.map(({ caseId, places }) => [caseId, places])).toEqual([[run.caseId, [{ ...row, what: 'judge', name: 'Polite' }]], [run.caseId, [{ ...row, what: 'mark', name: 'sam' }]], [run.caseId, [{ ...row, what: 'judge', name: 'Polite' }]], [run.caseId, [{ ...row, what: 'judge', name: 'Polite' }]], [run.caseId, [{ ...row, what: 'recheck', name: 'sam' }]]])
    lines.length = 0
    await exportCase(options, run, (line) => void lines.push(line))
    expect(lines.map((line) => JSON.parse(line) as { kind: string }).filter(({ kind }) => kind === 'opinion')).toEqual([
      { kind: 'opinion', areaId: 'finance', runId: run.runId, by: 'judge', agent: 'reader', judge: 'judge:polite', title: 'Polite', result: 2, most: 5, text: 'It does not answer Di Lamont', at: w.clock.now().toISOString() },
      { kind: 'opinion', areaId: 'finance', runId: run.runId, by: 'judge', agent: 'reader', judge: 'judge:polite', title: 'Polite', result: 2, most: 5, about: 'call', text: ABOUT.call, at: w.clock.now().toISOString() },
      { kind: 'opinion', areaId: 'finance', runId: run.runId, by: 'judge', agent: 'reader', judge: 'judge:refunds/polite', title: 'Polite', result: 2, most: 5, round: expect.any(String), text: ABOUT.round, at: w.clock.now().toISOString() },
      { kind: 'opinion', areaId: 'finance', runId: run.runId, by: 'person', personId: 'sam', isGood: false, text: 'Ed Lamont called again', at: w.clock.now().toISOString() },
      { kind: 'opinion', areaId: 'finance', runId: run.runId, by: 'recheck', personId: 'sam', recheck: expect.any(String), outcome: 'repaired', text: ABOUT.recheck, at: expect.any(String) },
    ] as never)

    // and what somebody has taken out of it for a test: a name can stand there alone, because a person typed it
    const test = await caseTest(run, 'draft', { real: 'Fay Lamont', why: 'Gil Lamont is still in it' })
    found.length = 0
    await look('Fay Lamont')
    await look('Gil Lamont')
    expect(found.map(({ caseId, places }) => [caseId, places])).toEqual([[run.caseId, [{ ...row, what: 'test', name: test }]], [run.caseId, [{ ...row, what: 'test', name: test }]]])
    lines.length = 0
    await exportCase(options, run, (line) => void lines.push(line))
    expect(lines.map((line) => JSON.parse(line) as { kind: string }).filter(({ kind }) => kind === 'case-test')).toEqual([
      { kind: 'case-test', areaId: 'finance', runId: run.runId, test, state: 'draft', by: 'sam', at: w.clock.now().toISOString(), replaced: ['Fay Lamont'], why: 'Gil Lamont is still in it' },
    ] as never)
    expect(lines.join('')).not.toContain('sk-made-up')

    // whoever has no keys, or may not read everything, gets none of it
    for (const more of [{}, { keys: w.keys, leftOut: () => Promise.resolve(() => false) }]) {
      const others: string[] = []
      await exportRecords({ store: w.t.store, ...more }, { areaId: 'finance' }, (line) => void others.push(line))
      expect(others.filter((line) => /"kind":"(message|summary|opinion|case-test)"|Lamont/.test(line))).toEqual([])
    }
  })

  test('goes with the files that the program has written itself: several names, each in several versions', async () => {
    const scope = await fullRun()
    await wroteFiles(scope)
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])
    // a second time there is nothing left to do, and nothing in the way
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])
    expect(await w.sql`select 1 from files where case_id = ${scope.caseId} and version is not null`).toHaveLength(0)
    expect((await readdir(join(w.t.folder, 'finance'), { recursive: true })).filter((name) => /written-/.test(name))).toEqual([])
  })

  test('stays while a run of the case or one of its actions is open', async () => {
    const scope = await w.newRun()
    await w.record.append(finished(scope, 'read', ADA))
    const before = await rowsOf(scope)
    const refused = await deletePersonalData(options, 'finance', scope.caseId, by).catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(CaseIsOpen)
    expect(await rowsOf(scope)).toEqual(before)

    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now, keys: w.keys })
    const claim = await ledger.claim(claimOf(scope))
    await end(scope)
    await expect(deletePersonalData(options, 'finance', scope.caseId, by)).rejects.toThrow('is not over')
    if (claim.kind === 'claimed') await ledger.settle('finance', claim.attempt.attemptId, { state: 'failed', problem: { code: 'x', message: 'x' } })
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])
    expect(await w.sql`select 1 from area_events`).toHaveLength(1)
  })

  test('goes in some of its runs, while the case goes on: what stood in their events is a digest, and the record still holds', async () => {
    const [first, other] = [await fullRun(), await fullRun()]
    const second = { ...first, runId: 'second' }
    const { releaseId } = (await w.t.store.inArea('finance', (tx) => getRun(tx, first.runId)))!
    await w.t.store.inArea('finance', (tx) => addRun(tx, { id: 'second', caseId: first.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'sam' }, input: { inline: 1 }, at: w.clock.now() }))
    await w.record.append(finished(second, 'read', { customer: ADA }))
    await talk(second, 2, `${ADA} asks again`, 'Yes.')
    // what a model has found in it waits beside what it found in the first one, and stays when the first one goes
    await w.t.store.inArea('finance', async (tx) => {
      const memory = await holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: ['c-17'], tryCase: null }, 'memory-second')
      const at = w.clock.now()
      await addMemoryProposal(tx, memory!.id, { id: 'proposal-second', runId: 'second', requestKey: 'propose/1', caseId: first.caseId, kind: 'wishes', text: `${ADA} wants calls`, sentence: `Please call ${ADA}.`, place: 'letter', said: 'e', keepMs: 1_000, overAt: null, against: null, at, expiresAt: new Date(at.getTime() + 60_000) })
    })
    const forget = (caseId: string, runIds: string[]) => w.t.store.inArea('finance', (tx) => deleteValuesOfRuns(tx, w.keys, caseId, runIds))
    // one of them is not over
    expect(await forget(first.caseId, [first.runId, 'second'])).toBe(false)
    await end(second)
    // what a program has read from the scans that came with a message
    for (const { runId } of [first, second, other]) await w.sql`insert into read_pages (area_id, file_id, page, run_id, state, content, read_at) values ('finance', ${`file of ${runId}`}, 1, ${runId}, 'read', '\\x01', now())`
    for (const { runId } of [first, second, other]) await w.sql`insert into page_pieces (area_id, file_id, page, run_id, state, content, read_at) values ('finance', ${`file of ${runId}`}, 1, ${runId}, 'read', '\\x01', now())`
    // and the files of another system that they have met
    for (const { runId } of [first, second, other]) await w.sql`insert into files_met (area_id, run_id, file, mark, met_at) values ('finance', ${runId}, 'digest of a name', 'version 3', now())`
    await keep()
    const [left, ofOthers] = [await rowsOf(second), await rowsOf(other)]
    const kept = await w.sql`select number, digest, sha256(private) as private from run_events where run_id = ${first.runId} order by number`
    // a run of another case is not taken, whoever names it
    expect(await forget(first.caseId, [first.runId, other.runId])).toBe(true)

    const rows = await rowsOf(first)
    // a memory and a value that a workflow keeps have an end of their own
    const holds = ['hidden_values', 'conversations', 'conversation_summaries', 'agent_memory_entries', 'kept_changes']
    for (const table of Object.keys(TABLES).filter((name) => !holds.includes(name))) expect([table, rows[table]!.filter((row) => row.includes('Ada'))]).toEqual([table, []])
    expect([rows.conversation_turns, rows.conversation_sheets, rows.run_tags, rows.read_pages, rows.page_pieces, rows.files_met, JSON.parse(rows.files![0]!).state, JSON.parse(rows.cases![0]!).data_key === null]).toEqual([[], [], [], [], [], [], 'gone', false])
    // the row of the case and the summaries of the conversation belong to both, and they have an end of their own
    const alone = Object.keys(TABLES).filter((table) => !['cases', 'case_signs', 'hidden_values', 'conversations'].includes(table))
    const after = await rowsOf(second)
    expect(alone.map((table) => after[table])).toEqual(alone.map((table) => left[table]))
    expect(await rowsOf(other)).toEqual(ofOthers)

    const marks = await w.sql`select number, digest, private from run_events where run_id = ${first.runId} order by number`
    expect(marks.map(({ digest }: { digest: string }) => digest)).toEqual(kept.map(({ digest }: { digest: string }) => digest))
    for (const [index, { private: mark }] of (marks as Array<{ private: Uint8Array | null }>).entries()) expect(mark && Buffer.from(mark).toString('hex')).toBe(kept[index]!.private && `02${Buffer.from(kept[index]!.private).toString('hex')}`)
    const events = await w.record.read({ ...first, after: 0, limit: 10 })
    expect(events.map((event) => event.personalDataDeleted ?? false)).toEqual([false, true, true, true, true])
    expect((await w.record.read({ ...second, after: 0, limit: 10 })).map((event) => event.personalDataDeleted ?? false)).not.toContain(true)
    expect(await verifyRecord(check, first)).toMatchObject({ events: 5, isDeleted: false, problem: null })
    expect(await verifyArea(check, 'finance')).toMatchObject({ runs: 3, problems: [] })
    // the object store and the engine follow with the next cleaning, and a second time changes nothing
    expect(forgotten).toEqual([])
    expect(await cleanUp(options, 'finance')).toBe(1)
    expect(forgotten).toEqual([first.runId])
    expect(await readdir(join(w.t.folder, 'finance', 'runs'))).toEqual([other.runId])
    expect(await forget(first.caseId, [first.runId])).toBe(true)
    expect(await verifyRecord(check, first)).toMatchObject({ problem: null })

    // whoever writes another digest into such a place, or empties it, is seen
    await w.sql`update run_events set private = '\\x02'::bytea || sha256('Ada'::bytea) where run_id = ${first.runId} and number = 2`
    expect((await verifyRecord(check, first)).problem).toMatchObject({ code: 'changed', number: 2 })
    await w.sql`update run_events set private = null where run_id = ${first.runId} and number = 2`
    expect((await verifyRecord(check, first)).problem).not.toBeNull()
  })

  test('goes in several runs of the case, and what comes later is a new case', async () => {
    const scope = await fullRun()
    const { store } = w.t
    const at = w.clock.now()
    const releaseId = (await store.inArea('finance', (tx) => getRun(tx, scope.runId)))!.releaseId
    await store.inArea('finance', async (tx) => {
      await addRun(tx, { id: 'second', caseId: scope.caseId, releaseId, package: 'refunds', workflow: 'refund', parentRunId: scope.runId, state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: ADA }, at })
      await moveRun(tx, 'second', { from: ['running'], to: 'failed', error: { code: 'x', message: ADA }, at })
    })
    const key = (await store.inArea('finance', (tx) => getCase(tx, scope.caseId)))!.key
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId, 'second'].sort())
    expect(JSON.stringify(await rowsOf({ ...scope, runId: 'second' }))).not.toContain('Ada')

    const again = await store.inArea('finance', (tx) => takeCase(tx, { package: 'refunds', workflow: 'refund', key, caseId: 'new-case', runId: 'third', until: new Date(at.getTime() + DAY_MS), at }))
    expect(again).toEqual({ caseId: 'new-case', runId: 'third', isTaken: true })
    // an event of the old case that comes late keeps nothing personal
    await w.record.append(finished(scope, 'late', ADA))
    expect(JSON.stringify(await rowsOf(scope))).not.toContain('Ada')
    expect((await verifyRecord(check, scope)).problem).toBeNull()
  })

  test('takes the action of a forgotten case as done: the same key is never sent again', async () => {
    const scope = await fullRun()
    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now, keys: w.keys })
    const claim = { ...claimOf(scope), requestKey: 'refund/2' }
    const first = await ledger.claim(claim)
    if (first.kind !== 'claimed') throw new Error(first.kind)
    await ledger.send('finance', first.attempt.attemptId)
    await ledger.settle('finance', first.attempt.attemptId, { state: 'done', output: { to: ADA } })
    await deletePersonalData(options, 'finance', scope.caseId, by)
    const later = { ...(await w.newRun()) }
    expect(await ledger.claim({ ...claim, scope: later })).toMatchObject({ kind: 'key_reused', attempt: { state: 'done', input: {}, output: null, key: [] } })
  })

  test('takes the sentence with it that a rule in words has quoted, and the reason of a server of the company: which rule it was stays', async () => {
    const scope = await fullRun()
    const judged = (sentence: string, words: string | null) => ({ question: null, rule: 'No discount over 20 percent.', sets: ['orders'], severity: 'high' as const, path: '/letter', sentence, words })
    const checked = (checks: Extract<RunEvent, { type: 'content.checked' }>['checks']) => ({
      type: 'content.checked', v: 2, step: null, requestKey: null, place: 'input', verdict: 'ask', found: [], ...(checks && { checks }), marks: [], gaps: [], raisesApproval: true,
    }) satisfies RunEvent
    const write = (eventKey: string, event: RunEvent) => w.record.append({ scope, eventKey, actor: { kind: 'system' }, event })
    const said = [{ check: 'exports', says: 'note' as const, reason: `${ADA} lives there` }, { check: 'Discounts', says: 'ask' as const, reason: null, judged: judged(`${ADA} gets 40 percent off.`, `${ADA} gets 40 percent`) }]
    await write('with', checked(said))
    await write('without', checked(undefined))
    const stored = async () => (await w.sql`select key, details::text as details, private is not null as has_private from run_events where run_id = ${scope.runId} and type = 'content.checked' order by number`) as Array<{ key: string; details: string; has_private: boolean }>
    // it never stands in the half that stays, and an event that quotes nothing has no other half
    expect((await stored()).map(({ key, details, has_private }) => [key, details.includes('Ada'), has_private])).toEqual([['with', false, true], ['without', false, false]])
    const read = async () => (await w.record.read({ ...scope, after: 0, limit: 100 })).flatMap(({ event, personalDataDeleted = false }) => (event.type === 'content.checked' ? [{ event, personalDataDeleted }] : []))
    expect(await read()).toEqual([{ event: checked(said), personalDataDeleted: false }, { event: checked(undefined), personalDataDeleted: false }])
    await deletePersonalData(options, 'finance', scope.caseId, by)
    expect(await read()).toEqual([
      { event: checked([{ check: 'exports', says: 'note', reason: null }, { check: 'Discounts', says: 'ask', reason: null, judged: judged('', null) }]), personalDataDeleted: true },
      { event: checked(undefined), personalDataDeleted: false },
    ])
    expect(JSON.stringify(await rowsOf(scope))).not.toContain('Ada')
    expect(await verifyRecord(check, scope)).toMatchObject({ problem: null })
  })

  test('leaves of the details of a problem only who said it and at which step', async () => {
    const scope = await fullRun()
    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now, keys: w.keys })
    const taken = await ledger.claim({ ...claimOf(scope), requestKey: 'refund/2', key: ['another'] })
    if (taken.kind !== 'claimed') throw new Error(taken.kind)
    await ledger.send('finance', taken.attempt.attemptId)
    await ledger.settle('finance', taken.attempt.attemptId, { state: 'failed', problem: { code: 'refused', message: `${ADA} is blocked`, details: { by: 'system', customer: ADA, seen: [ADA] } } })
    const problemOf = async () => ((await w.sql`select error::text as problem from action_attempts where id = ${taken.attempt.attemptId}`) as [{ problem: string }]).map(({ problem }) => JSON.parse(problem))[0]
    expect((await problemOf()).details).toEqual({ by: 'system', customer: ADA, seen: [ADA] })
    await deletePersonalData(options, 'finance', scope.caseId, by)
    expect(await problemOf()).toEqual({ code: 'refused', message: '[deleted]', details: { by: 'system' } })
    expect(JSON.stringify(await rowsOf(scope))).not.toContain('Ada')
  })

  test('is gone after a stop in the middle of the deletion, with the next call', async () => {
    const scope = await fullRun()
    const { store } = w.t
    let isBroken = true
    const broken = { ...store, objects: { ...store.objects, deleteUnder: async (prefix: string) => (isBroken ? Promise.reject(new Error('no connection')) : store.objects.deleteUnder(prefix)) } } as typeof store
    await expect(deletePersonalData({ ...options, store: broken }, 'finance', scope.caseId, by)).rejects.toThrow('no connection')
    // what the database holds is gone already
    expect(JSON.stringify(await rowsOf(scope))).not.toContain('Ada')
    expect((await filesWith('Ada')).length).toBeGreaterThan(0)
    expect((await verifyRecord(check, scope)).problem).toBeNull()

    // the engine has not left the run yet: it waits, and the others go on
    const other = await fullRun()
    await deletePersonalData({ ...options, engine: { forget: async () => false } }, 'finance', other.caseId, by)
    expect(await store.inArea('finance', (tx) => listCleanUps(tx))).toHaveLength(2)
    isBroken = false
    expect(await cleanUp({ ...options, store: broken, engine: { forget: async (runId) => runId === scope.runId } }, 'finance')).toBe(1)
    expect((await filesWith('Ada')).every((file) => file.includes(other.runId))).toBe(true)
    expect(await cleanUp(options, 'finance')).toBe(1)
    expect(await filesWith('Ada')).toEqual([])
    expect(await cleanUp(options, 'finance')).toBe(0)
  })
})

describe('the time that records stay', () => {
  test('without one, nothing goes', async () => {
    await fullRun()
    w.clock.at = Date.now()
    expect(await keep()).toEqual({ lists: [1], copied: 1, deletedRuns: 0, problems: [] })
    // it is said once, and then taken back
    expect([await setDays(null), await setDays(30), await setDays(30), await setDays(null)]).toEqual([false, true, false, true])
    expect((await keep()).deletedRuns).toBe(0)
    expect((await verifyArea(check, 'finance')).events).toBe(5)
  })

  test('the records of runs that ended before it go, and the check still passes', async () => {
    await setDays(30)
    const old = await fullRun()
    const open = await w.newRun()
    await w.record.append(finished(open, 'read', ADA))
    w.clock.at = Date.now() - 29 * DAY_MS
    const young = await fullRun()
    await setKeyUntil(1, old, young)
    w.clock.at = Date.now()
    // the first list signs what is there; then the old run may go, and the second list says so
    expect(await keep()).toEqual({ lists: [1, 2], copied: 2, deletedRuns: 1, problems: [] })

    const rows = await rowsOf(old)
    // of an event, only that it came: its message and its id are gone, and the line itself goes after 30 days (cleaning.ts)
    const left = Object.entries(rows).filter(([, found]) => found.length > 0).map(([table]) => table)
    expect(left.sort()).toEqual(['action_attempts', 'agent_memory_calls', 'agent_memory_entries', 'agent_memory_proposals', 'case_classes', 'case_signs', 'cases', 'danger_places', 'danger_reports', 'event_arrivals', 'kept_entries', 'person_asks', 'recheck_runs', 'record_list_runs', 'run_facts', 'runs', 'source_answers', 'start_list_lines', 'starts'])
    // what an agent remembers stays for the time that its package says (docs/agents/memory.md), and the texts of the others are gone
    const { agent_memory_entries: remembered, agent_memory_proposals: waiting, ...others } = rows
    expect([remembered, waiting]).toEqual([[expect.any(String)], [expect.any(String)]])
    // an id or a digest can have these three letters by chance
    expect(JSON.stringify(others).replaceAll(/[0-9a-f-]{32,}/g, '')).not.toMatch(/ada/i)
    expect(JSON.parse(rows.cases![0]!)).toMatchObject({ data_key: null, key: `case of ${old.runId}` })
    expect(forgotten).toEqual([old.runId])
    for (const folder of ['runs', 'records']) expect((await readdir(join(w.t.folder, 'finance', folder))).filter((name) => name.includes(old.runId))).toEqual([])
    expect((await rowsOf(young)).run_events).toHaveLength(5)
    expect((await rowsOf(open)).run_events).toHaveLength(1)

    const [, event] = (await w.sql`select type, actor_kind, details from area_events where type <> 'danger.decided' order by number`) as Array<{ type: string; details: object }>
    expect(event).toMatchObject({ type: 'records.deleted', actor_kind: 'system', details: { days: 30, runs: 1, events: 5 } })
    // beside these two: what somebody did about the letters of both runs
    expect(await verifyArea(check, 'finance')).toEqual({ runs: 3, deletedRuns: 1, events: 6, areaEvents: 4, lists: 2, lostLists: [], notListed: 0, problems: [] })
    expect(await verifyRecord(check, old)).toEqual({ events: 0, notListed: 0, isDeleted: true, problem: null })
    expect(await w.record.read({ ...old, after: 0, limit: 10 })).toEqual([])
    // nothing more to do, until the key of the case holds back no second start any more
    expect(await keep()).toEqual({ lists: [], copied: 0, deletedRuns: 0, problems: [] })
    await setKeyUntil(-1, old)
    await keep()
    expect(JSON.parse((await rowsOf(old)).cases![0]!)).toMatchObject({ key: `deleted ${old.caseId}` })
    expect(JSON.parse((await rowsOf(young)).cases![0]!)).toMatchObject({ key: `case of ${young.runId}` })
    // the action is not done a second time
    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now, keys: w.keys })
    expect(await w.sql`select 1 from action_attempts where run_id = ${old.runId}`).toHaveLength(1)
    expect((await ledger.claim({ ...claimOf(young), key: [ADA, old.runId] })).kind).toBe('claimed')
  })

  test.each([0, 1, 2])('an action of a deleted record is not done a second time, and its key says nothing about what was in it: its case was forgotten %i times before', async (times) => {
    await setDays(30)
    const old = await fullRun()
    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now, keys: w.keys })
    const claim = { ...claimOf(old), requestKey: 'refund/2', key: [ADA] }
    const taken = await ledger.claim(claim)
    if (taken.kind !== 'claimed') throw new Error(taken.kind)
    await ledger.send('finance', taken.attempt.attemptId)
    await ledger.settle('finance', taken.attempt.attemptId, { state: 'done', output: null })
    w.clock.at = Date.now()
    for (let time = 0; time < times; time++) expect(await deletePersonalData(options, 'finance', old.caseId, by)).toEqual([old.runId])
    expect((await keep()).deletedRuns).toBe(1)
    const rows = (await w.sql`select key from action_attempts where run_id = ${old.runId}`) as Array<{ key: string }>
    expect(rows.map(({ key }) => key)).toEqual(rows.map(() => expect.stringMatching(/^forgotten:test:[0-9a-f]{64}$/)))
    expect((await ledger.claim({ ...claim, scope: await w.newRun() })).kind).not.toBe('claimed')
  })

  test('the records that an older version deletes leave nothing behind either in the tables that came later', async () => {
    await setDays(30)
    const [ours, theirs] = [await fullRun(), await fullRun()]
    await keep()
    w.clock.at = Date.now()
    await asOlder(theirs, (sql) => sql`select delete_run_records(array[${theirs.runId}])`)
    expect(await deleteOldRecords(options, 'finance')).toBe(1)
    await cleanUp(options, 'finance')
    expect(differences(await rowsOf(ours), await rowsOf(theirs))).toEqual(Object.keys(RECORD_LEFT_TO_PROGRAM))
  })

  test('the records of a case go whose files the program has written itself: several names, each in several versions', async () => {
    await setDays(30)
    const [old, beside] = [await fullRun(), await fullRun()]
    await wroteFiles(old)
    w.clock.at = Date.now()
    // one case that does not go would hold back every other one of its area
    expect((await keep()).deletedRuns).toBe(2)
    for (const scope of [old, beside]) expect((await rowsOf(scope)).run_events).toEqual([])
  })

  test('a case stays as long as another run of it does', async () => {
    await setDays(30)
    const scope = await fullRun()
    const releaseId = (await w.t.store.inArea('finance', (tx) => getRun(tx, scope.runId)))!.releaseId
    const second = { ...scope, runId: 'second' }
    await w.t.store.inArea('finance', (tx) => addRun(tx, { id: 'second', caseId: scope.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'sam' }, input: { inline: 1 }, at: w.clock.now() }))
    await w.record.append(finished(second, 'read', ADA))
    expect((await keep()).deletedRuns).toBe(0)
    w.clock.at = Date.now()
    expect((await keep()).deletedRuns).toBe(1)
    expect((await w.record.read({ ...second, after: 0, limit: 1 }))[0]!.event).toMatchObject({ output: ADA })
    expect((await verifyArea(check, 'finance')).problems).toEqual([])
  })

  test('what was said goes with the record of the run that answered it, and the conversation with the last of them', async () => {
    await setDays(30)
    const first = await fullRun()
    const releaseId = (await w.t.store.inArea('finance', (tx) => getRun(tx, first.runId)))!.releaseId
    const second = { ...first, runId: 'second' }
    w.clock.at = Date.now() - 20 * DAY_MS
    await w.t.store.inArea('finance', (tx) => addRun(tx, { id: 'second', caseId: first.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'sam' }, input: { inline: 1 }, at: w.clock.now() }))
    await w.record.append(finished(second, 'read', null))
    await talk(second, 2, 'And the other one?', 'Yes.')
    await end(second)
    const left = async () => [(await w.sql`select title is null as untitled from conversations`).map((row: { untitled: boolean }) => row.untitled), (await w.sql`select number from conversation_turns`).map((row: { number: number }) => row.number)]
    // what was read from the scans that came with a run, too
    const pages = async () => (await w.sql`select run_id as run from read_pages order by run_id = 'second'`).map(({ run }: { run: string }) => run)
    for (const { runId } of [first, second]) await w.sql`insert into read_pages (area_id, file_id, page, run_id, state, content, read_at) values ('finance', ${`file of ${runId}`}, 1, ${runId}, 'read', '\\x01', now())`
    expect(await left()).toEqual([[false], [1, 2]])
    expect(await pages()).toEqual([first.runId, 'second'])
    w.clock.at = Date.now()
    expect((await keep()).deletedRuns).toBe(1)
    // its title was the first message
    expect(await left()).toEqual([[true], [2]])
    expect(await pages()).toEqual(['second'])
    await w.sql`update runs set ended_at = ended_at - interval '15 days'`
    await setDays(10)
    // a shorter time holds after a week
    await w.sql`update area_events set at = at - interval '8 days'`
    await w.sql`update area_events set stored_at = stored_at - interval '8 days'`
    expect((await keep()).deletedRuns).toBe(1)
    expect(await left()).toEqual([[], []])
  })

  test('the record of a run stays while somebody holds its case or its conversation: nobody waits for anybody', async () => {
    await setDays(30)
    const first = await fullRun()
    w.clock.at = Date.now()
    await signed()
    const runs = async () => (await w.sql`select number from conversation_turns`).length
    for (const hold of [
      (sql: SQL) => sql`select 1 from conversations where case_id = ${first.caseId} for update`,
      // as another run does it that names the case
      (sql: SQL) => sql`select 1 from cases where id = ${first.caseId} for key share`,
    ]) await w.sql.begin(async (sql) => {
      await hold(sql)
      expect(await deleteOldRecords(options, 'finance')).toBe(0)
    })
    expect(await runs()).toBe(1)
    expect(await deleteOldRecords(options, 'finance')).toBe(1)
    expect(await runs()).toBe(0)
  }, 20_000)

  /** One transaction with the rights of the program, not those of the owner. */
  const asProgram = (statements: string[], area = 'finance') => w.sql.begin(async (sql) => {
    await sql`set local role nexgile_agents`
    await sql`select set_config('agent_runtime.area_id', ${area}, true)`
    for (const statement of statements) await sql.unsafe(statement)
  }).then(() => 'done', (err: unknown) => (err as { message: string }).message)
  const removal = ({ runId }: RunScope) => `select delete_run_records(array['${runId}'])`
  const sign = () => new RecordLists({ store: w.t.store, clock: w.clock, signer }).sign('finance')

  test('is checked by the database too: what is young, open or on no list does not go', async () => {
    const remove = (scope: RunScope, area?: string) => asProgram([removal(scope)], area)
    const scope = await fullRun()
    expect(await remove(scope)).toBe('this area keeps its records')
    await setDays(101)
    expect(await remove(scope)).toContain('once it is on a signed list')
    await sign()
    expect(await remove(scope)).toContain('only after its time')
    // a program with a clock that is years ahead deletes nothing, and one with a clock that is behind neither
    w.clock.at = Date.now() + 1000 * DAY_MS
    expect(await deleteOldRecords(options, 'finance')).toBe(0)
    w.clock.at = Date.now() - 100 * DAY_MS
    await setDays(30)
    expect(await deleteOldRecords(options, 'finance')).toBe(0)
    expect((await rowsOf(scope)).run_events).toHaveLength(5)
    await setDays(30, 'sales')
    expect(await remove(scope, 'sales')).toContain('only after its time')
    expect(await remove(scope, '*')).toContain('the transaction of one area')
    w.clock.at = Date.now() - 95 * DAY_MS
    // the 101 days hold no more
    expect(await remove(scope)).toBe('done')
  })

  test('no order of statements of the program deletes an event before its time, or one that is on no list', async () => {
    await setDays(30)
    const old = await fullRun()
    const open = await w.newRun()
    await w.record.append(finished(open, 'read', ADA))
    // it failed, and a person let its step go again
    const again = await fullRun()
    await w.record.append({ scope: again, eventKey: 'step.retried:1', actor: { kind: 'person', id: 'sam' }, event: { type: 'step.retried', v: 1, step: 'read', person: 'sam', reason: 'once more' } })
    // its last event came after the list
    const late = await fullRun()
    w.clock.at = Date.now() - 2 * DAY_MS
    const young = await fullRun()
    await setDays(30, 'sales')
    await sign()
    w.clock.at = Date.now() - 95 * DAY_MS
    await w.record.append(finished(late, 'late', ADA))
    w.clock.at = Date.now() - DAY_MS
    const unlisted = await fullRun()
    // from here on, the database stores the events by its own clock
    await w.storeByTheClockOfTheDatabase()

    const runs = { open, again, late, young, unlisted }
    const isOver = ({ runId }: RunScope) => `update runs set listed_count = event_count, ended_at = '2020-01-01', state = 'done' where id = '${runId}'`
    const insertEvent = ({ runId }: RunScope, type: string, number: string) => `insert into run_events (area_id, run_id, number, key, at, stored_at, type, v, actor_kind, release_digest, details, previous_digest, digest)
      select area_id, run_id, ${number}, 'mine', '2020-01-01', '2020-01-01', '${type}', 1, 'system', release_digest, '{}', digest, digest from run_events where run_id = '${runId}' order by number desc limit 1`
    const addLine = ({ runId }: RunScope, list: string) => `insert into record_list_runs (area_id, run_id, list_number, event_number, event_digest) select area_id, run_id, ${list}, number, digest from run_events where run_id = '${runId}' order by number desc limit 1`
    const ourDays = `insert into area_events (area_id, number, at, stored_at, type, v, actor_kind, details, previous_digest, digest) values ('finance', 9, '2020-01-01', '2020-01-01', 'records.days_set', 1, 'system', '{"days":1}', ${`'${'0'.repeat(64)}'`}, ${`'${'0'.repeat(64)}'`})`
    const count = async () => Object.fromEntries(await Promise.all(Object.entries({ ...runs, old }).map(async ([name, scope]) => [name, (await rowsOf(scope)).run_events!.length])))
    const before = await count()
    const after = 'a record goes only after its time, and once it is on a signed list'
    for (const [name, scope] of Object.entries(runs)) {
      const ways: Record<string, string[]> = {
        'as it is': [removal(scope)],
        'the columns that the program may write': [`update areas set settings = '{"recordDays":1}'`, isOver(scope), removal(scope)],
        'and fewer events in the run': [isOver(scope), `update runs set event_count = 0, event_digest = null, listed_count = 0 where id = '${scope.runId}'`, removal(scope)],
        'another number of days, said today with an old time': [ourDays, isOver(scope), removal(scope)],
        'an end with an old time': [insertEvent(scope, 'run.finished', 'number + 1'), isOver(scope), addLine(scope, '1'), removal(scope)],
      }
      if (name === 'unlisted') ways['a line on a list that was signed without it'] = [isOver(scope), addLine(scope, '1'), removal(scope)]
      for (const [way, statements] of Object.entries(ways)) {
        const answer = await asProgram(statements)
        // a run has one line on a list, and PostgreSQL refuses a second one
        expect([name, way, answer === after || (way === 'an end with an old time' && answer.includes('record_list_runs_pkey'))]).toEqual([name, way, true])
      }
      expect(await count()).toEqual(before)
    }
    expect((await verifyArea(check, 'finance')).problems.filter(({ code }) => code !== 'copy_missing')).toEqual([])
    // what was tried in transactions of their own stays, and the check says so
    expect(await asProgram([isOver(unlisted), addLine(unlisted, '1')])).toBe('done')
    expect(await asProgram([removal(unlisted)])).toBe(after)
    expect((await verifyArea({ ...check, copies: undefined }, 'finance')).problems).toMatchObject([{ code: 'list_changed', number: 1 }])
    // nor does another record go now that stands on that list. Without the line, it does
    expect(await asProgram([removal(old)])).toBe(after)
    await w.sql`delete from record_list_runs where run_id = ${unlisted.runId}`
    expect(await asProgram([removal(old)])).toBe('done')
  })

  test('the database says by its own clock when it stored an event', async () => {
    await w.storeByTheClockOfTheDatabase()
    const scope = await w.newRun()
    await w.record.append(step(scope, 'read'))
    await setDays(30)
    const [row] = (await w.sql`select (select stored_at from run_events) as run, (select stored_at from area_events) as area, (select at from run_events) as at`) as Array<{ run: Date; area: Date; at: Date }>
    expect(row!.at.getTime()).toBeLessThan(Date.now() - 99 * DAY_MS)
    for (const at of [row!.run, row!.area]) expect(Math.abs(at.getTime() - Date.now())).toBeLessThan(60_000)
  })

  test('a shorter time holds a week after it was set, and a longer one at once', async () => {
    const at = async (daysAgo: number, work: () => Promise<unknown>) => {
      w.clock.at = Date.now() - daysAgo * DAY_MS
      await work()
    }
    const holds = async (area = 'finance') => ((await w.sql.begin(async (sql) => {
      await sql`select set_config('agent_runtime.area_id', ${area}, true)`
      return sql`select record_days(${area}) as days`
    })) as Array<{ days: number | null }>)[0]!.days
    // a new area has no time before the first week is over
    await at(6, () => setDays(20, 'sales'))
    expect(await holds('sales')).toBeNull()

    await at(100, () => setDays(90))
    await at(95, fullRun)
    await at(60, fullRun)
    expect(await holds()).toBe(90)
    await at(6, () => setDays(30))
    expect(await holds()).toBe(90)
    await at(0, async () => expect((await keep()).deletedRuns).toBe(1))
    await w.sql`update area_events set stored_at = stored_at - interval '2 days' where details = '{"days":30}'`
    expect(await holds()).toBe(30)
    // by mistake for an hour in between
    await at(5, () => setDays(1))
    await at(4, () => setDays(30))
    expect(await holds()).toBe(30)
    await at(3, () => setDays(400))
    expect(await holds()).toBe(400)
    await at(2, () => setDays(null))
    expect(await holds()).toBeNull()
    await at(0, async () => expect((await keep()).deletedRuns).toBe(0))
    await w.sql`update area_events set stored_at = stored_at - interval '20 days' where type = 'records.days_set'`
    expect(await holds()).toBeNull()
    await expect(setDays(0)).rejects.toThrow('at least one')
    await expect(setDays(1.5)).rejects.toThrow('whole days')
  })

  test('programs that start at the same moment set the time once', async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, () => setDays(30)))
    expect(answers.filter(Boolean)).toHaveLength(1)
    expect(await w.sql`select 1 from area_events`).toHaveLength(1)
  })

  test('a run at the edge of its time waits, and holds nothing back when the clock of the program is ahead', async () => {
    await setDays(30)
    const old = await fullRun()
    w.clock.at = Date.now() - 30 * DAY_MS + 60_000
    const atTheEdge = await fullRun()
    // the clock of the program says that its time is over, and that of the database does not
    w.clock.at = Date.now() + 120_000
    expect(await keep()).toMatchObject({ deletedRuns: 1, problems: [] })
    expect((await rowsOf(old)).run_events).toHaveLength(0)
    expect((await rowsOf(atTheEdge)).run_events).toHaveLength(5)
    // an hour later
    await w.sql`update run_events set stored_at = stored_at - interval '1 hour' where run_id = ${atTheEdge.runId}`
    await w.sql`update runs set ended_at = ended_at - interval '1 hour' where id = ${atTheEdge.runId}`
    expect(await keep()).toMatchObject({ deletedRuns: 1, problems: [] })
    // the event says until when, and it is not the time of the program
    const events = (await w.sql`select details from area_events where type = 'records.deleted' order by number`) as Array<{ details: { endedBefore: string } }>
    expect(events).toHaveLength(2)
    for (const { details } of events) expect(Date.parse(details.endedBefore)).toBeLessThanOrEqual(Date.now() - 30 * DAY_MS)
  })

  test('the change of summer time in the zone of the database moves nothing', async () => {
    // It was summer then, and it is winter now: the calendar goes back an hour more than the clock. No real zone has that on every day of the year,
    // so this one has its summer from 200 days ago until 20 days ago ("J87" is 28 March, also in a leap year)
    const dayOf = (ago: number): string => {
      const at = new Date(Date.now() - ago * DAY_MS)
      return `J${(Date.UTC(2027, at.getUTCMonth(), at.getUTCDate()) - Date.UTC(2027, 0, 0)) / DAY_MS}`
    }
    const [zone, days] = [`WINTER0SUMMER,${dayOf(200)}/0,${dayOf(20)}/0`, 100]
    const [offsets] = await w.sql.unsafe(`select extract(epoch from (now() - make_interval(hours => ${days * 24})) at time zone '${zone}' - (now() - make_interval(hours => ${days * 24})) at time zone 'UTC')::int as before, extract(epoch from now() at time zone '${zone}' - now() at time zone 'UTC')::int as now`)
    expect(offsets).toEqual({ before: 3_600, now: 0 })
    w.clock.at = Date.now() - (days + 10) * DAY_MS
    await setDays(days)
    const old = await fullRun()
    w.clock.at = Date.now() - days * DAY_MS - 30 * 60_000
    const inTheHour = await fullRun()
    w.clock.at = Date.now() - days * DAY_MS + 30 * 60_000
    const later = await fullRun()
    await w.sql.unsafe(`alter database "${new URL(w.t.ownerUrl).pathname.slice(1)}" set timezone = '${zone}'`)
    const store = await openStore({ url: w.t.ownerUrl, objects: w.t.store.objects, allowOwner: true })
    try {
      expect(await store.inArea('finance', async (tx) => (await getArea(tx))!.id)).toBe('finance')
      w.clock.at = Date.now()
      expect(await keepRecords({ ...options, store, signer, copies }, 'finance')).toMatchObject({ deletedRuns: 2, problems: [] })
    } finally {
      await store.close()
    }
    expect([old, inTheHour, later].map(({ runId }) => runId).length).toBe(3)
    for (const [scope, left] of [[old, 0], [inTheHour, 0], [later, 5]] as const) expect((await rowsOf(scope)).run_events).toHaveLength(left)
  })

  test('when the deletion fails, the new lists are copied all the same', async () => {
    await setDays(30)
    await fullRun()
    w.clock.at = Date.now()
    await w.sql`revoke execute on function delete_run_records(text[]) from nexgile_agents`
    expect(await keep().then(() => 'kept', (err: Error) => err.name)).toBe('StoreError')
    expect(await readdir(join(copiesFolder, 'finance', 'record-lists'))).toEqual(['00000001.json'])
    await w.sql`grant execute on function delete_run_records(text[]) to nexgile_agents`
    expect(await keep()).toEqual({ lists: [2], copied: 1, deletedRuns: 1, problems: [] })
    expect((await verifyArea(check, 'finance')).problems).toEqual([])
  })

  test('the program has no other way to delete an event', async () => {
    const scope = await fullRun()
    for (const statement of [
      `delete from run_events where run_id = '${scope.runId}'`,
      `update run_events set details = '{}' where run_id = '${scope.runId}'`,
      `delete from runs where id = '${scope.runId}'`,
      `delete from area_events`,
      `select empty_run_values('finance', array['${scope.runId}'])`,
    ]) {
      const answer = await w.sql.begin(async (sql) => {
        await sql`set local role nexgile_agents`
        await sql`select set_config('agent_runtime.area_id', 'finance', true)`
        await sql.unsafe(statement)
      }).then(() => 'done', (err: unknown) => (err as { message: string }).message)
      expect([statement, answer.startsWith('permission denied')]).toEqual([statement, true])
    }
  })

  test('nobody can hide the loss of another run behind a deletion', async () => {
    await setDays(30)
    const old = await fullRun()
    w.clock.at = Date.now() - DAY_MS
    const young = await fullRun()
    await keep()
    expect((await verifyArea(check, 'finance')).problems).toEqual([])
    const [{ number }] = (await w.sql`select record_deleted_by as number from runs where id = ${old.runId}`) as [{ number: number }]

    // taken away with every right in the database, and the run says that it was deleted with the other one
    await w.sql`delete from run_events where run_id = ${young.runId}`
    await w.sql`update runs set record_deleted_by = ${number} where id = ${young.runId}`
    expect((await verifyArea(check, 'finance')).problems).toEqual([{ code: 'missing', areaId: 'finance', runId: [old.runId, young.runId].sort()[0]!, number, message: `Area finance, event ${number}: the records of 2 runs are gone and point to it, and it does not say that.` }])
    expect((await verifyRecord(check, young)).problem).toMatchObject({ code: 'missing' })
    // or with an event that is not there
    await w.sql`update runs set record_deleted_by = 99 where id = ${young.runId}`
    expect((await verifyRecord(check, young)).problem).toMatchObject({ code: 'missing', number: 99, message: 'Area finance, event 99: the record of a run is gone and point to it, and it does not say that.' })
    // an event that comes back
    await w.sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${old.runId}, 1, 'x', now(), 'step.started', 1, 'system', 'x', '{}', ${'a'.repeat(64)})`
    expect((await verifyRecord(check, old)).problem).toMatchObject({ code: 'added', number: 1 })
  })

  test('several programs at the same moment delete each record once', async () => {
    await setDays(30)
    const scopes: RunScope[] = []
    for (let i = 0; i < 40; i++) {
      const scope = await w.newRun()
      await w.record.append(finished(scope, 'read', ADA))
      await end(scope)
      scopes.push(scope)
    }
    w.clock.at = Date.now()
    await keepRecords({ ...options, signer, copies }, 'sales')
    await new RecordLists({ store: w.t.store, clock: w.clock, signer, copies }).sign('finance')
    // after a restore, a hold can be missing: nothing goes before an operator has opened the area
    expect(await whileRestored(w.t.store, 'finance', () => deleteOldRecords(options, 'finance'))).toBe(0)
    const counts = await Promise.all(Array.from({ length: 6 }, () => deleteOldRecords(options, 'finance', { most: 7 })))
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(40)
    const results = await Promise.all(Array.from({ length: 4 }, () => keep()))
    expect(results.flatMap((result) => result.problems)).toEqual([])
    expect(await w.sql`select 1 from runs where cleanup_due is not null`).toHaveLength(0)
    expect(await verifyArea(check, 'finance')).toMatchObject({ runs: 40, deletedRuns: 40, events: 0, notListed: 0, problems: [] })
  })

  test('a check that runs while records go finds nothing wrong', async () => {
    await setDays(30)
    for (let i = 0; i < 30; i++) {
      const scope = await w.newRun()
      await w.record.append(finished(scope, 'read', LONG))
      await end(scope)
    }
    await new RecordLists({ store: w.t.store, clock: w.clock, signer, copies }).sign('finance')
    await new RecordLists({ store: w.t.store, clock: w.clock, signer, copies }).copy('finance')
    w.clock.at = Date.now()
    const cases = (await w.sql`select id from cases limit 10`) as Array<{ id: string }>
    const [, , ...checks] = await Promise.all([
      deleteOldRecords(options, 'finance', { most: 1 }).then(() => cleanUp(options, 'finance')),
      Promise.all(cases.map(({ id }) => deletePersonalData(options, 'finance', id, by))),
      ...Array.from({ length: 5 }, async (_, i) => {
        await Bun.sleep(i * 20)
        return verifyArea(check, 'finance')
      }),
    ])
    expect(checks.flatMap((result) => result.problems)).toEqual([])
  })

  test('a key that starts the same work again after its data went gets a new case', async () => {
    await setDays(30)
    const scope = await fullRun()
    await setKeyUntil(1, scope)
    w.clock.at = Date.now()
    await keep()
    const take = (runId: string, at: Date) => w.t.store.inArea('finance', (tx) => takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${scope.runId}`, caseId: `case ${runId}`, runId, until: new Date(at.getTime() + DAY_MS), at }))
    // the time of the key is not over: the same event still starts nothing
    expect(await take('again', new Date())).toMatchObject({ runId: scope.runId, isTaken: false })
    await setKeyUntil(-1, scope)
    expect(await take('later', new Date())).toEqual({ caseId: 'case later', runId: 'later', isTaken: true })
  })
  test('a run that begins while the last record of its case is deleted gets a case with a key, and its events keep their content', async () => {
    await setDays(30)
    const scope = await fullRun()
    w.clock.at = Date.now()
    await signed()
    await w.sql`update cases set key_until = now() - interval '1 day' where id = ${scope.caseId}`
    const { store } = w.t
    const [isDeleted, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const deletion = store.inArea('finance', async (tx) => {
      await deleteRunRecords(tx, [scope.runId])
      await markRecordsDeleted(tx, [scope.runId], 1)
      isDeleted.resolve()
      await mayEnd.promise
    })
    await isDeleted.promise
    const at = new Date()
    const begun = store.inArea('finance', async (tx) => {
      const taken = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${scope.runId}`, caseId: 'case of the new run', runId: 'the-new-run', until: new Date(at.getTime() + DAY_MS), at })
      const { releaseId } = (await getRun(tx, scope.runId))!
      await addRun(tx, { id: 'the-new-run', caseId: taken.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'sam' }, input: { inline: ADA }, at })
      return taken
    })
    const waits = async () => ((await w.sql`select count(*)::int as n from pg_locks where not granted`) as [{ n: number }])[0].n
    while ((await waits()) === 0) await Bun.sleep(5)
    mayEnd.resolve()
    await deletion
    expect(await begun).toEqual({ caseId: 'case of the new run', runId: 'the-new-run', isTaken: true })
    const now = { ...scope, runId: 'the-new-run', caseId: 'case of the new run' }
    await w.record.append(finished(now, 'read', { customer: ADA }))
    const [event] = await w.record.read({ ...now, after: 0, limit: 1 })
    expect(event!.personalDataDeleted ?? false).toBe(false)
    expect(event!.event).toMatchObject({ output: { customer: ADA } })
  })

  test('an export beside a deletion says that the record went meanwhile, and one of a run that goes on ends with the event that it names', async () => {
    await setDays(30)
    const scope = await w.newRun()
    for (let i = 0; i < 250; i++) await w.record.append(finished(scope, `s${i}`, i))
    await end(scope)
    w.clock.at = Date.now()
    await signed()
    const lines: Array<Record<string, any>> = []
    const count = await exportRecords({ store: w.t.store, keys: w.keys }, { areaId: 'finance', runId: scope.runId }, async (line) => {
      lines.push(JSON.parse(line) as Record<string, any>)
      if (lines.length === 2) expect(await deleteOldRecords(options, 'finance')).toBe(1)
    })
    expect(count).toMatchObject({ runs: 1, events: 100 })
    expect(lines[0]).toMatchObject({ kind: 'run', events: 251, recordDeletedBy: null })
    expect(lines.filter(({ kind }) => kind === 'run-event')).toHaveLength(100)
    const [{ number }] = (await w.sql`select number from area_events where type = 'records.deleted'`) as [{ number: number }]
    expect(lines.at(-1)).toEqual({ kind: 'record-deleted', areaId: 'finance', runId: scope.runId, written: 100, recordDeletedBy: number })

    const open = await w.newRun()
    for (let i = 0; i < 3; i++) await w.record.append(finished(open, `s${i}`, i))
    const kinds: string[] = []
    await exportRecords({ store: w.t.store }, { areaId: 'finance', runId: open.runId }, async (line) => {
      kinds.push((JSON.parse(line) as { kind: string }).kind)
      if (kinds.length === 1) await w.record.append(finished(open, 'later', 'x'))
    })
    expect(kinds).toEqual(['run', 'run-event', 'run-event', 'run-event'])
  })
})
