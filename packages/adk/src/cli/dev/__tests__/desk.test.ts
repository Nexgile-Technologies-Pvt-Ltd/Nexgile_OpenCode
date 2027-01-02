/** What a person types into `dev`, without a Runtime. With one: apps/agent-runtime/src/__tests__/dev-runs.integration.ts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CommandError } from '../../exit.ts'
import { Desk } from '../desk.ts'
import type { Send } from '../../runtime.ts'
import type { Person } from '../people.ts'
import type { Waiting } from '../runs.ts'

interface Sent {
  person: string
  route: string
  query?: Record<string, string | undefined>
  body: unknown
}

const windows = process.platform === 'win32'
let folder: string
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'desk-'))
  mkdirSync(join(folder, 'my letters'))
  writeFileSync(join(folder, 'letter.pdf'), 'a letter')
  writeFileSync(join(folder, 'my letters', "Müller's.docx"), 'another letter')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** `views`: what each person may read, by the id of the thing. `answers`: what the Runtime says to each thing that is sent. */
function office(views: Record<string, (person: string) => object | null>, answers: object[] = []) {
  const said: string[] = []
  const prompts: string[] = []
  const sent: Sent[] = []
  const started: Array<string | undefined> = []
  const waiting = new Map<string, Waiting>(Object.keys(views).map((id) => [id, { about: id.startsWith('q') ? 'question' : 'approval', id, place: `C-1 ${id}`, run: 'r1', step: id }]))
  const personOf = (name: string): Person => ({
    id: name, name, email: `${name}@localhost`,
    async call<T>(route: string, { method = 'GET', params, query, body }: Send = {}): Promise<T> {
      if (method === 'POST') {
        sent.push({ person: name, route: route.split('/').at(-1)!, ...(query && { query }), body: body instanceof Uint8Array ? new TextDecoder().decode(body) : structuredClone(body) })
        return (answers.shift() ?? { outcome: 'taken', problem: null }) as T
      }
      const view = views[params!.id!]!(name)
      if (!view) throw new CommandError(1, 'not_found', 'This does not exist here, or it is not for you.')
      return view as T
    },
  })
  let typed: (line: string) => void = () => {}
  let isClosed = false
  const desk = new Desk({ people: ['Ann', 'Ben', 'Cem'].map(personOf), waiting, around: { cwd: folder, windows }, tell: (line) => said.push(line), start: (test) => (started.push(test), Promise.resolve()) })
  const close = desk.open((onLine) => {
    typed = onLine
    return { prompt: (text) => prompts.push(text), close: () => void (isClosed = true) }
  })
  /** Until everything that was typed is done: the place to type is then shown once more. */
  const settled = async () => {
    for (let before = -1; before !== prompts.length; ) {
      before = prompts.length
      await Bun.sleep(1)
    }
    return prompts.at(-1)!
  }
  return { desk, said, sent, started, waiting, close, isClosed: () => isClosed, settled, type: async (...lines: string[]) => (lines.forEach((line) => typed(line)), await settled()) }
}

const approval = (may: boolean, more: object = {}) => ({ state: 'open', title: 'Book a refund', input: { amount: '900.00', lines: [1] }, because: null, limits: [], peopleNeeded: 1, you: { may }, ...more })
const question = (properties: Record<string, object>, required: string[] = [], may = true) => ({ state: 'open', title: 'Ask', text: 'What now?', form: { type: 'object', properties, required }, you: { may } })
/** Nobody has answered yet. */
const isOpen = ({ sent }: { sent: Sent[] }) => !sent.some(({ route }) => route === 'answer')

test('two people are asked one after the other, and nobody is asked who may not', async () => {
  const yes = new Set<string>()
  const o = office({ a1: (name) => (name === 'Ann' ? approval(false, { peopleNeeded: 2 }) : { ...approval(!yes.has(name) && yes.size < 2, { peopleNeeded: 2 }), state: yes.size < 2 ? 'open' : 'given' }) })
  expect(await o.settled()).toBe('Ben, yes or no? ')
  expect(o.said).toEqual([expect.stringMatching(/^Type "run <test>"/), 'C-1 a1: Book a refund', '  amount: 900.00', '  lines: [1]', '  It needs the yes of 2 people'])
  yes.add('Ben')
  expect(await o.type('Y')).toBe('Cem, yes or no? ')
  yes.add('Cem')
  expect(await o.type('yes')).toBe('> ')
  expect(o.sent).toEqual([{ person: 'Ben', route: 'decide', body: { answer: 'yes' } }, { person: 'Cem', route: 'decide', body: { answer: 'yes' } }])
  // the news that it is given comes later: until then nobody is asked again
  o.desk.look()
  expect(await o.settled()).toBe('> ')
})

test('an event is brought to the steps that wait for it, as the one who starts the runs', async () => {
  const o = office({}, [{ heard: 1 }, { heard: 1 }, { heard: 0 }])
  await o.type('event invoice-paid INV-1', 'event invoice-paid  INV 2  {"amount": "10.00", "in": { "a": [1] }}')
  expect(o.said).toHaveLength(1)
  await o.type('event invoice-paid INV-3')
  expect(o.said.at(-1)).toBe('No step waits for the event invoice-paid with the key INV-3. Nobody keeps it: bring it again when one does.')
  expect(o.sent).toEqual([
    { person: 'Ann', route: 'events', body: { event: 'invoice-paid', key: 'INV-1', value: {} } },
    { person: 'Ann', route: 'events', body: { event: 'invoice-paid', key: 'INV 2', value: { amount: '10.00', in: { a: [1] } } } },
    { person: 'Ann', route: 'events', body: { event: 'invoice-paid', key: 'INV-3', value: {} } },
  ])
  await o.type('event', 'event invoice-paid', 'event invoice-paid INV-1 {amount: 10}')
  expect(o.said.slice(-3)).toEqual([expect.stringMatching(/^Type event, its name, its key/), expect.stringMatching(/^Type event, its name, its key/), expect.stringMatching(/^What it brings is no JSON\. Type event/)])
  expect(o.sent).toHaveLength(3)
})

test('what nobody here may answer is said once, and what the Runtime refuses is asked again', async () => {
  const alone = office({ a1: () => approval(false), a2: () => null })
  expect(await alone.settled()).toBe('> ')
  alone.desk.look()
  await alone.settled()
  expect(alone.said.slice(1)).toEqual(['C-1 a1: nobody here may answer this now. The Console says why.'])

  const o = office({ a1: () => approval(true) }, [{ outcome: 'refused', problem: { message: 'Something is different now. Read it again.' } }])
  expect(await o.type('no: too much')).toBe('Ann, yes or no? ')
  expect([o.sent, o.said.at(-1)]).toEqual([[{ person: 'Ann', route: 'decide', body: { answer: 'no', reason: 'too much' } }], 'Something is different now. Read it again.'])
  expect(await o.type('no', 'n', 'no  ', 'no,')).toBe('Ann, yes or no? ')
  expect(o.said.slice(-4)).toEqual(Array(4).fill('Say why after the no, such as: no the delay was agreed'))
  // a word that only begins like one of them
  for (const word of ['nothing', 'yesterday', 'not now']) await o.type(word)
  expect(o.sent).toHaveLength(1)
})

test('what came later for the case stands above the place for the yes, and a yes says how much of it was read', async () => {
  const differs = [{ path: ['amount'], before: '900.00', now: '90.00' }, { path: ['lines', '0'], now: { piece: 1 } }, { path: ['note'], before: 'x' }]
  let cameAgain: object | null = null
  const o = office({ a1: () => approval(true, { cameAgain }) }, [{ outcome: 'refused', problem: { code: 'came_again', message: 'Something else came meanwhile.' } }])
  await o.settled()
  expect(o.said.at(-1)).toBe('  lines: [1]')
  cameAgain = { came: 1, last: { differs, hasMore: false } }
  expect(await o.type('yes')).toBe('Ann, yes or no? ')
  expect(o.said.slice(-8)).toEqual([
    'Something else came meanwhile.', 'C-1 a1: Book a refund', '  amount: 900.00', '  lines: [1]',
    '  Something else came for this case later. It says something else:', '    amount: 900.00 → 90.00', '    lines.0: not there → {"piece":1}', '    note: x → not there',
  ])
  await o.type('yes')
  expect(o.sent.map(({ body }) => body)).toEqual([{ answer: 'yes' }, { answer: 'yes', cameAgain: 1 }])

  const came = (last: object) => office({ q1: () => ({ ...question({ x: { type: 'string' } }), cameAgain: { came: 3, last } }) })
  const [same, more, hidden] = [came({ differs: [], hasMore: false }), came({ differs: differs.slice(0, 1), hasMore: true }), came({ differs: null, hasMore: false })]
  for (const one of [same, more, hidden]) await one.settled()
  expect(same.said).toContain('  3 more things came for this case later, and the last one says again what stands here')
  expect(more.said.slice(2, 5)).toEqual(['  3 more things came for this case later. The last one says something else:', '    amount: 900.00 → 90.00', '    There is more. The Console shows all of it.'])
  expect(hidden.said).toContain('  3 more things came for this case later')
})

test('the day by which a letter wants something stands above the place for the yes', async () => {
  const day = '2027-01-12'
  const o = office({
    a1: () => approval(true, { wanted: { what: 'answer', day, isOver: false, isLast: true } }),
    q1: () => ({ ...question({ x: { type: 'string' } }), wanted: { what: 'offer', day, isOver: true, isLast: false } }),
  })
  await o.settled()
  expect(o.said.at(-1)).toBe(`  An answer is wanted by ${day}, and it was said what happens otherwise`)
  for (const [what, words] of [['offer', 'An offer holds until'], ['money', 'Money is wanted by'], ['send', 'Something is to be sent by'], ['do', 'Something is to be done by']] as const) {
    const one = office({ q1: () => ({ ...question({ x: { type: 'string' } }), wanted: { what, day, isOver: true, isLast: false } }) })
    await one.settled()
    expect(one.said).toContain(`  ${words} ${day}. That day is over`)
  }
})

test('each kind of field is typed, and what does not fit is asked again alone', async () => {
  const o = office({
    q1: () => question({
      what: { type: 'string', enum: ['pay', 'wait'] }, many: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] } }, sure: { type: 'boolean' }, times: { type: 'integer' }, sum: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, note: { type: 'string' },
    }, ['what', 'sure']),
  }, [{ outcome: 'refused', problem: { message: 'Some fields do not fit.', fields: [{ field: 'day', message: 'There is no such day.' }] } }])
  expect(await o.settled()).toBe('Ann, what? One of these: 1 pay, 2 wait. ')
  expect(await o.type('perhaps')).toBe('Ann, what? One of these: 1 pay, 2 wait. ')
  expect(o.said.at(-1)).toBe('This is not possible. One of these: 1 pay, 2 wait.')
  expect(await o.type('2')).toBe('Ann, many (can be empty)? Some of these, with a comma between them: 1 a, 2 b, 3 c. ')
  expect(await o.type('a, 3')).toBe('Ann, sure? Type yes or no. ')
  expect(await o.type('no')).toBe('Ann, times (can be empty)? Type a whole number. ')
  expect(await o.type('1.5')).toBe('Ann, times (can be empty)? Type a whole number. ')
  // typed ahead: each line is for the field that comes then. An empty one leaves its field out
  expect(await o.type('', '12.50', '2027-02-30', 'fine')).toBe('Ann, day (can be empty)? Type a day, such as 2027-01-31. ')
  expect(o.said.at(-1)).toBe('day: There is no such day.')
  await o.type('2027-02-28')
  expect(o.sent.map(({ body }) => body)).toEqual([
    { answer: { what: 'wait', many: ['a', 'c'], sure: false, sum: '12.50', day: '2027-02-30', note: 'fine' } },
    { answer: { what: 'wait', many: ['a', 'c'], sure: false, sum: '12.50', day: '2027-02-28', note: 'fine' } },
  ])
})

test('a file is given by its path, however a terminal writes it', async () => {
  const typed = async (path: string) => {
    const o: ReturnType<typeof office> = office({ q1: () => question({ letter: { type: 'string', format: 'file' } }, ['letter'], isOpen(o)) }, [{ outcome: 'taken', problem: null, file: { id: 'file-1' } }])
    expect(await o.settled()).toBe('Ann, letter? Type the path of a file, such as ./letter.pdf. ')
    expect(await o.type(path)).toBe('> ')
    expect(o.sent[1]).toEqual({ person: 'Ann', route: 'answer', body: { answer: { letter: 'file-1' } } })
    return o.sent[0]
  }
  const letter = { person: 'Ann', route: 'files', query: { field: 'letter', name: 'letter.pdf', type: 'application/pdf' }, body: 'a letter' }
  for (const path of ['letter.pdf', './letter.pdf', join(folder, 'letter.pdf'), `"${join(folder, 'letter.pdf')}"`]) expect(await typed(path)).toEqual(letter)
  const other = { person: 'Ann', route: 'files', query: { field: 'letter', name: "Müller's.docx", type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, body: 'another letter' }
  // a terminal of Windows writes quotes around it, and there `\` stands between two folders
  for (const path of [...(windows ? ['"my letters\\Müller\'s.docx"'] : ["my letters/Müller's.docx".replaceAll(/[ ']/g, '\\$&')]), '"my letters/Müller\'s.docx"', "my letters/Müller's.docx"]) expect(await typed(path)).toEqual(other)
})

test('a file that is not there, or that the form does not take, is asked for again', async () => {
  const o: ReturnType<typeof office> = office({ q1: () => question({ letter: { type: 'string', format: 'file' }, note: { type: 'string' } }, [], isOpen(o)) }, [
    { outcome: 'refused', problem: { message: 'This question does not take such a file, only image/*.' }, file: null },
    { outcome: 'taken', problem: null, file: { id: 'file-2' } },
  ])
  const asks = 'Ann, letter (can be empty)? Type the path of a file, such as ./letter.pdf. '
  expect(await o.type('none.pdf')).toBe(asks)
  expect(await o.type('my letters')).toBe(asks)
  expect(await o.type('~/none-of-this-name.pdf')).toBe(asks)
  expect(o.said.slice(-3)).toEqual(['There is no file none.pdf. Give the path of a file.', 'my letters is no file. Give the path of a file.', `There is no file ${join(homedir(), 'none-of-this-name.pdf').replaceAll('\\', '/')}. Give the path of a file.`])
  expect(o.sent).toEqual([])
  expect(await o.type('letter.pdf')).toBe(asks)
  expect(o.said.at(-1)).toBe('This question does not take such a file, only image/*.')
  expect(await o.type('letter.pdf', 'fine')).toBe('> ')
  expect(o.sent.at(-1)!.body).toEqual({ answer: { letter: 'file-2', note: 'fine' } })
})

test('what is left open comes back with "answer", and is gone when somebody answered in the Console', async () => {
  const o = office({ q1: () => question({ letter: { type: 'string', format: 'file' } }, ['letter']), q2: () => question({ note: { type: 'string' } }, ['note']) })
  expect(await o.type('')).toBe('Ann, note? ')
  expect(await o.type('')).toBe('> ')
  expect(await o.type('answer')).toBe('Ann, letter? Type the path of a file, such as ./letter.pdf. ')
  o.waiting.clear()
  o.desk.look()
  expect(await o.settled()).toBe('> ')
  expect(o.sent).toEqual([])
})

test('starts runs, and hears nothing any more once it is closed', async () => {
  const o = office({})
  await o.type('run small-refund', 'run', '  run   large refund ', 'start')
  expect(o.started).toEqual(['small-refund', undefined, 'large refund'])
  expect(o.said.at(-1)).toMatch(/^Type "run <test>"/)
  o.close()
  await o.type('run')
  expect([o.started.length, o.isClosed()]).toEqual([3, true])
})
