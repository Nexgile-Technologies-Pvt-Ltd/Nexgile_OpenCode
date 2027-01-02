/** What a run waits for, and whose line it is: a run that a step of another one started has the same case as that one, and there can be many of them at the same time. */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Person } from '../people.ts'
import { Runs, startRun, startWith, type Waiting } from '../runs.ts'

interface Made {
  id: string
  workflow: string
  parent: string | null
  events: Array<Record<string, unknown>>
  state?: string
  endedAt?: string
  waitsFor?: object[]
}

/** The Runtime as the lines need it: the newest run first, and all events of a run at once. */
const runtimeWith = (made: Made[]) =>
  ({
    call: (route: string, { params, query }: { params?: { run?: string }; query?: { after?: string } } = {}) => {
      const run = made.find(({ id }) => id === params?.run)
      if (route.endsWith('/runs')) return Promise.resolve({ runs: made.map(({ id, workflow, parent, endedAt = null }) => ({ id, caseKey: 'INV-1', package: 'reminders', workflow, startedBy: { kind: parent ? 'workflow' : 'person' }, state: 'running', endedAt })).reverse(), next: null })
      if (route.endsWith('/events')) return Promise.resolve({ events: run!.events.map((event, i) => ({ number: i + 1, at: String(event.at ?? ''), event })).slice(Number(query!.after)), people: {}, state: run!.state ?? 'done', more: false })
      return Promise.resolve({ parentRunId: run!.parent, waitsFor: run!.waitsFor ?? [] })
    },
  }) as unknown as Person

const began = (input: object) => ({ type: 'run.started', input })
const read = (name: string) => [{ type: 'action.asked', step: 'look', requestKey: `k-${name}`, tool: { kind: 'read', id: 'get-invoice' }, input: { id: name } }, { type: 'action.done', requestKey: `k-${name}`, output: { of: name } }]

test('the runs inside a run are told apart by their number in it, also those inside them, and so is what waits for a person', async () => {
  const made: Made[] = [
    { id: 'r1', workflow: 'round', parent: null, events: [began({}), { type: 'step.started', step: 'one', kind: 'workflow' }] },
    { id: 'r2', workflow: 'one-invoice', parent: 'r1', events: [began({ id: 'A' }), ...read('A'), { type: 'step.started', step: 'more', kind: 'workflow' }] },
    { id: 'r3', workflow: 'one-invoice', parent: 'r1', events: [began({ id: 'B' }), ...read('B'), { type: 'approval.asked', approvalId: 'a1', requestKey: 'k-B', role: 'role:lead', title: 'Give it away' }] },
    { id: 'r4', workflow: 'letter', parent: 'r2', events: [began({ id: 'A' })] },
    { id: 'r5', workflow: 'round', parent: null, events: [began({ again: true })] },
  ]
  const lines: string[] = []
  const waiting = new Map<string, Waiting>()
  const stop = new AbortController()
  const runs = new Runs(runtimeWith(made), (line) => lines.push(line), waiting, () => {})
  const following = runs.follow(stop.signal)
  while (!lines.some((line) => line.includes('again'))) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines.sort()).toEqual([
    'INV-1/1 look: done: {"of":"A"}',
    'INV-1/1 look: read get-invoice with {"id":"A"}',
    'INV-1/1/1: letter begins with {"id":"A"}',
    'INV-1/1: one-invoice begins with {"id":"A"}',
    'INV-1/2 look: done: {"of":"B"}',
    'INV-1/2 look: read get-invoice with {"id":"B"}',
    'INV-1/2 look: waits for a yes of lead: Give it away',
    'INV-1/2: one-invoice begins with {"id":"B"}',
    'INV-1: round begins with {"again":true}',
    'INV-1: round begins with {}',
  ])
  expect(waiting.get('a1')).toMatchObject({ place: 'INV-1/2 look', run: 'r3' })
})

test('what a run waits for is said once when it is no person, also of a run from before, and again for the next one', async () => {
  const wait = (about: string, id: string, more: object) => ({ about, id, role: null, people: [], name: null, key: null, since: '2027-01-01T09:00:00.000Z', until: '2027-01-08T09:00:00.000Z', ...more })
  const one: Made = {
    id: 'r1', workflow: 'chase', parent: null, state: 'waiting', events: [began({}), { type: 'step.started', step: 'money/1', kind: 'wait' }],
    waitsFor: [
      wait('event', 'money/1', { name: 'invoice-paid', key: 'INV-1' }), wait('event', 'other', { name: 'hidden-one' }), wait('time', 'rest', {}), wait('worker', 'call-1', { name: 'shop', key: 'get-order', until: null }),
      wait('approval', 'a1', { role: 'lead' }), wait('mood', 'b', {}),
    ],
  }
  const lines: string[] = []
  const runs = new Runs(runtimeWith([one]), (line) => lines.push(line), new Map(), () => {})
  await runs.begin()
  expect(lines).toEqual(['One run of before goes on: INV-1'])
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  while (lines.length < 5) await Bun.sleep(5)
  one.events.push({ type: 'step.started', step: 'money/2', kind: 'wait' })
  one.waitsFor = [wait('event', 'money/2', { name: 'invoice-paid', key: 'INV-1' }), wait('time', 'rest', {})]
  while (lines.length < 6) await Bun.sleep(5)
  // a colleague has the file open: the next try is at another time, and is not told again
  for (const until of ['2027-01-02T09:00:10.000Z', '2027-01-02T09:00:30.000Z']) {
    one.events.push({ type: 'step.started', step: 'save', kind: 'action' })
    one.waitsFor = [wait('time', 'save', { key: 'in_use', until })]
    while (lines.length < 7) await Bun.sleep(5)
  }
  one.events.push({ type: 'run.finished', result: 'done', output: null, costUsd: '0', error: null })
  while (lines.length < 8) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines.slice(1)).toEqual([
    'INV-1 money/1: waits for the event invoice-paid with the key INV-1, at the latest until 2027-01-08T09:00:00Z',
    'INV-1 other: waits for the event hidden-one, at the latest until 2027-01-08T09:00:00Z',
    'INV-1 rest: goes on by itself at 2027-01-08T09:00:00Z',
    'INV-1: waits for a worker of the connection shop that can do get-order',
    'INV-1 money/2: waits for the event invoice-paid with the key INV-1, at the latest until 2027-01-08T09:00:00Z',
    'INV-1 save: waits, and is tried again by itself: in_use',
    // it began before this command, which does not know how long it took
    'INV-1: done',
  ])
})

test('a run that goes on after its end is followed again, with what waits for a person then and the runs that it starts', async () => {
  const failed = { type: 'run.finished', result: 'failed', output: null, costUsd: '0', problem: { message: 'It is closed.' } }
  const inner = (id: string): Made => ({ id, workflow: 'note', parent: 'r1', state: 'done', endedAt: 'soon', events: [began({}), { type: 'run.finished', result: 'done', output: null, costUsd: '0', problem: null }] })
  const starts = { type: 'step.started', step: 'more', kind: 'workflow' }
  const one: Made = { id: 'r1', workflow: 'chase', parent: null, state: 'failed', endedAt: '10:00', events: [began({}), starts, { type: 'step.finished', step: 'look', result: 'failed', problem: { message: 'It is closed.' } }, failed] }
  const made = [one, inner('r2')]
  const [lines, heard, waiting] = [[] as string[], [] as string[], new Map<string, Waiting>()]
  let looks = 0
  const runs = new Runs(runtimeWith(made), (line) => lines.push(line.replace(/, after [\d.]+ s/, '')), waiting, () => looks++, (run, event) => heard.push(`${run.id} ${event.type}`))
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  const until = async (line: string) => {
    while (!lines.includes(line)) await Bun.sleep(5)
    return lines.splice(0)
  }
  expect(await until('INV-1: failed: It is closed.')).toEqual(['INV-1: chase begins with {}', 'INV-1/1: note begins with {}', 'INV-1/1: done', 'INV-1 look: failed: It is closed.', 'INV-1: failed: It is closed.'])

  // its row says at once that it is open, and the step fails with the same words
  Object.assign(one, { state: 'waiting', endedAt: undefined })
  const again = { type: 'step.retried', step: 'look', person: 'otto', reason: 'Open again.' }
  one.events.push(again, one.events[2]!, { type: 'question.asked', questionId: 'q1', step: 'what-now', role: 'role:lead', title: 'What now' })
  expect(await until('INV-1 what-now: waits for an answer of lead: What now')).toEqual(['INV-1 look: otto lets it run again', 'INV-1 look: failed: It is closed.', 'INV-1 what-now: waits for an answer of lead: What now'])
  expect(waiting.get('q1')).toMatchObject({ run: 'r1', step: 'what-now' })
  expect(looks).toBeGreaterThan(0)
  made.push(inner('r3'))
  one.events.push({ type: 'question.answered', questionId: 'q1', person: 'lea', result: 'answered', answer: { words: 'Wait.' } }, starts, failed)
  Object.assign(one, { state: 'failed', endedAt: '10:05' })
  expect((await until('INV-1: failed: It is closed.')).filter((line) => line.startsWith('INV-1/'))).toEqual(['INV-1/2: note begins with {}', 'INV-1/2: done'])
  expect(waiting.size).toBe(0)

  // over once more before anybody looked
  one.events.push(again, failed)
  one.endedAt = '10:06'
  expect(await until('INV-1: failed: It is closed.')).toEqual(['INV-1 look: otto lets it run again', 'INV-1: failed: It is closed.'])
  await Bun.sleep(600)
  stop.abort()
  await following
  expect(lines).toEqual([])
  expect(heard.filter((event) => event.startsWith('r1'))).toHaveLength(one.events.length)
})

test('a run that was over before is told from the moment in which it goes on', async () => {
  const again = (at: string) => ({ type: 'step.retried', step: 'look', person: 'otto', reason: 'Open again.', at })
  const failed = { type: 'run.finished', result: 'failed', output: null, costUsd: '0', problem: null }
  const old: Made = { id: 'r1', workflow: 'chase', parent: null, state: 'failed', endedAt: '10:00', events: [began({}), again('2020-01-01T10:00:00.000Z'), failed] }
  const lines: string[] = []
  const runs = new Runs(runtimeWith([old]), (line) => lines.push(line.replace(/, after [\d.]+ s/, '')), new Map(), () => {})
  await runs.begin()
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  await Bun.sleep(300)
  expect(lines).toEqual([])
  old.events.push(again(new Date().toISOString()), failed)
  old.endedAt = '10:05'
  while (lines.length < 2) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines).toEqual(['INV-1 look: otto lets it run again', 'INV-1: failed'])
})

test('a run is started in the name of the person when its workflow needs somebody, and else not', async () => {
  const sent: object[] = []
  const person = { call: (_: string, { body }: { body: object }) => (sent.push(body), Promise.resolve({ runId: 'r1' })) } as unknown as Person
  const pkg = (access: 'person' | 'itself') => ({
    manifest: { name: 'orders' }, agents: {}, actions: {}, reads: { look: { id: 'look', title: 'Look', connection: 'desk', call: { method: 'GET', path: '/desk' } } },
    connections: { connections: { desk: { kind: 'http', title: 'Desk', access } } }, workflows: { returns: { id: 'returns', title: 'Returns', steps: [{ id: 'look', title: 'Look', kind: 'read', read: 'look' }] } },
  }) as unknown as AgentPackage
  expect(await startRun(person, pkg('itself'), 'returns', { order: 'A' })).toBe('r1')
  await startRun(person, pkg('person'), 'returns', { order: 'A' })
  expect(sent).toEqual([{ input: { order: 'A' }, package: 'orders', trial: true }, { input: { order: 'A' }, package: 'orders', trial: true, inMyName: true }])
})

test('the files that a test gives in its input are handed in first, and their numbers stand in the input', async () => {
  const [files, sent]: [unknown[], unknown[]] = [[], []]
  const call = (route: string, { body, query }: { body: { input: unknown } | Uint8Array; query?: object }) => {
    if (body instanceof Uint8Array) return Promise.resolve({ id: `file-${files.push([route, query, new TextDecoder().decode(body)])}` })
    sent.push(body.input)
    return Promise.resolve({ runId: 'r1' })
  }
  const person = { call } as unknown as Person
  const file = { name: 'letter.md', text: 'Grüße.' }
  const text = { type: 'string', format: 'file' }
  const pkg = {
    manifest: { name: 'post' }, connections: {}, reads: {}, actions: {},
    workflows: { post: { id: 'post', input: { type: 'object', properties: { letter: text, papers: { type: 'array', items: text }, order: { type: 'string' } } }, steps: [] } },
    tests: {
      given: { id: 'given', workflow: 'post', input: { order: 'A', letter: file, papers: [{ name: 'a.txt', text: 'a' }, { name: 'b.txt', text: '' }] } },
      photo: { id: 'photo', workflow: 'post', input: { papers: [file, { name: 'photo.jpg' }] } },
      asked: { id: 'asked', workflow: 'post', input: { order: 'A' }, answers: [{ step: 'ask', value: { letter: file } }] },
    },
  } as unknown as AgentPackage
  const start = (name: string, takesFiles: boolean) => startWith(person, pkg, name, { takesFiles }).catch((err: Error) => err.message)
  expect(await start('given', false)).toBe('The test given gives a file in its input, at input.letter. Write "features: [files]" into your settings, .nexgile-dev.yaml, and a run can begin with one.')
  expect(await start('photo', true)).toBe('The test photo gives only the name of photo.jpg, at input.papers[1], so there is nothing to hand in. Begin the run in the Console, with a file of yours.')
  expect(await start('asked', false)).toBeUndefined()
  expect([files, sent]).toEqual([[], [{ order: 'A' }]])

  expect(await start('given', true)).toBeUndefined()
  const route = '/api/v1/areas/:area/files'
  expect(files).toEqual([[route, { name: 'letter.md', size: '8' }, 'Grüße.'], [route, { name: 'a.txt', size: '1' }, 'a'], [route, { name: 'b.txt', size: '0' }, '']])
  expect(sent[1]).toEqual({ order: 'A', letter: 'file-1', papers: ['file-2', 'file-3'] })
  // the package itself stays as it is, for the next time
  expect(pkg.tests.given!.input).toMatchObject({ letter: file })
})

test('a program that people wrote and one of an agent are told in words, with what they made, and so are the scores of answers', async () => {
  const program = 'print(1 + 2)\n'
  const asked = (writtenBy: string, language: string) => ({ type: 'code.asked', step: 'analyst', language, writtenBy, program, files: [] })
  const ended = (result: string, more: object) => ({ type: 'code.ended', step: 'analyst', result, limit: null, refusal: null, output: '', errors: '', files: [], ...more })
  const looked = (says: object, are: string[], deeds: Array<string | undefined> = []) => ({
    type: 'sentences.checked', step: 'reply', answer: 1, least: '0.8', below: 'person', person: null, without: null, ...says,
    output: { texts: [{ field: '', text: 'A-17 is paid. You get a voucher.' }], passages: [], sources: [], sentences: are.map((is, at) => ({ field: '', start: [0, 14][at], end: [13, 32][at], is, missing: [], by: [], ...(deeds[at] && { deed: deeds[at] }) })) },
  })
  const asksOf = (says: object, all: object[]) => { const event = looked(says, ['nothing', 'nothing']); return { ...event, output: { ...event.output, asked: all } } }
  const events = [
    began({}),
    asked('people', 'javascript'),
    asked('agent', 'python'),
    ended('done', { output: '3\n', files: [{ name: 'months.png' }] }),
    { type: 'file.made', step: 'analyst', name: 'months.png', size: 1_234_567, file: 'f1' },
    { type: 'file.written', step: 'letter', name: 'letter.docx', size: 34_001, file: 'f2', version: 1, isNew: true, drawn: null },
    { type: 'file.written', step: 'letter-again', name: 'letter.docx', size: 34_001, file: 'f2', version: 1, isNew: false },
    { type: 'file.written', step: 'draw', name: 'Shelf.png', size: 1_100_200, file: 'f3', version: 1, isNew: true, drawn: { connection: 'drawing', model: 'draws', width: 1536, height: 1024, words: 'A shelf.' } },
    { type: 'file.not_written', step: 'give', name: 'turnover.json', file: 'f4', misfits: 2 },
    { type: 'file.not_written', step: 'give', name: 'turnover.json', file: 'f5', misfits: 1 },
    { type: 'sheet.made', step: 'analyst', sheet: 1, version: 1, kind: 'chart', basedOn: null, size: 2048 },
    { type: 'sheet.made', step: 'analyst', sheet: 1, version: 2, kind: 'chart', basedOn: 1, size: 2100 },
    { type: 'sheet.made', step: 'analyst', sheet: 2, version: 1, kind: 'code', basedOn: null, size: 90 },
    ended('broke_off', { limit: 'seconds' }),
    { type: 'answer.scored', step: 'reply', number: 1, round: 1, answer: { text: 'Hello' }, score: '3.8', most: '5', reason: 'It names no date.', judges: [] },
    { type: 'answer.scored', step: 'reply', number: 2, round: 1, answer: { text: 'Hi' }, score: '120', most: null, reason: '', judges: [] },
    looked({ claims: 0, held: 0, percent: 100, became: 'enough' }, []),
    looked({ claims: 2, held: 1, percent: 50, became: 'asks' }, ['held', 'none']),
    looked({ claims: 2, held: 0, percent: 0, became: 'said', without: 'unavailable' }, ['unknown', 'none']),
    looked({ claims: 2, held: 1, percent: 50, became: 'again', deeds: { said: 2, held: 1 } }, ['held', 'none'], ['did', 'will']),
    looked({ claims: 2, held: 0, percent: 0, became: 'asks', deeds: { said: 1, held: 0 } }, ['none', 'none'], [undefined, 'will']),
    looked({ claims: 2, held: 1, percent: 50, became: 'said', deeds: { said: 0, held: 0 } }, ['held', 'none']),
    looked({ claims: 2, held: 0, percent: 0, became: 'asks', deeds: null, without: 'unavailable' }, ['unknown', 'unknown']),
    ...['again', 'said', 'taken_out'].map((became) => looked({ claims: 1, held: 0, percent: 0, became, deeds: { said: 1, held: 0 }, action: { id: 'write-letter', requestKey: 'k' } }, ['nothing', 'none'], [undefined, 'did'])),
    looked({ claims: 0, held: 0, percent: 100, became: 'taken_out', deeds: { said: 0, held: 0 }, action: { id: 'write-letter', requestKey: 'k' } }, []),
    asksOf({ claims: 0, held: 0, percent: 100, became: 'again', asks: { asked: 2, answered: 1 } }, [{ quote: 'And send the invoice.', says: 'send the invoice', is: 'left_out', by: [] }, { quote: 'Is it paid?', says: 'whether it is paid', is: 'answered', by: [0] }]),
    asksOf({ claims: 2, held: 1, percent: 50, became: 'asks', asks: { asked: 1, answered: 0 }, deeds: { said: 1, held: 1 } }, [{ quote: 'And send the "invoice".', says: '', is: 'left_out', by: [] }]),
    asksOf({ claims: 0, held: 0, percent: 100, became: 'enough', asks: { asked: 0, answered: 0 } }, []),
    asksOf({ claims: 0, held: 0, percent: 100, became: 'said', asks: null, without: 'unavailable', action: { id: 'write-letter', requestKey: 'k' } }, []),
    asksOf({ claims: 0, held: 0, percent: 100, became: 'taken_out', asks: { asked: 1, answered: 1 } }, []),
    { type: 'run.finished', result: 'done', output: null, costUsd: '0', problem: null },
  ]
  const lines: string[] = []
  const runs = new Runs(runtimeWith([{ id: 'r1', workflow: 'plan', parent: null, state: 'done', events }]), (line) => lines.push(line.replace(/, after [\d.]+ s/, '')), new Map(), () => {})
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  while (lines.length < events.length) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines).toEqual([
    'INV-1: plan begins with {}',
    'INV-1 analyst: runs a program in JavaScript in a sealed box',
    'INV-1 analyst: runs a program in Python in a sealed box, which it wrote itself: "print(1 + 2)\\n"',
    'INV-1 analyst: the program ended and wrote months.png: "3"',
    'INV-1 analyst: the program made the file months.png (1,235 kB)',
    'INV-1 letter: wrote the file letter.docx, version 1 (35 kB)',
    'INV-1 letter-again: the file letter.docx is as it was, version 1',
    'INV-1 draw: a model made the picture Shelf.png, version 1 (1536 × 1024 dots, 1,101 kB)',
    'INV-1 give: did not write the file turnover.json: 2 values do not fit its shape',
    'INV-1 give: did not write the file turnover.json: one value does not fit its shape',
    'INV-1 analyst: put a chart beside the chat (sheet 1, version 1)',
    'INV-1 analyst: changed a chart beside the chat (sheet 1, version 2)',
    'INV-1 analyst: put code beside the chat (sheet 2, version 1)',
    'INV-1 analyst: the program was broken off (seconds)',
    'INV-1 reply: answer 1 has a score of 3.8 of 5: It names no date.',
    'INV-1 reply: answer 2 has a score of 120',
    'INV-1 reply: says nothing that needs a source',
    'INV-1 reply: 1 of 2 sentences have a source (50 %): a person is asked. No source says "You get a voucher."',
    'INV-1 reply: 0 of 2 sentences have a source (0 %): the answer goes on and says so. The model that compares the meaning was not there (unavailable). No source says "A-17 is paid.", "You get a voucher."',
    'INV-1 reply: 1 of 2 that say what was done or will be done are true: it has to answer once more. Nothing that was done shows "You get a voucher."',
    'INV-1 reply: 0 of 2 sentences have a source (0 %), and 0 of 1 that say what was done or will be done are true: a person is asked. No source says "A-17 is paid.". Nothing that was done shows "You get a voucher."',
    'INV-1 reply: 1 of 2 sentences have a source (50 %): the answer goes on and says so. No source says "You get a voucher."',
    'INV-1 reply: 0 of 2 sentences have a source (0 %): a person is asked. The model that compares the meaning was not there (unavailable). No source says "A-17 is paid.", "You get a voucher."',
    'INV-1 reply: in the text for write-letter, 0 of 1 that say what was done or will be done are true: nothing is done, and it has to write it once more. Nothing that was done shows "You get a voucher."',
    'INV-1 reply: in the text for write-letter, 0 of 1 that say what was done or will be done are true: the action is done all the same. Nothing that was done shows "You get a voucher."',
    'INV-1 reply: in the text for write-letter, 0 of 1 that say what was done or will be done are true: a person has taken sentences out. Nothing that was done shows "You get a voucher."',
    'INV-1 reply: a person has taken every sentence that nothing shows out of the text for write-letter',
    'INV-1 reply: it deals with 1 of 2 things that were asked: it has to answer once more. Left out: "send the invoice"',
    'INV-1 reply: 1 of 2 sentences have a source (50 %), and 1 of 1 that say what was done or will be done are true, and it deals with 0 of 1 thing that was asked: a person is asked. Left out: "And send the \\"invoice\\"."',
    'INV-1 reply: nothing was asked: that is enough',
    'INV-1 reply: in the text for write-letter, nobody could look whether everything that was asked is in it: the action is done all the same. The model that compares the meaning was not there (unavailable)',
    'INV-1 reply: a person has taken every sentence that nothing shows out of the answer',
    'INV-1: done',
  ])
})

test('whether what came in was something for the agent is told with the topics, who said so and what follows', async () => {
  const fits = (topics: object | null, became: string, sense: object | null = null) => ({ type: 'fit.checked', step: 'answer', sense, topics: topics && { is: 'all', sure: '0.94', names: ['Network'], by: 'model', then: null, without: null, ...topics }, became })
  const random = { sure: '0.97', why: 'random', then: 'ask_again' }
  const events = [
    began({}),
    fits({}, 'goes_on'),
    fits({ is: 'part' }, 'part'),
    fits({ is: 'none', names: [], by: 'meaning' }, 'held'),
    fits({ is: 'talk', names: [], sure: null, by: 'program' }, 'goes_on'),
    fits({ is: 'unknown', names: [], sure: null, by: null, without: 'rate_limited' }, 'goes_on'),
    fits({ is: 'unknown', names: [], sure: null, by: null, without: 'only_in_file' }, 'held'),
    fits(null, 'held', random),
    { type: 'run.finished', result: 'done', output: null, costUsd: '0', problem: null },
  ]
  const lines: string[] = []
  const runs = new Runs(runtimeWith([{ id: 'r1', workflow: 'plan', parent: null, state: 'done', events }]), (line) => lines.push(line.replace(/, after [\d.]+ s/, '')), new Map(), () => {})
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  while (lines.length < events.length) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines).toEqual([
    'INV-1: plan begins with {}',
    'INV-1 answer: what came in is about Network (0.94, by model): the agent works on it',
    'INV-1 answer: what came in is only in part about Network (0.94, by model): the agent answers this part alone',
    'INV-1 answer: what came in is about none of its topics (0.94, by meaning): the agent does not begin',
    'INV-1 answer: what came in is about the talk itself: the agent works on it',
    'INV-1 answer: what came in could not be looked at (rate_limited): the agent works on it',
    'INV-1 answer: what came in is only in a file that nobody could read here: the agent does not begin',
    'INV-1 answer: what came in says nothing (random, 0.97): the agent does not begin',
    'INV-1: done',
  ])
})

test('what came later for the case is told with what it says, and who has read it', async () => {
  const came = { type: 'case.came_again', number: 1, start: 'refund.letter', startedBy: { kind: 'event', id: 'refund.letter' }, input: { amount: '90.00' }, changed: ['amount'] }
  const lines: string[] = []
  const stop = new AbortController()
  const runs = new Runs(runtimeWith([{ id: 'r1', workflow: 'refund', parent: null, events: [began({}), { ...came, v: 1, waits: false }, { ...came, v: 1, waits: true }, { ...came, v: 2, input: { text: 'Thanks!' }, waits: false }, { ...came, v: 3, changed: [], waits: false }, { type: 'case.looked_at', person: 'p1', upTo: 2 }] }]), (line) => lines.push(line), new Map(), () => {})
  const following = runs.follow(stop.signal)
  while (!lines.some((line) => line.includes('has read'))) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines).toEqual([
    'INV-1: refund begins with {}', 'INV-1: something else came for this case: {"amount":"90.00"}', 'INV-1: something else came for this case: {"amount":"90.00"}. The run waits until somebody has read it in the Console',
    'INV-1: a letter came for this case that says nothing but thanks: {"text":"Thanks!"}', 'INV-1: the letter that this case has already came over another way as well: no second run begins', 'INV-1: p1 has read what came',
  ])
})

test('a rule is told with the row that decided, with all rows that fit, and without one', async () => {
  const decided = (more: object) => ({ type: 'rule.decided', step: 'points', rule: 'delay-points', by: 'table', person: null, ...more })
  const events = [
    began({}),
    decided({ v: 1, row: 'late' }),
    decided({ v: 1, row: null, by: 'decisions' }),
    decided({ v: 2, row: 'late', rows: ['late'] }),
    decided({ v: 2, row: null, rows: ['late', 'very-late'] }),
    decided({ v: 2, row: null, rows: ['late'] }),
    decided({ v: 2, row: null, rows: [] }),
    decided({ v: 3, variant: 'austria', row: 'late', rows: null }),
    decided({ v: 3, variant: null, row: null, rows: ['late', 'very-late'] }),
    { type: 'run.finished', result: 'done', output: null, costUsd: '0', problem: null },
  ]
  const lines: string[] = []
  const runs = new Runs(runtimeWith([{ id: 'r1', workflow: 'plan', parent: null, state: 'done', events }]), (line) => lines.push(line), new Map(), () => {})
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  while (lines.length < events.length) await Bun.sleep(5)
  stop.abort()
  await following
  const says = lines.slice(1, -1).map((line) => line.slice('INV-1 points: the rule delay-points'.length))
  expect(says).toEqual([
    ' says with the row late', ' says', ' says with the row late', ' says with the rows late, very-late', ' says with the row late', ' says without a row that fits',
    ', in its variant austria, says with the row late', ', in its basis, says with the rows late, very-late',
  ])
})

test('what a step does with a knowledge base is told with the documents, also when there was nothing to do', async () => {
  const kept = (more: object) => ({ type: 'knowledge.kept', v: 1, step: 'keep', base: 'solutions', what: 'put', change: 7, documents: [{ key: 'ticket-7', title: 'Solution of ticket 7', wasThere: false }], ...more })
  const many = Array.from({ length: 200 }, (_, at) => ({ key: `ticket-${at}`, title: null, wasThere: true }))
  const events = [
    began({}),
    kept({}),
    kept({ documents: [{ key: 'ticket-7', title: 'Solution of ticket 7', wasThere: true }] }),
    kept({ change: null }),
    kept({ what: 'remove', documents: many }),
    kept({ what: 'remove', change: null, documents: many.slice(0, 1) }),
    kept({ isTry: true, change: null }),
    { type: 'run.finished', result: 'done', output: null, costUsd: '0', problem: null },
  ]
  const lines: string[] = []
  const runs = new Runs(runtimeWith([{ id: 'r1', workflow: 'plan', parent: null, state: 'done', events }]), (line) => lines.push(line), new Map(), () => {})
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  while (lines.length < events.length) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines.slice(1, -1).map((line) => line.slice('INV-1 keep: '.length))).toEqual([
    'brings "Solution of ticket 7" into the knowledge base solutions',
    'brings "Solution of ticket 7" into the knowledge base solutions, as the next version',
    'the knowledge base solutions has "Solution of ticket 7" as it is already',
    'takes "ticket-0", "ticket-1", "ticket-2", "ticket-3", "ticket-4" and 195 more out of the knowledge base solutions',
    'the knowledge base solutions has none of "ticket-0"',
    'would put "Solution of ticket 7" into the knowledge base solutions. This is a try, so the base stays as it is',
  ])
})

test('an action that is done, and something else stands in the system: which field it is, and what happened to it', async () => {
  const kept = (field: string, how: string, by: number | null = null) => ({ field, how, by, isForPerson: false })
  const done = (key: string, otherwise?: object[]) => [
    { type: 'action.asked', step: key, requestKey: key, tool: { kind: 'action', id: 'set-note' }, input: {} },
    { type: 'action.done', v: otherwise ? 8 : 7, requestKey: key, output: {}, ...(otherwise && { otherwise }) },
  ]
  const events = [
    began({}), ...done('as-sent'), ...done('cut', [kept('note', 'cut', 40)]), ...done('more', [kept('amount', 'larger', 100), kept('due', 'day', -1), kept('at', 'time', 120), kept('from', 'time', -60)]),
    ...done('rest', [kept('a', 'letters'), kept('b', 'rounded'), kept('c', 'smaller', 100), kept('d', 'day', 1), kept('e', 'day_month'), kept('f', 'zeros'), kept('g', 'digits'), kept('h', 'empty'), kept('i', 'other'), kept('j', 'of_tomorrow'), kept('k', 'constructor')]),
  ]
  const lines: string[] = []
  const stop = new AbortController()
  const following = new Runs(runtimeWith([{ id: 'r1', workflow: 'notes', parent: null, events }]), (line) => lines.push(line), new Map(), () => {}).follow(stop.signal)
  while (!lines.some((line) => line.includes('"k"'))) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines.filter((line) => line.includes(': done'))).toEqual([
    'INV-1 as-sent: done',
    'INV-1 cut: done, and something else stands there: "note" only the first 40 characters',
    'INV-1 more: done, and something else stands there: "amount" 100 times as large, "due" a day earlier, "at" 120 minutes later, "from" 60 minutes earlier',
    'INV-1 rest: done, and something else stands there: "a" other letters, "b" rounded, "c" 100 times smaller, "d" a day later, "e" day and month have changed places, "f" without the zeros in front, "g" other last digits, "h" empty, "i" otherwise, "j" otherwise, "k" otherwise',
  ])
})
