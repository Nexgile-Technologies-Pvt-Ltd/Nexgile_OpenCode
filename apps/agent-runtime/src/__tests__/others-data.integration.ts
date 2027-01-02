/**
 * Who reads what a run has read with the own access of a person (KDL-4): this person and auditors, and no operator. Through HTTP, with a real
 * release, the real store and the real record.
 */
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { addMadeFile, moveRun, sha256, startStep } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, readBefore, unknownResult } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { addEvents, recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

/** What stood in the mailbox of Ivan. Nobody but Ivan and an auditor may find it in any answer. */
const MAIL = 'MARKER-MAIL'
/** What the application has read with its own account, or a person has typed: an operator may see it. */
const INVOICE = 'MARKER-INVOICE'

let t: TestInstallation
let program: Program
let release: { id: string; package: string }
const who = {} as Record<'operator' | 'auditor' | 'builder' | 'ivan' | 'key of an operator' | 'key of an auditor' | 'finance-lead' | 'finance-head', TestCaller>
beforeAll(async () => {
  t = await createInstallation(withFeatures('runs', 'quality'))
  program = await t.start({ parts: () => [] })
  for (const role of ['operator', 'auditor', 'builder', 'finance-lead', 'finance-head'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  who.ivan = await addPerson(program, 'Ivan', { finance: ['operator'] })
  who['key of an operator'] = await addKey(program, 'finance', 'operator')
  who['key of an auditor'] = await addKey(program, 'finance', 'auditor')
  const own = `id: get-mail
title: Read a mail
connection: mailbox
state: approved
source: { kind: service, ref: mailbox }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
call: { method: GET, path: "/mails/{mailId}" }
input: { type: object, properties: { mailId: { type: string, maxLength: 100 } }, required: [mailId] }
output: { type: object, properties: { text: { type: string } }, required: [text] }
`
  const sends = `id: send-mail
title: Send a mail
object: invoice
connection: mailbox
state: approved
source: { kind: service, ref: mailbox }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
call: { method: POST, path: /mails, body: { mailId: "\${input.mailId}" } }
input: { type: object, properties: { mailId: { type: string, maxLength: 100 } }, required: [mailId] }
effect: final
undo: null
key: ["\${input.mailId}"]
key_sent_as: none
check: { read: get-mail, expect: "len(\${output.text}) > 0" }
limit: { max: none, reason: Nothing is counted }
approval: { when: never, reason: Everybody may }
`
  release = { package: 'refund', id: await installedRelease(program, { change: { 'connections.yaml': ['    access: itself\n', '    access: itself\n  mailbox: { kind: http, title: Mailbox, access: person }\n'] }, add: { 'ontology/reads/get-mail.yaml': own, 'ontology/actions/send-mail.yaml': sends } }) }
}, 30_000)
afterAll(() => t?.drop())

const step = (key: string, output: JsonObject | null, observationIds: string[], problem: { code: string; message: string } | null = null): RunEvent => ({ type: 'step.finished', v: 1, step: key, result: problem ? 'failed' : 'done', output, problem, observationIds })
const rule = (key: string, input: JsonObject): RunEvent => ({ type: 'rule.decided', v: 1, step: key, rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input, output: { allowed: true, because: input } })
const started: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'ivan' }, input: { invoiceId: 'INV-1', letter: 'It is broken.' } }
const finished = (output: JsonObject): RunEvent => ({ type: 'run.finished', v: 1, result: 'done', output, problem: null, costUsd: '0.01' })

const get = (path: string, caller: TestCaller) => call(program, caller, 'GET', `/api/v1/areas/finance${path}`)
/** What became of the values of each event, in its order, without those that have none. */
async function told(run: string, caller: TestCaller): Promise<string[]> {
  const { status, body } = await get(`/runs/${run}/events`, caller)
  expect(status).toBe(200)
  return body.events.flatMap(({ event, values }: { event: { type: string; step?: string; requestKey?: string }; values: string }) => (values === 'shown' ? [] : [`${event.type} ${event.step ?? event.requestKey?.split('/')[1] ?? ''} ${values}`.replace('  ', ' ')]))
}
const wholeOf = async (paths: string[], caller: TestCaller) => (await Promise.all(paths.map((path) => get(path, caller)))).map(({ body }) => (typeof body === 'string' ? body : JSON.stringify(body))).join('\n')

/** Ivan's mail, an invoice that was read for Ivan with the account of the application, two rules, and an action. */
async function runForIvan(more: Partial<Parameters<typeof recordedRun>[1]> = {}): Promise<string> {
  const run = await recordedRun(program, { release, isOver: false, events: [started], ...more })
  const mail = await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', input: { mailId: 'm-1' }, forPerson: who.ivan.id, receipt: `mail-${run}`, step: 'mail' })
  const invoice = await readBefore(program, run, { text: INVOICE }, { forPerson: who.ivan.id, receipt: `invoice-${run}`, step: 'invoice' })
  await addEvents(program, await scopeOf(program, run), [
    step('mail', { text: MAIL }, [mail]), step('invoice', { text: INVOICE }, [invoice]),
    rule('both', { mail: MAIL, invoice: INVOICE }), step('both', { allowed: true, because: MAIL }, [invoice, mail]),
    rule('one', { invoice: INVOICE }), step('one', { allowed: true }, [invoice]),
    step('broken', null, [mail], { code: 'no_branch', message: 'No branch of this step fits.' }),
    finished({ text: MAIL }),
  ])
  return run
}
const HIDDEN = (run: string) => [`action.done mail-${run} other_person`, 'step.finished mail other_person', 'rule.decided both other_person', 'step.finished both other_person', 'step.finished broken other_person', 'run.finished other_person']

describe('a run that has read something with the own access of a person', () => {
  let run: string
  beforeAll(async () => {
    run = await runForIvan()
  })

  test.each(['operator', 'key of an operator'] as const)('%s: reads what happened, and neither the answer nor what rests on it', async (name) => {
    expect(await told(run, who[name])).toEqual(HIDDEN(run))
    const all = await wholeOf([`/runs/${run}`, `/runs/${run}/events`, `/runs/${run}/export`, '/runs'], who[name])
    expect(all).not.toContain(MAIL)
    // what was read with the account of the application, for the same person, is there, with the rule that only rests on it
    expect(all.split(INVOICE).length).toBeGreaterThan(4)
    const { events } = (await get(`/runs/${run}/events`, who[name])).body
    // who asked for what, the rule that decided, and why something failed
    expect(events[1].event).toMatchObject({ type: 'action.asked', tool: { id: 'get-mail' }, forPerson: who.ivan.id, input: { mailId: 'm-1' } })
    expect(events.find(({ event }: { event: RunEvent }) => event.type === 'rule.decided').event).toMatchObject({ step: 'both', rule: 'refund-allowed', row: 'over-250', input: {}, output: {} })
    expect(events.find(({ event }: { event: { step?: string } }) => event.step === 'broken').event.problem).toEqual({ code: 'no_branch', message: 'No branch of this step fits.' })
  })

  test.each(['auditor', 'key of an auditor', 'ivan'] as const)('%s: reads everything', async (name) => {
    expect(await told(run, who[name])).toEqual([])
    // the answer, both steps, what went into the rule and what came out, and the end of the run
    for (const path of ['events', 'export']) expect((await wholeOf([`/runs/${run}/${path}`], who[name])).match(new RegExp(MAIL, 'g'))).toHaveLength(6)
  })

  test('what a step was given is in the picture of the run (#2048) for this person and for an auditor alone', async () => {
    await program.runtime.store.inArea('finance', (tx) => startStep(tx, { runId: run, key: 'both', step: 'both', kind: 'rule', input: { inline: { mail: MAIL } }, at: new Date() }))
    const given = async (caller: TestCaller) => (await get(`/runs/${run}/step-input?step=both`, caller)).body
    for (const name of ['operator', 'key of an operator'] as const) expect(await given(who[name])).toEqual({ input: null, values: 'other_person', taken: null, action: null })
    for (const name of ['ivan', 'auditor', 'key of an auditor'] as const) expect(await given(who[name])).toEqual({ input: { mail: MAIL }, values: 'shown', taken: null, action: null })
  })
  test('who sees no values at all reads that it is their role', async () => {
    expect(new Set((await told(run, who.builder)).map((line) => line.split(' ').at(-1)))).toEqual(new Set(['hidden']))
    expect(await wholeOf([`/runs/${run}/events`, `/runs/${run}/export`], who.builder)).not.toMatch(/MARKER/)
  })

  test('the file says which values are left out, and has the digests of all events', async () => {
    const lines = async (caller: TestCaller) => JSON.parse(await wholeOf([`/runs/${run}/export`], caller)).record as Array<{ kind: string; number: number; digest: string; personalData?: string; event: { type: string } }>
    const [mine, whole] = [await lines(who.operator), await lines(who.auditor)]
    expect(mine.map(({ digest }) => digest)).toEqual(whole.map(({ digest }) => digest))
    expect(mine.filter(({ personalData }) => personalData === 'left out')).toHaveLength(HIDDEN(run).length)
    expect(whole.filter(({ personalData }) => personalData !== undefined)).toEqual([])
  })

  test('a person with both roles reads as an auditor, and one who was an auditor reads no more than their roles of now', async () => {
    const both = await addPerson(program, 'Bo', { finance: ['operator', 'auditor'] })
    expect(await told(run, both)).toEqual([])
    const other = await addPerson(program, 'Una', { finance: ['operator'], sales: ['auditor'] })
    expect(await told(run, other)).toEqual(HIDDEN(run))
  })

  test('page by page it is the same', async () => {
    const seen: string[] = []
    for (let after = 0, more = true; more; ) {
      const { body } = await get(`/runs/${run}/events?after=${after}&limit=1`, who.operator)
      seen.push(...body.events.filter(({ values }: { values: string }) => values === 'other_person'))
      after = body.events.at(-1)?.number ?? after
      more = body.more
    }
    expect(seen).toHaveLength(HIDDEN(run).length)
  })
})

test('a rule shows no values before its step says on what it rests', async () => {
  const run = await recordedRun(program, { release, isOver: false, events: [started] })
  const mail = await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', forPerson: who.ivan.id, receipt: `mail-${run}` })
  await addEvents(program, await scopeOf(program, run), [rule('free', { a: '1' }), rule('not', { a: MAIL })])
  expect((await told(run, who.operator)).slice(1)).toEqual(['rule.decided free other_person', 'rule.decided not other_person'])
  await addEvents(program, await scopeOf(program, run), [step('free', null, []), step('not', null, [mail])])
  expect((await told(run, who.operator)).slice(1)).toEqual(['rule.decided not other_person', 'step.finished not other_person'])
})

test('a program can hold what an agent has read for a person, and what it printed too, so neither shows its values before the step says on what it rests', async () => {
  const codeOf = (key: string, text: string): RunEvent[] => [
    { type: 'code.asked', v: 1, step: key, requestKey: key, language: 'python', writtenBy: 'agent', program: text, files: [], sites: [] },
    { type: 'code.ended', v: 1, step: key, requestKey: key, result: 'done', limit: null, refusal: null, way: 'gvisor', limits: null, times: null, exit: 0, output: text, errors: '', files: [] },
  ]
  const run = await recordedRun(program, { release, isOver: false, events: [started] })
  const mail = await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', forPerson: who.ivan.id, receipt: `mail-${run}` })
  await addEvents(program, await scopeOf(program, run), [...codeOf('free', 'x'), ...codeOf('not', MAIL)])
  expect((await told(run, who.operator)).slice(1)).toEqual(['code.asked free other_person', 'code.ended free other_person', 'code.asked not other_person', 'code.ended not other_person'])
  await addEvents(program, await scopeOf(program, run), [step('free', null, []), step('not', null, [mail])])
  expect((await told(run, who.operator)).slice(1)).toEqual(['code.asked not other_person', 'code.ended not other_person', 'step.finished not other_person'])
  expect(await wholeOf([`/runs/${run}/events`, `/runs/${run}/export`], who.operator)).not.toContain(MAIL)
})

test('what an agent wanted to keep can hold what it has read for a person, so it shows no values before its step says on what it rests', async () => {
  const remembers = (key: string, text: string): RunEvent => ({ type: 'memory.used', v: 1, step: key, does: 'remember', memory: null, entries: [], refused: 'of_a_person', input: { text }, output: {} })
  const run = await recordedRun(program, { release, isOver: false, events: [started] })
  const mail = await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', forPerson: who.ivan.id, receipt: `mail-${run}` })
  await addEvents(program, await scopeOf(program, run), [remembers('free', 'x'), remembers('not', MAIL)])
  expect((await told(run, who.operator)).slice(1)).toEqual(['memory.used free other_person', 'memory.used not other_person'])
  await addEvents(program, await scopeOf(program, run), [step('free', null, []), step('not', null, [mail])])
  expect((await told(run, who.operator)).slice(1)).toEqual(['memory.used not other_person', 'step.finished not other_person'])
  expect(await wholeOf([`/runs/${run}/events`, `/runs/${run}/export`], who.operator)).not.toContain(MAIL)
})

test('without the package nobody can say whose access it was, so an operator sees nothing of what was read for a person', async () => {
  const run = await runForIvan({ release: undefined })
  expect(await wholeOf([`/runs/${run}/events`, `/runs/${run}/export`], who.operator)).not.toMatch(/MARKER/)
  expect(await wholeOf([`/runs/${run}/events`], who.auditor)).toMatch(/MARKER/)
})

test('a run in which nobody was named, or that read with the account of the application alone, hides nothing', async () => {
  const run = await recordedRun(program, { release, isOver: false, events: [started] })
  const receipt = await readBefore(program, run, { text: INVOICE }, { forPerson: who.ivan.id })
  await addEvents(program, await scopeOf(program, run), [rule('one', { invoice: INVOICE }), step('one', null, [receipt]), finished({ text: INVOICE })])
  expect(await told(run, who.operator)).toEqual([])
  expect(await told(await recordedRun(program), who.operator)).toEqual([])
})

test('runs that a workflow starts: what one of them has read goes from one to the other, and an operator reads the values of none', async () => {
  const parent = await recordedRun(program, { release, isOver: false, events: [started] })
  const child = await runForIvan({ parentRunId: parent })
  const sister = await recordedRun(program, { release, isOver: false, parentRunId: parent, events: [{ ...started, input: { text: MAIL } } as RunEvent, step('first', { text: MAIL }, []), finished({ text: MAIL })] })
  await addEvents(program, await scopeOf(program, parent), [step('child', { text: MAIL }, []), step('after', { text: MAIL }, []), finished({ text: MAIL })])
  const paths = [parent, child, sister].flatMap((id) => [`/runs/${id}/events`, `/runs/${id}/export`])
  expect(await wholeOf(paths, who.operator)).not.toContain(MAIL)
  expect(await told(sister, who.operator)).toEqual(['run.started other_person', 'step.finished first other_person', 'run.finished other_person'])
  for (const path of paths) expect([path, (await wholeOf([path], who.ivan)).includes(MAIL)]).toEqual([path, true])
  // a run beside them, which has nothing to do with them
  expect(await told(await recordedRun(program, { release, events: [started, step('first', { text: INVOICE }, [])] }), who.operator)).toEqual([])
})

type Ended = Extract<RunEvent, { type: 'step.finished' }>
type Refused = Extract<RunEvent, { type: 'action.refused' }>
/** A step as this version writes it. */
const ended = (key: string, observationIds: string[], { output = null, problem = null }: { output?: JsonObject | null; problem?: JsonObject | null } = {}): RunEvent =>
  ({ type: 'step.finished', v: 2, step: key, result: problem ? 'failed' : 'done', output, problem: problem && { code: 'server_error', by: null, ...problem }, observationIds }) as Ended
/** A read, or with `action` an action, that `step` asks for, or an agent in it. */
const asked = (key: string, input: JsonObject, { tool = 'get-invoice', action = false, isOfAgent = false }: { tool?: string; action?: boolean; isOfAgent?: boolean } = {}): RunEvent =>
  ({ type: 'action.asked', v: 1, requestKey: isOfAgent ? `${key}/tool-1` : key, step: key, tool: { kind: action ? 'action' : 'read', id: action ? 'book-refund' : tool }, agentId: isOfAgent ? 'clerk' : null, forPerson: who.ivan.id, input, undoes: null })
const answered = (requestKey: string, receipt: string, text: string): RunEvent => ({ type: 'action.done', v: 1, requestKey, receipt, output: { text }, allowedBy: [], saw: null })
const failed = (requestKey: string, text: string, { type = 'action.refused' as 'action.refused' | 'action.failed' | 'action.unknown', ...problem }: { type?: 'action.refused' | 'action.failed' | 'action.unknown'; code?: string; details?: JsonObject } = {}): RunEvent =>
  ({ type, v: 2, requestKey, ...(type !== 'action.refused' && { attemptId: `try-${requestKey}` }), ...(type === 'action.failed' && { saw: text }), problem: { code: 'server_error', by: 'system', message: text, details: { said: text }, ...problem }, allowedBy: [] }) as Refused

describe('what a rule in words quotes', () => {
  type Checked = Extract<RunEvent, { type: 'content.checked' }>
  const checked = (at: Pick<Checked, 'step' | 'requestKey' | 'place'>, sentence: string | null): RunEvent => ({
    type: 'content.checked', v: 2, ...at, verdict: 'ask', found: [{ kind: 'email', rule: 'hide', count: 1, paths: ['/text'] }],
    ...(sentence !== null && { checks: [{ check: 'Discounts, large ones', says: 'ask' as const, reason: `It says: ${sentence}`, judged: { question: null, rule: 'No discount over 20 percent.', sets: [], severity: 'high' as const, path: '/text', sentence, words: sentence } }] }),
    marks: [], gaps: [], raisesApproval: true,
  })
  /** The letter, Ivan's mail, and steps before and after it. `v`: as an older version has written them. */
  async function looked(v: 1 | 2): Promise<string> {
    const run = await recordedRun(program, { release, isOver: false, events: [started] })
    const scope = await scopeOf(program, run)
    const asked = { step: null, requestKey: `read/mail-${run}`, place: 'from_outside' as const }
    const write = (events: RunEvent[]) => addEvents(program, scope, events.map((event) => ({ ...event, ...(event.type === 'content.checked' && { v }) }) as RunEvent))
    await write([checked({ step: null, requestKey: null, place: 'input' }, INVOICE), checked({ step: 'early', requestKey: null, place: 'from_outside' }, INVOICE), checked(asked, MAIL), checked(asked, null)])
    const mail = await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', input: { mailId: 'm-1' }, forPerson: who.ivan.id, receipt: `mail-${run}`, step: 'mail' })
    await write([
      rule('without', { invoice: INVOICE }), checked({ step: 'without', requestKey: null, place: 'from_outside' }, INVOICE), step('without', { allowed: true }, []),
      checked({ step: 'with', requestKey: null, place: 'from_outside' }, MAIL), step('with', { text: MAIL }, [mail]), checked({ step: null, requestKey: 'send', place: 'to_system' }, MAIL),
    ])
    return run
  }
  const sentences = async (run: string, caller: TestCaller) => {
    const { body } = await get(`/runs/${run}/events`, caller)
    return body.events.filter(({ event }: { event: RunEvent }) => event.type === 'content.checked').map(({ event, values }: { event: Checked; values: string }) => `${values}: ${event.checks?.map(({ reason, judged }) => `${judged!.severity} ${[judged!.sentence, judged!.words, reason].join('|')}`).join() ?? 'none'}`)
  }
  const words = (text: string) => `shown: high ${text}|${text}|It says: ${text}`

  test.each([1, 2] as const)('is for those alone who may read the value in which it stands, in the page of the run and in its file (version %i of the event)', async (v) => {
    const run = await looked(v)
    const all = [words(INVOICE), words(INVOICE), words(MAIL), 'shown: none', words(INVOICE), words(MAIL), words(MAIL)]
    for (const name of ['auditor', 'ivan'] as const) expect([name, await sentences(run, who[name])]).toEqual([name, all])
    const OTHER = 'other_person: high ||'
    expect(await sentences(run, who.operator)).toEqual([words(INVOICE), words(INVOICE), OTHER, 'shown: none', words(INVOICE), OTHER, OTHER])
    // which rule it was, how bad it is and what followed is for everybody who sees the run
    expect(await sentences(run, who.builder)).toEqual([...Array<string>(3).fill('hidden: high ||'), 'shown: none', ...Array<string>(3).fill('hidden: high ||')])
    for (const name of ['operator', 'builder'] as const) {
      const said = await wholeOf([`/runs/${run}`, `/runs/${run}/events`, `/runs/${run}/export`, '/runs'], who[name])
      expect([name, said.includes(MAIL), said.includes(INVOICE)]).toEqual([name, false, name === 'operator'])
    }
  })
})

describe('what is said about data that a run has read with the own access of a person', () => {
  /** What an operator may not see, while Ivan and an auditor see all of it. The text that is not for the operator is in no answer to them. */
  async function hidden(run: string): Promise<string[]> {
    const paths = [`/runs/${run}`, `/runs/${run}/events`, `/runs/${run}/export`]
    for (const caller of [who.ivan, who.auditor]) {
      expect(await told(run, caller)).toEqual([])
      expect((await wholeOf(paths, caller)).includes(MAIL)).toBe(true)
    }
    for (const caller of [who.operator, who['key of an operator']]) expect((await wholeOf(paths, caller)).split('},{').filter((part) => part.includes(MAIL))).toEqual([])
    return (await told(run, who.operator)).map((line) => line.replace(' other_person', ''))
  }
  const eventsOf = async (run: string, caller: TestCaller): Promise<RunEvent[]> => (await get(`/runs/${run}/events`, caller)).body.events.map(({ event }: { event: RunEvent }) => event)
  const begin = async (more: Partial<Parameters<typeof recordedRun>[1]> = {}) => {
    const run = await recordedRun(program, { release, isOver: false, events: [started], ...more })
    return { run, add: async (...events: RunEvent[]) => addEvents(program, await scopeOf(program, run), events), mail: () => readBefore(program, run, { text: MAIL }, { tool: 'get-mail', input: { mailId: 'm-1' }, forPerson: who.ivan.id, receipt: `mail-${run}` }) }
  }

  test('what another read was asked with, when its step rests on it', async () => {
    const { run, add, mail } = await begin()
    await add(asked('before', { invoiceId: INVOICE }), answered('before', `before-${run}`, INVOICE), ended('before', [`before-${run}`]))
    const read = await mail()
    await add(
      asked('same', { invoiceId: MAIL }), answered('same', `same-${run}`, INVOICE), ended('same', [read, `same-${run}`]),
      asked('other', { invoiceId: INVOICE }), answered('other', `other-${run}`, INVOICE), ended('other', [`other-${run}`]),
      asked('broken', { invoiceId: MAIL }), failed('broken', MAIL), ended('broken', [], { problem: { message: MAIL } }),
      asked('book', { reason: MAIL }, { action: true }),
    )
    // what an action was called with is for whoever finds out what became of it
    expect(await told(run, who.operator)).toEqual([`action.done mail-${run}`, 'action.asked same', 'step.finished same', 'action.asked broken', 'action.refused', 'step.finished broken'].map((line) => `${line} other_person`))
    const inputs = (await eventsOf(run, who.operator)).flatMap((event) => (event.type === 'action.asked' ? [[event.step, event.input]] : []))
    expect(inputs).toEqual([['before', { invoiceId: INVOICE }], ['read', { mailId: 'm-1' }], ['same', {}], ['other', { invoiceId: INVOICE }], ['broken', {}], ['book', { reason: MAIL }]])
    for (const caller of [who.ivan, who.auditor]) expect(await told(run, caller)).toEqual([])
  })

  test('what a read was asked with is not there before its step says on what it rests', async () => {
    const { run, add, mail } = await begin()
    await mail()
    await add(asked('free', { invoiceId: INVOICE }))
    expect(await hidden(run)).toEqual([`action.done mail-${run}`, 'action.asked free'])
    await add(answered('free', `free-${run}`, INVOICE), ended('free', [`free-${run}`]))
    expect(await hidden(run)).toEqual([`action.done mail-${run}`])
  })

  test('in the step of an agent: what it asks and gives to a helper after it has read it, and not before', async () => {
    const { run, add } = await begin()
    const own = `mail-${run}`
    await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', input: { mailId: 'm-1' }, forPerson: who.ivan.id, receipt: own })
    const call = (key: string, input: JsonObject): RunEvent => ({ ...asked('assess', input, { isOfAgent: true }), requestKey: `assess/${key}` }) as RunEvent
    const helper = (step: string, text: string): RunEvent => ({ type: 'helper.asked', v: 1, step, helper: 'payments', input: { text }, handsOver: [] })
    // a step before it, which has nothing to do with it
    await add(helper('sort/payments/1', INVOICE), ended('sort/payments/1', []), helper('sort/payments/2', INVOICE), ended('sort/payments/2', [], { problem: { code: 'bad_input', message: 'What it was given did not have the shape.' } }))
    expect(await hidden(run)).toEqual([`action.done ${own}`, 'helper.asked sort/payments/2', 'step.finished sort/payments/2'])
    await add(
      call('tool-1', { invoiceId: MAIL }), answered('assess/tool-1', `one-${run}`, INVOICE), helper('assess/payments/1', MAIL), ended('assess/payments/1', [own], { output: { text: MAIL } }),
      ended('assess', [own, `one-${run}`], { output: { text: MAIL } }),
    )
    expect((await hidden(run)).slice(3)).toEqual(['action.asked assess', 'helper.asked assess/payments/1', 'step.finished assess/payments/1', 'step.finished assess'])
  })

  test.each(['action.refused', 'action.failed', 'action.unknown'] as const)('the words of a system that did not answer (%s), and the step that repeats them: the code and who said it stay', async (type) => {
    const { run, add } = await begin()
    await add(
      // what a system says to the account of the application is for operators
      asked('erp', { invoiceId: INVOICE }), failed('erp', INVOICE, { type }), ended('erp', [], { problem: { message: INVOICE } }),
      asked('many/1/look', { mailId: 'm-1' }, { tool: 'get-mail' }), failed('many/1/look', MAIL, { type }), ended('many/1/look', [], { problem: { message: MAIL, details: { said: MAIL } } }),
      ended('many', [], { problem: { code: 'items_failed', message: `1 of 1 items failed: 1. The first one: ${MAIL}` }, output: { items: MAIL } }),
      ended('next', [], { output: { text: INVOICE } }),
      asked('book', { reason: 'x' }, { action: true }), failed('book', INVOICE, { type }),
    )
    expect(await hidden(run)).toEqual([`${type} 1`, 'step.finished many/1/look', 'step.finished many'])
    const events = await eventsOf(run, who.operator)
    expect(events.find((event) => event.type === type && event.requestKey === 'erp')).toMatchObject({ problem: { message: INVOICE, details: { said: INVOICE } } })
    const theirs = events.find((event) => event.type === type && event.requestKey === 'many/1/look') as Refused
    expect(theirs.problem).toEqual({ code: 'server_error', by: 'system', message: '' })
    expect(events.find((event) => event.type === 'action.asked' && event.step === 'many/1/look')).toMatchObject({ input: { mailId: 'm-1' }, forPerson: who.ivan.id })
    expect(events.find((event) => event.type === 'step.finished' && event.step === 'many')).toMatchObject({ problem: { code: 'items_failed', message: '' }, output: null })
  })

  test('a system that refuses a read can repeat what it was asked with, also one that was asked with the account of the application', async () => {
    const { run, add, mail } = await begin()
    await add(asked('before', { invoiceId: INVOICE }), failed('before', INVOICE), ended('before', [], { problem: { message: INVOICE } }))
    const read = await mail()
    await add(
      asked('next', { invoiceId: MAIL }, { isOfAgent: true }), failed('next/tool-1', `There is no ${MAIL}`), ended('next', [read], { output: { text: 'no' } }),
      asked('other', { invoiceId: INVOICE }, { isOfAgent: true }), failed('other/tool-1', `There is no ${INVOICE}`), ended('other', [], { output: { text: 'no' } }),
    )
    expect(await hidden(run)).toEqual([`action.done mail-${run}`, 'action.asked next', 'action.refused tool-1', 'step.finished next'])
    const refusals = (await eventsOf(run, who.operator)).flatMap((event) => (event.type === 'action.refused' ? [event.problem.message] : []))
    expect(refusals).toEqual([INVOICE, '', `There is no ${INVOICE}`])
  })

  describe('when nobody knows what became of an action, and the read that looks for it was refused', () => {
    const NOT_THERE = `The read "get-mail" gave no answer: There is no ${MAIL}`
    const lost = async (more: Parameters<typeof unknownResult>[1] = {}) => {
      const { run, add } = await begin()
      const id = await unknownResult(program, { run, action: 'send-mail', input: { mailId: 'm-1' }, forPerson: who.ivan.id, problem: { code: 'server_refused', message: NOT_THERE }, ...more })
      return { run, add, page: async (caller: TestCaller) => (await get(`/unknown-results/${id}`, caller)).body.system as { code: string; message: string; asPerson: string | null; values: string }, id }
    }

    test('this read asks with the own access of Ivan: an operator reads the code and whose access it was, and what comes after it is there', async () => {
      const { run, add, page } = await lost()
      await add(ended('book', [], { problem: { code: 'action_unknown', message: 'Nobody knows.' } }), rule('next', { text: INVOICE }), ended('next', [], { output: { text: INVOICE } }))
      expect(await hidden(run)).toEqual(['action.unknown'])
      const events = await eventsOf(run, who.operator)
      expect(events.find(({ type }) => type === 'action.asked')).toMatchObject({ input: { mailId: 'm-1' }, forPerson: who.ivan.id })
      expect(events.find(({ type }) => type === 'action.unknown')).toMatchObject({ problem: { code: 'server_refused', message: '' } })
      expect(await page(who.operator)).toMatchObject({ code: 'server_refused', message: '', asPerson: 'Ivan', values: 'other_person' })
      for (const caller of [who.ivan, who.auditor]) expect(await page(caller)).toMatchObject({ code: 'server_refused', message: NOT_THERE, asPerson: 'Ivan', values: 'shown' })
    })

    test('nor in the answer when somebody has looked, and who has looked reads their own words', async () => {
      const { id, page } = await lost()
      const { body } = await call(program, who.operator, 'POST', `/api/v1/areas/finance/unknown-results/${id}/answer`, { saw: 'cannot_tell', where: 'the mailbox', words: 'I may not see it.' })
      expect(body).toMatchObject({ outcome: 'taken', result: { system: { message: '', values: 'other_person' }, looks: [{ words: 'I may not see it.' }] } })
      expect(JSON.stringify(body)).not.toContain(MAIL)
      await call(program, who.operator, 'POST', `/api/v1/areas/finance/unknown-results/${id}/answer`, { saw: 'happened', where: 'the mailbox', words: 'It is there.' })
      expect(await page(who.operator)).toMatchObject({ code: '', message: '', values: 'shown' })
    })

    test('what the Runtime itself says is for operators', async () => {
      const { run, page } = await lost({ problem: { code: 'not_shown', message: 'The business system said that it did it, and it does not show it.' } })
      expect(await told(run, who.operator)).toEqual([])
      expect(await page(who.operator)).toMatchObject({ code: 'not_shown', message: 'The business system said that it did it, and it does not show it.', asPerson: 'Ivan', values: 'shown' })
    })

    test('this read asks with the account of the application, for the same person: its words are for operators', async () => {
      const { run, page } = await lost({ action: 'book-refund', input: { invoiceId: 'INV-1' }, problem: { code: 'server_refused', message: INVOICE } })
      expect(await told(run, who.operator)).toEqual([])
      expect(await page(who.operator)).toMatchObject({ code: 'server_refused', message: INVOICE, asPerson: null, values: 'shown' })
    })

    test('and the package cannot be opened any more: nobody can say whose access it was, so the words are not there', async () => {
      const { run, page } = await lost({ action: 'not-in-the-package' })
      expect(await told(run, who.operator)).toEqual(['action.unknown other_person'])
      expect(await page(who.operator)).toMatchObject({ message: '', asPerson: 'Ivan', values: 'other_person' })
    })
  })

  test('an agent that has heard such words can repeat them, so everything after it counts', async () => {
    const { run, add } = await begin()
    await add(ended('before', [], { output: { text: INVOICE } }), asked('assess', { mailId: 'm-1' }, { tool: 'get-mail', isOfAgent: true }), failed('assess/tool-1', MAIL), ended('assess', [], { output: { text: MAIL } }), rule('decide', { text: MAIL }), ended('decide', [], { output: { text: MAIL } }), asked('next', { invoiceId: MAIL }), failed('next', `There is no ${MAIL}`), finished({ text: MAIL }))
    expect(await hidden(run)).toEqual(['action.refused tool-1', 'step.finished assess', 'rule.decided decide', 'step.finished decide', 'action.asked next', 'action.refused', 'run.finished'])
  })

  test('which record has changed before an action, and which field', async () => {
    const { run, add, mail } = await begin()
    const erp = await readBefore(program, run, { text: INVOICE }, { receipt: `invoice-${run}` })
    const own = await mail()
    const change = (observationId: string, record: string) => ({ observationId, record, field: 'text', isGone: false })
    const changed = (key: string, text: string, changes: JsonObject[]) => [asked(`book/${key}`, {}, { action: true }), failed(`book/${key}`, `This has changed since it was read: ${text}.`, { code: 'data_changed', details: { changes } })]
    await add(
      ...changed('one', INVOICE, [change(erp, INVOICE)]), ...changed('two', MAIL, [change(erp, INVOICE), change(own, MAIL)]),
      // more than it names: nobody can say whose data the rest is
      ...changed('many', MAIL, Array.from({ length: 200 }, () => change(erp, INVOICE))),
      ended('book/two', [], { problem: { code: 'data_changed', message: MAIL } }),
    )
    expect(await hidden(run)).toEqual([`action.done ${own}`, 'action.refused two', 'action.refused many', 'step.finished book/two'])
    const [one, two] = (await eventsOf(run, who.operator)).flatMap((event) => (event.type === 'action.refused' ? [event.problem] : []))
    expect(one).toMatchObject({ code: 'data_changed', message: expect.stringContaining(INVOICE), details: { changes: [{ record: INVOICE }] } })
    expect(two).toEqual({ code: 'data_changed', by: 'system', message: '' })
  })

  test('in the file of a run that goes on meanwhile: what is read before the file is written counts', async () => {
    const { run, mail } = await begin()
    const { store } = program.runtime
    const { inArea } = store
    try {
      store.inArea = async (area, work, name) => {
        if (name === 'record.export') {
          store.inArea = inArea
          await mail()
        }
        return await inArea.call(store, area, work, name) as never
      }
      const { body } = await get(`/runs/${run}/export`, who.operator)
      expect([(body.record as unknown[]).length, JSON.stringify(body).includes(MAIL)]).toEqual([4, false])
    } finally {
      store.inArea = inArea
    }
  })

  test('in the runs that belong together with it: a read that only one of them could not do counts in all', async () => {
    const parent = await begin()
    const child = await begin({ parentRunId: parent.run })
    await child.add(asked('look', { mailId: 'm-1' }, { tool: 'get-mail' }), failed('look', MAIL), ended('look', [], { problem: { message: MAIL } }))
    await parent.add(asked('erp', { invoiceId: MAIL }), ended('child', [], { problem: { code: 'run_failed', message: MAIL } }))
    expect(await hidden(child.run)).toEqual(['action.refused', 'step.finished look'])
    expect(await hidden(parent.run)).toEqual(['run.started', 'action.asked erp', 'step.finished child'])
    // a run beside them has nothing to do with them
    const other = await begin()
    await other.add(asked('erp', { invoiceId: INVOICE }), failed('erp', INVOICE), ended('erp', [], { problem: { message: INVOICE } }))
    expect(await told(other.run, who.operator)).toEqual([])
  })
})

describe('an approval of such a run', () => {
  const approvalIn = async (run: string) => askApproval(program, { run, role: 'finance-lead', requestKey: `book/${run}`, observationIds: [`mail-${run}`, `invoice-${run}`] })
  const seenBy = async (id: string, caller: TestCaller) => (await get(`/approvals/${id}`, caller)).body.seen.map(({ values, forPerson }: { values: string; forPerson: string | null }) => `${forPerson} ${values}`)

  test('shows whose access it was in place of the values, also to an operator who decides', async () => {
    const id = await approvalIn(await runForIvan())
    // the invoice was read with the account of the application, so it is nobody's
    for (const caller of [who['finance-lead'], who.operator, await addPerson(program, 'Lea', { finance: ['operator', 'finance-lead'] })]) {
      expect(await seenBy(id, caller)).toEqual(['Ivan other_person', 'null shown'])
      expect(await wholeOf([`/approvals/${id}`, `/approvals/${id}/steps`], caller)).not.toContain(MAIL)
    }
    for (const caller of [who.auditor, who.ivan]) expect(await seenBy(id, caller)).toEqual(['Ivan shown', 'null shown'])
  })

  /** A program of an agent has written both: one after it has read the mail, and one before anything was read. */
  async function withFiles(run: string): Promise<{ secret: string; plain: string }> {
    const scope = await scopeOf(program, run)
    const [secret, plain] = ['mails', 'months'].map((name) => `file-${crypto.randomUUID()} ${name}.csv`) as [string, string]
    const addFile = async (file: string, step: string): Promise<RunEvent> => {
      const [id, name] = file.split(' ') as [string, string]
      const digest = sha256(id)
      await program.runtime.store.inArea('finance', (tx) => addMadeFile(tx, {
        id, name, type: 'text/csv', size: 3, digest, hasPassword: false, lookedBy: null, givenBy: { kind: 'agent', id: 'analyst' }, addedAt: program.runtime.clock.now(), parts: [], dataKey: { ciphertext: Buffer.from('x'), keyId: 'key-1' }, runId: run, caseId: scope.caseId, step, requestKey: `${step}/tool-1`,
      }))
      return { type: 'file.made', v: 1, step, requestKey: `${step}/tool-1`, file: id, name, mediaType: 'text/csv', size: 3, digest, lookedBy: null, replaces: null }
    }
    await addEvents(program, scope, [await addFile(secret, 'reader'), step('reader', null, [`mail-${run}`]), await addFile(plain, 'other'), step('other', null, [])])
    return { secret: secret.split(' ')[0]!, plain: plain.split(' ')[0]! }
  }

  test('opens no file that rests on such data, for an operator, for whoever decides and for the stand-in, unless the action gets this file (#2100)', async () => {
    const run = await runForIvan()
    const { secret, plain } = await withFiles(run)
    const lea = await addPerson(program, 'Lea', { finance: ['operator', 'finance-lead'] })
    const [asked, stranger] = [[who.operator, who['finance-lead'], who['finance-head'], lea], [who.auditor, who.ivan]]
    const opened = async (id: string, callers: TestCaller[]) => Promise.all(callers.map(async (caller) => (await get(`/files/${id}`, caller)).status))
    // nobody is asked: the operators see what is nobody's
    expect([await opened(secret, asked), await opened(plain, asked), await opened(secret, stranger)]).toEqual([[404, 404, 404, 404], [200, 404, 404, 200], [200, 200]])
    const ask = (requestKey: string, input: JsonObject = { invoice_id: 'INV-1' }) => askApproval(program, { run, role: 'finance-lead', standIn: 'finance-head', requestKey, input })
    const id = await ask('first')
    await t.owner`update approvals set stand_in_asked_at = created_at where id = ${id}`
    expect([await opened(secret, asked), await opened(plain, asked), await opened(secret, stranger)]).toEqual([[404, 404, 404, 404], [200, 200, 200, 200], [200, 200]])
    // the page says whose it is, as it does for the read
    const filesOf = async (approval: string, caller: TestCaller) => Object.fromEntries((await get(`/approvals/${approval}`, caller)).body.files.map((file: { id: string; values: string }) => [file.id === secret ? 'secret' : 'plain', file.values]))
    const namesIn = async (approval: string, caller: TestCaller) => (await get(`/approvals/${approval}`, caller)).body.files.map(({ name }: { name: string }) => name).sort()
    for (const caller of asked) expect(await filesOf(id, caller)).toEqual({ secret: 'other_person', plain: 'shown' })
    // a step can write the same data into the name of the file
    for (const caller of asked) expect(await namesIn(id, caller)).toEqual(['months.csv', '….csv'])
    for (const caller of stranger) expect(await namesIn(id, caller)).toEqual(['mails.csv', 'months.csv'])
    for (const caller of stranger) expect(await filesOf(id, caller)).toEqual({ secret: 'shown', plain: 'shown' })
    // the action gets it: without it nobody could say yes
    const withIt = await ask('second', { invoice_id: 'INV-1', letter: secret })
    expect(await opened(secret, asked)).toEqual([200, 200, 404, 200])
    for (const caller of [who.operator, who['finance-lead'], lea]) expect(await filesOf(withIt, caller)).toEqual({ secret: 'shown', plain: 'shown' })
  })

  test('opens no file of an attempt that rests on such data, also when the step has chosen another attempt', async () => {
    const run = await runForIvan()
    const scope = await scopeOf(program, run)
    const add = async (attempt: string, name: string): Promise<{ id: string; event: RunEvent }> => {
      const id = `file-${crypto.randomUUID()}`
      const [digest, requestKey] = [sha256(id), `best/${attempt}/tool-1`]
      await program.runtime.store.inArea('finance', (tx) => addMadeFile(tx, {
        id, name, type: 'text/csv', size: 3, digest, hasPassword: false, lookedBy: null, givenBy: { kind: 'agent', id: 'analyst' }, addedAt: program.runtime.clock.now(), parts: [], dataKey: { ciphertext: Buffer.from('x'), keyId: 'key-1' }, runId: run, caseId: scope.caseId, step: 'best', requestKey,
      }))
      return { id, event: { type: 'file.made', v: 1, step: `best/${attempt}`, requestKey, file: id, name, mediaType: 'text/csv', size: 3, digest, lookedBy: null, replaces: null } }
    }
    const [first, second] = [await add('attempt-1', 'mails.csv'), await add('attempt-2', 'months.csv')]
    // the step itself rests on nothing of the mail: its best attempt is the second one
    const calculated: RunEvent = { type: 'code.asked', v: 1, step: 'best', requestKey: 'best/tool-1', writtenBy: 'agent', language: 'python', program: 'print(1)', files: [], sites: [] }
    await addEvents(program, scope, [first.event, second.event, calculated, step('best', null, [])])
    for (const { id } of [first, second]) expect(await Promise.all([who.operator, who.auditor, who.ivan].map(async (caller) => (await get(`/files/${id}`, caller)).status))).toEqual([404, 200, 200])
  })

  test('shows what the application has read, and not what it was asked with when this can come from such data', async () => {
    const run = await recordedRun(program, { release, isOver: false, events: [started] })
    const first = await readBefore(program, run, { text: INVOICE }, { input: { invoiceId: 'INV-1' } })
    await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', forPerson: who.ivan.id, receipt: `mail-${run}` })
    const [second, third] = [await readBefore(program, run, { text: INVOICE }, { input: { invoiceId: MAIL } }), await readBefore(program, run, { text: 'newer' }, { input: { invoiceId: MAIL } })]
    const id = await askApproval(program, { run, role: 'finance-lead', requestKey: `book/${run}`, observationIds: [first, second, third] })
    const seen = async (caller: TestCaller) => (await get(`/approvals/${id}`, caller)).body.seen.map(({ question, data, newest, values }: { question: JsonObject | null; data: { text: string }; newest: string | null; values: string }) => [values, question?.invoiceId ?? null, data.text, newest])
    for (const caller of [who['finance-lead'], who.operator]) {
      expect(await seen(caller)).toEqual([['shown', 'INV-1', INVOICE, null], ['shown', null, INVOICE, null], ['shown', null, 'newer', null]])
      expect(await wholeOf([`/approvals/${id}`, `/approvals/${id}/steps`], caller)).not.toContain(MAIL)
    }
    for (const caller of [who.auditor, who.ivan]) expect(await seen(caller)).toEqual([['shown', 'INV-1', INVOICE, null], ['shown', MAIL, INVOICE, third], ['shown', MAIL, 'newer', null]])
  })
})

test('an approval that rests on what a run of its own has read: whoever may see it reads it there, and the others read whose access it was', async () => {
  const parent = await recordedRun(program, { release, isOver: false, events: [started] })
  const child = await runForIvan({ parentRunId: parent })
  const stranger = await runForIvan()
  const id = await askApproval(program, { run: parent, role: 'finance-lead', requestKey: 'book/family', observationIds: [`mail-${child}`, `mail-${stranger}`] })
  const seenBy = async (caller: TestCaller) => (await get(`/approvals/${id}`, caller)).body.seen.map(({ receipt, values, forPerson }: { receipt: string; values: string; forPerson: string | null }) => `${receipt === `mail-${child}` ? 'child' : 'stranger'} ${forPerson} ${values}`)
  for (const caller of [who['finance-lead'], who.operator]) {
    expect(await seenBy(caller)).toEqual(['child Ivan other_person', 'stranger null not_here'])
    expect(await wholeOf([`/approvals/${id}`, `/approvals/${id}/steps`], caller)).not.toContain(MAIL)
  }
  for (const caller of [who.auditor, who.ivan]) expect(await seenBy(caller)).toEqual(['child Ivan shown', 'stranger null not_here'])
  // and what is different now of it
  program.runtime.gateway.lookAgain = async () => ({ kind: 'changed', changes: [{ observationId: `mail-${child}`, record: MAIL, field: 'text', isGone: false, before: MAIL, now: 'x' }] })
  expect((await get(`/approvals/${id}/now`, who['finance-lead'])).body.changes).toEqual([{ receipt: `mail-${child}`, record: null, field: null, isGone: false, values: 'other_person' }])
  expect((await get(`/approvals/${id}/now`, who.auditor)).body.changes).toMatchObject([{ values: 'shown', before: MAIL }])
})

test('what is different now of such data: that something is, and neither the record nor the values', async () => {
  const run = await runForIvan()
  const id = await askApproval(program, { run, role: 'finance-lead', requestKey: 'book/now', observationIds: [`mail-${run}`, `invoice-${run}`] })
  const change = (receipt: string, before: string) => ({ observationId: receipt, record: before, field: 'text', isGone: false, before, now: `${before} now` })
  program.runtime.gateway.lookAgain = async () => ({ kind: 'changed', changes: [change(`mail-${run}`, MAIL), change(`invoice-${run}`, INVOICE)] })
  const at = expect.any(String)
  const mine = { receipt: `invoice-${run}`, record: INVOICE, field: 'text', isGone: false, values: 'shown', before: INVOICE, now: `${INVOICE} now` }
  for (const caller of [who['finance-lead'], who.operator]) {
    expect((await get(`/approvals/${id}/now`, caller)).body).toEqual({ kind: 'changed', why: null, at, isCut: false, answered: [], changes: [{ receipt: `mail-${run}`, record: null, field: null, isGone: false, values: 'other_person' }, mine] })
  }
  for (const caller of [who.auditor, who.ivan]) expect((await get(`/approvals/${id}/now`, caller)).body.changes).toEqual([{ ...mine, receipt: `mail-${run}`, record: MAIL, before: MAIL, now: `${MAIL} now` }, mine])
  // the stand-in is not asked yet, and somebody who only started it sees no values
  const later = await askApproval(program, { run, role: 'finance-lead', standIn: 'finance-head', requestKey: 'book/later', observationIds: [`invoice-${run}`] })
  expect((await get(`/approvals/${later}/now`, who['finance-head'])).status).toBe(403)
})

describe('the decision record of such a run', () => {
  test('an operator reads that it rests on data of a person, and is not offered it; the reviewer and an auditor read it', async () => {
    const run = await runForIvan()
    await program.runtime.store.inArea('finance', (tx) => moveRun(tx, run, { from: ['running'], to: 'done', at: new Date(), output: { inline: null } }))
    for (const [name, status] of [['operator', 403], ['key of an operator', 403], ['auditor', 200], ['finance-head', 200], ['ivan', 200]] as const) {
      for (const page of ['', '/page']) expect([name, page, (await get(`/runs/${run}/decision${page}`, who[name])).status]).toEqual([name, page, status])
      if (name !== 'finance-head') expect([name, (await get(`/runs/${run}`, who[name])).body.hasDecisionRecord]).toEqual([name, status === 200])
    }
    const { body } = await get(`/runs/${run}/decision`, who.operator)
    expect(body.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('read with the own access of a person') })
  })
})

test('nobody makes tests of runs that they may not read: neither one of them nor many at once', async () => {
  const [ivans, own] = [await runForIvan(), await runForIvan()]
  await program.runtime.store.inArea('finance', async (tx) => {
    for (const run of [ivans, own]) await moveRun(tx, run, { from: ['running'], to: 'done', at: new Date(), output: { inline: null } })
  })
  const look = (caller: TestCaller) => call(program, caller, 'POST', '/api/v1/areas/finance/case-sets/look', { runs: [ivans, own] })
  expect((await look(who.operator)).body).toMatchObject({ found: 2, able: 0, leftOut: { others_data: 2 }, plans: { lot: 0 } })
  expect((await call(program, who.operator, 'POST', '/api/v1/areas/finance/case-sets', { id: crypto.randomUUID(), name: 'Those of Ivan', runs: [ivans, own] })).status).toBe(409)
  expect((await look(who.ivan)).body).toMatchObject({ found: 2, able: 2, leftOut: {}, plans: { lot: 2 } })
  // an auditor reads them, and makes nothing
  expect((await look(who.auditor)).status).toBe(403)
})
