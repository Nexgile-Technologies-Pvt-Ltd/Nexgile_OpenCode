/**
 * What every ready connection for customers and tickets (CNX-8), and for tasks and pages (CNX-7), has to do, against the made-up copy of its system, which refuses what the real
 * one refuses. `app-tests.ts` plays the examples; here a record is really there afterwards, once, and a customer really got a text, or did not.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { rightsOf } from '@nexgile/agent-connectors/schema'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { withOwn } from '@nexgile/agent-spec/apps'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { ServiceName } from '../../../../../../../infra/dev/fake-apps/core.ts'
import type { AnsweredSince, CallMemory, Json, JsonObject, SentBefore, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { lineTo } from './line.ts'
import { REFUSALS, refusalsIn } from './refusals.ts'

/** An action with its input. */
type Asked = [action: string, input: JsonObject]
type OwnFields = Record<string, JsonObject>

export interface DeskSystem {
  app: string
  /** Its name among the made-up services. */
  service: ServiceName
  fields?: Record<string, string>
  /** For a system that takes no key: `secret` is what a sign-in has given. */
  signIn?: { area: { client_id: string } }
  /** The key of a person with every right, or how to get one, and one that may only read. */
  secret: string | ((apps: FakeApps) => Promise<string>)
  readsOnly?: (apps: FakeApps) => Promise<string>
  /** Whose account the first one is. */
  account: string
  /** After so long the search knows what is new. */
  searchKnowsMs: number
  /** Until then nobody can say after a lost answer that nothing is there. Without it, that is known at once. */
  missingKnownMs?: number
  /** And yet a record that is there is found at once. */
  isFoundAtOnce?: true
  /** Looks for records with this text in them, and what they are called. */
  find: (words: string) => Asked
  named: (record: JsonObject) => string
  /** Somebody over there makes one more record with this title, where `find` looks. */
  oneMore?: (title: string) => [command: string, input: JsonObject]
  /** Makes a record with this title. `madeWith`: how it is sent, when that is no POST. */
  make: (title: string) => Asked
  madeWith?: 'PATCH'
  /** A word that stands in every call that changes something, when a question goes the same way. */
  changesSay?: string
  /** The field of its output with the number of what was made. */
  number: string
  /** It keeps no mark of ours, so what was there before is written down before the call. */
  writesDown?: true
  /** A title is there only once, so a second one is refused over there. */
  isUnique?: true
  /** How many records have this title over there. */
  count: (state: any, title: string) => number
  /** A record that is there from the start: how it is read, and how it is changed. */
  read: (state: any) => Asked
  change: (state: any) => Asked
  /** Somebody else changes the same record over there. */
  meddle: (apps: FakeApps) => Promise<unknown>
  /** Whether a change with the version of what was read is refused when somebody was faster. */
  holdsVersion: boolean
  answer: (state: any, text: string) => Asked
  /** Without it, the system has no text that only colleagues see. */
  note?: { write: (state: any, text: string) => Asked; /** Every such text. */ all: (state: any) => string[] }
  /** Every text that went out to a customer, or that everybody reads. */
  sentOut: (state: any) => string[]
  /** Fields of the company in what `read` gives: those that are there with their values, and one that this account cannot see. */
  own?: { fields: OwnFields; values: JsonObject; group: string; hidden?: string }
  /** Whether the system can look for this text at all. One that it cannot look for is refused, and nothing is asked. */
  takesInSearch?: (words: string) => boolean
  /** Texts that a search could take for a command, and that stand in no record. */
  tricky?: readonly string[]
}

export function deskTests(system: DeskSystem): void {
  const { app: id, service } = system
  const app = APPS[id]!
  const says = system.changesSay === undefined ? {} : { says: system.changesSay }
  let apps: FakeApps
  const START = new Date('2027-03-31T09:00:00Z')
  let time = START
  let secret: string
  let connector: AppConnector
  const state = () => apps.state(service)
  /** Everything that is there. A question counts too in some systems, and changes nothing. */
  const written = () => JSON.stringify(state(), (name, value) => (name === 'calls_today' ? undefined : value))
  /** Two that begin in the same second are not told apart by a system that keeps no mark of ours. */
  const attempt = (index: number) => attemptOf(index, new Date(time.getTime() - (1 - index) * 1_000))
  const later = (ms = 0) => { time = new Date(time.getTime() + ms) }
  /** What each attempt has written down. */
  const kept = new Map<string, JsonObject>()
  const memoryOf = (attemptId: string): CallMemory => ({ get known() { return kept.get(attemptId) ?? null }, write: async (value) => void kept.set(attemptId, value) })
  const callOf = ([action, input]: Asked, more: Partial<ToolCall> = {}): ToolCall => ({
    ...(app.actions[action]!.changes && { memory: memoryOf(more.attemptId ?? attempt(1)) }), areaId: 'office', connection: 'mine', operation: { app: id, action, version: app.actions[action]!.version }, input, outputSchema: null, forPerson: null,
    attemptId: app.actions[action]!.changes ? attempt(1) : null, key: app.actions[action]!.repeat === 'key' ? 'run-1/one' : null, expectVersion: null, timeoutMs: 20_000, ...more,
  })
  const ask = (asked: Asked, more: Partial<ToolCall> = {}): Promise<ToolOutcome> => (app.actions[asked[0]]!.changes ? connector.write(callOf(asked, more)) : connector.read(callOf(asked, more)))
  const good = async (asked: Asked, more: Partial<ToolCall> = {}) => {
    const outcome = await ask(asked, more)
    if (outcome.kind !== 'done') throw new Error(`"${asked[0]}" should be done: ${JSON.stringify(outcome)}`)
    return outcome
  }

  beforeAll(async () => {
    apps = await startFakeApps({ port: 0, now: () => time })
  })
  afterAll(() => apps.stop())
  beforeEach(async () => {
    time = START
    apps.reset()
    kept.clear()
    secret = typeof system.secret === 'string' ? system.secret : await system.secret(apps)
    connector = createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: id, sign_in: system.signIn ?? 'key', made_up: apps.url, ...(system.fields && { fields: system.fields }) }, secret }) })
  })

  test('the connection says whose account it is', async () => {
    expect(await connector.account('office', 'mine', null)).toMatchObject({ ok: true, name: system.account })
  })

  describe('one case, however often it goes wrong', () => {
    test('an answer that is lost: the record is found by our mark, and is there once', async () => {
      const wants = callOf(system.make('One case'))
      apps.fault({ fault: 'lost_answer', service, ...says, method: system.madeWith ?? 'POST' })
      const first = await connector.write(wants)
      if (app.actions[system.make('x')[0]]!.repeat === 'look') {
        expect(first.kind).toBe('not_known')
        if (system.missingKnownMs && !system.isFoundAtOnce) {
          expect((await connector.findWrite!(wants))!.kind).toBe('not_known')
          later(system.searchKnowsMs)
        }
        const found = await connector.findWrite!(wants)
        expect(found).toMatchObject({ kind: 'found', times: 1 })
        expect(String((found as { output: JsonObject }).output[system.number] ?? '')).not.toBe('')
      } else expect(await connector.write(wants)).toMatchObject({ kind: 'done' })
      expect(system.count(state(), 'One case')).toBe(1)
    })
    test('a server that failed did nothing, and we hear that nothing is there', async () => {
      const wants = callOf(system.make('One case'))
      if (app.actions[system.make('x')[0]]!.repeat !== 'look') return
      apps.fault({ fault: 'error_500', service, ...says, method: 'POST' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      later(system.missingKnownMs)
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
      expect(await connector.write(wants)).toMatchObject({ kind: 'done' })
      expect(system.count(state(), 'One case')).toBe(1)
    })
    test('another attempt is another case, and is not taken for this one', async () => {
      const wants = callOf(system.make('One case'))
      await good(system.make('One case'), { attemptId: attempt(0), key: 'run-1/zero' })
      later(system.missingKnownMs)
      if (system.writesDown) {
        apps.fault({ fault: 'error_500', service, ...says, method: 'POST' })
        await connector.write(wants)
      }
      if (app.actions[system.make('x')[0]]!.repeat === 'look' && !system.isUnique) expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
      const second = await ask(system.make('One case'))
      expect([second.kind, system.count(state(), 'One case')]).toEqual(system.isUnique ? ['refused', 1] : ['done', 2])
    })
  })

  describe('an answer to the customer and a note for colleagues are two actions', () => {
    const SECRET_WORDS = 'She is annoyed, be careful. <b>&amp; "quotes"</b>'
    const { note } = system
    if (note) test('a note never goes out', async () => {
      await good(note.write(state(), SECRET_WORDS))
      expect(system.sentOut(state()).join()).not.toContain('annoyed')
      expect(note.all(state()).filter((text) => text.includes('annoyed'))).toHaveLength(1)
    })
    test('an answer goes out once, with its line breaks and signs', async () => {
      const [text, before] = ['Guten Tag,\n\nwir prüfen das & melden uns. 🙂 1 < 2', system.sentOut(state())]
      await good(system.answer(state(), text))
      expect(system.sentOut(state())).toEqual([...before, text])
    })
    const answers = Object.values(app.actions).filter((one) => one.answered !== undefined)
    for (const marked of [false, ...(answers.some(({ input }) => 'marked' in input.properties) ? [true] : [])]) test.if(answers.length > 0)(`the system says who else has answered the customer since, in words of its reads, and a note and what we have written do not count${marked ? ', with a form' : ''}`, async () => {
      const since = time.toISOString()
      const look = async (ours: readonly SentBefore[] = []): Promise<AnsweredSince> => {
        const wants = callOf(system.answer(state(), 'The second answer'))
        expect(connector.answered!.isFor(wants.operation)).toBe(true)
        const outcome = await connector.answered!.since(wants, { since, ours: async () => ours })
        if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
        return outcome.output as unknown as AnsweredSince
      }
      expect((await look()).answers).toEqual([])
      later(2_000)
      if (note) await good(note.write(state(), 'Be careful'))
      expect((await look()).answers).toEqual([])
      later(2_000)
      const [action, input] = system.answer(state(), `Guten Tag,\n\nes kommt ${marked ? '**morgen**' : 'morgen'} an & ist bezahlt.`)
      const wants = callOf([action, { ...input, ...(marked && { marked }) }], { attemptId: attempt(1), key: 'run-1/two' })
      const at = time.toISOString()
      const { output } = (await connector.write(wants)) as { output: Json }
      later(2_000)
      const { answers: [first, ...others], conversation, shownBy } = await look()
      expect([first!.text, others]).toEqual([expect.stringContaining('es kommt morgen an & ist bezahlt.'), []])
      expect(Math.abs(Date.parse(first!.at) - Date.parse(at))).toBeLessThan(2_000)
      // the read that it names shows the message under the same number
      const [field] = Object.keys(wants.input)
      expect(JSON.stringify((await good([shownBy[0]!, { [field!]: conversation }])).output)).toContain(JSON.stringify(first!.message))
      expect(await look([{ key: wants.key, attemptId: wants.attemptId, operation: wants.operation, input: wants.input, at, output }])).toMatchObject({ answers: [], oursAt: first!.at })
    })
    test('when nobody knows whether it went out, it is looked for and not sent again', async () => {
      const before = system.sentOut(state())
      for (const [index, asked] of [system.answer(state(), 'Only once'), ...(note ? [note.write(state(), 'Only once inside')] : [])].entries()) {
        const wants = callOf(asked, { attemptId: attempt(index) })
        // a function that asks first changes something with a POST
        const { method } = app.actions[asked[0]]!.request ?? { method: 'POST' }
        apps.fault({ fault: 'lost_answer', service, ...says, method })
        if (app.actions[asked[0]]!.repeat === 'key') {
          // the same call once more brings what the first one has done, or does what it has not
          await connector.write(wants)
          expect(await connector.write(wants)).toMatchObject({ kind: 'done' })
          continue
        }
        expect((await connector.write(wants)).kind).toBe('not_known')
        expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1 })
      }
      expect(system.sentOut(state())).toEqual([...before, 'Only once'])
      if (note) expect(note.all(state()).filter((text) => text.includes('Only once inside'))).toHaveLength(1)
    })
  })

  describe('a value stays a value', () => {
    test('what somebody writes into a search finds only what has it in it', async () => {
      const titles = ["O'Neill \"late\" order", '100% sure_thing', 'Größe 数量', 'back\\slash here']
      for (const [index, title] of titles.entries()) await good(system.make(title), { attemptId: attempt(index), key: `run/${index}` })
      time = new Date(time.getTime() + system.searchKnowsMs)
      const found = async (words: string) => {
        // some take few searches in a second
        time = new Date(time.getTime() + 1_000)
        return { words, found: ((await good(system.find(words))).output as JsonObject[]).map(system.named) }
      }
      for (const title of titles) {
        if (system.takesInSearch?.(title) ?? true) expect(await found(title)).toEqual({ words: title, found: [title] })
        else expect(await ask(system.find(title))).toMatchObject({ kind: 'refused', code: 'bad_input' })
      }
      for (const words of system.tricky ?? []) expect(await found(words)).toEqual({ words, found: [] })
    }, 20_000)
  })

  describe('a record that somebody else changes too', () => {
    test('is not changed with an old version', async () => {
      if (!system.holdsVersion) return
      const { version } = await good(system.read(state()))
      expect(version).toBeString()
      // some know the time of a change only to the second
      later(1_000)
      await system.meddle(apps)
      const before = written()
      expect(await ask(system.change(state()), { expectVersion: version! })).toMatchObject({ kind: 'refused', code: 'version_changed' })
      expect(written()).toBe(before)
      const now = await good(system.read(state()))
      await good(system.change(state()), { expectVersion: now.version! })
      expect(written()).not.toBe(before)
    })
  })

  if (system.own) describe('the fields of this company', () => {
    const { fields, values, group, hidden } = system.own!
    const wanted = (more: OwnFields = {}) => withOwn(app.actions[system.read(state())[0]]!.output, group, { ...fields, ...more } as never) as unknown as JsonObject
    test('come back by their names, with their values', async () => {
      const { output, notes } = await good(system.read(state()), { outputSchema: wanted() })
      expect((output as Record<string, Json>)[group]).toEqual(values)
      expect(notes).toEqual([])
    })
    test('one that the account may not see, or that nobody has, is missing with a word about it, and is never empty', async () => {
      for (const name of ['No_such_field', ...(hidden ? [hidden] : [])]) {
        const { output, notes } = await good(system.read(state()), { outputSchema: wanted({ [name]: { type: 'string', nullable: true } }) })
        expect((output as Record<string, Json>)[group]).toEqual(values)
        expect(notes!.join()).toContain(`"${name}"`)
        expect(notes!.join()).toContain('This does not mean that it is empty.')
      }
    })
  })

  test('a right that is missing has its name', async () => {
    if (!system.readsOnly) return
    secret = await system.readsOnly(apps)
    await good(system.read(state()))
    const [action, input] = system.make('Not allowed')
    const refused = await ask([action, input])
    expect(refused).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    for (const right of rightsOf(app.actions[action]!)) expect((refused as { message: string }).message).toContain(app.rights[right]!.title.en)
    expect(system.count(state(), 'Not allowed')).toBe(0)
  })

  const refusals = REFUSALS[id]
  if (refusals) {
    describe('what a refusal means, in the words of the system', () => {
      test('each one that the description names is tried', () => {
        expect(refusals.map(({ entry }) => entry).toSorted()).toEqual(refusalsIn(app.refusals!, app.actions).toSorted())
      })
      test.each(refusals.map((one) => [one.entry, one] as const))('%s', async (_, { status, headers, body, means, read }) => {
        const said = () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', ...headers } })
        for (const isChange of [true, false]) {
          let refused = 0
          const line = lineTo(apps.url, ({ method, path, body: sent }) => {
            // with GraphQL a question goes the same way as a change
            if (isChange && (method === 'GET' || (path.endsWith('/graphql') && !sent.includes('mutation')))) return null
            refused++
            return said()
          })
          try {
            connector = createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: id, sign_in: system.signIn ?? 'key', made_up: line.url, ...(system.fields && { fields: system.fields }) }, secret }) })
            const before = written()
            const outcome = await ask((isChange ? system.change : system.read)(state()), { timeoutMs: 3_000 })
            // what another call still does has no end that anybody knows
            expect({ isChange, ...outcome }).toMatchObject({ isChange, ...(means === 'still_running' ? { kind: 'not_known' } : { kind: expect.stringMatching(/^(refused|not_sent)$/), code: isChange ? means : (read ?? means) }) })
            expect(refused).toBeGreaterThan(0)
            expect(written()).toBe(before)
          } finally {
            await line.stop()
          }
        }
      })
    })
  }

  const { oneMore } = system
  if (oneMore) test('a search that finds ten thousand gives as many as were asked for, says that there are more, and asks no more often than it needs', async () => {
    for (let index = 0; index < 10_000; index++) {
      // some were made in the same moment
      if (index % 50 === 0) later(1_000)
      const [command, input] = oneMore(`One of many ${index}`)
      await apps.do(service, command as never, input as never)
    }
    later(system.searchKnowsMs + 1_000)
    const [action, input] = system.find('many')
    const asked = async (limit: number) => {
      let calls = 0
      const line = lineTo(apps.url, () => (calls++, null))
      try {
        connector = createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: id, sign_in: system.signIn ?? 'key', made_up: line.url, ...(system.fields && { fields: system.fields }) }, secret }) })
        const { output, more } = await good([action, input], { operation: { app: id, action, version: app.actions[action]!.version, limit } as never, timeoutMs: 20_000 })
        const names = (output as JsonObject[]).map(system.named)
        return { found: new Set(names).size, given: names.length, others: names.filter((name) => !name.startsWith('One of many ')).length, more, calls }
      } finally {
        await line.stop()
      }
    }
    // a page holds fifty of them at least, and one call may be needed to learn what the names mean over there
    for (const [limit, most] of [[20, 2], [1_000, 22]] as const) {
      const { calls, ...rest } = await asked(limit)
      expect(rest).toEqual({ found: limit, given: limit, others: 0, more: true })
      expect(calls).toBeLessThanOrEqual(most)
    }
  }, 120_000)

  test('a record that is not there, and a number that is none, are refused and change nothing', async () => {
    const [action, input] = system.read(state())
    const [name] = Object.keys(input)
    const before = written()
    for (const wrong of ['999999999999', '../users/me', 'x?y=1', '0']) {
      const outcome = await ask([action, { ...input, [name!]: wrong }])
      expect({ wrong, kind: outcome.kind === 'done' ? 'done' : 'not done' }).toEqual({ wrong, kind: 'not done' })
    }
    expect(written()).toBe(before)
  })
}
