/**
 * What the person reads in whose name a run works, without a role for the values of a case (#1561): what is theirs, and nothing else. Through
 * HTTP, with a real release, the real store and the real record.
 */
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { addStart, moveRun, putTrigger } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { readBefore } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { addEvents, recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

/** What Mia typed, what stood in her mailbox, and what she has no right to: what the application read, an action brought or a person said. */
const LETTER = 'MARKER-LETTER'
const MAIL = 'MARKER-MAIL'
const OTHERS = 'MARKER-OTHERS'
const TRIGGER = 'refund/refund/by-hand'

/** The refund of the example ends with three sentences: one without a value, one with what the person has given, and one with what a rule has said. */
const ENDS = `              then: stop
          - id: booked
            title: The refund is booked
            kind: end
            result: booked
            message: `

let t: TestInstallation
let program: Program
let release: { id: string; package: string }
const who = {} as Record<'mia' | 'max' | 'operator' | 'auditor' | 'key', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [] })
  who.mia = await addPerson(program, 'Mia', { finance: ['builder'] })
  who.max = await addPerson(program, 'Max', { finance: ['builder'] })
  for (const role of ['operator', 'auditor'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  who.key = await addKey(program, 'finance', 'builder')
  const mail = `id: get-mail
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
  release = {
    package: 'refund',
    id: await installedRelease(program, {
      change: {
        'connections.yaml': ['    access: itself\n', '    access: itself\n  mailbox: { kind: http, title: Mailbox, access: person }\n'],
        'workflows/refund.yaml': [`${ENDS}You get \${steps.read-letter.output.amount} euros back.`, `                - { id: not-booked, title: A person goes on, kind: end, result: not-booked, message: A person goes on with your case. }\n${ENDS}The refund for \${input.invoiceId} is booked.`],
      },
      add: { 'ontology/reads/get-mail.yaml': mail },
    }),
  }
  const { store, clock } = program.runtime
  await store.inArea('finance', (tx) => putTrigger(tx, { id: TRIGGER, package: 'refund', workflow: 'refund', kind: 'manual', settings: {}, nextAt: null, at: clock.now() }))
}, 30_000)
afterAll(() => t?.drop())

const LETTER_OF_OTHERS = 'MARKER what another customer said'
const started: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, input: { invoiceId: 'INV-1', letter: LETTER } }
const step = (key: string, kind: string, output: JsonObject, observationIds: string[]): RunEvent[] => [
  { type: 'step.started', v: 1, step: key, kind }, { type: 'step.finished', v: 1, step: key, result: 'done', output, problem: null, observationIds },
]
const rule = (key: string, text: string): RunEvent => ({ type: 'rule.decided', v: 1, step: key, rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input: { text }, output: { because: text } })
const compared = (key: string, title: string): RunEvent => ({ type: 'sources.compared', v: 1, step: key, result: 'decided', person: null, sources: [{ key: 'page:1', version: '3', title, address: null, changedAt: null, owner: 'role:finance-lead', until: null, holdsFor: {} }], fields: [], notUsed: [] })
const finished = (text: string): RunEvent => ({ type: 'run.finished', v: 1, result: 'done', output: { text }, problem: null, costUsd: '0.01' })
const end = (key: string, message: string, observationIds: string[] = []) => step(key, 'end', { result: 'refused', message }, observationIds)

/** `forPerson`: in whose name somebody has started it. */
async function runFor(caller: TestCaller | null, more: Partial<Parameters<typeof recordedRun>[1]> = {}): Promise<string> {
  const run = await recordedRun(program, { release, isOver: false, events: [started], ...more })
  const { store, clock } = program.runtime
  if (!more.parentRunId) await store.inArea('finance', (tx) => addStart(tx, { runId: run, triggerId: TRIGGER, forPerson: caller?.id ?? null, accessKey: null, content: null, at: clock.now(), waits: false }))
  return run
}
const add = async (run: string, events: readonly RunEvent[]) => addEvents(program, await scopeOf(program, run), events)
const mail = (run: string, receipt = `mail-${run}`) => readBefore(program, run, { text: MAIL }, { tool: 'get-mail', input: { mailId: 'm-1' }, forPerson: who.mia.id, receipt })
const invoice = (run: string, forPerson: string | null = who.mia.id, receipt = `invoice-${run}`) => readBefore(program, run, { text: OTHERS }, { forPerson, receipt })
/** The answer of an action, which no step names among what it rests on. */
const booked = (run: string): Promise<void> => add(run, [
  { type: 'action.asked', v: 1, requestKey: 'book', step: 'book', tool: { kind: 'action', id: 'book-refund' }, agentId: null, forPerson: null, input: { reason: OTHERS }, undoes: null },
  { type: 'action.done', v: 1, requestKey: 'book', receipt: `booked-${run}`, output: { id: OTHERS }, allowedBy: [], saw: null },
])

const get = (path: string, caller: TestCaller) => call(program, caller, 'GET', `/api/v1/areas/finance${path}`)
/** The events whose values are there. */
async function shown(run: string, caller: TestCaller): Promise<string[]> {
  const [{ body }, { body: file }] = await Promise.all([get(`/runs/${run}/events`, caller), get(`/runs/${run}/export`, caller)])
  const events = body.events as Array<{ number: number; event: { type: string; step?: string; receipt?: string }; values: string }>
  const says = events.filter(({ values }) => values === 'shown')
  // the file has the values of the same events, and says of all others that they are left out
  const left = (JSON.parse(typeof file === 'string' ? file : JSON.stringify(file)).record as Array<{ number: number; personalData?: string }>).filter(({ personalData }) => personalData === 'left out').map(({ number }) => number)
  expect(left).toEqual(events.filter(({ values }) => values === 'hidden').map(({ number }) => number))
  return says.flatMap(({ event }) => (['step.started', 'action.asked'].includes(event.type) ? [] : [[event.type, event.step ?? event.receipt?.split('-')[0]].filter(Boolean).join(' ')]))
}
const wholeOf = async (run: string, caller: TestCaller) => (await Promise.all([`/runs/${run}`, `/runs/${run}/events`, `/runs/${run}/export`, '/runs'].map((path) => get(path, caller)))).map(({ body }) => JSON.stringify(body)).join('\n')
const valuesOf = async (run: string, caller: TestCaller) => (await get(`/runs/${run}`, caller)).body.values

describe('a run in the name of Mia, who has no role for values', () => {
  test('that has read with her own access alone: she reads everything', async () => {
    const run = await runFor(who.mia)
    const read = await mail(run)
    await add(run, [compared('read-letter', MAIL), ...step('read-letter', 'agent', { text: MAIL }, [read]), rule('decide', MAIL), ...step('decide', 'rule', { why: MAIL }, [read]), ...end('refused', `No. ${MAIL}`, [read]), finished(MAIL)])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail', 'sources.compared read-letter', 'step.finished read-letter', 'rule.decided decide', 'step.finished decide', 'step.finished refused', 'run.finished'])
    expect(await valuesOf(run, who.mia)).toBe('own')
    expect(await wholeOf(run, who.mia)).toContain(LETTER)
  })

  test('the sentence that a rule in words quotes is hers when it is of what she gave, of her own reads, or of a step that rests on nothing else', async () => {
    const run = await runFor(who.mia)
    const checked = (at: { step: string | null; requestKey: string | null; place: 'input' | 'from_outside' | 'to_system' }, sentence: string | null): RunEvent => ({
      type: 'content.checked', v: 2, ...at, verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false,
      ...(sentence !== null && { checks: [{ check: 'Discounts', says: 'warn' as const, reason: null, judged: { question: null, rule: 'No discount.', sets: [], severity: 'low' as const, path: '', sentence, words: null } }] }),
    })
    const answerOf = (read: string) => ({ step: null, requestKey: `read/${read}-${run}`, place: 'from_outside' as const })
    await add(run, [checked({ step: null, requestKey: null, place: 'input' }, LETTER), checked(answerOf('mail'), MAIL)])
    const own = await mail(run)
    await add(run, [checked({ step: 'read-letter', requestKey: null, place: 'from_outside' }, MAIL), ...step('read-letter', 'agent', { text: MAIL }, [own]), checked({ step: null, requestKey: 'tell', place: 'to_system' }, MAIL), checked(answerOf('invoice'), OTHERS)])
    const other = await invoice(run)
    await add(run, [checked(answerOf('invoice'), null), checked({ step: 'decide', requestKey: null, place: 'from_outside' }, OTHERS), ...step('decide', 'agent', { text: OTHERS }, [own, other]), checked({ step: null, requestKey: 'book', place: 'to_system' }, OTHERS)])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'content.checked', 'content.checked', 'action.done mail', 'content.checked read-letter', 'step.finished read-letter', 'content.checked', 'content.checked'])
    const said = await wholeOf(run, who.mia)
    expect([said.includes(OTHERS), said.split(MAIL).length > 4, said.includes(LETTER)]).toEqual([false, true, true])
  })

  test('that has read with an account of the application too: what rests on it is not there', async () => {
    const run = await runFor(who.mia)
    const [own, other] = [await mail(run), await invoice(run)]
    await add(run, [
      ...step('read-letter', 'agent', { text: MAIL }, [own]), compared('invoice', OTHERS), ...step('invoice', 'read', { text: OTHERS }, [other]),
      rule('decide', OTHERS), ...step('decide', 'rule', { why: OTHERS }, [own, other]), ...end('refused', `No. ${OTHERS}`, [own, other]), finished(OTHERS),
    ])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail', 'step.finished read-letter'])
    expect(await wholeOf(run, who.mia)).not.toContain(OTHERS)
  })

  test('why something has failed is not there: these can be the words of a system that did not answer to her, and the code is', async () => {
    const run = await runFor(who.mia)
    const read = await mail(run)
    const problem = { code: 'server_error', by: null, message: OTHERS, details: { said: OTHERS } }
    await add(run, [
      ...step('read-letter', 'agent', { text: MAIL }, [read]),
      { type: 'action.asked', v: 1, requestKey: 'invoice', step: 'invoice', tool: { kind: 'read', id: 'get-invoice' }, agentId: null, forPerson: who.mia.id, input: { invoiceId: 'INV-1' }, undoes: null },
      { type: 'action.refused', v: 2, requestKey: 'invoice', problem: { ...problem, by: 'system' }, allowedBy: [] },
      { type: 'step.started', v: 1, step: 'invoice', kind: 'read' }, { type: 'step.finished', v: 2, step: 'invoice', result: 'failed', output: null, problem, observationIds: [] },
      // no agent has heard it, so what comes after it is hers as before
      ...step('decide', 'rule', { why: MAIL }, [read]),
      { type: 'run.finished', v: 2, result: 'failed', output: null, problem, costUsd: '0.01' },
    ])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail', 'step.finished read-letter', 'step.finished decide'])
    expect(await wholeOf(run, who.mia)).not.toContain(OTHERS)
    const { events } = (await get(`/runs/${run}/events`, who.mia)).body
    expect(events.filter(({ event }: { event: RunEvent }) => 'problem' in event && event.problem !== null).map(({ event }: { event: { type: string; problem: JsonObject } }) => [event.type, event.problem])).toEqual([
      ['action.refused', { code: 'server_error', by: 'system', message: '' }], ['step.finished', { code: 'server_error', by: null, message: '' }], ['run.finished', { code: 'server_error', by: null, message: '' }],
    ])
    expect(await wholeOf(run, who.auditor)).toContain(OTHERS)
  })

  test('an agent that a system has refused can repeat what it said: after that nothing it has made is certain, unless it was her own system', async () => {
    const refusedBy = async (tool: string, kind: 'read' | 'action' = 'read', forPerson: string | null = who.mia.id) => {
      const run = await runFor(who.mia)
      const read = await mail(run)
      await add(run, [
        ...step('before', 'rule', { why: MAIL }, [read]),
        { type: 'action.asked', v: 1, requestKey: 'read-letter/tool-1', step: 'read-letter', tool: { kind, id: tool }, agentId: 'letter-reader', forPerson, input: {}, undoes: null },
        { type: 'action.refused', v: 2, requestKey: 'read-letter/tool-1', problem: { code: 'not_found', by: 'system', message: OTHERS }, allowedBy: [] },
        ...step('read-letter', 'agent', { text: 'MARKER-ANSWER' }, [read]), finished('MARKER-ANSWER'),
      ])
      const all = await wholeOf(run, who.mia)
      expect([all.includes(OTHERS), all.includes(MAIL)]).toEqual([false, true])
      return all.includes('MARKER-ANSWER')
    }
    expect(await refusedBy('get-invoice')).toBe(false)
    expect(await refusedBy('book-refund', 'action')).toBe(false)
    expect(await refusedBy('get-mail', 'read', who.max.id)).toBe(false)
    expect(await refusedBy('get-mail')).toBe(true)
  })

  test('the sentence at the end, also when an account of the application has led to it, but for one with a value from there', async () => {
    const sentence = async (key: string) => {
      const run = await runFor(who.mia)
      await add(run, [...end(key, key === 'refused' ? OTHERS : 'MARKER-SENTENCE', [await invoice(run)]), finished(OTHERS)])
      const all = await wholeOf(run, who.mia)
      expect(all).not.toContain(OTHERS)
      return all.includes('MARKER-SENTENCE')
    }
    expect(await sentence('not-booked')).toBe(true)
    expect(await sentence('booked')).toBe(true)
    expect(await sentence('refused')).toBe(false)
  })

  test('after the answer of an action nothing is certain but her own reads and that sentence, because no step names it', async () => {
    const run = await runFor(who.mia)
    await add(run, step('read-letter', 'agent', { text: MAIL }, [await mail(run)]))
    await booked(run)
    const later = await mail(run, `later-${run}`)
    await add(run, [...step('book', 'action', { id: OTHERS }, []), compared('decide', OTHERS), rule('decide', OTHERS), ...step('decide', 'rule', { why: OTHERS }, [later]), ...end('refused', OTHERS), ...end('not-booked', 'A person goes on.'), finished(OTHERS)])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail', 'step.finished read-letter', 'action.done later', 'step.finished not-booked'])
    expect(await wholeOf(run, who.mia)).not.toContain(OTHERS)
  })

  test.each<[string, RunEvent[]]>([
    ['another person', [{ type: 'question.answered', v: 1, questionId: 'q-1', result: 'answered', person: 'max', answer: { note: OTHERS } }]],
    ['somebody who approves', [{ type: 'approval.said', v: 1, approvalId: 'a-1', requestKey: 'book', person: 'max', answer: 'no', role: 'role:finance-lead', moreNeeded: 0, reason: OTHERS, saw: 'digest' }]],
    ['a question, for whom only the step is known', step('ask-finance', 'ask', { note: OTHERS }, [])],
    ['an event', step('letter', 'wait', { note: OTHERS }, [])],
    ['a function', step('sum', 'code', { note: OTHERS }, [])],
    ['another run', step('child', 'workflow', { note: OTHERS }, [])],
  ])('what %s has said is not hers, and nor is what comes after it', async (_, said) => {
    const run = await runFor(who.mia)
    await add(run, [...step('first', 'agent', { text: LETTER }, []), ...said, ...step('decide', 'rule', { why: OTHERS }, []), finished(OTHERS)])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'step.finished first'])
    expect(await wholeOf(run, who.mia)).not.toContain(OTHERS)
  })

  test('what she has answered herself is hers, such as that her account is connected', async () => {
    const run = await runFor(who.mia)
    await add(run, [{ type: 'question.answered', v: 1, questionId: 'q-1', result: 'answered', person: who.mia.id, answer: { note: LETTER } }, ...step('decide', 'rule', { why: MAIL }, [await mail(run)])])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail', 'question.answered', 'step.finished decide'])
  })

  test('a step that is done once more, and rests on something else then, shows neither', async () => {
    const run = await runFor(who.mia)
    await add(run, [rule('decide', MAIL), ...step('decide', 'rule', { why: MAIL }, [await mail(run)]), rule('decide', OTHERS), ...step('decide', 'rule', { why: OTHERS }, [await invoice(run)])])
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail'])
  })

  test('a rule says nothing before its step says on what it rests', async () => {
    const run = await runFor(who.mia)
    await add(run, [rule('decide', MAIL)])
    expect(await shown(run, who.mia)).toEqual(['run.started'])
    await add(run, step('decide', 'rule', { why: MAIL }, [await mail(run)]))
    expect(await shown(run, who.mia)).toEqual(['run.started', 'rule.decided decide', 'action.done mail', 'step.finished decide'])
  })

  test('after an agent has read what it remembers from other cases, only her own reads are certain', async () => {
    const looks = (entries: string[]): RunEvent => ({ type: 'memory.used', v: 1, step: 'read-letter', does: 'recall', memory: entries.length > 0 ? 'memory-1' : null, entries, refused: null, input: { words: 'x' }, output: { texts: entries.map(() => LETTER_OF_OTHERS) } })
    for (const [entries, steps] of [[[], ['step.finished read-letter']], [['1.1'], []]] as const) {
      const run = await runFor(who.mia)
      const read = await mail(run)
      await add(run, [looks([...entries]), ...step('read-letter', 'agent', { text: MAIL }, [read])])
      expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail', ...steps])
      expect(await wholeOf(run, who.mia)).not.toContain(LETTER_OF_OTHERS)
    }
  })

  test('what earlier runs have kept is of others, and so is what rests on it', async () => {
    const found = (names: string[]): RunEvent => ({ type: 'kept.found', v: 1, names: ['customers'], found: names, values: { customers: names.length > 0 ? [LETTER_OF_OTHERS] : [] } })
    for (const [names, steps] of [[[], ['step.finished read-letter']], [['customers'], []]] as const) {
      const run = await runFor(who.mia)
      const read = await mail(run)
      await add(run, [found([...names]), ...step('read-letter', 'agent', { text: MAIL }, [read])])
      expect([names, (await shown(run, who.mia)).filter((line) => !line.startsWith('kept.found'))]).toEqual([names, ['run.started', 'action.done mail', ...steps]])
      expect(await wholeOf(run, who.mia)).not.toContain(LETTER_OF_OTHERS)
    }
    // a step that changes such a value hears what stood there
    const run = await runFor(who.mia)
    await add(run, [...step('count', 'remember', { value: LETTER_OF_OTHERS, wasThere: true }, []), ...step('read-letter', 'agent', { text: MAIL }, [await mail(run)])])
    expect(await wholeOf(run, who.mia)).not.toContain(LETTER_OF_OTHERS)
    expect(await shown(run, who.mia)).toEqual(['run.started', 'action.done mail'])
  })

  test('page by page it is the same', async () => {
    const run = await runFor(who.mia)
    const read = await mail(run)
    await booked(run)
    await add(run, [...step('decide', 'rule', { why: OTHERS }, [read]), ...end('not-booked', 'A person goes on.')])
    const seen: string[] = []
    for (let after = 0, more = true; more; ) {
      const { body } = await get(`/runs/${run}/events?after=${after}&limit=1`, who.mia)
      for (const { event, values } of body.events) if (values === 'hidden') seen.push(event.type)
      after = body.events.at(-1)?.number ?? after
      more = body.more
    }
    // what an action was called with can come from everywhere
    expect(seen).toEqual(['action.asked', 'action.asked', 'action.done', 'step.finished'])
  })
})

test('a run that her run has started: her own reads, and a sentence without values. Where its input comes from, it does not say', async () => {
  const parent = await runFor(who.mia)
  const child = await runFor(null, { parentRunId: parent, events: [{ ...started, input: { text: OTHERS } } as RunEvent] })
  const read = await mail(child)
  await add(child, [...step('decide', 'rule', { why: OTHERS }, [read]), ...end('booked', `The refund for ${OTHERS} is booked.`), ...end('not-booked', 'A person goes on.'), finished(OTHERS)])
  expect(await shown(child, who.mia)).toEqual(['action.done mail', 'step.finished not-booked'])
  expect(await valuesOf(child, who.mia)).toBe('own')
  expect(await wholeOf(child, who.mia)).not.toContain(OTHERS)
  expect(await shown(child, who.max)).toEqual([])
})

test('nobody else reads more than before: neither the same role, nor a key, nor an operator, and she herself nothing in runs that are not in her name', async () => {
  const run = await runFor(who.mia)
  await add(run, [...step('read-letter', 'agent', { text: MAIL }, [await mail(run)]), ...end('not-booked', 'A person goes on.')])
  for (const name of ['max', 'key'] as const) {
    expect(await shown(run, who[name])).toEqual([])
    expect(await valuesOf(run, who[name])).toBe('hidden')
    expect(await wholeOf(run, who[name])).not.toMatch(/MARKER/)
  }
  // an operator reads the values of the case, and not what was read with her access
  expect(await valuesOf(run, who.operator)).toBe('shown')
  expect(await wholeOf(run, who.operator)).toContain(LETTER)
  expect(await wholeOf(run, who.operator)).not.toContain(MAIL)
  expect(await wholeOf(run, who.auditor)).toContain(MAIL)

  for (const other of [await runFor(who.max), await runFor(null)]) {
    expect(await shown(other, who.mia)).toEqual([])
    expect(await valuesOf(other, who.mia)).toBe('hidden')
    expect(await wholeOf(other, who.mia)).not.toMatch(/MARKER/)
  }
})

test('without the package nobody can say whose access it was, and what the sentence holds', async () => {
  const run = await runFor(who.mia, { release: undefined })
  await add(run, [...step('read-letter', 'agent', { text: MAIL }, [await mail(run)]), ...end('not-booked', 'A person goes on.', [`mail-${run}`])])
  expect(await shown(run, who.mia)).toEqual(['run.started'])
})

test('after the personal data was deleted, nothing of it is there', async () => {
  const run = await runFor(who.mia)
  await add(run, [...step('read-letter', 'agent', { text: MAIL }, [await mail(run)]), ...end('not-booked', 'MARKER-SENTENCE')])
  expect(await wholeOf(run, who.mia)).toMatch(/MARKER-LETTER[^]*MARKER-MAIL[^]*MARKER-SENTENCE/)
  const { store, clock, settings } = program.runtime
  await store.inArea('finance', (tx) => moveRun(tx, run, { from: ['running'], to: 'done', at: clock.now(), output: { inline: null } }))
  await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', (await scopeOf(program, run)).caseId, { actor: { kind: 'system' }, reason: 'asked for' })
  expect(await wholeOf(run, who.mia)).not.toMatch(/MARKER/)
  expect(await valuesOf(run, who.mia)).toBe('deleted')
  expect(new Set((await get(`/runs/${run}/events`, who.mia)).body.events.map(({ values }: { values: string }) => values))).toEqual(new Set(['deleted', 'shown']))
})
