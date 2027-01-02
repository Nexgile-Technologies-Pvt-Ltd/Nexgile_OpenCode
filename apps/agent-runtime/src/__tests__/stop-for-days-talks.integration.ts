/**
 * An agent of a chat is stopped for some days and repaired (#2215, docs/agents/stops.md#conversations): who writes to it hears it before, and what waited and every conversation that goes on gets its
 * answer from the repaired agent. Whoever wrote sees each message once, with one answer.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { withDesk } from './answering-desk.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { handIn } from './handed-in.ts'
import { lettersIn, MovedClock, type People, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { LampWorld, lampFiles, lampsIn, openLamps, Visitor } from './visitors-world.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
/** What the model was told, and the newest message, each time that it was asked. */
const asked: string[] = []
world.writer.script = ({ system, asked: messages }) => {
  // behind it stands when it was sent
  const says = `${/Version \w+/.exec(system)?.[0] ?? 'Letter'}: ${messages.at(-1)!.split('\n')[0]}${messages.at(-1)!.includes('The lamp is green.') ? ' It is green.' : ''}`
  asked.push(says)
  return { says }
}
afterAll(() => world.stop())

interface Said { text: string; answers: string[]; state: string }

class Desk {
  t!: TestInstallation
  program!: Program
  people!: People
  mia!: TestCaller
  readonly clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())

  async begin(features = ['runs', 'flows', 'settings', 'chat']): Promise<this> {
    this.t = await createInstallation(world.settings(null, features))
    this.program = await this.t.start({ clock: this.clock })
    this.people = await peopleOf(this.program)
    this.mia = await addPerson(this.program, 'Mia', { finance: ['clerk'] })
    return this
  }
  send = async (who: TestCaller, method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await call(this.program, who, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  asOlga = (method: string, path: string, body?: unknown) => this.send(this.people.olga, method, path, body)
  stop = async (what: object): Promise<string> => (await this.asOlga('POST', '/stops', { form: 'pause', reason: 'It names a wrong discount.', ...what })).stop.stopId
  talk = async (text: string): Promise<string> => (await this.send(this.mia, 'POST', '/conversations', { package: 'letters', agent: 'desk', text })).conversation
  say = (talk: string, text: string, files?: string[]) => this.send(this.mia, 'POST', `/conversations/${talk}/messages`, { text, ...(files && { files }) })
  /** Each message of the person with what was answered. */
  said = async (talk: string): Promise<Said[]> => {
    const { messages } = await this.send(this.mia, 'GET', `/conversations/${talk}/messages`)
    const textOf = ({ parts }: any): string => parts.flatMap((part: any) => (part.kind === 'text' ? [part.text] : [])).join('')
    return messages.filter(({ role }: any) => role === 'person').map((one: any) => {
      const answers = messages.filter(({ role, turn }: any) => role === 'agent' && turn === one.turn)
      return { text: textOf(one), answers: answers.map(textOf), state: answers.map(({ state }: any) => state).join(' ') }
    })
  }
  answered = (talk: string, many: number) => until(`${many} answers`, async () => (await this.said(talk)).filter(({ state }) => state === 'answered').length === many)
  held = (talk: string) => until('the message waits at the stop', async () => (await this.said(talk)).at(-1)!.state === 'held')
  stoppedFor = async (agent = 'desk'): Promise<any> => (await this.send(this.mia, 'GET', '/chat-agents')).agents.find((one: any) => one.agent === agent).stopped
  runs = async (talk: string): Promise<Array<{ state: string; release: string; why: string | null }>> =>
    (await this.t.owner`select r.state, r.release_id, r.error from runs r join conversations c on c.area_id = r.area_id and c.case_id = r.case_id where c.id = ${talk} order by r.created_at, r.id`).map((row: any) => ({ state: row.state, release: row.release_id, why: row.error?.message ?? null }))
}

describe('a chat agent that is stopped, repaired, and let go on with the repaired release', () => {
  let d: Desk
  let [v1, v2, stop] = ['', '', '']
  const talks: Record<'waits' | 'rests' | 'begins', string> = { waits: '', rests: '', begins: '' }
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await new Desk().begin()
    v1 = await lettersIn(d.program, withDesk('Version one'))
    talks.waits = await d.talk('first')
    talks.rests = await d.talk('rest')
    await d.answered(talks.waits, 1)
    await d.answered(talks.rests, 1)
  })

  test('whoever wants to write hears it before, and until when', async () => {
    expect(await d.stoppedFor()).toBeNull()
    stop = await d.stop({ covers: 'agent', id: 'desk' })
    expect(await d.stoppedFor()).toEqual({ form: 'pause', since: expect.any(String), until: null })
    const until = new Date(d.clock.now().getTime() + 2 * 86_400_000).toISOString()
    await d.asOlga('PUT', `/stops/${stop}/until`, { until, reason: 'They need two days.' })
    expect(await d.stoppedFor()).toMatchObject({ until })
    await d.asOlga('PUT', `/stops/${stop}/until`, { until: null, reason: 'Nobody knows when.' })
  })

  test('what is written meanwhile waits, and the operators see how many conversations would go on with the old release', async () => {
    await d.say(talks.waits, 'second')
    await d.held(talks.waits)
    await d.say(talks.waits, 'third')
    talks.begins = await d.talk('new one')
    await d.held(talks.begins)
    v2 = await lettersIn(d.program, withDesk('Version two'))
    // the newest one is already there, and the conversation keeps the one that it has
    await d.say(talks.begins, 'another')
    const { counts, today } = await d.asOlga('GET', `/stops/${stop}/cases`)
    expect(counts).toMatchObject({ waiting: 0, old: 0, talks: 2, oldTalks: 3 })
    expect(today).toEqual([{ package: 'letters', version: expect.any(String) }])
  })

  test('each message gets one answer, from the repaired agent', async () => {
    asked.length = 0
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    await d.answered(talks.waits, 3)
    await d.answered(talks.begins, 2)
    expect(await d.said(talks.waits)).toEqual([
      { text: 'first', answers: ['Version one: first'], state: 'answered' },
      { text: 'second', answers: ['Version two: second'], state: 'answered' },
      { text: 'third', answers: ['Version two: third'], state: 'answered' },
    ])
    expect((await d.said(talks.begins)).map(({ answers }) => answers)).toEqual([['Version two: new one'], ['Version two: another']])
    // the old one was never asked again
    expect(asked.toSorted()).toEqual(['Version two: another', 'Version two: new one', 'Version two: second', 'Version two: third'])
    const runs = await d.runs(talks.waits)
    expect(runs.filter(({ state }) => state === 'canceled')).toEqual(Array.from({ length: 2 }, () => ({ state: 'canceled', release: v1, why: 'The release of today answers this message, as a new run: It is repaired.' })))
    expect(runs.filter(({ state }) => state === 'done').map(({ release }) => release)).toEqual([v1, v2, v2])
  })

  test('a conversation in which nobody had written goes on with it too, and nothing is left at the stop', async () => {
    await d.say(talks.rests, 'goes on')
    await d.answered(talks.rests, 2)
    expect((await d.said(talks.rests)).at(-1)).toEqual({ text: 'goes on', answers: ['Version two: goes on'], state: 'answered' })
    await until('the stop is over for good', async () => (await d.t.owner`select 1 from stops where old_releases is not null`).length === 0)
    expect(await d.stoppedFor()).toBeNull()
    expect((await d.t.owner`select details from area_events where type = 'stop.lifted'`)[0]).toMatchObject({ details: { waiting: 'today', talks: 3 } })
  })

  test('without a word about it, a conversation keeps its release for its time, as before', async () => {
    const again = await d.stop({ covers: 'agent', id: 'desk' })
    await d.say(talks.rests, 'the ledger was down')
    await d.held(talks.rests)
    await lettersIn(d.program, withDesk('Version three'))
    await d.asOlga('DELETE', `/stops/${again}`, { reason: 'The ledger is back.' })
    await d.answered(talks.rests, 3)
    await d.say(talks.rests, 'and now')
    await d.answered(talks.rests, 4)
    expect((await d.said(talks.rests)).slice(-2).map(({ answers }) => answers[0])).toEqual(['Version two: the ledger was down', 'Version two: and now'])
  })

  test('when the release of a conversation is stopped and another one is active, that answers at once', async () => {
    const release = await d.stop({ covers: 'release', id: v2 })
    expect(await d.stoppedFor()).toBeNull()
    await d.say(talks.rests, 'who answers')
    await d.answered(talks.rests, 5)
    expect((await d.said(talks.rests)).at(-1)!.answers).toEqual(['Version three: who answers'])
    await d.asOlga('DELETE', `/stops/${release}`, { reason: 'Nobody has it any more.' })
  })
})

describe('what somebody sees before they write', () => {
  let d: Desk
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await new Desk().begin()
    await lettersIn(d.program, withDesk('Version one'))
  })

  test('the stop of the agent, of its talks, of its release and of the area, for a chat and for a form', async () => {
    const [{ id: release }] = await d.t.owner`select id from releases`
    const [{ id: start }] = (await d.asOlga('GET', '/starts')).starts.filter(({ kind }: any) => kind === 'manual')
    const seen: Array<[string, unknown, unknown]> = []
    for (const [name, what] of Object.entries({
      desk: { covers: 'agent', id: 'desk' }, writer: { covers: 'agent', id: 'writer' }, talks: { covers: 'workflow', id: 'chat:desk' }, letter: { covers: 'workflow', id: 'letter' }, release: { covers: 'release', id: release },
      area: { covers: 'area' }, model: { covers: 'model', id: 'main' }, end: { covers: 'agent', id: 'desk', form: 'end' },
    })) {
      const stop = await d.stop(what)
      seen.push([name, (await d.stoppedFor())?.form ?? null, (await d.asOlga('GET', `/starts/${start}/form`)).stopped?.form ?? null])
      await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'For a test.' })
    }
    expect(seen).toEqual([
      ['desk', 'pause', null], ['writer', null, 'pause'], ['talks', 'pause', null], ['letter', null, 'pause'], ['release', 'pause', 'pause'],
      ['area', 'pause', 'pause'], ['model', null, null], ['end', 'end', null],
    ])
  })

  test('of two stops, both have to be over first', async () => {
    const at = (hours: number) => new Date(d.clock.now().getTime() + hours * 3_600_000).toISOString()
    const one = await d.stop({ covers: 'agent', id: 'desk', until: at(2) })
    const two = await d.stop({ covers: 'area', until: at(5) })
    expect(Date.parse((await d.stoppedFor()).until)).toBeGreaterThan(Date.parse(at(4)))
    await d.asOlga('PUT', `/stops/${one}/until`, { until: null, reason: 'Nobody knows when.' })
    expect((await d.stoppedFor()).until).toBeNull()
    for (const stop of [one, two]) await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'For a test.' })
  })
})

describe('what comes along, and what is not asked a second time', () => {
  let d: Desk
  let stop = ''
  const talks: string[] = []
  const waits = async (text: string, files?: string[]): Promise<string> => {
    const talk = await d.talk('first')
    await d.answered(talk, 1)
    talks.push(talk)
    return text === '' ? talk : (await d.say(talk, text, files), talk)
  }
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await new Desk().begin(['runs', 'flows', 'settings', 'chat', 'files'])
    await lettersIn(d.program, withDesk('Version one'))
  })

  test('a file, a message that somebody has taken back, one whose conversation is deleted, and one for which a person was asked already', async () => {
    const { id: file } = await handIn(d.program, 'lamp.txt', new TextEncoder().encode('The lamp is green.'), d.mia)
    const [withFile, takenBack, deleted, hasAsked] = [await waits(''), await waits(''), await waits(''), await waits('')]
    stop = await d.stop({ covers: 'agent', id: 'desk' })
    await d.say(withFile, 'Look at this', [file])
    for (const talk of [takenBack, deleted, hasAsked]) await d.say(talk, 'Book it')
    for (const talk of talks) await d.held(talk)
    const [{ run_id: run }] = await d.t.owner`select run_id from conversation_turns where conversation_id = ${hasAsked} and number = 2`
    await d.t.owner`insert into questions (area_id, id, run_id, request_key, request, role, state, created_at, due_at, ends_at, ended_at, answer) values ('finance', 'asked-before', ${run}, 'q', '{}', 'clerk', 'answered', now(), now(), now(), now(), '{}')`
    await lettersIn(d.program, withDesk('Version two'))
    await d.send(d.mia, 'POST', `/conversations/${takenBack}/stop`, {})
    await d.send(d.mia, 'DELETE', `/conversations/${deleted}`)
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    await d.answered(withFile, 2)
    await d.answered(hasAsked, 2)
    await until('the stop is over for good', async () => (await d.t.owner`select 1 from stops where old_releases is not null`).length === 0)
    expect((await d.said(withFile)).at(-1)!.answers).toEqual(['Version two: Look at this It is green.'])
    // something was done for it already: it goes on as it began
    expect((await d.said(hasAsked)).at(-1)!.answers).toEqual(['Version one: Book it'])
    expect((await d.said(takenBack)).map(({ state }) => state)).toEqual(['answered', 'stopped'])
    expect((await call(d.program, d.mia, 'GET', `/api/v1/areas/finance/conversations/${deleted}`)).status).toBe(404)
    // who has handed in the file reads it in the conversation, as before
    const { messages } = await d.send(d.mia, 'GET', `/conversations/${withFile}/messages`)
    expect(messages.flatMap(({ parts }: any) => parts.filter(({ kind }: any) => kind === 'file')).map(({ id, name }: any) => [id, name])).toEqual([[file, 'lamp.txt']])
    const content = await call(d.program, d.mia, 'GET', `/api/v1/areas/finance/files/${file}/content`)
    expect([content.status, content.body]).toEqual([200, 'The lamp is green.'])
    // nothing goes on for the others
    expect((await d.t.owner`select 1 from runs where ended_at is null`).length).toBe(0)
  })
})

describe('a message for which there is no money today', () => {
  let d: Desk
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await new Desk().begin(['runs', 'flows', 'settings', 'chat', 'budgets'])
    await lettersIn(d.program, withDesk('Version one'))
  })

  let versions = 0
  test.each(['refuse', 'wait'] as const)('it waits on, and gets its one answer from the repaired agent when there is some again (%s)', async (atEnd) => {
    await lettersIn(d.program, withDesk(`Version ${++versions}`))
    const talk = await d.talk('first')
    await d.answered(talk, 1)
    const stop = await d.stop({ covers: 'agent', id: 'desk' })
    await d.say(talk, 'second')
    await d.held(talk)
    await lettersIn(d.program, withDesk(`Version ${++versions}`))
    const put = (runs: number, replaces: number | null) => d.send(d.people.ada, 'PUT', `/settings/budgets.${atEnd}`, { value: { for: 'area', per: 'day', runs, atEnd }, replaces, reason: 'For a test' })
    const { number } = await put(1, null)
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    await Bun.sleep(3_000)
    // of a budget that refuses, nothing of the tries is left. In the line of the other one stands the new run
    expect((await d.runs(talk)).map(({ state }) => state)).toEqual(atEnd === 'refuse' ? ['done', 'paused'] : ['done', 'canceled', 'queued'])
    expect((await d.said(talk)).filter(({ state }) => state === 'answered')).toHaveLength(1)
    await put(1000, number)
    await d.answered(talk, 2)
    expect((await d.said(talk)).map(({ answers }) => answers)).toEqual([[`Version ${versions - 1}: first`], [`Version ${versions}: second`]])
    await until('its run is over', async () => (await d.runs(talk)).map(({ state }) => state).toSorted().join(' ') === 'canceled done done')
  })
})

describe('a visitor of a website', () => {
  const lamps = new LampWorld(['flows'])
  let t: TestInstallation
  afterAll(async () => {
    await t?.drop()
    await lamps.stop()
  })

  test('whose message waited at the stop gets one answer, from the repaired agent, and the next one too', async () => {
    t = await createInstallation(lamps.settings)
    const program = await t.start({ fetch: lamps.fetch })
    await lampsIn(program)
    const [ada, olga] = [await addPerson(program, 'Ada', { finance: ['administrator'] }), await addPerson(program, 'Olga', { finance: ['operator'] })]
    await openLamps(program, ada)
    const asOlga = async (method: string, path: string, body: unknown): Promise<any> => {
      const answer = await call(program, olga, method, `/api/v1/areas/finance${path}`, body)
      if (answer.status >= 300) throw new Error(JSON.stringify(answer.body))
      return answer.body
    }
    const begun = Promise.withResolvers<void>()
    const stopped = Promise.withResolvers<void>()
    lamps.model.script = async ({ told, asked: messages, answers }) => {
      if (told.includes('Say that you are new.')) return `New: ${messages.at(-1)}`
      if (messages.at(-1)!.includes('second') && answers.length === 0) {
        begun.resolve()
        await stopped.promise
        return { tool: 'search-help', input: { question: 'bulb' } }
      }
      return `Old: ${messages.at(-1)}`
    }
    const nora = new Visitor(() => program)
    const { talk } = await nora.talk('first')
    await nora.say('second', { talk })
    await begun.promise
    const { stop } = await asOlga('POST', '/stops', { covers: 'agent', id: 'help', form: 'pause', reason: 'It says wrong things' })
    stopped.resolve()
    await until('her message waits', async () => (await asOlga('GET', `/stops/${stop.stopId}/cases`, undefined)).counts.talks === 1)
    const files = lampFiles()
    for (const [path, from, to] of [['agents/help.yaml', 'Help the visitor with', 'Say that you are new. Help the visitor with'], ['agent-package.yaml', 'version: "1.0.0"', 'version: "1.0.1"']] as const) {
      files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)).replace(from, to)))
    }
    await lampsIn(program, { files })
    await asOlga('DELETE', `/stops/${stop.stopId}`, { reason: 'It is repaired.', waiting: 'today' })
    const { messages } = await nora.answered(talk)
    expect(messages.map(({ said, answer, state }) => [said, answer.split('\n')[0], state])).toEqual([['first', expect.stringContaining('Old: first'), 'answered'], ['second', expect.stringContaining('New: second'), 'answered']])
    expect((await nora.talk('third', talk)).answer).toContain('New: third')
  })
})
