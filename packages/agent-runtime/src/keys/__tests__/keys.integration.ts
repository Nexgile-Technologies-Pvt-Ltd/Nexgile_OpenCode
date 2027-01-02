/**
 * A key of the settings over its life (RTM-8, #1643): what needs it, what a program says that starts without it, and how everything goes over to
 * another one while people and programs work on.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { checkSeal, sealSetting } from '../../area-settings/seal.ts'
import { dayToHide, keyOfDay } from '../../content-checks/days/kept.ts'
import { sameValueKey } from '../../content-checks/find.ts'
import { createSealer } from '../../content-checks/seal.ts'
import { storedHiddenValues } from '../../content-checks/stored-hidden-values.ts'
import type { RunScope } from '../../contracts/index.ts'
import { RecordSeals } from '../../document-records/seals.ts'
import { openMessage, sealMessage } from '../../event-addresses/kept.ts'
import { keyedDigests } from '../../ledger/keyed-digest.ts'
import { FileParts, Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { finished, type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { exportCase } from '../../record/case-copy.ts'
import { type RuntimeKeys, unwrapCaseKey, wrapCaseKey } from '../../record/case-keys.ts'
import { deletePersonalData } from '../../record/deletion.ts'
import { exportRecords } from '../../record/export.ts'
import { findCases } from '../../record/find.ts'
import { RecordLists } from '../../record/lists.ts'
import { personText } from '../../record/person-text.ts'
import { readCaseKey, StoredRunRecord } from '../../record/run-record.ts'
import { aboutMarker } from '../../knowledge-sources/there.ts'
import { currentSigner, marksOf, signersOf } from '../../record/signing.ts'
import { openSecret, sealSecret, type SealedPlace } from '../../secrets/stored.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import {
  addAskedTask, addAttempt, addBase, addChannelMessage, addEventMessage, addOffer, addOutside, addPersonRequest, addQuestion, addRecordKind, addRunFile, addRunQuestion, addSetting, addSignIn, addSource, addStartList, addStudioLink, addWebhook, askWorkers, beginConnectionCheck, getAreaAccess, getChannelSecret, getConnectionCheck, getEventMessage, getNewestSetting, getPersonAccess, getPersonRequest, getSecret, getStudioLink, holdSettings, keepChannelEvent, getFile, listCallBacks, listEventSecrets, listFinds, listKnownKeys, markerOfSource, putAlertSecret, putAreaAccess, putCallBack, putChannelSecret, putConnection, putDocumentRecords, putEventSecret, putFinds, putPerson, putPersonAccess, putSecret, putTrigger, putWebhookSecret, setChannels, type Store, startGuardMap,
} from '../../store/index.ts'
import { checkKeys, isKeyAway, keyNotHere, type KeyInUse, keysInUse, type NotOpened, renewOnce, takeFirstKey, useKeyOfPrograms } from '../index.ts'

const at = new Date('2027-01-04T09:00:00Z')
const FILL = { test: 7, next: 8, third: 9 }
const keysOf = (...names: Array<keyof typeof FILL>): RuntimeKeys => ({ current: names[0]!, keys: new Map(names.map((name) => [name, new Uint8Array(32).fill(FILL[name])])) })
/** The settings say of these that nobody has them any more. */
const without = (keys: RuntimeKeys, lost?: string[]): RuntimeKeys => (lost ? { ...keys, lost } : keys)
/** Of the settings before a change, of those after it, and of those once the old key has gone. A program changes which of them encrypts. */
let [OLD, BOTH, NEW] = [keysOf('test'), keysOf('next', 'test'), keysOf('next')]

let w: RecordWorld
let store: Store
beforeEach(async () => {
  [OLD, BOTH, NEW] = [keysOf('test'), keysOf('next', 'test'), keysOf('next')]
  w = await recordWorld({ connections: 8 })
  store = w.t.store
})
afterEach(() => w?.drop())

const inUse = async (keys: RuntimeKeys, lost?: string[]): Promise<Array<[string | null, KeyInUse['place'], KeyInUse['needs']]>> => (await keysInUse({ store, keys: without(keys, lost) })).map(({ name, place, needs }) => [name, place, needs])
const check = (keys: RuntimeKeys, lost?: string[]) => checkKeys({ store, keys: without(keys, lost) })
const take = (keys: RuntimeKeys) => takeFirstKey({ store, keys })
/** Programs that work now, as the engine tells it of each. Null: one of an older version. */
const programs = async (all: Record<string, string[] | null>) => {
  await w.sql`delete from agent_engine.workers`
  for (const [id, keys] of Object.entries(all)) await w.sql`insert into agent_engine.workers (worker_id, code_version, programs, keys) select ${id}, '0', '{}', case when ${keys !== null} then string_to_array(${(keys ?? []).join(',')}, ',') end`
}
const known = async () => Object.fromEntries((await store.asAdministrator(listKnownKeys)).map(({ name, mark }) => [name, mark]))

/** What the sign-in keeps for a session is its own business: here, the name of the key, a zero byte and the text. */
const session = ({ current }: RuntimeKeys, text: string) => new Uint8Array(Buffer.from(`${current}\0${text}`))
const sessionAnew = (keys: RuntimeKeys) => (_id: string, sealed: Uint8Array) => {
  const [, text] = Buffer.from(sealed).toString().split('\0')
  return text === 'changed' ? null : session(keys, text!)
}
async function renew(keys: RuntimeKeys): Promise<{ renewed: number; notOpened: NotOpened[] }> {
  const notOpened: NotOpened[] = []
  return { renewed: await renewOnce({ store, keys, renewSession: sessionAnew(keys) }, { notOpened: (one) => void notOpened.push(one) }), notOpened }
}

const recordWith = (keys: RuntimeKeys) => new StoredRunRecord({ store, clock: w.clock, keys })
const write = (scope: RunScope, keys: RuntimeKeys, text: string) => recordWith(keys).append(finished(scope, text, text))
const textsOf = async ({ areaId, runId }: RunScope, keys: RuntimeKeys) => (await recordWith(keys).read({ areaId, runId, after: 0, limit: 100 })).map(({ event }) => (event as { output?: unknown }).output)
const hide = async (scope: RunScope, keys: RuntimeKeys, value = 'DE89 3704 0044 0532 0130 00') => (await storedHiddenValues({ store, keys }).signsFor(scope, [{ kind: 'iban', key: sameValueKey({ kind: 'iban', value }), value }]))[0]!
const sign = (keys: RuntimeKeys) => new RecordLists({ store, clock: w.clock, signer: signersOf(keys)[0] }).sign('finance')
const CALL: SealedPlace = ['worker_call', 'finance', 'call-1', 'input']

const ADA = { kind: 'person', id: 'ada' } as const
const MESSAGE = { headers: { 'x-shop-id': 'e-1' }, type: 'application/json', body: { id: 'A-1' } }
const TALK = `map_${'a1'.repeat(16)}`
const [CUSTOMERS, CONTRACT] = ['01950000-0000-7000-8000-0000000c0570', '01950000-0000-7000-8000-00000000d0c5']
const GUIDES = '01950000-0000-7000-8000-000000000001'
const START_LIST = '01950000-0000-7000-8000-000000000002'

/** One of everything that a key encrypts. */
async function everything(keys: RuntimeKeys): Promise<RunScope> {
  const scope = await w.newRun()
  await write(scope, keys, 'Ada Example')
  await hide(scope, keys)
  await store.asAdministrator(async (tx) => {
    await putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 's-1', email: 'ada@example.test', name: 'Ada', at })
    await addSignIn(tx, { id: 'sign-in-1', personId: 'ada', tokenHash: 'a'.repeat(64), groups: [], refreshToken: session(keys, 'refresh'), at, endsAt: new Date(at.getTime() + 3_600_000) })
    const { ciphertext, keyId } = sealSecret(keys, ['studio', 'runtime-1'], 'the key for Studio')
    await addStudioLink(tx, { runtimeId: 'runtime-1', name: 'Agents', organization: 'Acme', publicKey: 'p'.repeat(43), privateKey: ciphertext, keyId, pairedBy: 'otto', pairedAt: at })
  })
  await store.inArea('finance', async (tx) => {
    await putSecret(tx, { name: 'desk-key', source: 'stored', ...sealSecret(keys, ['secret', 'finance', 'desk-key'], 'the password of the desk'), by: 'otto', at })
    await putSecret(tx, { name: 'file-key', source: 'file', reference: '/run/secrets/x', by: 'otto', at })
    await putConnection(tx, { name: 'desk', kind: 'mcp', settings: {}, secret: 'desk-key', by: 'otto', at })
    await beginConnectionCheck(tx, { connection: 'desk', id: '01950000-0000-7000-8000-0000000c4ec0', app: 'todoist', of: 'x', what: 'changes', lasts: false, by: 'ada', at, ...sealSecret(keys, ['connection_check', 'finance', 'desk'], 'what a check has made') })
    await putPersonAccess(tx, { connection: 'desk', personId: 'ada', sealed: sealSecret(keys, ['access', 'finance', 'desk', 'ada'], 'the tokens of Ada'), at })
    await putAreaAccess(tx, { connection: 'desk', agreedBy: 'ada', sealed: sealSecret(keys, ['area_access', 'finance', 'desk'], 'the tokens of the area'), at })
    await addWebhook(tx, { id: 'hook', kind: 'address', address: 'https://erp.acme.test/agents', events: ['run.done'], workflows: null, withOutput: false, by: 'ada', at })
    await putWebhookSecret(tx, 'hook', { number: 1, source: 'stored', ...sealSecret(keys, ['webhook', 'finance', 'hook', '1'], 'what signs a call') }, { at, oldUntil: at })
    await addOffer(tx, { address: 'refund', kind: 'workflow', package: 'refunds', name: 'refund', isOn: true, by: 'ada', at })
    await addAskedTask(tx, { runId: scope.runId, address: 'refund', key: 'freight', personId: null, contextId: 'c', messageId: 'm', conversationId: null, turnId: null, begunAt: at })
    await putCallBack(tx, { runId: scope.runId, id: 'back', webhookId: 'hook', url: 'https://erp.acme.test/agents', secrets: sealSecret(keys, ['task_call_back', 'finance', scope.runId, 'back'], 'what the receiver knows it by') }, at)
    await addStartList(tx, {
      id: START_LIST, name: 'Returns', start: 'refunds.refund.by-hand', package: 'refunds', workflow: 'refund', madeBy: 'ada', madeAt: at, inTheirName: false, class: null, connections: null, columns: [], first: null,
      lines: [{ line: 2, input: new Uint8Array([1]), fields: [] }], key: sealSecret(keys, ['start_list', 'finance', START_LIST], 'the key of the lines'),
    })
    await addRunFile(tx, { id: '01950000-0000-7000-8000-00000000f11e', owner: { kind: 'person', id: 'ada' }, askedAt: at, asked: {}, key: sealSecret(keys, ['run_file', 'finance', '01950000-0000-7000-8000-00000000f11e'], 'the key of a list') })
    await startGuardMap(tx, { id: TALK, by: 'access_key:shop', talk: null, at, until: new Date(at.getTime() + 3_600_000), ...sealSecret(keys, ['guard_map', 'finance', TALK], 'what the signs of a talk stand for') })
    const { number } = await addPersonRequest(tx, { key: GUIDES, what: 'delete', laws: ['gdpr'], cameOn: '2026-12-25', cameBy: 'email', dueOn: '2027-01-25', places: {}, notedBy: 'ada', at, who: (number) => sealSecret(keys, ['person_request', 'finance', String(number)], 'who asks about their data') })
    await putFinds(tx, number, [{ place: 'memory', id: 'memory-1~1', about: sealSecret(keys, ['person_request', 'finance', String(number), 'memory', 'memory-1~1'], 'what was found of them') }], at)
    await addRunQuestion(tx, { id: 'asked-1', personId: 'ada', day: '2026-12-25', askedAt: at, seesAll: true, ...sealSecret(keys, ['run_question', 'finance', 'asked-1'], 'what somebody has asked') }, { program: 'p', until: at })
    await putAlertSecret(tx, { alert: 'away', way: 'webhook:1', number: 1, sealed: sealSecret(keys, ['alert', 'finance', 'away', 'webhook:1', '1'], 'what signs an alert'), by: 'ada', at, oldUntil: null })
    await putTrigger(tx, { id: 'shop', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
    await putEventSecret(tx, 'shop', { number: 1, madeHere: true, madeAt: at, madeBy: 'ada', ...sealSecret(keys, ['event_secret', 'finance', 'shop', '1'], 'what signs an event') }, { oldUntil: at })
    await addEventMessage(tx, 'shop', { id: 'message-1', at, size: 12, ...sealMessage(keys, 'finance', 'message-1', MESSAGE) })
    await askWorkers(tx, { id: 'call-1', runId: scope.runId, question: 'q', step: 's', connection: 'desk', name: 'computeTax', version: '1', kind: 'read', input: sealSecret(keys, CALL, 'the input'), outputSchema: null, endsWithRun: true, files: null, at }, null)
    await setChannels(tx, ['chat'], at)
    await putChannelSecret(tx, { kind: 'chat', name: 'secret', sealed: sealSecret(keys, ['channel_secret', 'finance', 'chat', 'secret'], 'the secret of the bot'), by: 'otto', at })
    await keepChannelEvent(tx, { id: 'event-1', kind: 'chat', key: 'e', place: 'dm', sealed: sealSecret(keys, ['channel_event', 'finance', 'event-1'], 'the question'), at })
    await addChannelMessage(tx, { id: 'message-1', kind: 'chat', place: 'dm', key: 'a', channelPersonId: null, needsRole: false, sealed: sealSecret(keys, ['channel_message', 'finance', 'message-1'], 'the answer'), at })
    const change = { number: (await holdSettings(tx))!.next, name: 'content', value: { own: [] }, replaces: null, backTo: null, by: 'ada', approvedBy: null, at, reason: 'the change of a setting' }
    await addSetting(tx, { ...change, ...sealSetting(keys, 'finance', change) })
    await addQuestion(tx, { id: 'question-1', runId: scope.runId, requestKey: 'ask', title: 't', request: { inline: {} }, role: 'operator', toPeople: null, standIn: null, about: null, askedAt: at, deadlineAt: at, endsAt: at, remindAt: at, remindStandInAt: null, lastStep: null, standInAskedAt: null })
    await addOutside(tx, { id: 'jonas', about: 'question', aboutId: 'question-1', place: 0, at, endsAt: at, is: { link: sealSecret(keys, ['outside_link', 'finance', 'jonas'], 'the secret in a link'), remindAt: at } })
  })
  const marker = createSealer(keys).seal('where a listing goes on', aboutMarker('finance', GUIDES))
  await store.inArea('finance', async (tx) => {
    await addBase(tx, { id: 'help', title: 'Help', about: '', owner: 'support', editors: [], searchers: [], agents: [], needsApproval: false, forTests: false, keepDays: 365, madeBy: { kind: 'person', id: 'ada' }, settings: null }, at)
    await addSource(tx, { id: GUIDES, base: 'help', kind: 'sharepoint', title: 'Guides', settings: {}, repeats: null, timeZone: 'UTC', nextAt: null, madeBy: { kind: 'person', id: 'ada' } }, at)
  })
  await w.sql`update knowledge_sources set marker = ${marker.bytes}, marker_key = ${marker.keyId} where id = ${GUIDES}::uuid`
  const mark = createSealer(keys).seal('where it was looked at last', aboutMarker('finance', GUIDES))
  await w.sql`
    insert into knowledge_source_news (area_id, source_id, mark, mark_key) values ('finance', ${GUIDES}::uuid, ${mark.bytes}, ${mark.keyId})
    on conflict (area_id, source_id) do update set mark = excluded.mark, mark_key = excluded.mark_key`
  await w.sql`
    insert into search_documents (area_id, id, shelf_id, name, title, digest, about, parts, words)
    select area_id, ${CONTRACT}::uuid, id, 'contract', 'A contract', 'd', '{"version": "1", "notes": []}'::jsonb, 1, 10 from search_shelves where kind = 'base' and owner = 'help'`
  const [seals, listed] = [new RecordSeals(createSealer(keys)), 'e'.repeat(64)]
  const named = seals.seal('finance', CUSTOMERS, { keys: ['4711'], said: 'customer no. 4711' })
  await store.inArea('finance', async (tx) => {
    await addRecordKind(tx, { id: CUSTOMERS, base: 'help', package: 'refunds', thing: 'customer', madeBy: 'ada', at })
    await putDocumentRecords(tx, CUSTOMERS, [CONTRACT], [{ document: CONTRACT, part: 1, state: 'sure', how: 'number', mark: seals.markOf('finance', listed, '4711'), saidMark: seals.saidMarkOf('finance', CUSTOMERS, 'customer no. 4711'), sealed: named.bytes, keyId: named.keyId }])
  })
  await w.sql`update knowledge_record_kinds set space = ${listed} where id = ${CUSTOMERS}::uuid`
  const files = new Files({ store, keys, clock: w.clock, rulesOf: () => USUAL_FILE_RULES, onError: () => {} })
  const text = new TextEncoder().encode('the text of a file')
  const file = await files.begin({ areaId: 'finance', by: ADA, name: 'a.txt', size: text.length })
  if (file.kind === 'begun') await files.receive({ areaId: 'finance', id: file.file.id, by: ADA, from: 0, bytes: (async function* () { yield text })() })
  return scope
}
const ONE_OF_EACH = { case: 1, hidden_value: 1, secret: 6, account: 2, worker_call: 1, channel_text: 2, file: 1, outside_link: 1, session: 1, studio: 1, setting: 1, run_question: 1, run_file: 1, start_list: 1, guard_map: 1, event_message: 1, source_marker: 2, connection_check: 1, person_request: 2, document_record: 1 }

/** What a program with these keys reads of all that. */
async function readAll(scope: RunScope, keys: RuntimeKeys): Promise<unknown[]> {
  const [link, access, ofArea] = [await store.asAdministrator(getStudioLink), await store.inArea('finance', (tx) => getPersonAccess(tx, 'desk', 'ada')), await store.inArea('finance', (tx) => getAreaAccess(tx, 'desk'))]
  const [secret] = (await w.sql`select ciphertext, key_id as "keyId" from secrets where name = 'desk-key'`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [call] = (await w.sql`select input as ciphertext, input_key as "keyId" from worker_calls`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [asked] = (await w.sql`select content as ciphertext, key_id as "keyId" from channel_events`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [answered] = (await w.sql`select content as ciphertext, key_id as "keyId" from channel_messages`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [signs] = (await w.sql`select ciphertext, key_id as "keyId" from webhook_secrets`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [back] = await store.inArea('finance', (tx) => listCallBacks(tx, [scope.runId]))
  const [ofRuns] = (await w.sql`select ciphertext, key_id as "keyId" from run_questions`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [saved] = (await w.sql`select id, ciphertext, key_id as "keyId" from run_files`) as [{ id: string; ciphertext: Uint8Array; keyId: string }]
  const [lines] = (await w.sql`select data_key as ciphertext, key_id as "keyId" from start_lists`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [talk] = (await w.sql`select ciphertext, key_id as "keyId" from guard_maps`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [tells] = (await w.sql`select ciphertext, key_id as "keyId" from alert_secrets`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [invited] = (await w.sql`select link as ciphertext, key_id as "keyId" from outside_people`) as [{ ciphertext: Uint8Array; keyId: string }]
  const [looked] = (await w.sql`select mark as bytes, mark_key as "keyId" from knowledge_source_news`) as [{ bytes: Uint8Array; keyId: string }]
  const [{ id: fileId }] = (await w.sql`select id from files`) as [{ id: string }]
  const file = (await store.inArea('finance', (tx) => getFile(tx, fileId)))!
  const checked = (await store.inArea('finance', (tx) => getConnectionCheck(tx, 'desk')))!
  const [record] = (await w.sql`select sealed as ciphertext, key_id as "keyId", mark from knowledge_document_records`) as [{ ciphertext: Uint8Array; keyId: string; mark: string }]
  const seals = new RecordSeals(createSealer(keys))
  const pieces: Uint8Array[] = []
  for await (const piece of new FileParts({ objects: store.objects, keys }).read('finance', file)) pieces.push(piece)
  const [{ token }] = (await w.sql`select refresh_token as token from sign_ins`) as [{ token: Uint8Array }]
  const iban = await hide(scope, keys)
  const [forEvents] = await store.inArea('finance', (tx) => listEventSecrets(tx, 'shop', at))
  const message = (await store.inArea('finance', (tx) => getEventMessage(tx, 'message-1')))!
  return [
    await textsOf(scope, keys), iban.replace(/ \w+\]$/, ']'), [...(await storedHiddenValues({ store, keys }).valuesOf(scope, [iban])).values()],
    openSecret(keys, ['secret', 'finance', 'desk-key'], secret), openSecret(keys, ['access', 'finance', 'desk', 'ada'], access!.sealed!), openSecret(keys, ['area_access', 'finance', 'desk'], ofArea!.sealed!), openSecret(keys, ['studio', 'runtime-1'], { ciphertext: link!.privateKey, keyId: link!.keyId }), openSecret(keys, CALL, call),
    openSecret(keys, ['channel_secret', 'finance', 'chat', 'secret'], (await store.inArea('finance', (tx) => getChannelSecret(tx, 'chat', 'secret')))!), openSecret(keys, ['channel_event', 'finance', 'event-1'], asked), openSecret(keys, ['channel_message', 'finance', 'message-1'], answered),
    Buffer.concat(pieces).toString(), openSecret(keys, ['outside_link', 'finance', 'jonas'], invited), openSecret(keys, ['webhook', 'finance', 'hook', '1'], signs), openSecret(keys, ['task_call_back', 'finance', scope.runId, 'back'], back!.secrets!), openSecret(keys, ['alert', 'finance', 'away', 'webhook:1', '1'], tells), openSecret(keys, ['run_question', 'finance', 'asked-1'], ofRuns),
    Buffer.from(token).toString(),
    createSealer(keys).open((await store.inArea('finance', (tx) => markerOfSource(tx, GUIDES)))!, aboutMarker('finance', GUIDES)), createSealer(keys).open(looked, aboutMarker('finance', GUIDES)),
    checkSeal(keys, 'finance', (await store.inArea('finance', (tx) => getNewestSetting(tx, 'content')))!), openSecret(keys, ['event_secret', 'finance', 'shop', '1'], forEvents!), openMessage(keys, 'finance', message), openSecret(keys, ['run_file', 'finance', saved.id], saved), openSecret(keys, ['connection_check', 'finance', 'desk'], checked), openSecret(keys, ['guard_map', 'finance', TALK], talk), openSecret(keys, ['start_list', 'finance', START_LIST], lines),
    openSecret(keys, ['person_request', 'finance', '1'], (await store.inArea('finance', (tx) => getPersonRequest(tx, 1)))!.who!), openSecret(keys, ['person_request', 'finance', '1', 'memory', 'memory-1~1'], (await store.inArea('finance', (tx) => listFinds(tx, 1)))[0]!.about),
    // whoever knows the number finds the document with the first key alone, too
    { ...seals.open('finance', CUSTOMERS, record), isFound: seals.markOf('finance', 'e'.repeat(64), '4711') === record.mark },
  ]
}
const readWith = (key: string) => [['Ada Example'], '[iban 1]', ['DE89 3704 0044 0532 0130 00'], 'the password of the desk', 'the tokens of Ada', 'the tokens of the area', 'the key for Studio', 'the input', 'the secret of the bot', 'the question', 'the answer', 'the text of a file', 'the secret in a link', 'what signs a call', 'what the receiver knows it by', 'what signs an alert', 'what somebody has asked', `${key}\0refresh`, 'where a listing goes on', 'where it was looked at last', 'right', 'what signs an event', MESSAGE, 'the key of a list', 'what a check has made', 'what the signs of a talk stand for', 'the key of the lines', 'who asks about their data', 'what was found of them', { keys: ['4711'], said: 'customer no. 4711', isFound: true }]

/** An action whose case was forgotten: its name was made with this key. */
async function forgottenAction(scope: RunScope, key: string): Promise<void> {
  await store.inArea(scope.areaId, (tx) => addAttempt(tx, { id: `attempt-${key}`, runId: scope.runId, caseId: scope.caseId, releaseDigest: 'x', requestKey: 'refund/1', action: 'book-refund', key: `forgotten:${key}:${'b'.repeat(64)}`, keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at }))
}

describe('what needs a key', () => {
  test('all that is encrypted with it, the actions of forgotten cases and the lists that it signed, and whether the settings have it', async () => {
    const scope = await everything(OLD)
    await sign(OLD)
    await forgottenAction(scope, 'test')
    // a second area counts too, and what a newer key made
    await write(await w.newRun('sales'), OLD, 'Bo')
    await write(await w.newRun('sales'), BOTH, 'Cy')

    const all = { ...ONE_OF_EACH, case: 2, forgotten_action: 1, signed_list: 1 }
    expect(await inUse(BOTH)).toEqual([['next', 'first', { case: 1 }], ['test', 'behind', all]])
    expect(await inUse(NEW, ['test'])).toEqual([['next', 'first', { case: 1 }], ['test', 'lost', { ...all, signed_list: undefined as never }], [null, 'missing', { signed_list: 1 }]])
    // once a program had it, the list of keys knows whose signature it is
    expect(await check(BOTH)).toEqual([])
    expect(await inUse(NEW)).toEqual([['next', 'first', { case: 1 }], ['test', 'missing', all]])
    expect(await inUse(keysOf('third', 'next', 'test'))).toEqual([['third', 'next', {}], ['next', 'still_first', { case: 1 }], ['test', 'behind', all]])
  })
})

describe('everything goes over to the first key', () => {
  test('after that the old one opens nothing and is not needed, and nothing is lost', async () => {
    const scope = await everything(OLD)
    expect(await renew(OLD)).toEqual({ renewed: 0, notOpened: [] })
    expect(await renew(BOTH)).toEqual({ renewed: 29, notOpened: [] })

    expect(await inUse(BOTH)).toEqual([['next', 'first', ONE_OF_EACH], ['test', 'behind', {}]])
    expect(await readAll(scope, NEW)).toEqual(readWith('next'))
    expect(await textsOf(scope, OLD).catch((err: Error) => err.message)).toContain('lack the key "next"')
    // a second time there is nothing left
    expect(await renew(BOTH)).toEqual({ renewed: 0, notOpened: [] })
    // who gave a secret, when, and which version it is, stays as it was
    expect(await w.sql`select version, changed_by from secrets where name = 'desk-key'`).toEqual([{ version: 1, changed_by: 'otto' }] as never)
  })

  test('from several old keys at once, and back again', async () => {
    const scope = await everything(OLD)
    const later = await w.newRun()
    await write(later, BOTH, 'Bo Other')
    expect((await renew(keysOf('third', 'next', 'test'))).renewed).toBe(30)
    expect([await textsOf(later, keysOf('third')), await readAll(scope, keysOf('third'))]).toEqual([['Bo Other'], readWith('third')])
    expect((await renew(keysOf('test', 'third'))).renewed).toBe(30)
    expect(await readAll(scope, OLD)).toEqual(readWith('test'))
  })

  test('a secret and the one before it, which goes on for a while, have the keys of their times', async () => {
    await everything(OLD)
    const [at, until] = [w.clock.now(), new Date(w.clock.now().getTime() + 86_400_000)]
    await store.inArea('finance', (tx) => putSecret(tx, { name: 'desk-key', source: 'stored', ...sealSecret(BOTH, ['secret', 'finance', 'desk-key'], 'the next password'), by: 'ada', at, endsAt: until, oldUntil: until }))
    const secretsIn = async () => (await inUse(BOTH)).map(([name, , { secret }]) => [name, secret])
    // the bot of the chat, the caller of the webhook, an alert, an address for events and whoever is called for a task have one too
    expect(await secretsIn()).toEqual([['next', 1], ['test', 6]])
    expect((await renew(BOTH)).notOpened).toEqual([])
    expect(await secretsIn()).toEqual([['next', 7], ['test', undefined]])
    const row = (await store.inArea('finance', (tx) => getSecret(tx, 'desk-key')))!
    const opened = [{ ciphertext: row.ciphertext!, keyId: row.keyId! }, row.old!].map((sealed) => openSecret(NEW, ['secret', 'finance', 'desk-key'], sealed))
    expect([opened, row.version, row.changedBy, row.endsAt, row.oldUntil]).toEqual([['the next password', 'the password of the desk'], 2, 'ada', until, until])
    // one that cannot be opened is named, and the other one goes over
    await w.sql`update secrets set old_ciphertext = '\\x0102', old_key_id = 'test' where name = 'desk-key'`
    expect((await renew(BOTH)).notOpened).toEqual([{ areaId: 'finance', use: 'secret', id: 'the old one of desk-key' }])
    expect(await secretsIn()).toEqual([['next', 6], ['test', 1]])
  })

  test('each part of a call of a function has the key of its time', async () => {
    const scope = await everything(OLD)
    const [output, secrets] = [sealSecret(NEW, ['worker_call', 'finance', 'call-1', 'output'], 'the output'), sealSecret(OLD, ['worker_call', 'finance', 'call-1', 'secrets'], 'the secrets')]
    await w.sql`update worker_calls set output = ${output.ciphertext}, output_key = 'next', secrets = ${secrets.ciphertext}, secrets_key = 'test'`
    expect((await inUse(BOTH)).map(([name, , { worker_call: calls }]) => [name, calls])).toEqual([['next', 1], ['test', 1]])
    await renew(BOTH)
    const [call] = (await w.sql`select output, output_key as "outputKey", secrets, secrets_key as "secretsKey" from worker_calls`) as [{ output: Uint8Array; outputKey: string; secrets: Uint8Array; secretsKey: string }]
    expect(openSecret(NEW, ['worker_call', 'finance', 'call-1', 'output'], { ciphertext: call.output, keyId: call.outputKey })).toBe('the output')
    expect(openSecret(NEW, ['worker_call', 'finance', 'call-1', 'secrets'], { ciphertext: call.secrets, keyId: call.secretsKey })).toBe('the secrets')
    expect(await readAll(scope, NEW)).toEqual(readWith('next'))
  })

  test('in pages, and what does not open is named, stays as it is and holds up nothing', async () => {
    const scope = await everything(OLD)
    const ids = Array.from({ length: 1_203 }, (_, i) => `many-${String(i).padStart(4, '0')}`)
    await w.sql`insert into cases (area_id, id, package, workflow, key, run_id, created_at, key_until) select 'finance', id, 'refunds', 'refund', id, id, now(), now() from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) id`
    // of the case 700, somebody copied the bytes from another one
    const wrapped = (caseId: string) => Buffer.from(wrapCaseKey(OLD, { areaId: 'finance', caseId: caseId === 'many-0700' ? 'many-0001' : caseId }, new Uint8Array(32).fill(1))).toString('hex')
    await w.sql`update cases c set data_key = decode(n.key, 'hex') from jsonb_to_recordset(${JSON.stringify(ids.map((id) => ({ id, key: wrapped(id) })))}::text::jsonb) n (id text, key text) where c.id = n.id`
    await w.sql`update secrets set ciphertext = '\\x0102' where name = 'desk-key'`
    await w.sql`update sign_ins set refresh_token = ${Buffer.from('test\0changed')}`

    const { renewed, notOpened } = await renew(BOTH)
    expect(notOpened).toEqual([{ areaId: 'finance', use: 'case', id: 'many-0700' }, { areaId: 'finance', use: 'secret', id: 'desk-key' }, { areaId: null, use: 'session', id: 'sign-in-1' }])
    expect(renewed).toBe(1_202 + 27)
    expect(await inUse(BOTH)).toMatchObject([['next', 'first', { case: 1_203 }], ['test', 'behind', { case: 1, secret: 1, session: 1 }]])
    expect(await w.sql`select encode(ciphertext, 'hex') as bytes, key_id from secrets where name = 'desk-key'`).toEqual([{ bytes: '0102', key_id: 'test' }] as never)
    expect(await textsOf(scope, NEW)).toEqual(['Ada Example'])
  })

  test('what somebody holds is left for the next time, and nobody waits', async () => {
    const scope = await everything(OLD)
    const { promise: isHeld, resolve: hold } = Promise.withResolvers<void>()
    const { promise: over, resolve: letGo } = Promise.withResolvers<void>()
    // a program that renews the tokens of Ada at the sign-in service
    const holding = store.inArea('finance', async (tx) => {
      await getPersonAccess(tx, 'desk', 'ada', { hold: true })
      hold()
      await over
      await putPersonAccess(tx, { connection: 'desk', personId: 'ada', sealed: sealSecret(OLD, ['access', 'finance', 'desk', 'ada'], 'newer tokens of Ada'), at })
    })
    await isHeld
    expect((await renew(BOTH)).renewed).toBe(28)
    letGo()
    await holding
    expect((await inUse(BOTH))[1]).toEqual(['test', 'behind', { account: 1 }])
    expect((await renew(BOTH)).renewed).toBe(1)
    expect((await readAll(scope, NEW))[4]).toBe('newer tokens of Ada')
  })

  test('while programs with the old and the new settings write, a case is forgotten, and a second one does the same', async () => {
    const scopes = await Promise.all(Array.from({ length: 24 }, () => w.newRun()))
    await Promise.all(scopes.map((scope, i) => write(scope, OLD, `text ${i}`)))
    const [forgotten, ...others] = scopes
    await w.sql`update runs set state = 'done', ended_at = now() where id = ${forgotten!.runId}`
    let more = 0
    const writing = Promise.all(others.map(async (scope, i) => {
      for (let n = 0; n < 6; n++) {
        // a program with the old settings alone can lose the key of a case in the middle: the others go on
        await write(scope, BOTH, `more ${i} ${n}`).then(() => more++)
        if (n === 2) await write(await w.newRun(), OLD, 'of an older program')
      }
    }))
    const [one, other] = await Promise.all([renew(BOTH), renew(BOTH), deletePersonalData({ store, clock: w.clock, keys: BOTH }, 'finance', forgotten!.caseId, { actor: { kind: 'system' }, reason: 'Request 17' })])
    await writing
    const last = await renew(BOTH)

    expect([one, other, last].flatMap(({ notOpened }) => notOpened)).toEqual([])
    // each of them once: the 23 that were there, and those of the older program. The forgotten one may have gone over before it was forgotten
    expect([0, 1]).toContain(one.renewed + other.renewed + last.renewed - 23 - 23)
    expect(more).toBe(23 * 6)
    for (const [i, scope] of others.entries()) expect((await textsOf(scope, NEW)).sort()).toEqual([`text ${i + 1}`, ...Array.from({ length: 6 }, (_, n) => `more ${i} ${n}`)].sort())
    expect(await textsOf(forgotten!, NEW)).not.toContain('text 0')
    expect((await inUse(BOTH))[1]).toEqual(['test', 'behind', {}])
  }, 30_000)

  test('a value that a case hid twice, because an older program did not know the new key, keeps both signs', async () => {
    const scope = await w.newRun()
    const first = await hide(scope, BOTH)
    const second = await hide(scope, OLD)
    expect(second).not.toBe(first)
    expect(await renew(BOTH)).toEqual({ renewed: 1, notOpened: [] })
    expect([...(await storedHiddenValues({ store, keys: NEW }).valuesOf(scope, [first, second])).values()]).toEqual(['DE89 3704 0044 0532 0130 00', 'DE89 3704 0044 0532 0130 00'])
    expect(await hide(scope, NEW)).toBe(first)
  })

  test('the days of a case stay moved by the same number of days, whichever key a program has', async () => {
    const scope = await w.newRun()
    const kept = dayToHide('3 May 2026', { monthFirst: false, year: 2026 }).kept
    const day = { kind: 'date' as const, key: keyOfDay(kept), value: kept }
    const of = (keys: RuntimeKeys) => storedHiddenValues({ store, keys })
    const [sign] = await of(OLD).signsFor(scope, [day])
    const move = await of(OLD).movedBy(scope, { make: true })
    expect(move).not.toBeNull()
    expect(await of(BOTH).movedBy(scope, { make: true })).toEqual(move)
    expect(await renew(BOTH)).toEqual({ renewed: 2, notOpened: [] })
    expect(await of(NEW).movedBy(scope, { make: true })).toEqual(move)
    expect(await of(NEW).signsFor(scope, [day])).toEqual([sign!])
    expect([...(await of(NEW).valuesOf(scope, [sign!])).values()]).toEqual(['3 May 2026'])
    expect(await renew(NEW)).toEqual({ renewed: 0, notOpened: [] })
  })
})

describe('a program looks at its keys when it starts', () => {
  test('without one that something needs it says which one and what needs it, and it notes nothing', async () => {
    await everything(OLD)
    expect([await check(OLD), await known()]).toEqual([[], { test: marksOf(OLD).get('test')! }])
    expect(await check(NEW)).toEqual([{ kind: 'missing', name: 'test', needs: ONE_OF_EACH }])
    expect(Object.keys(await known())).toEqual(['test'])
    expect([await check(BOTH), await take(BOTH)]).toEqual([[], { kind: 'ready', isNew: true }])
    await renew(BOTH)
    // now it can go, and nobody asks for it again
    expect([await check(NEW), Object.keys(await known())]).toEqual([[], ['next']])
  })

  test('one that signed lists, or with which actions were forgotten, is needed too', async () => {
    const scope = await w.newRun()
    await write(scope, OLD, 'Ada Example')
    await sign(OLD)
    await forgottenAction(scope, 'test')
    await check(BOTH)
    await take(BOTH)
    await renew(BOTH)
    expect(await check(NEW)).toEqual([{ kind: 'missing', name: 'test', needs: { forgotten_action: 1, signed_list: 1 } }])
    expect(await check(NEW, ['test'])).toEqual([])
    // it stays in the list, for the day on which somebody takes the word "lost" away
    expect(Object.keys(await known())).toEqual(['next', 'test'])
  })

  test('another key under the same name is refused, also in a database that has no list of keys yet', async () => {
    const other: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(1)]]) }
    await write(await w.newRun('sales'), OLD, 'Ada Example')
    expect(await check(other)).toEqual([{ kind: 'other', name: 'test' }])
    expect(await known()).toEqual({})
    expect(await check(OLD)).toEqual([])
    expect(await check(other)).toEqual([{ kind: 'other', name: 'test' }])
    expect(await check({ current: 'next', keys: new Map([...NEW.keys, ...other.keys]) })).toEqual([{ kind: 'other', name: 'test' }])
    expect(await known()).toEqual({ test: marksOf(OLD).get('test')! })
  })

  test('an empty database takes any key, and several programs may start at once', async () => {
    expect(await Promise.all([check(BOTH), check(BOTH), check(OLD)])).toEqual([[], [], []])
    expect(await known()).toEqual(Object.fromEntries(marksOf(BOTH)))
  })

  test('a database from before there was a list is asked what it needs', async () => {
    await write(await w.newRun(), OLD, 'Ada Example')
    expect(await check(NEW)).toEqual([{ kind: 'missing', name: 'test', needs: { case: 1 } }])
    expect(await check(NEW, ['test'])).toEqual([])
  })
})

describe('a new first key encrypts when every program has it', () => {
  const [before, after] = [['test'], ['next', 'test']]
  /** What a program does at its start: it looks at its keys, tells the others that it is there, and asks for the first one. */
  const begin = async (keys: RuntimeKeys, others: Record<string, string[] | null>) => {
    expect(await check(keys)).toEqual([])
    await programs({ ...others, me: [...keys.keys.keys()] })
    return take(keys)
  }

  test('until then the old one does, and everything can be read by all; nobody has to do anything for that', async () => {
    await begin(OLD, {})
    const scope = await everything(OLD)
    expect(await begin(BOTH, { 'agents-1': before, 'agents-2': before })).toEqual({ kind: 'waits', programs: ['agents-1', 'agents-2'] })
    expect(BOTH.current).toBe('test')
    expect((await inUse(BOTH)).map(([name, place]) => [name, place])).toEqual([['next', 'next'], ['test', 'still_first']])
    // each thing that encrypts asks for the key when it does
    const [checks, digests, signer] = [storedHiddenValues({ store, keys: BOTH }), keyedDigests(BOTH, 'x'), currentSigner(BOTH)]
    const hideOne = async (value: string) => (await checks.signsFor(scope, [{ kind: 'iban', key: sameValueKey({ kind: 'iban', value }), value }]))[0]!
    const later = await w.newRun()
    await write(later, BOTH, 'Bo')
    await hideOne('FR14 2004 1010 0505 0001 3M02 606')
    expect(await textsOf(later, OLD)).toEqual(['Bo'])
    expect([digests('x')[0].key, signer.keyId]).toEqual(['test', marksOf(OLD).get('test')!])
    expect((await inUse(BOTH)).find(([name]) => name === 'next')![2]).toEqual({})

    await programs({ me: after, 'agents-2': before })
    expect(await take(BOTH)).toEqual({ kind: 'waits', programs: ['agents-2'] })
    await programs({ me: after, 'agents-3': after })
    expect([await take(BOTH), BOTH.current]).toEqual([{ kind: 'ready', isNew: true }, 'next'])
    expect(await take(BOTH)).toEqual({ kind: 'ready', isNew: false })
    await hideOne('BE71 0961 2345 6769')
    expect((await inUse(BOTH)).find(([name]) => name === 'next')![2]).toEqual({ hidden_value: 1 })
    expect([digests('x')[0].key, digests('x')[1]!.key, signer.keyId]).toEqual(['next', 'test', marksOf(NEW).get('next')!])
    // a value that both keys know keeps its sign
    expect(await hideOne('BE71 0961 2345 6769')).toBe(await hideOne('BE71 0961 2345 6769'))
    expect(await textsOf(later, BOTH)).toEqual(['Bo'])
  })

  test('a program of an older version says nothing about its keys, so it counts as one without; one that was killed counts for a minute', async () => {
    await write(await w.newRun(), OLD, 'Ada Example')
    expect(await begin(BOTH, { 'agents-0': null })).toEqual({ kind: 'waits', programs: ['agents-0'] })
    await w.sql`update agent_engine.workers set seen_at = now() - interval '61 seconds' where worker_id = 'agents-0'`
    expect(await take(BOTH)).toEqual({ kind: 'ready', isNew: true })
  })

  test('of three programs with the new settings, all go over; one that has the key behind the old one keeps the old one', async () => {
    await begin(OLD, {})
    const [second, behind] = [keysOf('next', 'test'), keysOf('test', 'next')]
    await begin(BOTH, { 'agents-1': before })
    await begin(second, { 'agents-1': before })
    await programs({ me: after, 'agents-2': after, 'agents-3': ['test', 'next'] })
    expect([await take(BOTH), await take(second), await take(behind)]).toEqual([{ kind: 'ready', isNew: true }, { kind: 'ready', isNew: true }, { kind: 'ready', isNew: false }])
    expect([BOTH.current, second.current, behind.current]).toEqual(['next', 'next', 'test'])
  })

  test('a step back while it waits is free; after that, the older settings need the new key too', async () => {
    await begin(OLD, {})
    await begin(BOTH, { 'agents-1': before })
    expect(await begin(OLD, { 'agents-2': after })).toEqual({ kind: 'ready', isNew: false })
    await programs({ 'agents-2': after })
    await take(BOTH)
    // nothing is encrypted with it yet, and the other program may do so at any moment
    expect(await check(OLD)).toEqual([{ kind: 'missing', name: 'next', needs: {} }])
    expect(await take(OLD)).toEqual({ kind: 'lacks', names: ['next'] })
    expect(await check(OLD, ['next'])).toEqual([])
    // the other one is gone, and nothing needs its key
    await programs({})
    expect([await check(OLD), Object.keys(await known())]).toEqual([[], ['test']])
  })

  test('an old key that nothing needs goes from the settings while a program still has it behind', async () => {
    await begin(OLD, {})
    await everything(OLD)
    await begin(BOTH, {})
    await renew(BOTH)
    expect(await begin(NEW, { 'agents-1': after })).toEqual({ kind: 'ready', isNew: false })
    expect(Object.keys(await known())).toEqual(['next', 'test'])
    await programs({})
    await begin(NEW, {})
    expect(Object.keys(await known())).toEqual(['next'])
  })

  test('two programs with different settings that start at the same moment: never does one encrypt with a key that the other lacks', async () => {
    await begin(OLD, {})
    for (let i = 0; i < 20; i++) {
      await w.sql`delete from encryption_keys where name = 'next'`
      await w.sql`delete from agent_engine.workers`
      const [old, both] = [keysOf('test'), keysOf('next', 'test')]
      const start = async (id: string, keys: RuntimeKeys) => {
        if ((await check(keys)).length > 0) return 'refused'
        await w.sql`insert into agent_engine.workers (worker_id, code_version, programs, keys) values (${id}, '0', '{}', string_to_array(${[...keys.keys.keys()].join(',')}, ','))`
        await Bun.sleep(Math.random() * 3)
        return (await take(keys)).kind
      }
      const [a, b] = await Promise.all([start('a', old), start('b', both)])
      expect(both.current === 'next' ? ['refused', 'lacks'].includes(a) : a === 'ready' && b === 'waits').toBe(true)
    }
  })

  test('a command beside the programs encrypts with the key that they use', async () => {
    await begin(OLD, {})
    await begin(BOTH, { 'agents-1': before })
    const command = keysOf('next', 'test')
    await useKeyOfPrograms(store, command)
    expect(command.current).toBe('test')
    await programs({ me: after })
    await take(BOTH)
    await useKeyOfPrograms(store, command)
    expect(command.current).toBe('next')
  })
})

describe('a key that nobody has any more', () => {
  const LOST = () => without(NEW, ['test'])
  const linesOf = async (keys: RuntimeKeys, about: Partial<RunScope> = {}) => {
    const lines: Array<{ [name: string]: unknown }> = []
    await exportRecords({ store, keys }, { areaId: 'finance', ...about }, (line) => void lines.push(JSON.parse(line)))
    return lines
  }

  test('takes the personal data of its cases with it, and nothing else: they are read and go on, and with the key everything is there again', async () => {
    const scope = await everything(OLD)
    const [lost, other] = [LOST(), await w.newRun()]
    // written after the loss, in the same case and in a new one
    await recordWith(lost).append(finished(scope, 'later', 'written later'))
    await write(other, lost, 'Bo')
    expect((await recordWith(lost).read({ ...scope, after: 0, limit: 10 })).map(({ event, personalDataDeleted }) => [(event as { step?: string }).step, (event as { output?: unknown }).output, personalDataDeleted])).toEqual([['Ada Example', null, true], ['later', null, true]])
    expect(await textsOf(other, lost)).toEqual(['Bo'])
    expect((await linesOf(lost, { runId: scope.runId })).filter(({ kind }) => kind === 'run-event').map(({ personalData }) => personalData)).toEqual(['key lost', 'key lost'])
    expect((await linesOf(lost, { runId: other.runId })).at(-1)!.personalData).toBeUndefined()

    // somebody finds it after all
    expect(await textsOf(scope, BOTH)).toEqual(['Ada Example', null])
    expect(await textsOf(scope, OLD)).toEqual(['Ada Example', null])
  })

  test('is no reason for silence: a copy of the case and the search for a person say what they could not read', async () => {
    const scope = await everything(OLD)
    const lines: Array<{ [name: string]: unknown }> = []
    await exportCase({ store, keys: LOST() }, scope, (line) => void lines.push(JSON.parse(line)))
    expect(lines.filter(({ kind }) => kind === 'hidden-value')).toEqual([expect.objectContaining({ value: null, why: 'nobody has the key any more that opens it' })])
    const notRead: unknown[] = []
    await findCases({ store, keys: LOST() }, 'finance', [personText('Ada Example')], { found: () => {}, notRead: ({ what, message }) => void notRead.push([what, message]) })
    expect(notRead).toContainEqual(['the key of the case', 'Nobody has the key "test" any more, which opens the personal data of this case'])
  })

  test('is another thing than one that this program lacks: that one is an error, and who has time waits', async () => {
    const scope = await everything(OLD)
    const failure = async (work: () => unknown) => (async () => work())().then(() => null, (err: unknown) => err)
    const place: SealedPlace = ['secret', 'finance', 'desk-key']
    const [sealed, bytes] = [sealSecret(OLD, place, 'x'), createSealer(OLD).seal('x', ['y'])]
    const all = (keys: RuntimeKeys) => Promise.all([
      failure(() => store.inArea('finance', (tx) => readCaseKey(keys, tx, scope, unwrapCaseKey))), failure(() => openSecret(keys, place, sealed)), failure(() => createSealer(keys).open(bytes, ['y'])),
    ])
    expect((await all(NEW)).map((err) => [keyNotHere(err), isKeyAway(err)])).toEqual(Array(3).fill([{ keyId: 'test', isLost: false }, true]))
    expect((await all(LOST())).map((err) => [keyNotHere(err), isKeyAway(err)])).toEqual(Array(3).fill([{ keyId: 'test', isLost: true }, false]))
    for (const err of [new Error('x'), new SecretUnreadable('away', 'x'), null]) expect([keyNotHere(err), isKeyAway(err)]).toEqual([null, false])
    expect(await textsOf(scope, NEW).catch((err: Error) => err.message)).toBe('The settings lack the key "test", which opens the personal data of this case')
  })
})
