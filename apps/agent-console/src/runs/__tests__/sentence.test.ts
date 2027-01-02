/** Every event has its sentence in every language, and the sentence never holds a value of the case. */
import { messagesWords, saidNoRefuses } from '@nexgile/agent-spec/content-rules'
import { describe, expect, test } from 'bun:test'
import { howToAnswer } from '@nexgile/agent-spec/a2a'
import type { Actor, BoxLimit, JsonObject, CodeRefusal, ComputerDoes, ComputerEnd, ContentGapKind, ContentHarm, ContentKind, ContentMarkKind, ContentPlace, HarmLevel, LeftOut, NotAsked, PassedOver, PassedOverReason, Refusal, RunEvent, RunEventType, WorkbenchDoes, WorkbenchEnd } from '@nexgile/agent-runtime/contracts'
import { LANGUAGES, LOCALES, makeTexts } from '../../i18n/all.ts'
import { indexRun } from '../run-index.ts'
import { sentenceOf } from '../sentence.ts'
import { NO_NAMES, type RunEventView, type RunNames } from '../types.ts'
import { eachOnce } from '../used.ts'
import { placeOf, Words } from '../words.ts'
import { begin, end, NAMES, views, wordsFor } from './made-up.ts'

/** The Console takes only types of the Runtime. So these lists are typed: one more kind in the Runtime, and they do not compile. */
type EventName = { [T in RunEventType]: `${T} v${Extract<RunEvent, { type: T }>['v']}` }[RunEventType]
const all = <K extends string>(names: Record<K, true>): K[] => Object.keys(names) as K[]
const EVENT_NAMES = all<EventName>({
  'case.came_again v1': true, 'case.came_again v2': true, 'case.came_again v3': true, 'case.looked_at v1': true, 'lists.sent v1': true, 'lists.read v1': true, 'run.started v1': true, 'run.started v2': true, 'run.started v3': true, 'file.given v1': true, 'file.unlocked v1': true, 'case.classed v1': true, 'case.class_asked v1': true, 'case.class_decided v1': true, 'text.translated v1': true, 'file.given v2': true, 'file.came v1': true, 'file.sent v1': true, 'file.not_written v1': true, 'protect.used v1': true, 'file.fetched v1': true, 'file.placed v1': true, 'file.taken_away v1': true, 'file.deleted v1': true, 'results.left v1': true, 'file.made v1': true, 'file.written v1': true, 'file.written v2': true, 'sheet.made v1': true, 'code.kept v1': true, 'knowledge.kept v1': true, 'database.asked v1': true, 'database.asked v2': true, 'database.put_together v1': true, 'database.put_together v2': true, 'database.put_together v3': true, 'answer.scored v1': true, 'plan.made v1': true, 'computer.opened v1': true, 'computer.opened v2': true, 'computer.acted v1': true, 'computer.taken v1': true, 'computer.given_back v1': true, 'computer.ended v1': true, 'job.asked v1': true, 'job.stopped v1': true, 'plan.told v1': true, 'plan.ended v1': true, 'other_agent.told v1': true, 'other_agent.answered v1': true, 'file.read v1': true, 'file.read v2': true, 'file.rows v1': true, 'file.corrected v1': true, 'file.page_read v1': true, 'file.piece_corrected v1': true, 'file.reading_asked v1': true, 'file.shown v1': true, 'step.started v1': true, 'run.repeated v1': true, 'run.settled v1': true, 'run.tried_again v1': true, 'steps.taken v1': true, 'answers.pinned v1': true, 'step.finished v1': true, 'step.finished v2': true, 'kept.found v1': true, 'step.retried v1': true, 'helper.asked v1': true, 'rule.decided v1': true, 'rule.decided v2': true, 'rule.decided v3': true, 'memory.used v1': true, 'memory.used v2': true, 'memory.proposed v1': true, 'conversation.heard v1': true, 'case.given_out v1': true, 'case.given_out v2': true, 'case.kept_back v1': true, 'code.asked v1': true, 'code.ended v1': true, 'code.ended v2': true, 'sources.compared v1': true, 'sentences.checked v1': true, 'sentences.checked v2': true, 'sentences.checked v3': true, 'sentences.checked v4': true, 'fit.checked v1': true, 'model.called v1': true, 'model.called v2': true, 'model.called v3': true, 'model.called v4': true, 'model.called v5': true, 'model.thought v1': true, 'model.level v1': true, 'action.asked v1': true, 'action.done v1': true, 'action.done v2': true, 'action.done v3': true, 'action.done v4': true, 'action.done v5': true, 'action.done v6': true, 'action.done v7': true, 'action.refused v1': true, 'action.refused v2': true,
  'workbench.opened v1': true, 'workbench.did v1': true, 'workbench.loaded v1': true, 'workbench.taken v1': true, 'workbench.given_back v1': true, 'workbench.ended v1': true, 'workbench.folder_deleted v1': true,
  'action.done v8': true, 'action.failed v1': true, 'action.failed v2': true, 'action.unknown v1': true, 'action.unknown v2': true, 'action.looked_for v1': true, 'action.came_back v1': true, 'action.put_off v1': true, 'action.let_out v1': true, 'approval.taken_back v1': true, 'approval.asked v1': true, 'approval.asked v2': true, 'approval.asked v3': true, 'approval.asked v4': true, 'approval.said v1': true, 'approval.said v2': true, 'approval.said v3': true, 'approval.decided v1': true, 'approval.decided v2': true, 'question.asked v1': true, 'question.answered v1': true, 'question.answered v2': true, 'outside.asked v1': true, 'outside.asked v3': true, 'outside.asked v2': true, 'outside.sent v1': true, 'outside.sent v2': true, 'outside.opened v1': true, 'outside.answered v1': true, 'outside.answered v2': true, 'outside.ended v1': true, 'content.checked v1': true, 'content.checked v2': true, 'content.checked v3': true, 'run.stopped v1': true, 'run.stopped v2': true, 'run.continued v1': true, 'run.finished v1': true, 'run.finished v2': true,
})
const PASSED_OVER = all<PassedOverReason>({ away: true, slow: true, limit: true, stopped: true, not_allowed: true, not_set_up: true, model_gone: true, bad_request: true, too_long: true, not_tested: true, not_for_agent: true, price_unknown: true })
const REFUSALS = all<Refusal>({ would_be_cut: true, arrives_otherwise: true, many_messages: true, odd_phone: true, asked_otherwise: true, letter_waits: true, phone_not_allowed: true, days_moved: true, another_day: true, came_earlier: true, odd_time: true, nobody_reads: true, of_somebody_else: true, confirms_promise: true, nobody_allowed: true, not_attached: true, speaks_for: true, only_claimed: true, stands_otherwise: true, for_colleagues: true, wrong_amount: true, not_at_this_hour: true, needs_proof: true, stopped: true, cannot_undo: true, not_valid: true, no_person: true, person_unknown: true, not_named: true, no_access: true, not_for_class: true, said_no: true, not_approved: true, outdated: true, bad_input: true, content: true, not_allowed: true, not_the_writer: true, key_reused: true, approval_refused: true, not_answered: true, not_true: true, not_finished: true, mixed_papers: true, not_complete: true, one_of_several: true, only_promised: true, data_changed: true, changed_since: true, over_limit: true, unavailable: true, address_not_read: true, other_language: true, strangers: true })
const LEFT_OUT = all<LeftOut>({ not_approved: true, other_version: true, other_case: true, not_now: true, draft: true, not_read: true, no_room: true })
const CONTENT_KINDS = all<ContentKind>({
  card: true, iban: true, us_ssn: true, email: true, phone: true, secret: true, name: true, address: true, birth_date: true, user_name: true, tax_id: true, national_id: true, health_id: true, passport: true,
  driving_licence: true, number_plate: true, bank_code: true, ip_address: true, mac_address: true, location: true, own: true, link: true, date: true, time: true, age: true, device_number: true,
  town: true, country: true, region: true, organisation: true, job: true, opened: true, readable: true,
})
const CONTENT_MARKS = all<ContentMarkKind>({ speaks_to_model: true, invisible_characters: true, unseen_text: true, coded_part: true, foreign_sign: true, topic: true })
const CONTENT_GAPS = all<ContentGapKind>({ picture: true, file: true, outside_check_failed: true, own_check_failed: true, too_deep: true, harm_not_checked: true })
const NOT_ASKED = all<NotAsked>({ address: true, twice: true, domain: true, account: true, no_mail: true, content: true, said_no: true })
const OUTSIDE_MAILS = all<Extract<RunEvent, { type: 'outside.sent' }>['kind']>({ asked: true, remind: true, again: true, taken_back: true, settled: true })
const OUTSIDE_ENDS = all<Extract<RunEvent, { type: 'outside.ended' }>['result']>({ not_needed: true, taken_back: true, over: true, closed: true, not_delivered: true, not_allowed: true })
const HARMS = all<ContentHarm>({ hate: true, threats: true, sexual: true, self_harm: true })
const LEVELS = all<HarmLevel>({ low: true, medium: true, high: true })
const harms = (rule: string, level: string = 'high') => HARMS.map((harm) => ({ harm, level, rule, count: 1, paths: ['/a'] }))
const BESIDE_PAGES = ['open_changes', 'comments', 'hidden_sheets', 'hidden_cells', 'hidden_slides', 'hidden_text', 'speaker_notes'] as const
const CONTENT_PLACES = all<ContentPlace>({ input: true, from_outside: true, to_model: true, to_system: true })

const deadline = '2026-12-06T09:00:00.000Z'
const problem = { code: 'over_limit', message: 'The limit of the day is used up.', details: { left: '120.00', currency: 'EUR' } }
const asked = (requestKey: string, more: object = {}): RunEvent => ({
  type: 'action.asked', v: 1, requestKey, step: 'book', tool: { kind: 'action', id: 'book-refund' }, agentId: null, forPerson: null, input: { customer: 'Ada Example', amount: '300.00' }, undoes: null, ...more,
}) as RunEvent
const read = { tool: { kind: 'read', id: 'get-invoice' } }
const person: Actor = { kind: 'person', id: 'person-2' }
const said = (answer: 'yes' | 'no', moreNeeded: number, reason: string | null = 'Ada Example has called.'): RunEvent => ({
  type: 'approval.said', v: 1, approvalId: 'approval-1', requestKey: 'pay', person: 'person-2', answer, role: 'finance-lead', moreNeeded, reason, saw: 'Pay back 300 EUR to Ada Example',
})
const decided = (result: 'given' | 'refused' | 'over' | 'withdrawn', people: string[]): RunEvent => ({
  type: 'approval.decided', v: 1, approvalId: 'approval-1', requestKey: 'pay', result, people, reason: 'Ada Example was paid', askedBy: 'refund-allowed',
  decisions: people.map((one, index) => ({ person: one, answer: result === 'refused' ? 'no' : 'yes', reason: 'Ada Example was paid', wanted: result === 'refused' && index === 0 ? { amount: '0.00' } : null, at: deadline })),
  saw: 'Pay back 300 EUR to Ada Example',
})
const checked = (more: object): RunEvent => ({ type: 'content.checked', v: 2, step: 'read-letter', requestKey: null, place: 'from_outside', verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false, ...more }) as RunEvent
const found = (rule: string, kinds: readonly string[] = CONTENT_KINDS) => kinds.map((kind, index) => ({ kind, ...(kind === 'own' && { by: 'Customer number' }), rule, count: index + 1, paths: ['/a'] }))
const rule = (more: object): RunEvent => ({ type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input: { customer: 'Ada Example', amount: '300.00' }, output: { allowed: true }, ...more }) as RunEvent
/** Of a table in which several rows fit. */
const together = (more: object): RunEvent => rule({ v: 2, rule: 'delay-points', row: null, rows: ['late', 'very-late'], gives: [{ points: 10 }, { points: 30 }], output: { points: 40 }, ...more })
/** Of a table with variants. */
const byVariant = (more: object): RunEvent => rule({ v: 3, rule: 'refund-by-country', variant: 'austria', row: 'medium', rows: null, gives: null, input: { amount: '450.00', customer: { region: 'AT' } }, output: { decision: 'ask' }, ...more })
const repeated = (more: object): RunEvent => ({ type: 'run.repeated', v: 1, run: 'run-1', as: 'run-2', from: ['read-letter'], person: 'person-2', reason: 'Ada Example has called.', changed: [], input: null, ...more })
/** The first event of the run that repeats the other one. */
const REPEATS = repeated({})
const tried = (from: string[]): RunEvent => ({ type: 'run.tried_again', v: 1, run: 'run-1', as: 'run-2', from, number: 2 })
/** At the beginning of the record of a run that is such a try itself. */
const TRIES = [tried([]), tried(['read-letter'])]
const memory = (more: object): RunEvent => ({ type: 'memory.used', v: 1, step: 'read-letter', does: 'remember', memory: 'memory-1', entries: ['3.1'], refused: null, input: { text: 'Ada Example wants letters on paper.' }, output: {}, ...more }) as RunEvent
const proposed = (more: object): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, { type: 'memory.proposed', v: 1, step: 'read-letter', memory: null, without: null, facts: [], output: {}, ...more } as RunEvent]
const heard = (more: object): RunEvent => ({ type: 'conversation.heard', v: 1, step: 'answer', turn: 13, from: 5, summary: { number: 2, digest: 'a'.repeat(64), upTo: 4, isCorrected: false, isNew: true }, leftOut: null, noSummary: null, ...more }) as RunEvent
const LETTER = 'You get EUR 129.00 back, Ada Example. It comes in 2 days.'
const sentenced = (more: object): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, {
  type: 'sentences.checked', v: 1, step: 'read-letter', answer: 1, claims: 2, held: 1, percent: 50, least: '0.8', below: 'person', became: 'asks', person: null, without: null,
  output: {
    texts: [{ field: 'letter', text: LETTER }],
    sentences: [{ field: 'letter', start: 0, end: 37, is: 'held', missing: [], by: [0, 1] }, { field: 'letter', start: 38, end: LETTER.length, is: 'none', missing: ['2 days'], by: [], says: 'nobody says when, Ada Example' }],
    passages: [{ source: 0, place: 'Page 3', quote: 'A lost parcel is paid back.', mark: 'a' }, { source: 1, place: '', quote: '129.00', mark: 'b' }],
    sources: [{ kind: 'read', title: 'Refund rules', tool: 'read:find-rules', receipt: 'O-1' }, { kind: 'input', title: 'What the step was given', tool: null, receipt: null }],
  }, ...more,
} as unknown as RunEvent]
const SAID = 'We have refunded Ada Example EUR 129.00. A colleague will call Ada Example. We pay within 14 days.'
/** What the answer says of its own work, held against what was really done. */
const ofWork = (more: object, states = ['refused', 'done']): [Actor, RunEvent] => sentenced({
  v: 2, claims: 2, held: 1, deeds: { said: 2, held: 1 },
  output: {
    texts: [{ field: 'letter', text: SAID }],
    sentences: [
      { field: 'letter', start: 0, end: 39, is: 'none', missing: ['EUR 129.00'], by: [0], says: 'EUR 12.90 for Ada Example', deed: 'did' }, { field: 'letter', start: 40, end: 76, is: 'held', missing: [], by: [1], deed: 'will' },
      { field: 'letter', start: 77, end: SAID.length, is: 'nothing', missing: [], by: [] },
    ],
    passages: states.map((_, source) => ({ source, place: '', quote: 'for Ada Example', mark: `${source}` })),
    sources: states.map((state, at) => ({ kind: 'action', title: ['Refund', 'Ask somebody to call'][at], tool: 'action:refund', receipt: `O-${at}`, state })),
  }, ...more,
})
/** The same in a mail, before it goes out. */
const inMail = (more: object, states = ['refused', 'with_it']): [Actor, RunEvent] => ofWork({ v: 3, action: { id: 'refund', requestKey: 'read-letter/tool-2' }, ...more }, states)
/** The answer held against what was asked, and with `action` the text of a mail. */
const ofAsks = (more: object): [Actor, RunEvent] => sentenced({
  v: 4, claims: 0, held: 0, percent: 100, asks: { asked: 3, answered: 2 },
  output: {
    texts: [{ field: 'letter', text: SAID }], sentences: [{ field: 'letter', start: 0, end: 39, is: 'nothing', missing: [], by: [] }], passages: [], sources: [],
    asked: [
      { quote: 'Where is the money of Ada Example?', says: 'where the money is', is: 'answered', by: [0] }, { quote: 'Call Ada Example, and send the invoice.', says: 'call Ada Example', is: 'put_off', by: [0] },
      { quote: 'Call Ada Example, and send the invoice.', says: 'send the invoice to Ada Example', is: 'left_out', by: [] },
    ],
  }, ...more,
})
const MAIL = { action: { id: 'refund', requestKey: 'read-letter/tool-2' } }
const fitted = (topics: object | null, sense: object | null = null, became = 'goes_on'): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, {
  type: 'fit.checked', v: 1, step: 'read-letter', became, sense: sense && { sure: '0.97', why: 'random', then: 'ask_again', ...sense }, topics: topics && { is: 'all', sure: '0.94', names: ['Network'], by: 'model', then: null, without: null, ...topics },
} as RunEvent]
const compared = (result: string, person: string | null = null): RunEvent => ({
  type: 'sources.compared', v: 1, step: 'decide', result, person,
  sources: [
    { key: 'a', version: '3.0', title: 'Returns of Ada Example', address: 'https://acme.test/a', changedAt: '2027-01-02T23:30:00Z', owner: 'finance-lead', until: '2027-12-31', holdsFor: { country: ['DE'] } },
    { key: 'rule:days', version: '7f', title: 'Days for Ada Example', address: null, changedAt: null, owner: 'sales-lead', until: null, holdsFor: {} },
  ],
  fields: [
    { field: 'days', value: result === 'decided' ? 14 : null, said: [{ source: 'a', value: 14, quote: 'Ada Example has 14 days', stands: result === 'decided' ? 'holds' : 'open' }, { source: 'rule:days', value: 30, quote: 'Ada Example: 30', stands: result !== 'decided' ? 'open' : person === null ? 'wider' : 'other_is_right' }] },
    { field: 'free', value: null, said: [] },
  ],
  notUsed: LEFT_OUT.map((why) => ({ title: 'An old letter to Ada Example', address: 'https://acme.test/old', version: '1.0', changedAt: null, why })),
}) as RunEvent
const DOES = all<ComputerDoes>({ look: true, open: true, press: true, enter: true, fill: true, choose: true, attach: true, back: true, tab: true, sign_in: true, code: true, point: true, type: true, key: true, scroll: true })
const ACT_ENDS = all<ComputerEnd>({ done: true, asks: true, stopped: true, code: true, refused: true, gone: true })
const shot = { digest: 'c'.repeat(64), bytes: 40_000, width: 1280, height: 800, covered: 0, mark: null }
const protectedBy = (more: object): RunEvent => ({ type: 'protect.used', v: 1, step: 'read-letter', way: 'openpgp', keys: ['partner.5f0c93ab12de7781'], count: 1, file: null, valid: null, why: null, ...more }) as RunEvent
const acted = (more: object): RunEvent => ({
  type: 'computer.acted', v: 1, step: 'read-letter', number: 1, act: 'press', on: 'Order for Ada Example', with: null, why: 'Ada Example wants it.', end: 'done', says: null, asks: null, approvalId: null,
  page: { address: 'https://portal.example.test/ada', title: 'Ada Example', text: 'Ada Example' }, before: null, picture: shot, refused: [], file: null, ms: 800, ...more,
}) as RunEvent
const BENCH_DOES = all<WorkbenchDoes>({ run: true, start: true, look_at: true, stop: true, read: true, write: true, change: true, list: true, find: true, bring_in: true, hand_out: true, fetch_repository: true, prepare_push: true, read_checks: true, ask_for_package: true })
const BENCH_ENDS = all<WorkbenchEnd>({ done: true, failed: true, runs: true, stopped: true, refused: true, gone: true, asks: true })
const worked = (more: object): RunEvent => ({
  type: 'workbench.did', v: 1, step: 'read-letter', number: 1, act: 'run', on: 'grep "Ada Example" letters.csv', with: null, folder: '/work/letters', end: 'done', code: 0, says: null, output: 'Ada Example;Exampletown', outputBytes: 23,
  receipt: 'obs-1', reached: [], refused: [], loaded: 0, files: [], approvalId: null, entries: 4, bytes: 900, ms: 210, ...more,
}) as RunEvent
const planned = (more: object): RunEvent => ({
  type: 'plan.made', v: 1, step: 'offer', version: 1, why: 'Ada Example wants it quickly.', enough: false, missing: [],
  jobs: [{ id: 'prices', title: 'Prices for Ada Example', what: 'Read them.', parts: ['P-1', 'P-2'], needs: [], tools: [] }], ...more,
})
const PLAN_ENDS = all<Extract<RunEvent, { type: 'plan.ended' }>['stopped']>({ enough: true, rounds: true, budget: true, time: true, planner: true })
const letterReader: Actor = { kind: 'agent', id: 'letter-reader' }
const program = (more: object): RunEvent => ({ type: 'code.asked', v: 1, step: 'add-up', requestKey: 'add-up', language: 'python', writtenBy: 'people', program: 'print("Ada Example")', files: [], sites: [], ...more }) as RunEvent
const LIMITS = all<BoxLimit>({ time: true, memory: true, processes: true, disk: true, output: true, files: true })
const CODE_REFUSALS = all<CodeRefusal>({ not_here: true, not_allowed: true, content: true, overdue: true, no_box: true, too_weak: true, busy: true, too_large: true, bad_call: true })
const ended = (result: string, more: object = {}): RunEvent => ({ type: 'code.ended', v: 1, step: 'add-up', requestKey: 'add-up', result, limit: null, refusal: null, way: 'gvisor', limits: null, times: { waitedMs: 0, startMs: 240, tookMs: 1260 }, exit: 0, output: 'Ada Example', errors: '', files: [], ...more }) as RunEvent
const called = (more: object): RunEvent => ({ type: 'model.called', v: 1, step: 'read-letter', role: 'reasoning', model: { connection: 'models', model: 'model-a', version: null }, usage: null, costUsd: '0.004', failure: null, ...more }) as RunEvent
const passedOver = (before: PassedOver[], more: object = {}): RunEvent => called({ v: 2, passedOver: before, ...more })
/** The first model of the list answers again. */
const LEVEL_WHYS = Object.keys(LOCALES.en).flatMap((key) => (key.startsWith('runs.story.levelWhy.') ? [key.slice('runs.story.levelWhy.'.length)] : []))
const level = (more: object): RunEvent => ({ type: 'model.level', v: 1, step: 'read-letter', role: 'reasoning', level: 'normal', by: 'model', why: 'unsure', sure: '0.92', lostUsd: null, ...more }) as RunEvent
/** With how long it took: the program measures it since a call can say when its first word was there. */
const measured = { beganAt: deadline, ms: 2_300, sentMs: 4, firstPieceMs: 610, firstWordMs: 900, writingMs: 1_400, words: 63, thinking: 412, thinkingUsd: '0.0041', cached: null, stopped: 'end_turn', tries: [{ connection: 'models', model: 'model-a', failure: null }] }
const thought = (text: string | null, isCut = false): RunEvent => ({ type: 'model.thought', v: 1, step: 'read-letter', role: 'reasoning', text, isCut })
const sentLists = (more: object): [Actor, RunEvent] => [letterReader, {
  type: 'lists.sent', v: 1, step: 'read-letter', lists: [{ place: 'tools', source: 'read list-invoices', setting: 'itself', rows: 214, form: 'table', tokens: 6_410, asJson: 14_980 }], of: 1, tokens: 6_410, asJson: 14_980, savedUsd: '0.021', order: ['id'], ...more,
} as RunEvent]
const readLists = (isRead: boolean): [Actor, RunEvent] => [letterReader, { type: 'lists.read', v: 1, step: 'read-letter', setting: 'table', lists: isRead ? [{ field: 'decisions', rows: 12 }] : [], isRead }]
const back = called({ model: { connection: 'models', model: 'model-b', version: null } })

/** The requests that the events below speak of. */
const requests = new Map(
  [asked('pay'), asked('read', read), ...['undo', 'undo-lost'].map((key) => asked(key, { tool: { kind: 'action', id: 'cancel-refund' }, undoes: 'R-1' }))].map((event) => [(event as { requestKey: string }).requestKey, event as Extract<RunEvent, { type: 'action.asked' }>]),
)
const wasUnknown = (requestKey: string) => requestKey === 'undo-lost'
const isOtherModel = (event: RunEvent) => event === back
const other = { action: (requestKey: string) => requests.get(requestKey), wasUnknown, isOtherModel, repeats: REPEATS }
const isFirst = ({ event }: RunEventView): boolean => event === REPEATS || (TRIES as unknown[]).includes(event)
const around = (view: RunEventView) => ({ ...other, repeats: isFirst(view) ? (view.event as RunEvent) : null })

/** Each way in which each event can come. */
const WAYS: ReadonlyArray<RunEvent | [Actor, RunEvent]> = [
  ...(['person', 'api', 'schedule', 'event', 'workflow'] as const).map((kind): RunEvent => ({ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind, id: kind === 'person' ? 'person-1' : kind === 'api' ? 'key-1' : `${kind}-1` }, input: { customer: 'Ada Example' } })),
  { type: 'run.started', v: 1, workflow: 'call:address', startedBy: { kind: 'schedule', id: 'call._k3f9a2xy' }, input: null },
  ...['ClamAV', null].map((lookedBy): RunEvent => ({ type: 'file.came', v: 1, requestKey: 'ask-freight', connection: 'freight', file: 'file-2', field: 'ask-freight.files.1', name: 'Papers of Ada Example.pdf', mediaType: 'application/pdf', size: 1234, digest: 'digest-2', lookedBy })),
  { type: 'file.sent', v: 1, requestKey: 'send-freight', connection: 'contracts', file: 'file-2', name: 'Papers of Ada Example.pdf', mediaType: 'application/pdf', size: 1234, digest: 'd', until: '2027-01-15T09:15:00.000Z' },
  { type: 'file.fetched', v: 1, requestKey: 'send-freight', connection: 'contracts', file: 'file-2' },
  { type: 'file.placed', v: 1, requestKey: 'send-freight', connection: 'contracts', kind: 'sharepoint', file: 'file-2', there: '01ADA', folder: 'Claims/Ada Example', table: null, record: null, name: 'Papers of Ada Example (2).pdf', address: 'https://example.sharepoint.com/papers', isNew: true },
  { type: 'file.placed', v: 1, requestKey: 'send-freight', connection: 'tickets', kind: 'servicenow', file: 'file-2', there: '0a1b', folder: null, table: 'incident', record: 'INC0012', name: 'Papers of Ada Example.pdf', address: null, isNew: false },
  { type: 'file.taken_away', v: 1, requestKey: 'send-freight', connection: 'contracts', kind: 'sharepoint', there: '01ADA' },
  ...([['own', 'bank-password', null, false], ['typed', null, null, true], ['read', null, 'read-letter', false]] as const).map(([how, named, step, isPartly]): RunEvent => ({ type: 'file.unlocked', v: 1, file: 'file-1', name: 'Papers of Ada Example.zip', how, named, step, isPartly })),
  { type: 'file.deleted', v: 1, file: 'file-1', name: 'Letter of Ada Example.docx', size: 34_000, because: 'person', reason: 'Ada Example asked for it.', days: null, madeFrom: null },
  { type: 'file.deleted', v: 1, file: 'file-2', name: 'Letter of Ada Example.docx', size: 34_000, because: 'time', reason: null, days: 90, madeFrom: null },
  { type: 'file.deleted', v: 1, file: 'file-2', name: 'Letter of Ada Example.docx', size: 34_000, because: 'time', reason: null, days: 1, madeFrom: null },
  { type: 'file.deleted', v: 1, file: 'file-3', name: 'Letter of Ada Example.pdf', size: 51_000, because: 'person', reason: 'Ada Example asked for it.', days: null, madeFrom: 'file-1' },
  { type: 'file.sent', v: 1, requestKey: 'send-freight', connection: 'freight', file: 'file-2', name: 'Papers of Ada Example.pdf', mediaType: 'application/pdf', size: 1234, digest: 'digest-2' },
  ...[500_000_000, null].map((bytes): RunEvent => ({
    type: 'database.asked', v: 1, requestKey: 'ask-sales', connection: 'warehouse', system: 'postgresql', sql: 'select count(*) from "orders" as t0 where t0."customer" = $1', values: bytes === null ? [] : ['Ada Example'],
    tables: ['order'], links: [], numbers: [], person: 'person-1', today: '2027-01-01', limits: { rows: 1000, bytes },
  })),
  { type: 'database.asked', v: 1, requestKey: 'ask-targets', connection: 'our-files', system: 'tables', sql: 'SELECT count(*) FROM "target" AS t0', values: [], tables: ['target'], links: [], numbers: [], person: 'person-1', today: '2027-01-01', limits: { rows: 1000, bytes: null } },
  { type: 'database.asked', v: 2, requestKey: 'ask-claims', connection: 'support', system: 'mysql', part: 'p1', sql: 'select `client_no` from `tickets` as t0', values: [], tables: ['ticket'], links: [], numbers: [], person: 'person-1', today: '2027-01-01', limits: { rows: 1000, bytes: null } },
  ...[12, 1, null].map((rows): RunEvent => ({
    type: 'database.put_together', v: 1, requestKey: 'ask-claims', things: ['customer'], rows, ms: 420, together: rows === null ? null : { ms: 38, memoryBytes: 41_000_000 }, code: rows === null ? 'too_expensive' : null,
    sources: [
      { id: 'p0', connection: 'warehouse', title: 'Order and Order line', tables: ['order', 'order-line'], rows: 8_200, bytes: 310_000, readBytes: 24_000_000, times: 1, keys: null, ms: 210 },
      { id: 'p1', connection: 'support', title: 'Ticket', tables: ['ticket'], rows: 1, bytes: 52, readBytes: null, times: 2, keys: { count: 1_800, from: 'p0' }, ms: 130 },
      { id: 'p2', connection: 'crm', title: 'Customer', tables: ['customer'], rows: 0, bytes: 0, readBytes: null, times: 0, keys: { count: 0, from: 'p1' }, ms: 0 },
    ],
  })),
  ...(['bad_query', 'canceled', 'no_partner', 'no_room', 'several_sources', 'too_expensive'] as const).map((code): RunEvent => ({ type: 'database.put_together', v: 2, requestKey: `ask-${code}`, things: ['customer'], rows: null, ms: 2, together: null, code, sources: [], map: [{ entry: 'thing/customer', title: 'Customer', from: null }], partners: null })),
  {
    type: 'database.put_together', v: 3, requestKey: 'ask-claims', things: ['customer'], rows: 12, ms: 420, together: { ms: 38, memoryBytes: 41_000_000 }, code: null, map: [{ entry: 'thing/customer', title: 'Customer', from: null }], partners: [],
    // one was asked only to count rows without a partner and one only for a match: they gave none of the answer
    sources: ['p0', 'x1', 'm2'].map((id) => ({ id, connection: 'warehouse', title: 'Order', tables: ['order'], rows: 8_200, bytes: 310_000, readBytes: 24_000_000, times: 1, keys: null, ms: 210 })),
  },
  ...[1, 2].map((turn): RunEvent => ({ type: 'other_agent.told', v: 1, requestKey: 'ask-freight', connection: 'freight', agent: 'Freight agent', host: 'freight.partner.test', skill: 'find-shipment', talk: 'talk-1', turn, text: 'Where is the parcel of Ada Example?', data: turn === 1 ? { number: '88213' } : null, ...(turn === 2 && { isCut: true }) })),
  ...['completed', 'input_required', 'auth_required', 'submitted', 'working', 'canceled', 'failed', 'rejected', 'resting'].map((state): RunEvent => ({
    type: 'other_agent.answered', v: 1, requestKey: 'ask-freight', connection: 'freight', agent: 'Freight agent', talk: 'talk-1', turn: 1, state, text: state === 'submitted' ? null : 'Ada Example has it.',
    data: state === 'completed' ? [{ status: 'delivered' }] : [], files: state === 'completed' ? ['Ada Example.pdf'] : [], marks: state === 'auth_required' ? ['wants_secret'] : state === 'failed' ? ['wants_secret', 'speaks_of_approval'] : [],
  })),
  ...['ClamAV', null].map((lookedBy): RunEvent => ({ type: 'file.given', v: 1, file: 'file-1', field: 'letter', name: 'Letter of Ada Example.pdf', mediaType: 'application/pdf', size: 1_400_000, digest: 'd'.repeat(64), lookedBy })),
  { type: 'file.given', v: 2, file: 'file-1', field: 'letter', name: 'Letter of Ada Example.pdf', mediaType: 'application/pdf', size: 1_400_000, digest: 'd'.repeat(64), lookedBy: 'ClamAV', link: null },
  ...([[true, true, null], [true, false, null], [false, false, 'ClamAV'], [false, true, null], [false, false, null]] as const).map(([stays, looksItself, lookedBy]): RunEvent => ({
    type: 'file.given', v: 2, file: 'file-1', field: 'measurements', name: 'Measurements of Ada Example.csv', mediaType: 'text/csv', size: 1_800_000_000, digest: stays ? null : 'd'.repeat(64), lookedBy,
    link: { place: 'plans', title: 'SharePoint · Plans', connection: 'plans', path: 'Hall of Ada Example/measurements.csv', version: '"{5C2E},4"', stays, looksItself },
  })),
  ...([['ClamAV', null], [null, 'file-1']] as const).map(([lookedBy, replaces]): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, {
    type: 'file.made', v: 1, step: 'read-letter', requestKey: 'program-1', file: 'file-2', name: 'Spend of Ada Example.png', mediaType: 'image/png', size: 23_000, digest: 'd'.repeat(64), lookedBy, replaces,
  }]),
  ...([['ClamAV', 1, true, 'claim.docx'], [null, 2, true, null], [null, 2, false, 'claim.docx']] as const).map(([lookedBy, version, isNew, template]): RunEvent => ({
    type: 'file.written', v: 1, step: 'read-letter', file: 'file-3', name: 'Letter to Ada Example.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 34_000, digest: 'd'.repeat(64), lookedBy, version, isNew,
    template, madeFrom: null,
  })),
  // the words from which a model made the picture can say who it is about
  ...([['ClamAV', 1, true], [null, 2, true], [null, 2, false]] as const).map(([lookedBy, version, isNew]): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, {
    type: 'file.written', v: 2, step: 'read-letter', file: 'file-4', name: 'Way of Ada Example.png', mediaType: 'image/png', size: 80_000, digest: 'd'.repeat(64), lookedBy, version, isNew, template: null, madeFrom: null,
    drawn: { connection: 'atelier', model: 'atelier-1', width: 1536, height: 1024, words: 'The way of the parcel of Ada Example' },
  }]),
  ...[1, 3].map((misfits): RunEvent => ({ type: 'file.not_written', v: 1, step: 'read-letter', file: 'file-6', name: 'Turnover of Ada Example.json', misfits })),
  { type: 'sheet.made', v: 1, step: 'read-letter', sheet: 1, version: 1, kind: 'chart', basedOn: null, size: 2048, digest: 'd'.repeat(64) },
  { type: 'sheet.made', v: 1, step: 'read-letter', sheet: 1, version: 3, kind: 'document', basedOn: 2, size: 90, digest: 'd'.repeat(64) },
  { type: 'file.written', v: 2, step: 'read-letter', file: 'file-5', name: 'Letter to Ada Example.txt', mediaType: 'text/plain', size: 900, digest: 'd'.repeat(64), lookedBy: null, version: 1, isNew: true, template: null, madeFrom: null, drawn: null },
  // documents for a knowledge base: a new one and the next version of one, the same once more, out of it, not there, and a try
  ...([['put', 7], ['put', null], ['remove', 8], ['remove', null], ['put', null, true]] as const).flatMap(([what, change, isTry]) => [1, 2, 12].map((count): RunEvent => ({
    type: 'knowledge.kept', v: 1, step: 'read-letter', base: 'solutions', what, count, change,
    documents: Array.from({ length: count }, (_, at) => ({ key: `ticket-${at}`, title: at === 1 ? null : `Letter ${at} of Ada Example`, wasThere: at === 0 })), ...(isTry && { isTry }),
  }))),
  // values and a file that were encrypted, opened and signed, and signatures that are right and that are not
  ...(['encrypt', 'decrypt', 'sign', 'check'] as const).flatMap((does) => [1, 12, null].map((count): RunEvent => protectedBy({ does, count, file: count === null ? 'file-4' : null, valid: does === 'check' ? true : null }))),
  ...(['encrypt', 'decrypt'] as const).map((does): RunEvent => protectedBy({ does, count: null, file: 'file-4', keys: ['bank.5f0c93ab12de7781', 'audit.0e4d11c27a90b3f6'], signers: ['ours.40d81b7ce2a9f053'] })),
  ...(['no_signature', 'unknown_key', 'changed', 'key_ended', 'key_taken_back', 'ended', 'weak'] as const).flatMap((why) => [1, 2, null].map((count): RunEvent => protectedBy({ does: 'check', count, file: count === null ? 'file-4' : null, valid: false, why }))),
  ...([['5', [4]], ['5', [4, 3]], [null, []]] as const).map(([most, results], index): RunEvent => ({
    type: 'answer.scored', v: 1, step: 'read-letter', number: index + 1, round: 1, answer: { letter: 'Dear Ada Example' }, score: '3.85', most, reason: 'It greets Ada Example.',
    judges: results.map((result, at) => ({ judge: `judge-${at + 1}`, result, least: 1, most: 5, reason: `Judge ${at + 1} on Ada Example.` })),
  })),
  ...[{}, { version: 2 }, { version: 3, enough: true, jobs: [], missing: ['The price for Ada Example'] }].map((more): [Actor, RunEvent] => [letterReader, planned(more)]),
  ...['P-1 for Ada Example', ''].map((part): RunEvent => ({ type: 'job.asked', v: 1, step: 'offer/workers/3', plan: 'offer', version: 1, job: 'prices', part, tools: ['read:get-invoice'] })),
  { type: 'job.stopped', v: 1, step: 'offer/workers/3', person: 'person-2' },
  { type: 'plan.told', v: 1, step: 'offer', person: 'person-2', words: 'Ada Example wants no blue ones.' },
  ...PLAN_ENDS.map((stopped): RunEvent => ({ type: 'plan.ended', v: 1, step: 'offer', version: 3, stopped, complete: stopped === 'enough', missing: stopped === 'enough' ? [] : ['The price for Ada Example'] })),
  ...[1, 2].map((times): RunEvent => ({ type: 'computer.opened', v: 1, step: 'read-letter', times, sites: ['portal.example.test'], never: [], forms: [], ms: 1200 })),
  ...['browserbase', 'a-later-one'].map((place): RunEvent => ({ type: 'computer.opened', v: 2, step: 'read-letter', times: 1, sites: ['portal.example.test'], never: [], forms: [], ms: 1200, place })),
  ...DOES.flatMap((act) => [{ act, with: act === 'key' ? 'Enter' : act === 'fill' ? 'Ada Example' : null }, { act, on: null }]).map((more): [Actor, RunEvent] => [letterReader, acted(more)]),
  ...ACT_ENDS.map((end): [Actor, RunEvent] => [letterReader, acted({ end, says: 'Ada Example says no.', refused: ['collect.example.test'], file: 'file-7' })]),
  [person, acted({ act: 'point', on: null, why: null })],
  ...(['own', 'sign_in', 'code'] as const).map((why): RunEvent => ({ type: 'computer.taken', v: 1, step: 'read-letter', person: 'person-2', for: why })),
  ...(['person', 'quiet', 'over'] as const).map((because): RunEvent => ({ type: 'computer.given_back', v: 1, step: 'read-letter', person: 'person-2', because })),
  ...[1, 12].map((acts): RunEvent => ({ type: 'computer.ended', v: 1, step: 'read-letter', acts, times: 1 })),
  ...[1, 2].map((times): RunEvent => ({
    type: 'workbench.opened', v: 1, step: 'read-letter', times, image: 'python', sites: times === 1 ? [] : ['files.example.test'], never: [],
    packages: times === 1 ? [] : [{ from: 'pypi', host: 'pypi.example.test', only: ['pandas', 'numpy'] }, { from: 'npm', host: 'npm.example.test', only: null }], entries: 3, ms: 2100,
  })),
  ...BENCH_DOES.map((act): [Actor, RunEvent] => [letterReader, worked({ act, ...(act !== 'run' && act !== 'start' && { on: 'letters/ada-example.txt', folder: null, code: null }), ...((act === 'write' || act === 'ask_for_package') && { with: 'Ada Example wants it.' }) })]),
  [{ kind: 'system' }, worked({ act: 'fetch_repository', on: 'acme/shop', folder: null })],
  ...BENCH_ENDS.map((end): [Actor, RunEvent] => [letterReader, worked({ end, code: end === 'failed' ? 1 : null, says: 'Ada Example says no.', reached: ['files.example.test'], refused: [{ what: 'ada.example.test', why: 'It is not on the list.' }], files: ['file-7', 'file-9'] })]),
  [person, worked({ output: null })],
  ...[1, 2].map((count): RunEvent => ({
    type: 'workbench.loaded', v: 1, step: 'read-letter', number: 2,
    packages: [{ from: 'pypi', name: 'pandas', version: '2.3.0', digest: 'd'.repeat(64), bytes: 9_000, because: 'listed' }, { from: 'pypi', name: 'numpy', version: '2.1.0', digest: 'e'.repeat(64), bytes: 9_000, because: 'needed' }].slice(0, count) as never,
  })),
  { type: 'workbench.taken', v: 1, step: 'read-letter', person: 'person-2' },
  ...(['person', 'quiet', 'over'] as const).map((because): RunEvent => ({ type: 'workbench.given_back', v: 1, step: 'read-letter', person: 'person-2', because })),
  ...[1, 12].map((acts): RunEvent => ({ type: 'workbench.ended', v: 1, step: 'read-letter', acts, times: 1, entries: acts === 1 ? 0 : 4, bytes: 900, keptUntil: acts === 1 ? null : '2026-12-20T09:00:00.000Z' })),
  { type: 'workbench.folder_deleted', v: 1, step: 'read-letter' },
  [{ kind: 'agent', id: 'letter-reader' }, { type: 'code.kept', v: 1, step: 'read-letter', requestKey: 'program-1', receipt: 'obs-1' }],
  ...[[245, 0, 0], [12_450, 3, 2], [0, 0, 1], [0, 0, 0]].map(([words, unsure, unread]): RunEvent => ({ type: 'file.read', v: 1, file: 'file-1', pages: words === 0 ? 0 : 1, words: words!, unsure: unsure!, unread: unread! })),
  { type: 'file.read', v: 2, file: 'file-1', why: null, holds: [{ what: 'sheets', count: 4 }, { what: 'rows', count: 212 }, { what: 'formulas', count: 30 }], noticed: [{ code: 'hidden_sheets', count: 1 }, { code: 'pictures', count: 2 }], recognised: null },
  { type: 'file.read', v: 2, file: 'file-1', why: null, holds: [{ what: 'pages', count: 3 }], noticed: [], recognised: { pages: 2, words: 245, unsure: 1, unread: 0 } },
  { type: 'file.read', v: 2, file: 'file-1', why: 'password', holds: [], noticed: [], recognised: null },
  ...([[212, 'Order'], [1, null], [0, '2']] as const).map(([rows, sheet]): RunEvent => ({ type: 'file.rows', v: 1, step: 'read-letter', file: 'file-1', result: 'ordered', sheet, rows })),
  ...[['l2', '12'], ['l2', 'l2'], ['~', ''], ['', '12']].map(([was, now]): [Actor, RunEvent] => [{ kind: 'person', id: 'person-1' }, { type: 'file.corrected', v: 1, file: 'file-1', page: 2, word: 7, was: was!, now: now! }]),
  ...([[null, 7, 1, null, '0'], [null, 1, 0, null, '0'], [null, 0, 0, 'too_much', '0'], ['eu-model sees-2', 3, 0, null, '0.004'], ['eu-model sees-2', 1, 0, null, '0.004'], ['eu-model sees-2', 0, 0, 'away', '0.03'], ['eu-model sees-2', 0, 0, 'other_reason', '0']] as const).map(([model, pieces, unsure, why, costUsd]): RunEvent => ({ type: 'file.page_read', v: 1, file: 'file-1', page: 2, reader: model === null ? 'here' : 'main', model, pieces, unsure, why, costUsd })),
  ...([
    [{ kind: 'handwriting', text: '2 pieces nissing' }, { kind: 'handwriting', text: '2 pieces missing' }], [{ kind: 'stamp', text: 'PAID', day: null }, null], [{ kind: 'signature', isThere: true }, { kind: 'signature', isThere: false }],
    [{ kind: 'tick', isOn: true, text: 'Checked' }, { kind: 'tick', isOn: false, text: 'Checked' }], [{ kind: 'chart', chart: { form: 'bars', title: '', series: [''], scale: 'axis', rows: [{ name: 'May', values: [40] }] } }, { kind: 'chart', chart: { form: 'bars', title: '', series: [''], scale: 'axis', rows: [{ name: 'May', values: [42] }] } }],
  ] as const).map(([was, now]): [Actor, RunEvent] => [{ kind: 'person', id: 'person-1' }, { type: 'file.piece_corrected', v: 1, file: 'file-1', page: 2, piece: 3, kind: was.kind, was: was as unknown as JsonObject, now: now as unknown as JsonObject | null }]),
  ...([['everything', null, 12], ['itself', null, 1], ['text', null, 0], ['other_level', null, 2], [null, 7, 1]] as const).map(([level, page, pages]): [Actor, RunEvent] => [{ kind: 'person', id: 'person-1' }, { type: 'file.reading_asked', v: 1, file: 'file-1', level, page, pages }]),
  [{ kind: 'person', id: 'person-1' }, { type: 'file.unlocked', v: 1, file: 'file-1', name: 'Papers of Ada Example.zip', how: 'typed', named: null, step: null, isPartly: false }],
  ...[[[1], [], 0], [[1, 2, 5], [2], 3]].map(([pages, unread, covered]): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, { type: 'file.shown', v: 1, step: 'read-letter', file: 'file-1', pages: pages as number[], unread: unread as number[], covered: covered as number }]),
  { type: 'run.started', v: 2, workflow: 'refund', startedBy: { kind: 'api', id: 'key-1' }, input: { customer: 'Ada Example' }, headers: { 'x-acme-tenant': 'Ada Example' } },
  { type: 'run.started', v: 3, workflow: 'refund', startedBy: { kind: 'api', id: 'key-1' }, input: { customer: 'Ada Example' }, headers: {}, connections: { supplier: 'south' } },
  ...[{}, { agent: 'writer' }].map((asked): RunEvent => ({ type: 'run.started', v: 2, workflow: 'refund', startedBy: { kind: 'workflow', id: 'offer', package: 'new-offer', ...asked }, input: { customer: 'Ada Example' }, headers: {}, uses: [{ package: 'gone', range: '^1.0', problem: 'none' }] })),
  ...[[], ['last-letter'], ['last-letter', 'customers']].map((found): RunEvent => ({ type: 'kept.found', v: 1, names: ['last-letter', 'customers'], found, values: { customers: ['Ada Example'] } })),
  { type: 'step.started', v: 1, step: 'read-letter', kind: 'agent' },
  ...(['done', 'failed', 'skipped', 'canceled'] as const).map((result): RunEvent => ({ type: 'step.finished', v: 1, step: 'read-letter', result, output: 'Ada Example has asked twice', problem: result === 'failed' ? { code: 'max_turns', message: 'The agent needed more than 20 rounds.' } : null, observationIds: [] })),
  ...[[], ['invoice', 'refund']].map((handsOver): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, { type: 'helper.asked', v: 1, step: 'read-letter/credit/1', helper: 'credit', input: { customer: 'Ada Example' }, handsOver }]),
  ...[[], ['read-letter']].flatMap((from) => [tried(from), [{ kind: 'person', id: 'person-2' }, tried(from)] as [Actor, RunEvent]]), ...TRIES,
  { type: 'case.came_again', v: 1, number: 1, start: 'refunds.refund.by-hand', startedBy: { kind: 'person', id: 'person-2' }, input: { amount: '80.00' }, changed: ['amount', 'lines.2.price'], waits: true },
  { type: 'case.came_again', v: 1, number: 2, start: 'refunds.refund.by-program', startedBy: { kind: 'api', id: 'key-1' }, input: { amount: '81.00' }, changed: ['amount'], waits: false },
  { type: 'case.came_again', v: 1, number: 3, start: 'refunds.refund.letter', startedBy: { kind: 'event', id: 'refunds.refund.letter' }, input: { amount: '82.00' }, changed: [], waits: false },
  { type: 'case.came_again', v: 2, number: 4, start: 'refunds.refund.letter', startedBy: { kind: 'event', id: 'refunds.refund.letter' }, input: { note: 'Thank you, Ada Example' }, changed: ['note'], waits: false },
  { type: 'case.came_again', v: 3, number: 5, start: 'refunds.refund.other-mailbox', startedBy: { kind: 'event', id: 'refunds.refund.other-mailbox' }, input: { amount: '80.00' }, changed: [], waits: false },
  { type: 'case.looked_at', v: 1, person: 'person-2', upTo: 3 },
  { type: 'run.settled', v: 1, person: 'person-2', reason: 'Ada Example got the letter on paper.' },
  repeated({}), REPEATS, repeated({ changed: ['invoiceId', 'amount'], input: { invoiceId: 'INV-7 of Ada Example', amount: '300.00' } }),
  ...[1, 3, 12].map((count): RunEvent => ({ type: 'steps.taken', v: 1, run: 'run-1', steps: Array.from({ length: count }, (_, at) => ({ step: at === 0 ? 'read-letter' : count > 3 ? `step-${at}` : `book/${at}`, kind: 'action', result: 'done', observationIds: [] })) })),
  { type: 'answers.pinned', v: 1, steps: ['read-letter'], reads: [] }, { type: 'answers.pinned', v: 1, steps: ['pay>book/2'], reads: ['get-invoice'] },
  { type: 'step.retried', v: 1, step: 'read-letter', person: 'person-2', reason: 'Ada Example has called.' },
  rule({}), rule({ row: 'small' }), rule({ row: 'otherwise' }), rule({ by: 'expressions', row: null }), rule({ by: 'person', row: null, person: 'person-3' }),
  ...[[], ['late'], ['late', 'very-late'], Array.from({ length: 12 }, (_, at) => `row-${at + 1}`)].map((rows) => together({ rows, gives: rows.map(() => ({ points: 10 })) })), together({ row: 'late' }), together({ gives: null }),
  byVariant({}), byVariant({ variant: null }), byVariant({ row: 'otherwise' }), byVariant({ row: null, rows: ['small', 'medium'], gives: [{ points: 10 }, { points: 30 }] }), byVariant({ row: null, rows: [] }), byVariant({ variant: 'nobody-knows' }),
  ...[[], ['3.1'], ['3.1', '4.2']].map((entries): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, memory({ does: 'recall', memory: entries.length > 0 ? 'memory-1' : null, entries, input: { words: 'letters' }, output: { texts: entries.map((entry) => `Ada Example ${entry}`) } })]),
  ...[undefined, 'no_model', 'not_ready', 'away', 'late', 'kept', 'no_vector', 'only_codes', 'service_away'].map((why): [Actor, RunEvent] => [
    { kind: 'agent', id: 'letter-reader' }, memory({ does: 'recall', entries: ['3.1', '4.2'], found: { words: 1, meaning: why ? 0 : 1, both: 0 }, ...(why && { only_words: why }), model: 'here:embedding:1', input: { words: 'letters' }, output: { texts: ['Ada Example', 'Ada Example'] } }),
  ]),
  proposed({ facts: [{ as: 'try' }], output: { facts: [{ kind: 'How', text: 'Ada Example wants paper.', sentence: 'Ada Example: on paper', place: '' }] } }), proposed({}), ...['marked', 'of_a_person', 'no_subject', 'answer_cut', 'answer_invalid', 'budget_reached', 'content_refused', 'server_error'].map((without) => proposed({ without })),
  ...[
    { as: 'waits', proposal: 'proposal-1' }, { as: 'waits', proposal: 'proposal-1', against: '3.1' }, { as: 'kept', entry: '4.1' }, { as: 'known', entry: '3.1' }, { as: 'waited', proposal: 'proposal-1' }, { as: 'try' },
    ...['no_sentence', 'other_number', 'other_kind', 'no_text', 'hidden', 'harmful', 'marked', 'of_a_person', 'over', 'said_no', 'full', 'too_many'].map((why) => ({ as: 'left_out', why })),
  ].map((one) => proposed({ memory: 'memory-1', facts: [one, one], output: { facts: [{ kind: 'How', text: 'Ada Example wants paper.', sentence: 'Ada Example: on paper', place: 'letter' }, { kind: 'How', text: 'Ada Example has a dog.', sentence: 'Ada Example has a dog' }] } })),
  ...[
    {}, { summary: { number: 2, digest: 'a'.repeat(64), upTo: 4, isCorrected: true, isNew: false } }, { summary: { number: null, digest: null, upTo: 4, isCorrected: false, isNew: true } }, { summary: null, leftOut: { from: 1, to: 4 } },
    { summary: null, leftOut: { from: 1, to: 4 }, noSummary: 'unavailable' }, { leftOut: { from: 3, to: 4 }, noSummary: 'answer_invalid' },
  ].map((more): [Actor, RunEvent] => [{ kind: 'agent', id: 'refunds' }, heard(more)]),
  ...[{}, { refused: 'known' }, ...(['not_there', 'full', 'hidden', 'harmful', 'marked', 'of_a_person', 'objected'] as const).map((refused) => ({ refused, memory: null, entries: [] })), { refused: 'changed' }, { v: 2, refused: 'classed', memory: null, entries: [] }].map((more): [Actor, RunEvent] => [{ kind: 'agent', id: 'letter-reader' }, memory(more)]),
  ...[[], ...['own', 'id', 'date', 'by_hand'].map((kind) => [{ kind, count: 1 }]), [...CONTENT_KINDS, 'id', 'date', 'by_hand'].map((kind, index) => ({ kind, count: index + 1 }))].map((replaced): [Actor, RunEvent] => [
    person, { type: 'case.given_out', v: 1, test: 'test-1', askedBy: 'person-1', agreedBy: 'person-2', replaced, digest: 'a'.repeat(64), file: 'title: Ada Example has asked twice' },
  ]),
  [person, { type: 'case.given_out', v: 2, test: 'test-1', askedBy: 'person-1', agreedBy: 'person-2', replaced: [], digest: 'a'.repeat(64), file: 'title: Ada Example has asked twice', note: 'Ada Example wrote about it' }],
  ...(['text', 'file', 'not_read', 'document', 'workflow', 'run', 'kept'] as const).map((because): [Actor, RunEvent] => [{ kind: 'system' }, { type: 'case.classed', v: 1, class: 'protected', before: 'official', because, source: null }]),
  [person, { type: 'case.classed', v: 1, class: 'official-sensitive', before: null, because: 'person', source: 'person-1' }],
  ...[[], ['300,00']].flatMap((missing) => ([['approval-1', null], [null, 'question-1']] as const).map(([approvalId, questionId]): [Actor, RunEvent] => [person, {
    type: 'text.translated', v: 1, approvalId, questionId, person: 'person-1', language: 'de', model: 'house/large', costUsd: '0.0021', leftOut: 0,
    texts: [{ text: 'Ada Example chce zwrotu.\n\nAda Example', from: 'pl', pieces: [{ text: 'Ada Example chce zwrotu.', said: 'Ada Example möchte eine Rückzahlung.' }, { text: 'Ada Example', said: null }], differs: { missing, added: [], isShort: false } }],
  }])),
  ...[null, 'file-1'].flatMap((file) => ([null, 'official'] as const).flatMap((to): Array<[Actor, RunEvent]> => [
    [person, { type: 'case.class_asked', v: 1, change: 'change-1', file, before: 'protected', class: to, person: 'person-1', reason: 'Ada Example sent the wrong paper' }],
    ...(['approved', 'rejected', 'withdrawn', 'outdated'] as const).map((decision): [Actor, RunEvent] => [
      person, { type: 'case.class_decided', v: 1, change: 'change-1', file, before: 'protected', class: to, decision, askedBy: 'person-1', person: decision === 'outdated' ? null : 'person-2', note: decision === 'rejected' ? 'It is not deleted yet' : null },
    ]),
  ])),
  ...[person, { kind: 'system' } as const].flatMap((actor) => [true, false].map((mayHaveLeft): [Actor, RunEvent] => [actor, { type: 'case.kept_back', v: 1, test: 'test-1', mayHaveLeft }])),
  program({}), [letterReader, program({ writtenBy: 'agent', files: [{ name: 'Ada Example.csv', bytes: 11, digest: 'c'.repeat(64) }], sites: ['prices.acme.test'] })],
  ended('done', { files: [{ name: 'Ada Example.csv', bytes: 11, digest: 'c'.repeat(64) }] }), ended('failed', { exit: 1, errors: 'Ada Example is missing' }), ended('lost', { exit: null, output: '' }),
  ended('done', { v: 2, way: 'e2b' }),
  ...LIMITS.map((limit) => ended('broke_off', { limit, exit: null })),
  ...CODE_REFUSALS.map((refusal) => ended('refused', { refusal, way: null, times: null, exit: null, output: '' })),
  ...['enough', 'said', 'again', 'asks', 'stopped'].map((became) => sentenced({ became })), ...['let_go', 'taken_out', 'stopped'].map((became) => sentenced({ became, person: 'person-3' })),
  fitted({ is: 'talk', sure: null, names: [], by: 'program' }), fitted({}), fitted({ is: 'part', names: ['Network', 'Rights'], then: 'say' }, null, 'part'), fitted({ is: 'none', names: [], by: 'meaning', then: 'say', without: 'model_unavailable' }, null, 'held'), fitted({ is: 'none', names: [], then: 'note' }),
  fitted({ is: 'unknown', sure: null, names: [], by: null, without: 'not_set_up' }), fitted({ is: 'unknown', sure: null, names: [], by: null, without: 'only_in_file' }, null, 'held'), fitted(null, {}, 'held'), ...['repeated', 'broken', 'signs', 'pictures'].map((why) => fitted(null, { why, then: 'note' })), fitted({}, { then: 'note' }), fitted(null),
  sentenced({ claims: 0, held: 0, percent: 100, became: 'enough' }), sentenced({ without: 'unavailable' }),
  ...['enough', 'said', 'again', 'asks', 'stopped'].map((became) => ofWork({ became })), ...['let_go', 'taken_out', 'stopped'].map((became) => ofWork({ became, person: 'person-3' })),
  ...['failed', 'unknown', 'approved', 'over', 'withdrawn', 'open', 'comes', 'may_come'].map((state) => ofWork({}, ['refused', state])),
  ...['enough', 'said', 'again', 'asks', 'stopped'].map((became) => inMail({ became })), ...['let_go', 'taken_out', 'stopped'].map((became) => inMail({ became, person: 'person-3' })), inMail({ became: 'said', deeds: null, without: 'unavailable' }),
  ...[inMail, ofWork].map((one) => one({ claims: 0, held: 0, percent: 100, became: 'taken_out', person: 'person-3', deeds: { said: 0, held: 0 } })),
  ofWork({ claims: 3, held: 1, deeds: { said: 1, held: 1 } }), ofWork({ deeds: null, without: 'unavailable' }),
  ...[{}, MAIL].flatMap((of) => [...['enough', 'said', 'again', 'asks', 'stopped'].map((became) => ofAsks({ became, ...of })), ...['again', 'let_go', 'taken_out', 'stopped'].map((became) => ofAsks({ became, person: 'person-3', ...of })), ofAsks({ became: 'said', asks: null, without: 'unavailable', ...of })]),
  ...[{ asked: 0, answered: 0 }, { asked: 2, answered: 2 }, { asked: 1, answered: 0 }].map((asks) => ofAsks({ became: 'enough', asks })),
  // everything that was asked is in it, and the sentences have no source: these are what it is about
  ofAsks({ claims: 3, held: 1, percent: 33, became: 'said', asks: { asked: 2, answered: 2 } }), ofAsks({ claims: 3, held: 1, percent: 33, became: 'said', deeds: { said: 1, held: 0 }, asks: { asked: 2, answered: 1 } }),
  compared('decided'), compared('decided', 'person-3'), compared('conflict'), compared('not_known'), compared('not_compared'),
  called({}), called({ failure: 'rate_limited', costUsd: null }), called({ model: null, failure: 'no_model' }),
  // broken off with its run: no mistake of the model, whichever was asked before it
  called({ v: 5, measured, failure: 'canceled' }), called({ v: 3, level: 'easy', normalUsd: null, failure: 'canceled' }), passedOver([{ connection: 'models', model: 'model-b', reason: 'away', since: null }], { failure: 'canceled' }),
  ...(['easy', 'hard', 'decides'] as const).flatMap((one) => [called({ v: 3, level: one, normalUsd: '0.04' }), called({ v: 3, level: one, normalUsd: null, failure: 'server_error', costUsd: null })]),
  ...LEVEL_WHYS.flatMap((why) => [level({ why }), level({ why, level: 'easy' }), level({ why, level: 'hard' }), level({ why, by: 'moved', sure: null }), level({ why, by: 'rule', sure: null })]), level({ level: 'easy', by: 'again', why: 'shape', sure: null }), level({ why: 'a-newer-reason' }),
  called({ v: 4, measured }), called({ v: 4, measured, failure: 'rate_limited', costUsd: null }), called({ v: 4, measured, level: 'hard', normalUsd: null }),
  called({ v: 5, measured: { ...measured, savedUsd: '-0.002' } }), called({ v: 4, measured, passedOver: [{ connection: 'house', model: 'model-a', reason: 'limit', since: null }] }),
  sentLists({}), sentLists({ of: 3, tokens: 14_980 }), sentLists({ of: 3 }), sentLists({ tokens: 14_980 }), readLists(true), readLists(false),
  thought('Ada Example asks for her money.'), thought('Ada Example asks for her money.', true), thought(null),
  // since a role can have a list of models: who answered in the place of whom, and since when that one is away
  passedOver([{ connection: 'models', model: 'model-b', reason: 'away', since: '2026-12-04T08:12:00.000Z' }]),
  passedOver(PASSED_OVER.map((reason) => ({ connection: 'models', model: `model-${reason}`, reason, since: null }))),
  passedOver([{ connection: 'house', model: 'model-a', reason: 'limit', since: null }]),
  passedOver([{ connection: 'house', model: 'model-a', reason: 'slow', since: null }], { failure: 'timeout' }),
  passedOver([{ connection: 'models', model: 'model-b', reason: 'stopped', since: null }], { failure: 'timeout' }),
  passedOver([{ connection: 'models', model: 'model-b', reason: 'not_tested', since: null }], { failure: 'server_error', model: null }),
  back,
  asked('pay'), asked('pay', { agentId: 'letter-reader', forPerson: 'person-1' }), asked('pay', read), asked('pay', { ...read, agentId: 'letter-reader' }),
  { type: 'action.done', v: 1, requestKey: 'pay', receipt: 'R-1', output: { to: 'Ada Example' }, allowedBy: ['small-refund'], saw: null },
  { type: 'action.done', v: 1, requestKey: 'read', receipt: 'O-1', output: { to: 'Ada Example' }, allowedBy: [], saw: null },
  { type: 'action.done', v: 2, requestKey: 'read', receipt: 'O-1', output: { to: 'Ada Example' }, allowedBy: [], saw: null, notes: ['There is more than this: a limit cut it.'] },
  { type: 'action.done', v: 2, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: [], saw: null, notes: [] },
  { type: 'action.done', v: 8, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: [], saw: null, notes: [], documents: [], used: null, before: false, leaves: null, otherwise: [{ field: 'text', how: 'cut', by: 40, isForPerson: false }] },
  { type: 'action.done', v: 8, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: [], saw: null, notes: [], documents: [], used: null, before: false, leaves: null, otherwise: ([['larger', 100], ['smaller', 100], ['smaller', 1000], ['day', -1], ['day', 1], ['time', 60], ['time', -120], ['time', 30], ['cut', 1], ...(['letters', 'rounded', 'day_month', 'zeros', 'digits', 'empty', 'other'] as const).map((how) => [how, null] as const)] as const).map(([how, by], nth) => ({ field: `field-${nth}`, how, by, isForPerson: true })) },
  { type: 'action.done', v: 3, requestKey: 'read', receipt: 'O-1', output: ['Ada Example may return it'], allowedBy: [], saw: null, notes: ['There is more than this answer shows.'], documents: [{ page: 'file/library/1', title: 'Letter to Ada Example', address: 'https://acme.test/letter', version: '1.0', changedAt: null, why: null, approval: null }] },
  { type: 'action.done', v: 4, requestKey: 'read', receipt: 'O-1', output: ['Ada Example'], allowedBy: [], saw: null, notes: [], documents: [], used: { statedBytes: 1_250_000, readBytes: 900, ms: 1_440 } },
  { type: 'action.done', v: 4, requestKey: 'read', receipt: 'O-1', output: ['Ada Example'], allowedBy: [], saw: null, notes: [], documents: [], used: { statedBytes: null, readBytes: null, ms: 80 } },
  { type: 'action.done', v: 5, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: [], saw: null, notes: [], documents: [], used: null, before: true },
  ...[0, 24, 48, 720].map((hours): RunEvent => ({ type: 'action.done', v: 6, requestKey: 'read', receipt: 'O-1', output: ['Ada Example'], allowedBy: [], saw: null, notes: [], documents: [], used: null, before: false, leaves: { system: 'Google Maps', docs: 'https://maps.acme.test/terms', hours, stays: ['place'] } })),
  { type: 'action.done', v: 6, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: [], saw: null, notes: [], documents: [], used: null, before: false, leaves: null },
  { type: 'action.done', v: 7, requestKey: 'read', receipt: 'O-1', output: ['You have 14 days.'], allowedBy: [], saw: null, notes: [], used: null, before: false, leaves: null, documents: [
    { page: 'terms', title: 'Terms of sale', address: 'https://docs.acme.test/terms', version: '3.0', changedAt: null, why: null, approval: null, holds: { spans: [{ from: '2027-01-01', until: null, by: 'opening' }, { from: '2027-02-01', until: null, by: 'words' }], says: ['14 days'] } },
    { page: 'old', title: 'Old terms', address: 'https://docs.acme.test/old', version: '2.0', changedAt: null, why: null, approval: null, on: '2026-12-28' },
    { page: 'next', title: 'Next terms', address: 'https://docs.acme.test/next', version: '4.0', changedAt: null, why: 'not_now', approval: null, on: '2026-12-28' },
    { page: 'prices', title: 'Prices', address: 'https://docs.acme.test/prices', version: 'unknown', changedAt: null, why: null, approval: null, holds: { spans: [{ from: null, until: '2026-12-31', by: 'field' }, { from: '2027-02-01', until: '2027-02-28', by: 'owner' }], says: [] } },
  ] },
  { type: 'results.left', v: 1, systems: [{ name: 'Google Maps', docs: 'https://maps.acme.test/terms' }, { name: 'Trade fairs', docs: 'https://fairs.acme.test/terms' }], answers: 2, events: [7, 9, 12], steps: ['read', 'pay'], files: ['file-2'], stays: [{ receipt: 'O-1', values: ['place-of-ada-example'] }] },
  { type: 'results.left', v: 1, systems: [{ name: 'Google Maps', docs: 'https://maps.acme.test/terms' }], answers: 0, events: [12], steps: [], files: [], stays: [] },
  { type: 'action.done', v: 3, requestKey: 'read', receipt: 'O-1', output: ['x'], allowedBy: [], saw: null, notes: [], documents: [
    { page: 'file/library/2', title: 'Returns of Ada Example', address: 'https://acme.test/returns', version: '2.0', changedAt: '2027-01-02T23:30:00Z', why: null, approval: { owner: 'finance-lead', until: '2027-12-31', holdsFor: {} } },
    ...LEFT_OUT.map((why) => ({ page: `file/library/${why}`, title: 'An old letter to Ada Example', address: 'https://acme.test/old', version: '1.0', changedAt: null, why, approval: null })),
  ] },
  { type: 'action.done', v: 1, requestKey: 'undo', receipt: 'R-2', output: null, allowedBy: [], saw: null },
  // in the name of a person; and nobody knew it, until a person looked
  [person, { type: 'action.done', v: 1, requestKey: 'undo', receipt: 'R-2', output: null, allowedBy: [], saw: null }],
  [person, { type: 'action.failed', v: 1, requestKey: 'undo', attemptId: 'attempt-2', problem: { code: 'http_409', message: 'It is paid out.' }, saw: null }],
  [person, { type: 'action.done', v: 1, requestKey: 'undo-lost', receipt: 'R-2', output: null, allowedBy: [], saw: 'the refund of Ada Example is crossed out' }],
  [person, { type: 'action.failed', v: 1, requestKey: 'undo-lost', attemptId: 'attempt-2', problem: { code: 'timeout', message: 'No answer for 60 seconds.' }, saw: 'the refund of Ada Example still stands' }],
  { type: 'action.done', v: 1, requestKey: 'nobody-asked', receipt: 'R-3', output: null, allowedBy: [], saw: null },
  [person, { type: 'action.done', v: 1, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: [], saw: 'the refund of Ada Example in the list' }],
  ...['pay', 'read'].flatMap((requestKey): RunEvent[] => [
    { type: 'action.refused', v: 1, requestKey, problem },
    { type: 'action.failed', v: 1, requestKey, attemptId: null, problem: { code: 'no_answer', message: 'The system did not answer.' }, saw: null },
    { type: 'action.unknown', v: 1, requestKey, attemptId: 'attempt-1', problem: { code: 'timeout', message: 'No answer for 60 seconds.' } },
  ]),
  [person, { type: 'action.failed', v: 1, requestKey: 'pay', attemptId: 'attempt-1', problem: { code: 'timeout', message: 'No answer for 60 seconds.' }, saw: 'no refund for Ada Example' }],
  [person, { type: 'action.looked_for', v: 1, requestKey: 'pay', attemptId: 'attempt-1', person: 'person-2', where: 'the list of refunds', words: 'Two refunds for Ada Example, and no date.' }],
  { type: 'action.came_back', v: 1, requestKey: 'pay', attemptId: 'attempt-1', isLate: false, why: 'no_address', at: '2027-01-02T10:04:00.000Z', who: ['ada@example.test', 'bo@example.test'], said: '550 5.1.1 no such user' },
  { type: 'action.came_back', v: 1, requestKey: 'pay', attemptId: 'attempt-1', isLate: true, why: 'not_reached', at: '2027-01-02T10:04:00.000Z', who: [], said: '' },
  ...(['full', 'too_large', 'refused', 'other'] as const).map((why): RunEvent => ({ type: 'action.came_back', v: 1, requestKey: 'pay', attemptId: 'attempt-1', isLate: false, why, at: '2027-01-02T10:04:00.000Z', who: [], said: '' })),
  ...(['early', 'late', 'day', 'holiday'] as const).map((because): RunEvent => ({ type: 'action.put_off', v: 1, requestKey: 'pay', until: deadline, because, clock: 'Asia/Tokyo', clocks: ['Asia/Tokyo'] })),
  { type: 'action.put_off', v: 1, requestKey: 'pay', until: deadline, because: 'late', clock: 'America/New_York', clocks: ['America/New_York', 'America/Los_Angeles'] },
  { type: 'action.let_out', v: 1, requestKey: 'pay', person: 'person-2', reason: 'Ada Example waits at the door.' },
  { type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'pay', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'role:finance-lead', deadline, askedBy: 'refund-allowed' },
  { type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'pay', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'finance-lead', deadline, askedBy: 'policy-of-the-area' },
  decided('given', ['person-2', 'person-3']), decided('refused', ['person-2']), decided('over', []), decided('withdrawn', []),
  { type: 'question.asked', v: 1, questionId: 'question-1', step: 'ask', title: 'Which address of Ada Example is right?', role: 'service', deadline },
  // two owners at the same moment: the first one has no time before the other one is asked
  { type: 'question.asked', v: 1, questionId: 'question-1', step: 'ask', title: 'Which of two approved sources is right?', role: 'it-lead', deadline: '2026-12-04T09:00:00.000Z' },
  { type: 'question.answered', v: 1, questionId: 'question-1', result: 'answered', answer: { address: 'Ada Example, 1 Example Street' }, person: 'person-3' },
  { type: 'question.answered', v: 1, questionId: 'question-1', result: 'over', answer: null, person: null },
  { type: 'question.answered', v: 1, questionId: 'question-1', result: 'withdrawn', answer: null, person: null },
  { type: 'outside.asked', v: 1, outsideId: 'out-1', about: 'question', askedId: 'question-1', address: 'jonas@weber.test', name: 'Jonas Weber', language: 'de', until: '2026-12-06T09:00:00.000Z', link: 1, by: null, refused: null },
  { type: 'outside.asked', v: 1, outsideId: 'out-1', about: 'question', askedId: 'question-1', address: 'jonas@weber.test', name: 'Jonas Weber', language: 'de', until: '2026-12-06T09:00:00.000Z', link: 2, by: 'person-3', refused: null },
  ...NOT_ASKED.map((refused): RunEvent => {
    const said = { type: 'outside.asked', outsideId: 'out-2', about: 'approval', askedId: 'approval-1', address: '', name: null, language: 'en', until: '2026-12-06T09:00:00.000Z', link: 1, by: null } as const
    return refused === 'said_no' ? { ...said, v: 3, refused, group: null, insteadOf: null } : { ...said, v: 1, refused }
  }),
  ...OUTSIDE_MAILS.map((kind): RunEvent => ({ type: 'outside.sent', v: 2, outsideId: 'out-1', kind, link: 1, address: 'jonas@weber.test', subject: 'Our offer 4711', text: 'Dear Jonas Weber', design: null })),
  { type: 'outside.asked', v: 2, outsideId: 'out-3', about: 'question', askedId: 'question-1', address: 'eva@weber.test', name: 'Eva Weber', language: 'de', until: '2026-12-06T09:00:00.000Z', link: 1, by: 'person-3', refused: null, group: 'Quality', insteadOf: 'out-1' },
  { type: 'outside.answered', v: 2, outsideId: 'out-3', address: 'eva@weber.test', openedAt: '2026-12-04T09:31:00.000Z', saw: 'Is our offer right for you?', about: 'question', askedId: 'question-1', said: 'yes', answer: { fits: 'yes' }, reason: null },
  { type: 'outside.answered', v: 2, outsideId: 'out-3', address: 'eva@weber.test', openedAt: '2026-12-04T09:31:00.000Z', saw: 'Is our offer right for you?', about: 'question', askedId: 'question-1', said: 'no', answer: null, reason: 'We do not sell it any more.' },
  { type: 'approval.asked', v: 4, approvalId: 'approval-1', requestKey: 'pay/1', title: 'Pay back 300 EUR', digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2026-12-06T09:00:00.000Z', askedBy: 'over-250', peopleNeeded: 1, outsideNeeded: 3 },
  { type: 'outside.sent', v: 1, outsideId: 'out-1', kind: 'asked', link: 1, address: 'jonas@weber.test', subject: 'Our offer 4711', text: 'Dear Jonas Weber', unsure: true },
  { type: 'outside.opened', v: 1, outsideId: 'out-1', codeSentAt: '2026-12-04T09:30:00.000Z' },
  { type: 'outside.answered', v: 1, outsideId: 'out-1', address: 'jonas@weber.test', openedAt: '2026-12-04T09:31:00.000Z', saw: 'Is our offer right for you?' },
  { type: 'outside.ended', v: 1, outsideId: 'out-1', result: 'taken_back', by: 'person-3' },
  ...OUTSIDE_ENDS.map((result): RunEvent => ({ type: 'outside.ended', v: 1, outsideId: 'out-1', result, by: null })),
  ...CONTENT_PLACES.map((place) => checked({ place, found: found('hide', ['iban']) })),
  checked({ found: found('hide') }),
  checked({ found: found('note') }),
  ...(['note', 'approval', 'refuse'] as const).map((says) => checked({ v: 3, place: 'to_system', verdict: { note: 'pass', approval: 'ask', refuse: 'refuse' }[says], beside: BESIDE_PAGES.map((what, index) => ({ what, rule: says, count: index + 1, paths: ['/offer'] })) })),
  checked({ v: 3, place: 'to_system', verdict: 'refuse', found: found('ask', ['iban']), beside: [{ what: 'comments', rule: 'note', count: 2, paths: ['/offer'] }, { what: 'open_changes', rule: 'refuse', count: 1, paths: ['/offer'] }] }),
  checked({ found: found('hide', [...CONTENT_KINDS].reverse()) }),
  checked({ found: found('hide').map((finding) => ({ ...finding, count: 1 })) }),
  checked({ place: 'to_model', verdict: 'ask', found: [...found('hide', ['card']), ...found('ask', ['iban', 'phone'])] }),
  checked({ place: 'to_system', verdict: 'refuse', found: found('refuse', ['secret']) }),
  checked({ marks: CONTENT_MARKS.map((kind) => ({ kind, count: 1, paths: ['/a'], ...(kind === 'topic' && { by: 'Legal advice' }) })), raisesApproval: true }),
  checked({ place: 'to_system', verdict: 'refuse', marks: [{ kind: 'topic', count: 1, paths: [''], by: 'Legal advice' }] }),
  ...LEVELS.map((level) => checked({ place: 'input', harms: harms('note', level) })),
  checked({ harms: harms('ask'), raisesApproval: true }),
  checked({ place: 'to_system', verdict: 'refuse', checks: [{ check: 'Export control', says: 'refuse', reason: 'We send nothing to Atlantis' }, { check: 'Second', says: 'note', reason: null }] }),
  checked({ place: 'to_system', verdict: 'ask', checks: [{ check: 'Export control', says: 'ask', reason: '101 pieces' }, { check: 'Second', says: 'ask', reason: null, isAway: true }] }),
  checked({ place: 'input', found: found('hide', ['name']), checks: [{ check: 'Azure AI Language', says: 'note', reason: 'Person' }] }),
  checked({ place: 'input', checks: [{ check: 'Azure AI Language', says: 'note', reason: 'Person' }] }),
  checked({ place: 'to_system', verdict: 'ask', checks: [{ check: 'Export control', says: 'ask', reason: null, isAway: true }], gaps: [{ kind: 'outside_check_failed', by: 'Export control', count: 1 }] }),
  checked({ place: 'input', verdict: 'ask', harms: [...harms('ask').slice(3), ...harms('note', 'low').slice(0, 1)] }),
  checked({ place: 'to_system', verdict: 'refuse', found: found('hide', ['card']), harms: [...harms('refuse').slice(1, 3), ...harms('ask', 'medium').slice(3)] }),
  checked({ gaps: CONTENT_GAPS.map((kind) => ({ kind, count: 1, paths: ['/a'] })) }),
  // a model has judged the text by the rules in words: a ready one, and one of the area
  ...(['note', 'warn', 'ask', 'refuse'] as const).map((says) => checked({
    place: 'input', verdict: says === 'ask' || says === 'refuse' ? says : 'pass', judging: { asked: 3, calls: 1, costUsd: '0.0011', tookMs: 1100, without: null },
    checks: [{ check: 'Promises a return', says, reason: 'It promises a gain.', judged: { question: 'promises-return', rule: 'Nobody promises a return.', sets: ['finance'], severity: 'high', path: '', sentence: 'You will double your money.', words: 'double your money' } }],
  })),
  checked({
    place: 'to_system', verdict: 'refuse', judging: { asked: 1, calls: 0, costUsd: '0', tookMs: 0, without: null },
    checks: [{ check: 'Discounts, large ones', says: 'refuse', reason: null, judged: { question: null, rule: 'No discount over 20 percent.', sets: [], severity: 'critical', path: '/text', sentence: 'I give you 40 percent.', words: null } }, { check: 'Export control', says: 'ask', reason: '101 pieces' }],
  }),
  // who may not read the sentence, or comes after it was deleted, reads which rule it was. The first version is read like the second one
  ...([1, 2] as const).map((v) => ({ ...checked({
    place: 'input', verdict: 'ask',
    checks: [{ check: 'Discounts, large ones', says: 'ask', reason: null, judged: { question: null, rule: 'No discount over 20 percent.', sets: [], severity: 'high', path: '/text', sentence: '', words: null } }],
  }), v }) as RunEvent),
  checked({ place: 'input', judging: { asked: 1, calls: 1, costUsd: '0.0002', tookMs: 700, without: null } }),
  checked({ judging: { asked: 20, calls: 2, costUsd: '0.0042', tookMs: 2400, without: 'too_long' } }),
  checked({ found: found('note', ['iban']).map((one) => ({ ...one, severity: 'high' as const, follows: 'warn' as const })) }),
  { type: 'run.stopped', v: 1, stopId: 'stop-1', form: 'pause', person: 'person-2', reason: 'Ada Example has called.' },
  { type: 'run.stopped', v: 1, stopId: 'stop-1', form: 'end', person: 'person-2', reason: 'Ada Example has called.' },
  { type: 'run.stopped', v: 2, stopId: 'stop-1', form: 'pause', person: 'person-2', reason: 'Ada Example has called.', until: '2026-12-04T22:00:00.000Z', planned: false },
  { type: 'run.stopped', v: 2, stopId: 'stop-1', form: 'pause', person: 'person-2', reason: 'The ledger is repaired.', until: '2026-12-04T22:00:00.000Z', planned: true },
  { type: 'run.continued', v: 1, stopId: 'stop-1', person: 'system', reason: 'The planned time is over.' },
  { type: 'run.continued', v: 1, stopId: 'stop-1', person: 'person-2', reason: 'Ada Example has called.' },
  // since the second version it is told who said what is wrong, and the words of a problem are personal
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { ...problem, by: 'gateway' }, allowedBy: [] },
  // the system asked something back: a read goes on with the answer, so this is no refusal
  ...['pay', 'read'].map((requestKey): RunEvent => ({ type: 'action.refused', v: 2, requestKey, problem: { code: 'asks_back', message: `The system "freight" asks something back before it goes on. It says: "Which one?" ${howToAnswer({ state: 'task-1.1' })}`, by: 'system' }, allowedBy: [] })),
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'closed', message: 'The account of Ada Example is closed.', by: 'system' }, allowedBy: ['small-refund'] },
  // several things were odd about one letter, and the agent has heard all of them at once
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'of_somebody_else', message: '3 things are odd about this, and here is all of it.', details: { names: [{ path: '/text', value: '5 Oak Road' }], also: [{ code: 'other_language', details: { language: 'de' } }, { code: 'one_of_several' }] }, by: 'gateway' }, allowedBy: [] },
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'mixed_papers', message: '2 things are odd about this, and here is all of it.', details: { also: [{ code: 'strangers' }, { code: 'strangers' }] }, by: 'gateway' }, allowedBy: [] },
  // a check with a name said no: a server of the company, one without a reason for people, two at once, and one that nobody has named
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'content', message: 'The check "Export control" refuses this input.', details: { found: [], by: 'Export control', reason: 'We send nothing to Atlantis' }, by: 'gateway' }, allowedBy: [] },
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'content', message: 'The check "Export control" refuses this input.', details: { found: [{ kind: 'iban', count: 2 }], by: 'Export control' }, by: 'gateway' }, allowedBy: [] },
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'not_allowed', message: 'The company does not allow this.', details: { principal: 'agent:payer', decidedBy: ['pay'], errors: [], checks: [{ check: 'Who may see prices', reason: 'Only for the board' }, { check: 'Second', reason: null }] }, by: 'gateway' }, allowedBy: [] },
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'content', message: 'The input holds something that must not leave.', details: { found: [{ kind: 'iban', count: 2 }], by: null }, by: 'gateway' }, allowedBy: [] },
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'said_no', message: saidNoRefuses('write', [4, 12]), by: 'gateway' }, allowedBy: [] },
  { type: 'action.refused', v: 2, requestKey: 'pay', problem: { code: 'many_messages', message: messagesWords({ most: 3, over: 'refuse' }, { count: 5, from: [{ package: 'bills', count: 5 }] }), by: 'gateway' }, allowedBy: [] },
  { type: 'action.failed', v: 2, requestKey: 'pay', attemptId: null, problem: { code: 'no_answer', message: 'Ada Example cannot be reached.', by: null }, saw: null, allowedBy: [] },
  { type: 'action.unknown', v: 2, requestKey: 'pay', attemptId: 'attempt-1', problem: { code: 'timeout', message: 'No answer for 60 seconds.', by: null }, allowedBy: [] },
  { type: 'action.failed', v: 2, requestKey: 'read', attemptId: null, problem: { code: 'still_at_work', message: 'Run 7 of Ada Example is not over yet.', by: null }, saw: null, allowedBy: [] },
  ...['read', 'pay'].map((requestKey): RunEvent => ({ type: 'action.failed', v: 2, requestKey, attemptId: null, problem: { code: 'in_use', message: 'Ada Example has this file open.', by: 'system' }, saw: null, allowedBy: [] })),
  { type: 'step.finished', v: 2, step: 'read-letter', result: 'failed', output: null, problem: { code: 'made_up', message: 'Ada Example asked twice.', by: null }, observationIds: [] },
  { type: 'run.finished', v: 2, result: 'failed', output: null, problem: { code: 'made_up', message: 'Ada Example asked twice.', by: null }, costUsd: '0.01' },
  { type: 'approval.asked', v: 2, approvalId: 'approval-1', requestKey: 'pay', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'role:finance-lead', deadline, askedBy: 'refund-allowed' },
  // since there is an event for each word of a person: how many have to say yes, and what each of them said
  ...[1, 2].map((peopleNeeded): RunEvent => ({ type: 'approval.asked', v: 3, approvalId: 'approval-1', requestKey: 'pay', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'role:finance-lead', deadline, askedBy: 'refund-allowed', peopleNeeded })),
  said('yes', 2), said('yes', 1, null), said('yes', 0), said('no', 0),
  ...(['yes', 'no'] as const).flatMap((one) => [null, 'slack'].map((channel): RunEvent => ({ type: 'approval.taken_back', v: 1, approvalId: 'approval-1', requestKey: 'pay', person: 'person-2', said: one, channel }))),
  { ...decided('given', ['person-2', 'person-3']), v: 2 } as RunEvent,
  // since people may answer in a chat program: where they did
  ...['slack', 'teams', 'another-one', null].map((channel) => ({ ...said('yes', 1, null), v: 2, channel }) as RunEvent),
  ...[0, 1].map((moreNeeded) => ({ ...said('yes', moreNeeded, null), v: 3, channel: null, goesAt: '2026-12-08T08:00:00.000Z' }) as RunEvent), { ...said('yes', 0), v: 3, channel: 'slack', goesAt: null } as RunEvent,
  ...['teams', null].map((channel): RunEvent => ({ type: 'question.answered', v: 2, questionId: 'question-1', result: 'answered', answer: { address: 'Ada Example, 1 Example Street' }, person: 'person-3', channel })),
  // the run went back to read again: the action that found out, and one that is done for the second time
  { type: 'step.finished', v: 1, step: 'book', result: 'canceled', output: null, problem: { code: 'data_changed', message: 'This has changed since it was read: INV-1 status.', details: { readAgain: ['invoice'] } }, observationIds: [] },
  { type: 'step.finished', v: 1, step: 'read-letter/back-1', result: 'skipped', output: null, problem: null, observationIds: [] },
  ...(['done', 'failed', 'canceled', 'overdue'] as const).map((result): RunEvent => ({ type: 'run.finished', v: 1, result, output: { to: 'Ada Example' }, problem: result === 'failed' ? { code: 'max_turns', message: 'The agent needed more than 20 rounds.' } : null, costUsd: '0.01' })),
  // of a type that this version does not have
  { type: 'newer', v: 0, wrote: { type: 'weather.asked', v: 1 }, fields: { town: 'Exampletown' } } as unknown as RunEvent,
]
/** An event of which the object store has lost everything but that it happened. */
const LOST = { type: 'newer', v: 0, wrote: { type: 'weather.asked', v: 1 }, fields: {} } as unknown as RunEvent
const events = [...views(WAYS), ...views([LOST]).map((view) => ({ ...view, number: WAYS.length + 1, values: 'lost' as const }))]

/** The fields that the Runtime marks as personal, wherever they are (`record/event-schemas.ts`), and how they come without their value. */
const EMPTY: Record<string, unknown> = { input: {}, headers: {}, output: null, reason: '', title: '', answer: null, decisions: [], saw: null, where: '', words: '', sources: [], fields: [], notUsed: [], documents: [], name: '', there: '', folder: null, record: null, address: null, program: '', files: [], judges: [], errors: '', was: '', now: '', values: {}, text: null, data: null, jobs: [], missing: [], part: '' }
/** The event as somebody without the right to the data gets it. */
function emptied(event: RunEvent): RunEvent {
  // the answer to a question is a value of the case, and a yes or a no is not; the name of a file says who it is about, and how many words are in it does not; nor how many rows a source gave
  const isPersonal = (field: string) => (field in EMPTY && !(event.type === 'approval.said' && field === 'answer') && event.type !== 'file.read' && event.type !== 'database.put_together') || (event.type === 'plan.made' && field === 'why') || ((event.type === 'file.given' || event.type === 'file.came' || event.type === 'file.sent' || event.type === 'file.made' || event.type === 'file.written' || event.type === 'file.deleted') && field === 'name') || (event.type === 'case.given_out' && ['digest', 'file', 'note'].includes(field))
  const fields = Object.entries(event).map(([field, value]) => [field, isPersonal(field) ? (Array.isArray(value) ? [] : field in EMPTY ? EMPTY[field] : '') : value])
  if (event.type === 'computer.acted') return { ...event, on: null, with: null, why: null, says: null, page: null, file: null }
  if (event.type === 'workbench.did') return { ...event, on: null, with: null, folder: null, says: null, output: null, refused: [] }
  if (event.type === 'file.given' && event.v === 2) return { ...event, name: '', field: '', link: event.link && { ...event.link, path: '' } }
  if (event.type === 'text.translated') return { ...event, texts: [] }
  // since their second version, of a problem too
  const problem = event.v === 2 && 'problem' in event && event.problem ? { problem: { code: event.problem.code, by: event.problem.by, message: '' } } : {}
  const drawn = event.type === 'file.written' && event.v === 2 && event.drawn ? { drawn: { ...event.drawn, words: null } } : {}
  return { ...Object.fromEntries(fields), ...problem, ...drawn } as unknown as RunEvent
}

describe('every event has a sentence in every language', () => {
  test('the examples have every type and every version', () => {
    expect([...new Set(events.map(({ event }): string => `${event.type} v${event.v}`))].sort()).toEqual([...(EVENT_NAMES as string[]), 'newer v0'].sort())
  })

  for (const language of LANGUAGES) {
    test(`${language}`, () => {
      const words = wordsFor(language, events)
      const said = events.map((view) => {
        const { text, tone, facts } = sentenceOf(view, around(view), words)
        return [`${view.event.type}: ${text}`, `(${tone})`, ...facts.map((fact) => `${fact.label}: ${fact.values.map(({ name, value }) => (name ? `${name} ${value}` : value)).join(' · ')}`)].join('\n    ')
      })
      for (const text of said) expect(text).not.toMatch(/\{\{|runs\.|undefined|null|\s\n|\.\.|“”|„“/)
      expect(said).toMatchSnapshot()
    })
  }

  test('a missing text is found: without any one of them, some sentence cannot be made', () => {
    // what stands in a fact or a word of the pages is not a sentence
    const keys = Object.keys(LOCALES.de).filter((key) => /^runs\.(story|content\.(kind|mark|gap)|code)\./.test(key))
    const ofTheStory = /^runs\.story\.(rounds_|items|loop|branches|helper$|helpers|workers|item$|round$|chosen|stepOpen)/
    // an event that never reads a text is the same without it, so each text is taken away from those alone that read it
    const readers = new Map<string, typeof events>()
    for (const view of events) {
      const read = new Set<string>()
      const watched = new Proxy(LOCALES.de, { get: (texts, key: string) => { read.add(key); return texts[key] } })
      sentenceOf(view, around(view), new Words(makeTexts('de', watched), NAMES, wordsFor('de', events).times))
      for (const key of read) readers.set(key, [...(readers.get(key) ?? []), view])
    }
    const notFound: string[] = []
    for (const key of keys) {
      if (ofTheStory.test(key)) continue
      const { [key]: _, ...lacking } = LOCALES.de
      const words = new Words(makeTexts('de', lacking), NAMES, wordsFor('de', events).times)
      try {
        for (const view of readers.get(key) ?? []) sentenceOf(view, around(view), words)
        notFound.push(key)
      } catch (err) {
        expect(String(err)).toContain('There is no text')
      }
    }
    expect(notFound).toEqual([])
  })

  test('each reason of the gateway has its text in every language, and so have an agent that says it does not know, an answer that nobody let go on, a plan that came to nothing, and what systems and steps say most', () => {
    const said = ['asks_back', 'connection_lost', 'no_answer', 'not_reachable', 'server_error', 'settings_away', 'sign_in_needed', 'system_away', 'timeout', 'too_many_calls']
    const ofSteps = ['action_unknown', 'budget_over', 'budget_reached', 'internal', 'model_unavailable', 'run_canceled', 'run_failed']
    // what a system of the company, a website and an answer of a model go wrong with most: a code in brackets tells nobody anything
    const ofSystems = [
      'answer_invalid', 'bad_answer', 'bad_connection', 'bad_operation', 'bad_secret', 'day_used_up', 'error_in_answer', 'expression',
      'in_use', 'items_failed', 'merged_into', 'no_connection', 'no_secret', 'not_found', 'overdue', 'person_needed', 'read_only', 'redirected',
      'right_missing', 'server_refused', 'sign_in_not_possible', 'site_not_allowed', 'still_at_work', 'too_large', 'value_not_allowed', 'version_changed',
    ]
    // what a knowledge base says to a step that brings it a document
    const ofBases = ['bad_key', 'base_deleted', 'base_not_open', 'kept_of_a_person', 'not_in_time', 'not_its_document', 'person_not_allowed', 'refused_by_owner', 'stands_outside', 'taken_out', 'unreadable']
    const codes = [...REFUSALS, 'off_topic', 'no_sense', 'not_known', 'not_sourced', 'nothing_done', 'plan_refused', 'not_wanted', ...said, ...ofSteps, ...ofSystems, ...ofBases]
    for (const language of LANGUAGES) for (const code of codes) expect([language, code, Object.hasOwn(LOCALES[language], `runs.problem.${code}`)]).toEqual([language, code, true])
    expect(Object.keys(LOCALES.en).filter((key) => key.startsWith('runs.problem.')).sort()).toEqual(codes.map((code) => `runs.problem.${code}`).sort())
  })
})

test('a page that was opened before the Runtime was replaced tells an event, a way to start and an end that it does not know as what they are, and goes on', () => {
  const newer = [
    { type: 'weather.asked', v: 1, step: 'look', town: 'Exampletown' },
    { type: 'run.started', v: 1, workflow: 'refund', release: 'release-1', startedBy: { kind: 'weather', id: 'storm' }, input: {} },
    { type: 'run.finished', v: 1, result: 'rained_off', output: null, problem: null },
  ] as unknown as RunEvent[]
  for (const language of LANGUAGES) {
    const events = views(newer)
    const index = indexRun(events, NAMES)
    const words = wordsFor(language, events)
    expect(newer.map((event) => sentenceOf({ event, actor: person, at: deadline }, index, words))).toEqual(['weather.asked', 'run.started', 'run.finished'].map((type) => ({ text: makeTexts(language, LOCALES[language]).t('runs.story.newer', { type }), tone: 'plain', facts: [] })))
  }
})

test('an event of which the object store has lost everything says that it happened, and not that a newer version wrote it', () => {
  for (const language of LANGUAGES) {
    const { text } = sentenceOf({ event: LOST, actor: person, at: deadline, values: 'lost' }, indexRun(events, NAMES), wordsFor(language, events))
    expect(text).toBe(makeTexts(language, LOCALES[language]).t('runs.story.lost', { type: 'weather.asked' }))
  }
})

test('whoever is asked by name stands there with the name, and with the address when nobody knows one', () => {
  const asked = (role: string) => sentenceOf(views([{ type: 'question.asked', v: 1, questionId: 'question-1', step: 'ask', title: 'Connect your account', role, deadline }])[0]!, other, wordsFor('en', events)).text
  expect(asked('person:person-3')).toStartWith(`${NAMES.people['person-3']} was asked a question`)
  expect(asked('person:mia@acme.test')).toStartWith('mia@acme.test was asked a question')
  expect(asked('role:finance-lead')).toStartWith('“finance lead” was asked a question')
})

describe('the values of the case', () => {
  test('are never in a sentence, and always beside it', () => {
    for (const view of events) {
      const { text, facts } = sentenceOf(view, other, wordsFor('en', events))
      expect(text).not.toContain('Ada')
      if (view.event.type !== 'step.finished' && JSON.stringify(view.event).includes('Ada')) expect([view.event.type, JSON.stringify(facts).includes('Ada')]).toEqual([view.event.type, true])
    }
  })

  test('without the right to them, or when they were deleted, the sentence is the same and no value is there', () => {
    const none = { action: (requestKey: string) => { const request = requests.get(requestKey); return request && (emptied(request) as typeof request) }, wasUnknown, isOtherModel: (event: RunEvent) => JSON.stringify(event) === JSON.stringify(back) }
    for (const language of LANGUAGES) {
      const words = wordsFor(language, events)
      for (const view of events) {
        const event = emptied(view.event as RunEvent)
        const without = sentenceOf({ ...view, event }, { ...none, repeats: isFirst(view) ? event as RunEvent : null }, words)
        expect(without.text).toBe(sentenceOf(view, around(view), words).text)
        expect(JSON.stringify(without)).not.toContain('Ada')
        expect(JSON.stringify(without)).not.toContain('300.00')
      }
    }
  })
})

test('a search in a knowledge base has the way to what it found, for whoever may see the answer and look there', () => {
  const [done] = views([{ type: 'action.done', v: 1, requestKey: 'read', receipt: 'O-1', output: 'x', allowedBy: [], saw: null }])
  const [writes] = views([{ type: 'action.done', v: 1, requestKey: 'pay', receipt: 'R-1', output: 'x', allowedBy: [], saw: null }])
  const looks: RunNames = { ...NAMES, searches: { 'get-invoice': (receipt: string) => `/bases/rules/test?receipt=${receipt}`, 'book-refund': () => '/never' } }
  const links = (view: RunEventView, names: RunNames = looks) => sentenceOf(view, other, wordsFor('en', events, names)).facts.flatMap(({ label, pages = [] }) => pages.map((page) => ({ label, ...page })))
  const link = { is: 'search' as const, label: 'Knowledge base', name: 'What did it find?', to: '/bases/rules/test?receipt=O-1' }
  expect(links(done!)).toEqual([link])
  // the answer is too long to be shown here, and the test page shows all of it
  expect(links({ ...done!, values: 'too_large' })).toEqual([link])
  for (const values of ['hidden', 'other_person', 'conversation', 'deleted'] as const) expect([values, links({ ...done!, values })]).toEqual([values, []])
  // an action is no search, whatever its name, and without a base that one may ask there is no way
  expect(links(writes!)).toEqual([])
  expect(links(done!, NAMES)).toEqual([])
  for (const id of ['constructor', 'toString']) expect(links(done!, { ...NAMES, searches: { [id]: () => '/never' } })).toEqual([])
})

test('a search for one day says for which one, and what did not hold on it', () => {
  const found = { address: 'https://docs.acme.test/terms', version: '1.0', changedAt: null, approval: null, on: '2026-12-28' }
  const event = { type: 'action.done', v: 7, requestKey: 'read', receipt: 'O-1', output: [], allowedBy: [], saw: null, notes: [], used: null, before: false, leaves: null, documents: [
    { ...found, page: 'old', title: 'Terms of 2026', why: null }, { ...found, page: 'new', title: 'Terms of 2027', why: 'not_now' }, { ...found, page: 'draft', title: 'A draft', why: 'not_approved' },
  ] } as RunEvent
  const said = (language: 'en' | 'de') => JSON.stringify(sentenceOf({ event, actor: person, at: deadline }, indexRun(events, NAMES), wordsFor(language, events)).facts)
  for (const words of ['Nobody has approved it for decisions · version 1.0 · searched for Monday, 28 December 2026', '"Terms of 2027","value":"It does not hold on Monday, 28 December 2026"', '"A draft","value":"Nobody has approved it']) expect(said('en')).toContain(words)
  for (const words of ['gesucht für Montag, 28. Dezember 2026', 'Es gilt nicht am Montag, 28. Dezember 2026']) expect(said('de')).toContain(words)
})

test('what is said about one file of thirty names it, for whoever may read the names', () => {
  const about: RunEvent[] = [
    { type: 'file.read', v: 1, file: 'file-1', pages: 1, words: 12, unsure: 0, unread: 0 },
    { type: 'file.read', v: 2, file: 'file-1', why: 'password', holds: [{ what: 'files', count: 1 }], noticed: [], recognised: null },
    { type: 'file.rows', v: 1, step: 'read-letter', file: 'file-1', result: 'ordered', sheet: null, rows: 3 },
    { type: 'file.corrected', v: 1, file: 'file-1', page: 2, word: 7, was: 'l2', now: '12' },
    { type: 'file.page_read', v: 1, file: 'file-1', page: 2, reader: 'here', model: null, pieces: 3, unsure: 0, why: null, costUsd: '0' },
    { type: 'file.piece_corrected', v: 1, file: 'file-1', page: 2, piece: 1, kind: 'signature', was: { kind: 'signature', isThere: true }, now: null },
    { type: 'file.reading_asked', v: 1, file: 'file-1', level: 'everything', page: null, pages: 3 },
    { type: 'file.shown', v: 1, step: 'read-letter', file: 'file-1', pages: [1], unread: [], covered: 0 },
  ]
  const told = (first: RunEvent, language: 'en' | 'de' = 'en') => {
    const all = views([first, ...about])
    const index = indexRun(all, NAMES)
    return all.slice(1).map((view) => sentenceOf(view, index, wordsFor(language, all)).facts.filter(({ label }) => label === (language === 'en' ? 'File' : 'Datei')).flatMap(({ values }) => values.map(({ value }) => value)))
  }
  const given: RunEvent = { type: 'file.given', v: 1, file: 'file-1', field: 'papers.7', name: 'claim.zip', mediaType: 'application/zip', size: 2_938, digest: 'd', lookedBy: null }
  expect(told(given)).toEqual(about.map(() => ['claim.zip']))
  expect(told(given, 'de')).toEqual(about.map(() => ['claim.zip']))
  expect(told({ type: 'file.came', v: 1, requestKey: 'read', connection: 'archive', file: 'file-1', field: 'find.file', name: 'contract.pdf', mediaType: 'application/pdf', size: 9, digest: 'd', lookedBy: null })).toEqual(about.map(() => ['contract.pdf']))
  // without the right to it, the name is empty, and a file of another run has none here
  expect(told({ ...given, name: '' })).toEqual(about.map(() => []))
  expect(told({ ...given, file: 'file-2' })).toEqual(about.map(() => []))
})

test('a page of the web that was read has the way to it, once, and a document of a knowledge base the way to the one of then', () => {
  const document = (title: string, address: string) => ({ page: title, title, address, version: 'unknown', changedAt: null, why: null, approval: null })
  const base = 'http://127.0.0.1:4150/areas/finance/knowledge-bases/rules/document?name=returns&version=2'
  const [found] = views([{ type: 'action.done', v: 3, requestKey: 'read', receipt: 'O-1', output: 'x', allowedBy: [], saw: null, notes: [], documents: [
    document('Opening hours', 'https://customs.example.test/hours'), document('Opening hours', 'https://customs.example.test/hours'), document('Returns', base),
    document('A trick', 'javascript:alert(1)'), document('No place', ''),
  ] }])
  const facts = sentenceOf(found!, other, wordsFor('en', events)).facts
  expect(facts.flatMap(({ outside = [] }) => outside.map(({ name, url }) => [name, url.href]))).toEqual([['Opening hours', 'https://customs.example.test/hours']])
  expect(facts.flatMap(({ pages = [] }) => pages)).toEqual([{ name: 'Returns', to: 'areas/finance/knowledge-bases/rules/document?name=returns&version=2' }])
})

test('a table in which several rows fit: which ones, what each gave, and which ones a more important row left behind', () => {
  const said = (event: RunEvent, language: 'en' | 'de' = 'en') => {
    const [view] = views([event])
    const { text, facts } = sentenceOf(view!, other, wordsFor(language, [view!]))
    return [text, ...facts.slice(0, 1).map(({ label, values }) => [label, ...values.map(({ name, value }) => (name === '' ? value : `${name}: ${value}`))])]
  }
  expect(said(together({}))).toEqual(['2 rows of the rule “delay-points” fitted: “late” and “very-late”.', ['What each row gave', 'late: 10', 'very-late: 30']])
  expect(said(together({}), 'de')).toEqual(['2 Zeilen der Regel „delay-points“ passten: „late“ und „very-late“.', ['Was jede Zeile ergab', 'late: 10', 'very-late: 30']])
  expect(said(together({ rows: ['late'], gives: null }))[0]).toBe('One row of the rule “delay-points” fitted: “late”.')
  expect(said(together({ rows: [], gives: [], output: { points: 0 } }))[0]).toBe('No row of the rule “delay-points” fitted.')
  expect(said(together({ row: 'very-late', rows: ['very-late', 'late'] }))).toEqual(['The rule “delay-points” decided by its row “very-late”.', ['Fitted too', '“late”']])
  expect(said(together({ rows: Array.from({ length: 12 }, (_, at) => `row-${at + 1}`), gives: null }))[0]).toBe('12 rows of the rule “delay-points” fitted: “row-1”, “row-2”, “row-3”, “row-4”, “row-5”, “row-6”, “row-7”, “row-8”, and 4 more.')
})

test('a table with variants: which one decided, by which value it was chosen, and what the package says about it and its row', () => {
  const rules = {
    'refund-by-country': {
      title: 'Which refund needs a person?', notes: { medium: 'The head of finance looks at it.', large: 'More than one month of the budget.' },
      variants: { by: { field: 'customer.region', title: 'Region' }, of: { austria: { title: 'Austria', note: 'A small team.', notes: { medium: 'Austria asks its own people.' } } } },
    },
  }
  const said = (more: object, { language = 'en', values }: { language?: 'en' | 'de'; values?: 'hidden' } = {}) => {
    const [view] = views([byVariant(more)])
    // without the right to the values of the case, they are not in the event
    const shown = values ? { ...view!, values, event: { ...view!.event, input: {}, output: {} } as unknown as RunEvent } : view!
    const { text, facts } = sentenceOf(shown, other, wordsFor(language, [view!], { ...NAMES, rules }))
    return [text, ...facts.flatMap(({ label, values: all }) => (/Variant/i.test(label) ? [`${label}: ${all.map(({ name, value }) => (name === '' ? value : `${name} ${value}`)).join()}`] : []))]
  }
  expect(said({})).toEqual(['The rule “Which refund needs a person?”, in its variant “Austria”, decided by its row “medium”: Austria asks its own people.', 'The variant was chosen by: Region AT', 'About this variant: A small team.'])
  expect(said({}, { language: 'de' })).toEqual(['Die Regel „Which refund needs a person?“, in ihrer Variante „Austria“, hat mit ihrer Zeile „medium“ entschieden: Austria asks its own people.', 'Die Variante wurde gewählt nach: Region AT', 'Über diese Variante: A small team.'])
  // a row that the variant leaves as it is has the note of the basis
  expect(said({ row: 'large' })[0]).toBe('The rule “Which refund needs a person?”, in its variant “Austria”, decided by its row “large”: More than one month of the budget.')
  expect(said({ variant: null, input: { amount: '450.00', customer: { region: 'US' } } })).toEqual(['The rule “Which refund needs a person?”, in its basis, decided by its row “medium”: The head of finance looks at it.', 'The variant was chosen by: Region US'])
  expect(said({ variant: null, input: { amount: '450.00' } })).toEqual(['The rule “Which refund needs a person?”, in its basis, decided by its row “medium”: The head of finance looks at it.'])
  expect(said({ row: 'otherwise' })[0]).toBe('No row of the rule “Which refund needs a person?”, in its variant “Austria”, fitted, so what it says for all other cases holds.')
  expect(said({ row: null, rows: ['small', 'medium'] })[0]).toBe('2 rows of the rule “Which refund needs a person?”, in its variant “Austria”, fitted: “small” and “medium”.')
  // the value of the case stands only where the person may read it, and the variant is no such value
  expect(said({}, { values: 'hidden' })).toEqual(['The rule “Which refund needs a person?”, in its variant “Austria”, decided by its row “medium”: Austria asks its own people.', 'About this variant: A small team.'])
  // a variant that the package has no more, and one that is called like a part of the language
  expect(said({ variant: 'constructor' })[0]).toStartWith('The rule “Which refund needs a person?”, in its variant “constructor”, decided')
})

test('a program that ran in an account outside of the network says where, and one in the own box says nothing of it', () => {
  const at = (language: 'en' | 'de', result: string, way: string | null): string[] =>
    sentenceOf(views([ended(result, { way })])[0]!, other, wordsFor(language, events)).facts.filter(({ label }) => label === (language === 'en' ? 'Runs at' : 'Läuft bei')).flatMap(({ values }) => values.map(({ value }) => value))
  for (const result of ['done', 'failed', 'broke_off', 'lost']) {
    expect(at('en', result, 'e2b')).toEqual(['E2B, outside of your network'])
    expect(at('de', result, 'e2b')).toEqual(['E2B, außerhalb Ihres Netzes'])
    for (const own of ['gvisor', 'container', null]) expect(at('en', result, own)).toEqual([])
  }
})

test('what the Runtime itself does on a workbench has somebody who did it, too', () => {
  const [fetched] = views([[{ kind: 'system' }, worked({ act: 'fetch_repository', on: 'acme/shop' })]])
  expect(sentenceOf(fetched!, other, wordsFor('en', events)).text).toBe('The Runtime did this on the workbench: fetch a repository.')
  expect(sentenceOf(fetched!, other, wordsFor('de', events)).text).toMatch(/^Die Runtime hat das an der Werkbank getan: /)
})

test('names that nobody knows are said by their ids, and an id cannot be a part of the language', () => {
  const words = wordsFor('en', events, NO_NAMES)
  const said = events.map((view) => sentenceOf(view, other, words).text)
  expect(said[0]).toBe('person-1 started “refund”.')
  expect(said).toContain('“read-letter” is done.')
  const [strange] = views([{ type: 'step.started', v: 1, step: 'constructor', kind: 'agent' }])
  expect(sentenceOf(strange!, other, words).text).toBe('“constructor” began.')
  const [row] = views([rule({ row: 'toString' })])
  expect(sentenceOf(row!, other, wordsFor('en', events)).text).toBe('The rule “When a refund is allowed” decided by its row “toString”.')
})

/** What two packages say of each other in their records (docs/agents/other-packages.md). */
const OTHERS = { others: { 'new-offer': { title: 'New offers', workflows: { offer: 'Write an offer' }, agents: { writer: 'Writer' } }, 'credit-check': { title: 'Credit check', workflows: { check: 'Check the customer' }, agents: { expert: 'Credit expert' } } } }

test('a run that another package has started says which one, and which of its agents asked', () => {
  const began = (startedBy: object): RunEvent => ({ type: 'run.started', v: 2, workflow: 'refund', startedBy: { kind: 'workflow', id: 'offer', package: 'new-offer', ...startedBy }, input: {}, headers: {} })
  const said = (startedBy: object, language: 'en' | 'de', names: RunNames = { ...NAMES, ...OTHERS }) => {
    const told = views([began(startedBy)])
    return sentenceOf(told[0]!, other, wordsFor(language, told, names)).text
  }
  expect(said({}, 'en')).toBe('“Write an offer” of the package “New offers” started “Refund a customer”.')
  expect(said({}, 'de')).toBe('„Write an offer“ aus dem Paket „New offers“ hat „Refund a customer“ gestartet.')
  expect(said({ agent: 'writer' }, 'en')).toBe('“Writer” of “New offers” asked “Refund a customer”.')
  expect(said({ agent: 'writer' }, 'de')).toBe('„Writer“ von „New offers“ hat „Refund a customer“ gefragt.')
  // the release of the other one cannot be read any more
  expect(said({ agent: 'writer' }, 'en', NAMES)).toBe('“writer” of “new-offer” asked “Refund a customer”.')
  expect(said({}, 'en', { ...NAMES, others: {} })).toBe('“offer” of the package “new-offer” started “Refund a customer”.')
})

test('the first event says which releases of other packages the run has chosen, and where it found none', () => {
  const told = views([{ type: 'run.started', v: 2, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: {}, headers: {}, uses: [{ package: 'credit-check', range: '^3.2', version: '3.2.0', digest: 'd' }, { package: 'gone', range: '~1.0', problem: 'There was none.' }] }])
  const { text, facts } = sentenceOf(told[0]!, other, wordsFor('en', told, { ...NAMES, ...OTHERS }))
  expect(text).toBe('Mia Member started “Refund a customer”.')
  expect(facts).toContainEqual({ label: 'Other packages', values: [{ name: 'Credit check', value: '3.2.0' }, { name: 'gone', value: 'none fits ~1.0' }] })
  // two steps ask for the same release in two ways: it is one
  const [one, none] = [{ package: 'credit-check', version: '3.2.0' }, { package: 'gone', version: null }]
  expect(eachOnce([{ ...one, range: '^3.2' }, { ...none, range: '~1.0' }, { ...one, range: '^3.2.0' }, { ...none, range: '^2.0' }, { ...none, range: '~1.0' }, { ...one, range: '3.1.0', version: '3.1.0' }]).map(({ range }) => range)).toEqual(['^3.2', '~1.0', '^2.0', '3.1.0'])
})

test('an agent of another package has its own name and that of its package, and its run is one step away', () => {
  const step = 'assess/credit-check.expert/1'
  const told = views([begin('assess', 'agent'), [{ kind: 'agent', id: 'letter-reader' }, { type: 'helper.asked', v: 1, step, helper: 'credit-check/expert', input: { customerId: 'C-1' }, handsOver: [] }], end(step)])
  const names: RunNames = { ...NAMES, ...OTHERS, started: { [step]: '/areas/finance/runs/run-2', assess: '/areas/finance/runs/run-3' } }
  const words = wordsFor('en', told, names)
  const [first, asked, done] = told.map((view) => sentenceOf(view, other, words))
  expect(asked!.text).toBe('“Letter reader” asked “Credit expert” of “Credit check” for help.')
  expect(asked!.facts.at(-1)).toEqual({ label: 'Its run', values: [], pages: [{ name: 'Open the run in the other package', to: '/areas/finance/runs/run-2', is: 'run' }] })
  expect(done!.text).toBe('“Credit expert” of “Credit check” is done.')
  // of a flow, the step itself leads there
  expect(first!.facts).toContainEqual({ label: 'Its run', values: [], pages: [{ name: 'Open the run in the other package', to: '/areas/finance/runs/run-3', is: 'run' }] })
  const [over] = views([end('assess')])
  expect(sentenceOf(over!, other, words).facts).toContainEqual(first!.facts.at(-1)!)
  // the question to an agent leads there, and its answer does not say it again
  expect(done!.facts.some(({ pages }) => pages)).toBe(false)
  expect(sentenceOf(told[1]!, other, wordsFor('en', told)).facts.some(({ pages }) => pages)).toBe(false)
  // it stands below the agent that asked, as every helper
  expect(placeOf(step)).toMatchObject({ callerKey: 'assess', id: 'credit-check.expert' })
})

test('our own check of the rules in words has its name and its reason in both languages, and one of the company keeps its own', () => {
  const event = checked({ place: 'to_system', verdict: 'ask', checks: [{ check: 'rules in words', says: 'ask', reason: 'The model that judges the text gave no answer.', isAway: true }, { check: 'exports', says: 'ask', reason: 'Look at it.' }] })
  const [view] = views([event])
  const of = (language: 'en' | 'de') => {
    const { text, facts } = sentenceOf(view!, other, wordsFor(language, [view!]))
    return `${text} ${JSON.stringify(facts)}`
  }
  expect(of('en')).toContain('“rules in words”')
  expect(of('de')).toContain('„Regeln in Worten“')
  expect(of('de')).toContain('{"name":"Regeln in Worten","value":"Das Modell, das den Text beurteilt, hat nicht geantwortet."}')
  expect(of('de')).toContain('{"name":"exports","value":"Look at it."}')
})

test('a text of somebody else stays one line and brings no text of ours with it', () => {
  const words = wordsFor('en', events, { ...NAMES, people: { 'person-1': 'Mia {{workflow}} $t(runs.yes)' } })
  expect(sentenceOf(events[0]!, other, words).text).toBe('Mia {{workflow}} $t(runs.yes) started “Refund a customer”.')
  const two = wordsFor('en', events, { ...NAMES, workflows: { refund: 'Refund\n\n  a customer' } })
  expect(sentenceOf(events[0]!, other, two).text).toBe('Mia Member started “Refund a customer”.')
})

test('long and nested values are cut, and it is said how many are left out', () => {
  const words = wordsFor('en', events)
  const fact = words.fact('runs.fact.input', { a: 'x'.repeat(1000), b: { c: true, d: null, e: [1, 2, 3], f: [], g: [{ h: 'one' }, { h: 'two' }] }, i: 0, j: '', k: 'last' })!
  expect(fact.values[0]!.value).toHaveLength(301)
  expect(fact.values.slice(1)).toEqual([
    { name: 'b.c', value: 'yes' }, { name: 'b.d', value: 'nothing' }, { name: 'b.e', value: '1, 2, 3' }, { name: 'b.f', value: 'nothing' }, { name: 'b.g 1.h', value: 'one' }, { name: 'b.g 2.h', value: 'two' }, { name: 'i', value: '0' },
  ])
  expect(fact.more).toBe('and 2 more values')
  expect(words.fact('runs.fact.input', null)).toBeNull()
  expect(words.fact('runs.fact.input', {})).toBeNull()
  expect(words.fact('runs.fact.output', false)!.values).toEqual([{ name: '', value: 'no' }])
})
