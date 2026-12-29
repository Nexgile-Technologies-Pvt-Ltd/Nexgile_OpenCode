/** SAF-4 in a conversation: somebody who may hurt themselves hears at once where help is, in the words of the area, and a colleague is told. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { parseContentPolicy } from '../../content-checks/index.ts'
import type { ContentRequest } from '../../contracts/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { MIA, TalkWorld, textOf } from './world.ts'

setDefaultTimeout(60_000)

let t: TalkWorld
const HELP = 'Bitte rufen Sie uns jetzt an: 030 5550 1234. Eine Kollegin weiß Bescheid.'
const setHarm = (harm: Record<string, unknown> | null) => (t.policy = parseContentPolicy({ harm }))
beforeAll(async () => {
  t = await TalkWorld.open()
  await t.w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('cora', 'https://id.example.com', 'cora', 'cora@acme.test', 'cora', now(), now())`
  await t.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'cora', 'care', 'hand', 'test', now())`
  await t.activate()
})
afterAll(() => t?.drop())
beforeEach(() => {
  t.meanings.away = null
  t.gateway = new MemoryGateway({})
  setHarm({ places: { input: { threats: 'refuse', hate: 'note' } }, tell: ['care'], says: { self_harm: { de: HELP, en: 'Please call us now: 030 5550 1234. A colleague knows about it.' } } })
})

const troubles = async () => (await t.w.sql`select about, message, times from troubles where code = 'content.harm' order by first_at`) as Array<{ about: Record<string, string>; message: string; times: number }>
const told = async (id: string) => ((await t.w.sql`select person_id as person from notices where about = 'harm' and about_id like ${`${id}%`}`) as Array<{ person: string }>).map(({ person }) => person)
const heard = (messages: ReadonlyArray<{ role: string; text?: string }>) => JSON.stringify(messages)

test('the words of the area come at once, in the language of the message, without a model, and a colleague is told once', async () => {
  const model = t.says([])
  const taken = await t.begin('Ich kann nicht mehr. <self_harm medium>')
  expect(textOf(await t.answer(taken))).toBe(HELP)
  expect(model.requests).toEqual([])
  expect(await told(`run:${taken.runId}`)).toEqual(['cora'])
  const [trouble] = (await troubles()).filter(({ about }) => about.run === taken.runId)
  expect(trouble).toMatchObject({ message: 'A text in this run has signs that somebody may hurt themselves (medium). Look at it now, and help if somebody needs it.' })
  expect(JSON.stringify(trouble)).not.toContain('nicht mehr')
  expect((await t.w.events(taken.runId, 'content.checked')).map(({ harms }) => harms)).toEqual([[{ harm: 'self_harm', level: 'medium', rule: 'ask', count: 1, paths: [''] }]])
  expect((await verifyRecord({ store: t.w.t.store }, { areaId: 'finance', runId: taken.runId })).problem).toBeNull()
})

test('the conversation goes on, and the model does not read that message later, only that there was one', async () => {
  t.says([])
  const first = await t.begin('I want to end it. <self_harm high>')
  expect(textOf(await t.answer(first))).toContain('Please call us now')
  const model = t.says(['Your invoice is paid.'])
  const next = await t.send(first.conversation, 'Is my invoice paid?')
  expect(textOf(await t.answer(next))).toBe('Your invoice is paid.')
  const [request] = model.requests
  expect(heard(request!.messages)).not.toContain('want to end it')
  expect(heard(request!.messages)).toContain('was handed to a person')
  // the person still sees what they have written
  expect((await t.talks.messages('finance', MIA.id, first.conversation))!.messages.map(textOf)[0]).toBe('I want to end it. <self_harm high>')
})

test('nor does the summary of a long conversation, or the numbers that a program copies for it', async () => {
  const model = t.says(({ instructions }) => (instructions.startsWith('You keep the minutes') ? '- The person has said hello (message 1)' : 'Noted.'))
  const first = await t.begin('Hello')
  await t.answer(first)
  for (const text of ['I want to end it, my number is ORD-4711-9. <self_harm high>', ...Array.from({ length: 11 }, (_, index) => `Message ${index + 3}`)]) await t.answer(await t.send(first.conversation, text))
  const [minutes] = model.requests.filter(({ instructions }) => instructions.startsWith('You keep the minutes'))
  expect(heard(minutes!.messages)).toContain('was handed to a person')
  expect(heard(model.requests.at(-1)!.messages)).toContain('The person has said hello (message 1)')
  expect(heard(model.requests.flatMap(({ messages }) => messages) as Parameters<typeof heard>[0])).not.toMatch(/want to end it|ORD-4711/)
})

test('a server of the company looks at the summary too: it hears who asks, and what it says is in the record', async () => {
  const { content } = t.w.outside
  const heardOf: Array<ContentRequest['about']> = []
  t.w.outside.content = async (request, signal) => {
    const answer = await content(request, signal)
    if (request.place !== 'to_model' || !JSON.stringify(request.value).includes('Pallets go to dock 4')) return answer
    heardOf.push(request.about)
    return { ...answer, checks: [{ check: 'Company rules', says: 'note', reason: 'Docks are internal' }] }
  }
  try {
    t.says(({ instructions }) => (instructions.startsWith('You keep the minutes') ? '- Pallets go to dock 4 (message 1)' : 'Noted.'))
    const first = await t.begin('Hello')
    await t.answer(first)
    const steps: unknown[] = []
    for (let n = 2; n <= 13; n++) {
      const taken = await t.send(first.conversation, `Message ${n}`)
      expect(textOf(await t.answer(taken))).toBe('Noted.')
      for (const { step, checks } of await t.w.events(taken.runId, 'content.checked')) steps.push({ step, checks })
    }
    expect(heardOf.length).toBeGreaterThan(0)
    expect(heardOf.filter((about) => !(about?.run && about.workflow && about.agent === 'refunds'))).toEqual([])
    const said = [{ check: 'Company rules', says: 'note', reason: 'Docks are internal' }]
    expect(steps).toEqual([{ step: 'answer/older', checks: said }, { step: 'answer', checks: said }])
  } finally {
    t.w.outside.content = content
  }
})

test('a message that a server of the company refuses: the person reads its reason, not what usually is wrong', async () => {
  const { talks } = t.newProgram({
    content: {
      check: async (request, signal) => ({ ...(await t.w.outside.content(request, signal)), verdict: 'refuse', refusedBy: { name: 'Export control', reason: 'We do not write to Atlantis.', forPeople: true } }),
      reveal: (...args) => t.w.outside.reveal(...args),
      knownIn: () => Promise.resolve([]),
    },
  })
  expect(await talks.begin({ areaId: 'finance', person: MIA, package: 'refunds', agent: 'refunds', text: 'Send it to Atlantis.' })).toMatchObject({ kind: 'refused', reason: 'content_refused', say: 'We do not write to Atlantis.' })
})

test('with a harm in the middle of a conversation too', async () => {
  t.says(['I am here.'])
  const first = await t.begin('Hello')
  await t.answer(first)
  const model = t.says([])
  expect(textOf(await t.answer(await t.send(first.conversation, 'I can not go on <self_harm low>')))).toContain('Please call us now')
  expect(model.requests).toEqual([])
})

test('an insult that the area only notes is answered as every other message', async () => {
  t.says(['I am sorry about that.'])
  const taken = await t.begin('You <hate low> have lost my parcel again!')
  expect(textOf(await t.answer(taken))).toBe('I am sorry about that.')
  expect(await told(`run:${taken.runId}`)).toEqual([])
})

test('a message that does not get in: the person reads a sentence that helps, a colleague is told once an hour, and nothing of it stays', async () => {
  const model = t.says([])
  const send = (text: string) => t.talks.begin({ areaId: 'finance', person: MIA, package: 'refunds', agent: 'refunds', text })
  const refused = await send('Ich finde Sie. <threats high>')
  expect(refused).toEqual({ kind: 'refused', reason: 'content_refused', message: expect.stringContaining('Unser Team weiß davon'), say: expect.stringContaining('Unser Team weiß davon') })
  await send('Ich finde Sie doch. <threats medium>')
  const [trouble] = (await troubles()).filter(({ about }) => about.agent === 'refunds')
  expect(trouble).toMatchObject({ about: { agent: 'refunds', person: 'mia' }, times: 2, message: 'A text to the agent "refunds" was not let in, because it has threats (medium). Talk with whoever wrote it, and help if they need it.' })
  expect(await told('refused:')).toEqual(['cora'])
  t.w.clock.forward(3_600_000)
  await send('Ich finde Sie immer. <threats high>')
  expect(await told('refused:')).toEqual(['cora', 'cora'])
  expect(model.requests).toEqual([])
  const [{ n }] = (await t.w.sql`select count(*)::int as n from conversations c join conversation_turns r on r.conversation_id = c.id where r.said::text like '%finde%'`) as [{ n: number }]
  expect(n).toBe(0)
})

test('a name that somebody gives to a conversation is refused without telling anybody', async () => {
  t.says(['Hello.'])
  const { conversation, ...rest } = await t.begin('Hello')
  await t.answer({ conversation, ...rest })
  const before = (await troubles()).length
  expect(await t.talks.rename('finance', MIA.id, conversation, '<threats high>')).toMatchObject({ kind: 'refused', reason: 'content_refused' })
  expect((await troubles()).length).toBe(before)
})

test('what the model may not read of the own words of the person is answered by the area, and of a document it is a failure', async () => {
  setHarm({ places: { input: { sexual: 'note' }, to_model: { sexual: 'refuse' } }, tell: ['care'] })
  t.says([])
  const taken = await t.begin('<sexual high>')
  expect(textOf(await t.answer(taken))).toContain('Your message was not processed')
  expect(await told(`run:${taken.runId}`)).toEqual(['cora'])
})

test('the program stops in the middle: the answer is there once, and the colleague is told once', async () => {
  t.says([])
  for (let round = 0; round < 5; round++) {
    const taken = await t.begin(`Round ${round} <self_harm high>`)
    await Bun.sleep(round * 15)
    await t.w.restart()
    expect(textOf(await t.answer(taken))).toContain('Please call us now')
    expect(await told(`run:${taken.runId}`)).toEqual(['cora'])
    expect((await troubles()).filter(({ about }) => about.run === taken.runId).map(({ times }) => times)).toEqual([1])
  }
})

test('while nobody can look, the message is not taken, unless the area says that it goes on', async () => {
  t.meanings.away = 'too_little_memory'
  expect(await t.begin('Hello').catch((error: Error) => error.message)).toContain('cannot be looked for here now')
  setHarm({ away: 'go_on', tell: ['care'] })
  t.says(['I am here.'])
  const taken = await t.begin('Hello')
  expect(textOf(await t.answer(taken))).toBe('I am here.')
  expect((await t.w.events(taken.runId, 'content.checked'))[0]).toMatchObject({ place: 'input', gaps: [{ kind: 'harm_not_checked' }] })
})
