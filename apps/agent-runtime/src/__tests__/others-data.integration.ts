/**
 * Who reads what a run has read with the own access of a person (KDL-4): this person and auditors, and no operator. Through HTTP, with a real
 * release, the real store and the real record.
 */
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { moveRun } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, readBefore } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { addEvents, recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

/** What stood in the mailbox of Ivan. Nobody but Ivan and an auditor may find it in any answer. */
const MAIL = 'MARKER-MAIL'
const INVOICE = 'MARKER-INVOICE'

let t: TestInstallation
let program: Program
let release: { id: string; package: string }
const who = {} as Record<'operator' | 'auditor' | 'builder' | 'ivan' | 'key of an operator' | 'key of an auditor' | 'finance-lead' | 'finance-head', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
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
  release = { package: 'refund', id: await installedRelease(program, { change: { 'connections.yaml': ['    access: itself\n', '    access: itself\n  mailbox: { kind: http, title: Mailbox, access: person }\n'] }, add: { 'ontology/reads/get-mail.yaml': own } }) }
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
  const mail = await readBefore(program, run, { text: MAIL }, { tool: 'get-mail', input: { mailId: 'm-1' }, forPerson: who.ivan.id, receipt: `mail-${run}` })
  const invoice = await readBefore(program, run, { text: INVOICE }, { forPerson: who.ivan.id, receipt: `invoice-${run}` })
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

describe('an approval of such a run', () => {
  const approvalIn = async (run: string) => askApproval(program, { run, role: 'finance-lead', requestKey: `book/${run}`, observationIds: [`mail-${run}`, `invoice-${run}`] })
  const seenBy = async (id: string, caller: TestCaller) => (await get(`/approvals/${id}`, caller)).body.seen.map(({ values, forPerson }: { values: string; forPerson: string }) => `${forPerson} ${values}`)

  test('shows whose access it was in place of the values, also to an operator who decides', async () => {
    const id = await approvalIn(await runForIvan())
    for (const caller of [who['finance-lead'], who.operator, await addPerson(program, 'Lea', { finance: ['operator', 'finance-lead'] })]) {
      expect(await seenBy(id, caller)).toEqual(['Ivan other_person', 'Ivan shown'])
      expect(await wholeOf([`/approvals/${id}`, `/approvals/${id}/steps`], caller)).not.toContain(MAIL)
    }
    for (const caller of [who.auditor, who.ivan]) expect(await seenBy(id, caller)).toEqual(['Ivan shown', 'Ivan shown'])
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
    expect((await get(`/approvals/${id}/now`, caller)).body).toEqual({ kind: 'changed', why: null, at, isCut: false, changes: [{ receipt: `mail-${run}`, record: null, field: null, isGone: false, values: 'other_person' }, mine] })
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
