/** Following a thread in the cloud, with the program's own client against a made-up API: what a person sees and answers, and what a program reads. */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import { openCloud, type CloudClient } from '../src/cloud/client'
import { watch, type WatchOptions } from '../src/cloud/watch'
import { ACME, MadeUpThreads } from './support/cloud-threads'
import { startMadeUpCloud, type MadeUpCloud } from './support/cloud'
import { madeUpOutput, MadeUpPerson, until, type MadeUpOutput } from './support/person'

setDefaultTimeout(30_000)

let cloud: MadeUpCloud
let threads: MadeUpThreads
let client: CloudClient
let output: MadeUpOutput
let person: MadeUpPerson
/** When set, nothing of the network arrives */
let isAway = false
/** When set, an answer with this in its address takes as long as the promise; the last one hears that an answer waits */
let late: [words: string, until: Promise<unknown>, isHeld?: () => void] | null = null
beforeEach(() => {
  cloud = startMadeUpCloud()
  threads = cloud.threads = new MadeUpThreads()
  isAway = false
  late = null
  client = openCloud({} as never, { NEXGILE_TOKEN: 'ngp_made-up', NEXGILE_API: `${cloud.url}/api/v1` }, (async (input: string | URL | Request, init?: RequestInit) => {
    if (isAway) throw new TypeError('fetch failed')
    const answer = await fetch(input, init)
    const address = input instanceof Request ? input.url : String(input)
    if (late && address.includes(late[0])) { late[2]?.(); await late[1] }
    return answer
  }) as typeof fetch)
  output = madeUpOutput()
  person = new MadeUpPerson()
})
afterEach(async () => { await cloud.close() })

const PULL_REQUEST = { url: 'https://git.test/acme/shop/pull/216', number: 216, state: 'open', checks: 'passing' } as const
const DONE: Partial<CoworkThread> = { state: 'finished', question: null, report: 'The export has the time of the shop.', pullRequest: PULL_REQUEST }
const begin = (thread: CoworkThread, more: Partial<WatchOptions> = {}) =>
  watch({ cloud: client, found: { organisation: ACME, thread }, output, isJson: false, person, isWaiting: false, every: 10, tries: [20, 20], ...more })
const working = (more: Partial<CoworkThread> = {}) => threads.add({ state: 'working', endedAt: null, ...more })
const question = (text: string, choices: string[] = []): Partial<CoworkThread> => ({ state: 'needs_you', since: new Date().toISOString(), question: { needs: 'question', text, choices } })

describe('a person at the terminal', () => {
  test('sees what is said and done, answers, and sees the end', async () => {
    const thread = working()
    const ending = begin(thread, { isNew: true })
    threads.say(thread.id, 'person', 'Export in the time zone of the shop')
    threads.say(thread.id, 'step', 'npm test', { tool: 'bash', step: 'done' })
    threads.say(thread.id, 'agent', 'I look at it.')
    await person.sees('▸ bash: npm test\nI look at it.')
    expect(person.text).not.toContain('Export in the time zone')
    threads.onAnswer = () => { threads.say(thread.id, 'agent', String(DONE.report)); threads.change(thread.id, DONE) }
    threads.change(thread.id, question('Should old exports be made again?', ['Yes', 'No']))
    await person.answers('n', '[y/n]')
    expect(await ending).toBe(0)
    const [sent] = threads.asks('threads.send')
    expect([sent!.body, typeof sent!.key]).toEqual([{ answer: 'No' }, 'string'])
    expect(person.text).toContain('Should old exports be made again?')
    expect(person.text).toEndWith('✓ finished, pull request #216, checks green   0.52 US dollars\n  https://git.test/acme/shop/pull/216')
    // Its last words are its report: once is enough
    expect(person.text.split('The export has the time of the shop.')).toHaveLength(2)
    expect(person.text).not.toContain('somewhere else')
    expect([output.outs, output.notes]).toEqual([[], []])
  })

  test('hears that a thread waits for its turn when it lasts, and not when it was over at once', async () => {
    const thread = threads.add({ state: 'starting', endedAt: null, startedAt: null })
    const ending = begin(thread, { every: 300 })
    await until(() => threads.asks('threads.read').length > 0, 5_000, () => 'Nobody looks at the thread.')
    threads.change(thread.id, { state: 'queued' })
    await until(() => threads.asks('threads.read').length > 1, 5_000, () => 'Nobody looks again.')
    threads.change(thread.id, { state: 'working' })
    threads.say(thread.id, 'agent', 'I look at it.')
    await person.sees('I look at it.')
    expect(person.text).not.toContain('waits for a place')
    threads.change(thread.id, { state: 'queued' })
    await person.sees('waits for a place')
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
    expect(person.text.split('waits for a place')).toHaveLength(2)
  })

  test('chooses by number, or answers in own words; an empty line is no answer', async () => {
    const thread = working(question('Which one?', ['The first', 'The second', 'Both']))
    const ending = begin(thread)
    await person.answers('', '1 to 3')
    expect(person.isForgotten).toBe(1)
    await person.answers('2')
    await until(() => threads.asks('threads.send').length === 1, 15_000, () => 'nothing was sent')
    expect(threads.asks('threads.send')[0]!.body).toEqual({ answer: 'The second' })
    // The same words once more are another question
    threads.change(thread.id, question('Which one?', ['The first', 'The second', 'Both']))
    await person.answers('7')
    await until(() => threads.asks('threads.send').length === 2, 15_000, () => 'nothing was sent')
    expect(threads.asks('threads.send')[1]!.body).toEqual({ answer: '7' })
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
  })

  test('the last words before a question stand above it, also when they come over a slow line', async () => {
    const thread = working()
    const ending = begin(thread)
    await until(() => threads.asks('threads.messages').length > 0, 15_000, () => 'Nobody looks at the messages.')
    let go = () => {}
    let isHeld = false
    late = ['/messages', new Promise<void>((done) => { go = done }), () => { isHeld = true }]
    // This look finds nothing yet, and while its answer is on the way the thread writes and asks. On a slow computer it is the look from
    // above, whose answer has not come yet: then there is no other one to wait for
    await until(() => isHeld, 15_000, () => 'Nobody looks again.')
    const before = threads.asks('threads.messages').length
    const looks = threads.asks('threads.read').length
    threads.say(thread.id, 'agent', 'I found two ways.')
    threads.change(thread.id, question('Which one?'))
    await until(() => threads.asks('threads.read').length > looks || threads.asks('threads.messages').length > before, 300, () => '').catch(() => {})
    late = null
    go()
    await person.answers('the first')
    expect(person.text.indexOf('I found two ways.')).toBeGreaterThanOrEqual(0)
    expect(person.text.indexOf('I found two ways.')).toBeLessThan(person.text.indexOf('Which one?'))
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
  })

  test('somebody else answers first: the question goes away, and a late answer harms nothing', async () => {
    const thread = working(question('Shall I?'))
    const ending = begin(thread)
    await until(() => person.asked !== null, 15_000, () => 'no question')
    threads.change(thread.id, { state: 'working', question: null })
    await person.sees('It was answered somewhere else.')
    expect(person.dropped).toBe(1)

    threads.change(thread.id, question('And this?'))
    await until(() => person.asked !== null, 15_000, () => 'no question')
    threads.refuse('threads.send', 409, 'conflict', 'The thread asks nothing now')
    await person.answers('too late')
    await person.sees('somebody else was faster')
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
  })

  test('says yes to a command after having seen all of it, and only to that one', async () => {
    const thread = working()
    const ending = begin(thread)
    threads.ask(thread.id, { what: 'rm -rf dist\u200b', reason: 'It deletes files' })
    threads.ask(thread.id, { action: 'edit', what: 'src/a.ts', edit: { replaces: null, lines: [{ kind: 'removed', text: 'old' }, { kind: 'added', text: 'new' }] } })
    await person.answers('', 'Allow it?')
    await person.answers('perhaps', 'Allow it?')
    expect(person.text).toContain('It wants to run:\n  rm -rf dist\\u{200b}\n  It deletes files')
    expect(threads.asks('threads.answer')).toHaveLength(0)
    await person.answers('y', 'Allow it?')
    await person.sees('It wants to change:\n  src/a.ts\n  - old\n  + new')
    await person.answers('n', 'Allow it?')
    await until(() => threads.asks('threads.answer').length === 2, 15_000, () => 'not answered')
    expect(threads.asks('threads.answer').map((one) => one.body)).toEqual([{ answer: 'approve' }, { answer: 'deny' }])
    // What was typed before a question is no answer to it
    expect(person.isForgotten).toBe(2)
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
  })

  test('what is decided in the app: a link, no yes here; and who may not decide hears so', async () => {
    const thread = working()
    const ending = begin(thread)
    threads.ask(thread.id, { what: 'gh pr merge 216', inApp: true })
    await person.answers('y', 'n says no here')
    await person.answers('n', 'n says no here')
    await until(() => threads.asks('threads.answer').length === 1, 15_000, () => 'not answered')
    expect(threads.asks('threads.answer')[0]!.body).toEqual({ answer: 'deny' })
    expect(person.text).toContain('given in the app')
    threads.mayAnswer = false
    threads.ask(thread.id, { what: 'npm publish' })
    await person.sees('You may not decide that.')
    expect(person.asked).toBeNull()
    threads.change(thread.id, { state: 'needs_you', question: { needs: 'trust', text: 'The repository is new.', choices: [] } })
    await person.sees(/The repository is new\.\nDecide it in the app, and it goes on here: https:\/\/cloud\.test/)
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
  })

  test('Ctrl+C leaves, and the thread goes on', async () => {
    const thread = working(question('Shall I?'))
    const ending = begin(thread)
    await until(() => person.asked !== null, 15_000, () => 'no question')
    person.onInterrupt()
    expect(await ending).toBe(130)
    expect(person.text).toContain('nexgile cloud watch 0198a1b2-c311 comes back to it')
    expect(threads.asks('threads.stop')).toHaveLength(0)
  })

  test('comes later: the last messages, how many there were before, and a step that fails later is named once more', async () => {
    const thread = working()
    for (let i = 1; i <= 230; i++) threads.say(thread.id, 'agent', `words ${i}`)
    const id = threads.say(thread.id, 'step', 'npm run build', { tool: 'bash', step: 'running' })
    const ending = begin(thread)
    await person.sees('▸ bash: npm run build')
    expect(person.text).toContain('… 211 earlier ones: nexgile cloud logs 0198a1b2-c311')
    expect(person.text).toContain('words 230')
    expect(person.text).not.toContain('words 211\n')
    threads.say(thread.id, 'agent', 'meanwhile')
    await person.sees('meanwhile')
    threads.of(thread.id).messages.find((one) => one.id === id)!.step = 'failed'
    await person.sees('▸ bash: npm run build   failed')
    threads.change(thread.id, { state: 'failed', question: null, error: { code: 'thread_failed', message: 'The build does not work.' } })
    expect(await ending).toBe(1)
    expect(person.text).toEndWith('✗ failed: The build does not work.')
    // Nothing came twice
    expect(person.text.split('meanwhile')).toHaveLength(2)
    expect(person.text.split('words 230')).toHaveLength(2)
  })

  test('signs that steer a terminal do not come through', async () => {
    const thread = working()
    threads.say(thread.id, 'agent', '\u001b]0;x\u0007\u001b[2Jhello')
    threads.change(thread.id, { ...DONE, state: 'finished', report: 'hello\u001b[31m' })
    expect(await begin(threads.of(thread.id).thread)).toBe(0)
    expect(person.text).not.toContain('\u001b')
  })
})

describe('the network', () => {
  test('is away for a while: one line says so, it goes on by itself, and no question is missed', async () => {
    const thread = working()
    const ending = begin(thread)
    await until(() => threads.asks('threads.read').length > 0, 15_000, () => 'no question')
    isAway = true
    await cloud.close()
    await person.sees(/127\.0\.0\.1:\d+ does not answer\. The thread goes on there/)
    await Bun.sleep(100)
    expect(person.text.split('does not answer')).toHaveLength(2)
    // Meanwhile the thread asked, and the platform came back at the same address
    threads.say(thread.id, 'agent', 'said while nobody listened')
    threads.change(thread.id, question('Did you hear me?'))
    const { port } = new URL(cloud.url)
    const again = Bun.serve({ port: Number(port), hostname: '127.0.0.1', idleTimeout: 120, fetch: (request) => threads.answer(request) })
    try {
      isAway = false
      await person.sees('It answers again.')
      await person.answers('yes', 'Your answer')
      await until(() => threads.asks('threads.send').length === 1, 15_000, () => 'nothing was sent')
      expect(person.text).toContain('said while nobody listened')
      threads.change(thread.id, DONE)
      expect(await ending).toBe(0)
    } finally {
      await again.stop(true)
    }
  })

  test('a server that is busy is no end; one that says no is', async () => {
    const thread = working()
    let isBusy = true
    threads.refusals.set('threads.messages', () => (isBusy ? 'away' : null))
    const ending = begin(thread)
    await person.sees('does not answer')
    isBusy = false
    await person.sees('It answers again.')
    threads.refuse('threads.messages', 404, 'not_found', 'There is no such thread')
    await expect(ending).rejects.toThrow('There is no such thread.')
  })

  test('too many calls are no end either: it waits as long as it is told', async () => {
    const thread = working()
    let calls = 0
    threads.refusals.set('threads.messages', () => (++calls < 6 ? Response.json({ error: { code: 'rate_limited', message: 'Too many', requestId: 'req_1' } }, { status: 429, headers: { 'retry-after': '0' } }) : null))
    const ending = begin(thread)
    threads.say(thread.id, 'agent', 'I look at it.')
    await person.sees('I look at it.', 15_000)
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
  }, 30_000)

  test('without a person nobody waits for ever', async () => {
    const thread = working()
    isAway = true
    await expect(begin(thread, { person: null, patience: 60 })).rejects.toThrow('does not answer')
  })
})

describe('without a terminal', () => {
  test('the answer alone goes to the output, and the way to it beside', async () => {
    const thread = working()
    threads.say(thread.id, 'step', 'npm test', { tool: 'bash', step: 'done' })
    const ending = begin(thread, { person: null })
    await until(() => output.notes.length > 0, 15_000, () => 'nothing')
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
    expect(output.outs).toEqual(['The export has the time of the shop.', PULL_REQUEST.url])
    expect(output.notes).toEqual(['▸ bash: npm test', '✓ finished, pull request #216, checks green   0.52 US dollars'])
    // What a program passes on may end in a terminal
    expect(await begin(threads.add({ ...DONE, pullRequest: null, report: 'red\u001b[31m\u0007' }), { person: null })).toBe(0)
    expect(output.outs.at(-1)).toBe('red')
  })

  test.each([
    ['failed', { state: 'failed', error: { code: 'thread_failed', message: 'No.' } }, 1],
    ['stopped by somebody', { state: 'stopped', error: { code: 'stopped_by_person', message: 'x' }, stoppedBy: { userId: ACME.id, name: 'Olivia Owner' } }, 1],
    ['its budget is spent', { state: 'stopped', error: { code: 'budget_reached', message: 'x' } }, 3],
    ['finished', { state: 'finished' }, 0],
  ] as const)('the number at the end: %s', async (_, end, code) => {
    const thread = threads.add(end)
    expect(await begin(thread, { person: null })).toBe(code)
  })

  test('a question or an approval ends it with 4 and how to answer; nobody says yes', async () => {
    const thread = working(question('Which one?'))
    expect(await begin(thread, { person: null })).toBe(4)
    expect(output.notes).toEqual(['Which one?', 'It waits for an answer: nexgile cloud send 0198a1b2-c311 --answer "…"'])
    // the answers that it offers, without numbers: there is nobody to type one
    output.notes.length = 0
    expect(await begin(working(question('Which \x1b[31mcolumns?', ['Method, Path', 'Method, Path,\x1b[2J Status'])), { person: null })).toBe(4)
    expect(output.notes[1]).toBe('  Method, Path\n  Method, Path, Status')
    const other = working()
    threads.ask(other.id, { what: 'npm publish' })
    expect(await begin(threads.of(other.id).thread, { person: null })).toBe(4)
    expect(output.notes.at(-1)).toContain('It waits for the yes of a person: https://cloud.test')
    expect([threads.asks('threads.answer'), threads.asks('threads.send')]).toEqual([[], []])
  })

  test('or it waits until somebody answers in the app', async () => {
    const thread = working(question('Which one?'))
    const ending = begin(thread, { person: null, isWaiting: true })
    await until(() => output.notes.length > 1, 15_000, () => 'nothing')
    await Bun.sleep(50)
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
    expect(output.notes.filter((one) => one === 'Which one?')).toHaveLength(1)
  })

  test('JSON: one object on each line, and the last one says everything', async () => {
    const thread = working()
    threads.say(thread.id, 'agent', 'hello')
    const ending = begin(thread, { person: null, isJson: true, isWaiting: true })
    await until(() => output.outs.length > 1, 15_000, () => 'nothing')
    threads.ask(thread.id, { what: 'npm publish', reason: 'It goes to the world' })
    await until(() => output.outs.some((one) => one.includes('"approval"')), 15_000, () => 'nothing')
    threads.change(thread.id, DONE)
    expect(await ending).toBe(0)
    const events = output.outs.map((one) => JSON.parse(one) as Record<string, unknown>)
    expect(events.map((one) => one.type)).toEqual(['thread', 'message', 'thread', 'approval', 'thread', 'end'])
    expect(events[0]).toMatchObject({ organisation: 'acme-dev', id: thread.id, state: 'working', permission_mode: 'guarded' })
    expect(events[3]).toMatchObject({ what: 'npm publish', action: 'run', reason: 'It goes to the world', in_app: false, link: thread.link })
    expect(events[5]).toEqual({ type: 'end', outcome: 'finished', code: 0, thread: thread.id, link: thread.link, report: DONE.report, error: null, pull_request: PULL_REQUEST, branch: null, cost_usd: 0.52 })
    expect(output.notes).toEqual([])
  })

  test('the signal of a build server', async () => {
    const stop = new AbortController()
    const ending = begin(working(), { person: null, isJson: true, stop: stop.signal })
    await until(() => output.outs.length > 0, 15_000, () => 'nothing')
    stop.abort()
    expect(await ending).toBe(130)
    expect(JSON.parse(output.outs.at(-1)!)).toMatchObject({ type: 'end', outcome: 'left', code: 130 })
  })
})
