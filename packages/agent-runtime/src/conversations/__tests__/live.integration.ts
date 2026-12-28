/** An answer that a person reads while the model writes it (CHT-2): with the real engine, tables, record and content checks, and windows at two programs. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, setDefaultTimeout, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY, parseContentPolicy } from '../../content-checks/index.ts'
import { MemoryGateway, type ScriptedAnswer } from '../../testing/index.ts'
import { StoredAnswerReader } from '../answer-reader.ts'
import type { LiveTalks, MessageTaken, TalkFrame } from '../index.ts'
import { TalkTexts } from '../texts.ts'
import { exportCase, readCaseKey } from '../../record/index.ts'
import { addTalkEvents, answerTurn, holdTurnOfRun, turnIsOver } from '../../store/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { MIA, TalkWorld, textOf, TOM } from './world.ts'

setDefaultTimeout(30_000)

let t: TalkWorld
/** The windows are connected to another program than the one that works. */
let other: LiveTalks
beforeAll(async () => {
  t = await TalkWorld.open()
  other = t.w.newLive(t.w.services.content)
  other.start()
  await t.activate()
})
afterAll(async () => {
  await other?.stop()
  await t?.drop()
})
beforeEach(() => {
  t.policy = DEFAULT_CONTENT_POLICY
  t.gateway = new MemoryGateway({})
})
afterEach(() => expect(t.w.warnings).toEqual([]))

/** A window of the Console: what it shows comes from the frames alone. */
class Screen {
  readonly frames: TalkFrame[] = []
  readonly answers = new Map<number, string>()
  /** Every text that ever stood there. */
  readonly seen: string[] = []
  ended: 'gone' | 'closing' | null = null
  last: number | undefined
  private seat: { close(): void } | null = null

  async open(conversation: string, { at = other, after = this.last, person = MIA.id }: { at?: LiveTalks; after?: number; person?: string } = {}): Promise<this> {
    this.seat = await at.follow({ areaId: 'finance', personId: person, conversation, ...(after !== undefined && { after }) }, { send: (frames) => frames.forEach(this.take), end: (why) => void (this.ended = why) })
    return this
  }

  get isOpen(): boolean {
    return this.seat !== null
  }

  take = (frame: TalkFrame): void => {
    this.frames.push(frame)
    if ('number' in frame) {
      if (frame.type !== 'again' && this.last !== undefined && frame.number <= this.last) throw new Error(`The event ${frame.number} came again behind ${this.last}`)
      this.last = frame.number
    }
    if (frame.type !== 'text') return
    const text = (this.answers.get(frame.turn) ?? '').slice(0, frame.from) + frame.text
    if (frame.from > (this.answers.get(frame.turn) ?? '').length) throw new Error(`There is a hole before ${JSON.stringify(frame.text)}`)
    this.answers.set(frame.turn, text)
    this.seen.push(text)
  }

  close(): void {
    this.seat?.close()
    this.seat = null
  }

  types = (): string[] => this.frames.filter(({ type }) => type !== 'text' && type !== 'state').map((frame) => (frame.type === 'turn.ended' ? `turn.ended ${frame.state}` : frame.type === 'tool.ended' ? `tool.ended ${frame.state}` : frame.type))
  text = (turn = 1): string => this.answers.get(turn) ?? ''
}

function gate(): { open(): void; wait(): Promise<void> } {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { open: () => resolve(), wait: () => promise }
}
const until = (is: () => boolean | Promise<boolean>) => t.w.until(async () => is())
const words = (text: string): string[] => text.match(/\S+\s*/g)!
const LONG = 'The invoice A-17 was paid on 4 January, and the money arrives within three days at the account that you gave us.'
/** The engine ends a canceled run a moment before its end stands in the table. */
const over = (runId: string) => until(async () => (await t.w.row(runId)).endedAt !== null)
const eventsIn = async (conversation: string): Promise<number> => ((await t.w.sql`select count(*)::int as n from conversation_events where conversation_id = ${conversation}`) as Array<{ n: number }>)[0]!.n
async function inTheCopy({ runId }: MessageTaken): Promise<unknown[]> {
  const lines: string[] = []
  await exportCase({ store: t.w.t.store, keys: KEYS }, { areaId: 'finance', caseId: (await t.w.row(runId)).caseId }, (line) => void lines.push(line))
  return lines.map((line) => JSON.parse(line) as { kind: string; by: string; text: string }).filter(({ kind }) => kind === 'message').map(({ by, text }) => [by, text])
}
const stop = (taken: MessageTaken, turn?: number) => t.talks.stop('finance', MIA.id, taken.conversation, turn)

test('the words come while the model writes them, at another program, and stand together as the whole answer', async () => {
  const half = gate()
  t.says([{ pieces: [...words(LONG).slice(0, 7), half.wait, ...words(LONG).slice(7)], everyMs: 5 }])
  const taken = await t.begin('Is A-17 paid?')
  const screen = await new Screen().open(taken.conversation)
  await until(() => screen.text() !== '')
  // the last word can still change
  expect('The invoice A-17 was paid on 4').toStartWith(screen.text())
  await until(() => screen.text() === 'The invoice A-17 was paid on')
  const now = await t.answerNow(taken)
  expect([now.state, textOf(now)]).toEqual(['works', 'The invoice A-17 was paid on'])
  half.open()
  const answer = await t.answer(taken)
  await until(() => screen.types().includes('turn.ended answered'))
  expect([textOf(answer), screen.text()]).toEqual([LONG, LONG])
  expect(screen.types()).toEqual(['turn.began', 'turn.ended answered'])
  expect(screen.frames.filter(({ type }) => type === 'text').length).toBeGreaterThan(1)
  const numbers = screen.frames.flatMap((frame) => ('number' in frame ? [frame.number] : []))
  expect(numbers).toEqual(numbers.toSorted((a, b) => a - b))
  screen.close()
})

test('a card that comes in three pieces shows in no event, not for a moment and not in part', async () => {
  t.says([{ pieces: ['It was paid with 4006 73', '46 9252 ', '3202', ' yesterday, and with K-1', '23456. '], everyMs: 60 }])
  const taken = await t.begin('How was it paid?')
  const screen = await new Screen().open(taken.conversation)
  const answer = await t.answer(taken)
  await until(() => screen.types().includes('turn.ended answered'))
  expect(textOf(answer)).toMatch(/^It was paid with \[card 1 [a-z]{5}\] yesterday, and with K-123456\.$/)
  expect(screen.text()).toBe(textOf(answer)!)
  for (const text of [...screen.seen, JSON.stringify(screen.frames)]) expect(text).not.toMatch(/4006|7346|9252|3202|\[card(?! 1 [a-z]{5}\])/)
  expect(screen.seen.length).toBeGreaterThan(1)
})

test('what the person has written themselves they read again, and nobody shows them what came from elsewhere', async () => {
  t.says([(request) => ({ pieces: [`You wrote ${/\[iban 1 [a-z]{5}\]/.exec(JSON.stringify(request.messages))![0]}, `, 'and the other one is ', 'DE02 1203 0000 0000 2020 51', '. Good?'], everyMs: 45 })])
  const taken = await t.begin('My account is DE89 3704 0044 0532 0130 00.')
  const screen = await new Screen().open(taken.conversation)
  await until(() => screen.types().includes('turn.ended answered'))
  expect(screen.text()).toMatch(/^You wrote DE89370400440532013000, and the other one is \[iban 2 [a-z]{5}\]\. Good\?$/)
  expect(textOf(await t.answer(taken))).toBe(screen.text())
})

test('an area that hides names from people shows nothing before the whole answer is there', async () => {
  t.policy = parseContentPolicy({ places: { to_system: { name: 'hide' } }, shownToPeople: [] })
  t.says([{ pieces: words('It was sent to Rosa Winter last week.'), everyMs: 45 }])
  const taken = await t.begin('Who was it?')
  const screen = await new Screen().open(taken.conversation)
  await until(() => screen.types().includes('turn.ended answered'))
  expect(screen.seen).toHaveLength(1)
  expect(screen.text()).toMatch(/^It was sent to \[person 1 [a-z]{5}\] last week\.$/)
})

describe('its tools', () => {
  test('are told when they begin and end, a sentence that a tool cuts goes on, and the sources come with their numbers', async () => {
    const reading = gate()
    t.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: async () => (await reading.wait(), { invoiceId: 'A-17', amount: '20.00', status: 'paid' }) } } })
    t.says([
      { pieces: ['Let me look ', 'at '], calls: [{ name: 'get-invoice', input: { invoiceId: 'A-17' } }] },
      (request) => ({ pieces: ['the invoice. It is paid ', '[sou', `${/\[(?:sou)(rce \d+\])/.exec((request.messages.at(-1) as { text: string }).text)![1]}`, ', and that is all.'], everyMs: 45 }),
    ])
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.types().includes('tool.began'))
    // its last word can still go on in the next part
    expect(screen.text()).toBe('Let me look')
    reading.open()
    await until(() => screen.types().includes('turn.ended answered'))
    expect(screen.types()).toEqual(['turn.began', 'tool.began', 'tool.ended done', 'source', 'turn.ended answered'])
    expect(screen.text()).toBe('Let me look at the invoice. It is paid [source 1], and that is all.')
    expect(screen.seen.filter((text) => /\[(?!source 1\])/.test(text))).toEqual([])
    const [began, ended] = screen.frames.filter(({ type }) => type.startsWith('tool.')) as Array<Extract<TalkFrame, { type: 'tool.began' | 'tool.ended' }>>
    expect([began!.call, began!.tool, began!.title]).toEqual([ended!.call, { kind: 'read', id: 'get-invoice' }, 'Read an invoice'])
    const answer = await t.answer(taken)
    expect(textOf(answer)).toBe(screen.text())
    expect(answer.parts.filter(({ kind }) => kind === 'source')).toEqual([{ kind: 'source', ...(screen.frames.find(({ type }) => type === 'source') as Extract<TalkFrame, { type: 'source' }>).source }])
  })

  test('that have begun come to their end after a stop, and no other one begins', async () => {
    const booking = gate()
    let booked = 0
    t.gateway = new MemoryGateway({ actions: { 'book-refund': { run: async () => (await booking.wait(), booked++, { refundId: 'G-1' }) } }, reads: { 'get-invoice': { run: () => ({ invoiceId: 'A-17' }) } } } as never)
    const model = t.says([
      { pieces: ['I book both.'], calls: ['A-17', 'A-18'].map((invoiceId) => ({ name: 'book-refund', input: { invoiceId, amount: '20.00' } })) },
      { pieces: ['Never said.'] },
    ])
    const taken = await t.begin('Book it')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.types().includes('tool.began'))
    expect(await stop(taken)).toEqual([1])
    await until(() => screen.types().includes('turn.ended stopped'))
    expect((await t.answerNow(taken)).state).toBe('stopped')
    booking.open()
    await over(taken.runId)
    expect([booked, model.requests.length, (await t.w.row(taken.runId)).state]).toEqual([1, 1, 'canceled'])
    expect(screen.types()).toEqual(['turn.began', 'tool.began', 'turn.ended stopped'])
  })
})

describe('stopped by the person', () => {
  test('in the middle: no word comes any more, what was shown stays, the tokens count, and the next message is answered at once', async () => {
    t.says([{ pieces: [...words(LONG).slice(0, 6), () => new Promise(() => {})] }])
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.text() === 'The invoice A-17 was paid')
    // heard by a program that does not work on it
    const { talks } = t.newProgram()
    const began = performance.now()
    expect(await talks.stop('finance', MIA.id, taken.conversation)).toEqual([1])
    await until(() => screen.types().includes('turn.ended stopped'))
    expect(performance.now() - began).toBeLessThan(500)
    const model = t.says(['The next one.'])
    const next = await t.send(taken.conversation, 'And A-18?')
    expect(textOf(await t.answer(next))).toBe('The next one.')
    await over(taken.runId)
    const stopped = await t.answerNow(taken)
    expect([stopped.state, textOf(stopped), stopped.canTryAgain, stopped.problem]).toEqual(['stopped', 'The invoice A-17 was paid', false, null])
    expect(stopped.tokens).toBeGreaterThan(5)
    expect(Number(stopped.costUsd)).toBeGreaterThan(0)
    expect((await t.w.row(taken.runId)).error).toMatchObject({ code: 'canceled', message: 'The person who asked has stopped the answer.' })
    expect(JSON.stringify(model.requests[0]!.messages)).toContain('The invoice A-17 was paid\\n\\n[This answer was stopped here.')
    expect(screen.types()).toEqual(['turn.began', 'turn.ended stopped', 'turn.began', 'turn.ended answered'])
    expect(screen.text()).toBe('The invoice A-17 was paid')
  })

  test('before the first word, twice at the same moment, and once more: it is stopped once', async () => {
    const model = t.says([() => new Promise<string>(() => {})])
    const taken = await t.begin('One')
    await until(() => model.requests.length === 1)
    const both = await Promise.all([stop(taken), stop(taken)])
    expect([both.flat(), await stop(taken)]).toEqual([[1], []])
    await over(taken.runId)
    const answer = await t.answerNow(taken)
    expect([answer.state, answer.parts]).toEqual(['stopped', []])
  })

  test('is heard at once by the program that writes, whatever the model says or does not say', async () => {
    t.says([() => new Promise<string>(() => {})])
    const taken = await t.begin('One')
    // it does not look from time to time
    const writer = t.w.newLive(t.w.services.content, { lookEveryMs: 3_600_000 })
    const listening = async () => ((await t.w.sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and query ilike 'listen%conversations%'`) as Array<{ n: number }>)[0]!.n
    const others = await listening()
    writer.start()
    await until(async () => (await listening()) > others)
    const [mine, another] = [mock(() => {}), mock(() => {})]
    writer.onStop('finance', taken.runId, mine)
    writer.onStop('finance', 'another', another)
    expect(await stop(taken)).toEqual([1])
    await until(() => mine.mock.calls.length > 0)
    expect([mine.mock.calls.length, another.mock.calls.length]).toEqual([1, 0])
    await writer.stop()
  })

  test('right behind the sending, whatever it does at that moment, it ends', async () => {
    t.says([{ pieces: words(LONG), everyMs: 10 }])
    for (const wait of [0, 5, 20, 60, 100]) {
      const taken = await t.begin(`After ${wait}`)
      await Bun.sleep(wait)
      expect(await stop(taken)).toEqual([1])
      await over(taken.runId)
      const answer = await t.answerNow(taken)
      expect(answer.state).toBe('stopped')
      expect(LONG).toStartWith(textOf(answer) ?? '')
    }
  })

  test('at the very end the answer is there or it is stopped, and the window and the messages say the same', async () => {
    for (const wait of [40, 45, 50, 55, 60, 65]) {
      t.says([{ pieces: words('Short and good.'), everyMs: 10 }])
      const taken = await t.begin('One')
      const screen = await new Screen().open(taken.conversation)
      await Bun.sleep(wait)
      await stop(taken)
      await over(taken.runId)
      const answer = await t.answerNow(taken)
      await until(() => screen.types().some((type) => type.startsWith('turn.ended')))
      expect(screen.types()).toEqual(['turn.began', `turn.ended ${answer.state}`].slice(screen.types().length === 1 ? 1 : 0))
      expect(screen.text()).toBe(textOf(answer) ?? '')
      screen.close()
    }
  })

  test('with others in the line: all of them, or the one that is named', async () => {
    t.says([() => new Promise<string>(() => {})])
    const first = await t.begin('One')
    const [second, third] = [await t.send(first.conversation, 'Two'), await t.send(first.conversation, 'Three')]
    expect(await stop(first, 2)).toEqual([2])
    expect([(await t.answerNow(first)).state, (await t.answerNow(second)).state, (await t.answerNow(third)).state]).toEqual(['works', 'stopped', 'in_line'])
    expect(await stop(first)).toEqual([1, 3])
    for (const { runId } of [first, second, third]) {
      await over(runId)
      expect((await t.w.row(runId)).state).toBe('canceled')
    }
  })

  test('when the answer is there already and only its run is still open, it stays', async () => {
    const end = gate()
    t.says([{ pieces: ['It is paid.', end.wait] }])
    const taken = await t.begin('One')
    const { caseId } = await t.w.row(taken.runId)
    const place = { areaId: 'finance', runId: taken.runId }
    const caseKey = await t.w.t.store.inArea('finance', (tx) => readCaseKey(KEYS, tx, { areaId: 'finance', caseId }), 'test')
    const answered = await new TalkTexts(t.w.t.store.objects).closeAnswer(place, caseKey!, { text: 'It is paid.', sources: [] })
    await t.w.t.store.inArea('finance', (tx) => answerTurn(tx, { runId: taken.runId, answered, tokens: 7, at: t.w.clock.now() }), 'test')
    expect(await stop(taken)).toEqual([])
    end.open()
    const answer = await t.answer(taken)
    expect([answer.state, textOf(answer)]).toEqual(['answered', 'It is paid.'])
  })

  test('by nobody else, and not in another conversation', async () => {
    t.says([() => new Promise<string>(() => {})])
    const taken = await t.begin('One')
    expect([await t.talks.stop('finance', TOM.id, taken.conversation), await t.talks.stop('finance', MIA.id, 'none'), await stop(taken, 7)]).toEqual([null, null, []])
    expect(await stop(taken)).toEqual([1])
  })

  test('and nobody ends the run within ten seconds: whoever looks after the area does', async () => {
    const model = t.says([() => new Promise<string>(() => {})])
    const taken = await t.begin('One')
    await until(() => model.requests.length === 1)
    const canceled: string[] = []
    const { talks } = t.newProgram({ cancel: async ({ runId, reason }) => canceled.push(`${runId} ${reason}`) > 0 })
    await t.w.live.stop()
    await t.w.engine.close({ graceMs: 0 })
    expect(await stop(taken)).toEqual([1])
    expect([await talks.endStopped('finance'), canceled]).toEqual([0, []])
    t.w.clock.forward(11_000)
    expect([await talks.endStopped('finance'), canceled]).toEqual([1, [`${taken.runId} The person who asked has stopped the answer.`]])
    await t.w.startProgram()
    await over(taken.runId)
    expect(await talks.endStopped('finance')).toBe(0)
  })

  test('when the program that wrote it was killed in that moment, another one ends the run', async () => {
    const model = t.says([() => new Promise<string>(() => {})])
    const taken = await t.begin('One')
    await until(() => model.requests.length === 1)
    await t.w.engine.close({ graceMs: 0 })
    expect(await stop(taken)).toEqual([1])
    expect(await t.talks.endStopped('finance')).toBe(0)
    await t.w.live.stop()
    await t.w.startProgram()
    await over(taken.runId)
    expect((await t.w.row(taken.runId)).state).toBe('canceled')
    expect(model.requests.length).toBe(1)
  })
})

describe('whoever writes an answer', () => {
  test('writes nothing more when another one has taken it over, or when the person has stopped it, also when nobody told them', async () => {
    const model = t.says([() => new Promise<string>(() => {})])
    const taken = await t.begin('One')
    await until(() => model.requests.length === 1)
    const { caseId } = await t.w.row(taken.runId)
    const newReader = () => new StoredAnswerReader({ store: t.w.t.store, keys: KEYS, clock: t.w.clock }, { areaId: 'finance', runId: taken.runId, caseId, releaseDigest: '' })
    const says = (text: string) => ({ text, sources: [] })
    const screen = await new Screen().open(taken.conversation)
    // it hangs, and is taken for dead
    const [dead, next] = [newReader(), newReader()]
    await dead.begins()
    await dead.show(says('It is'))
    await next.begins()
    await dead.show(says('It is not paid'))
    await next.show(says('It is paid'))
    await until(() => screen.text() === 'It is paid')
    expect([screen.seen.some((text) => text.includes('not')), dead.enough.aborted]).toEqual([false, false])

    expect(await stop(taken)).toEqual([1])
    await until(() => screen.types().includes('turn.ended stopped'))
    const count = await eventsIn(taken.conversation)
    expect(next.enough.aborted).toBe(false)
    await next.show(says('It is paid since May'))
    await dead.tell({ type: 'tool.began', key: 'c1', tool: { kind: 'read', id: 'get-invoice' }, title: 'Get invoice' })
    expect([next.enough.aborted, dead.enough.aborted, await eventsIn(taken.conversation)]).toEqual([true, true, count])
    expect(textOf(await t.answerNow(taken))).toBe('It is paid')
    const late = newReader()
    await late.begins()
    expect(late.enough.aborted).toBe(true)
    await over(taken.runId)
  })
})

describe('a window that was cut off', () => {
  test('goes on where it was, without a hole and without a word twice, and so does one that asks again and again', async () => {
    t.says([{ pieces: words(LONG), everyMs: 25 }])
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    const asking = new Screen()
    const ask = async (): Promise<void> => {
      const more = (await other.since({ areaId: 'finance', personId: MIA.id, conversation: taken.conversation, ...(asking.last !== undefined && { after: asking.last }) }))!
      more.frames.forEach(asking.take)
      asking.last = more.last
    }
    for (let round = 0; round < 6; round++) {
      await Bun.sleep(70)
      screen.close()
      await ask()
      await Bun.sleep(30)
      await screen.open(taken.conversation, { at: round % 2 === 0 ? t.w.live : other })
    }
    await until(() => screen.types().includes('turn.ended answered'))
    await ask()
    for (const one of [screen, asking]) {
      expect(one.text()).toBe(LONG)
      expect(one.types()).toEqual(['turn.began', 'turn.ended answered'])
    }
    expect(textOf(await t.answer(taken))).toBe(LONG)
  })

  test('sits down beside one that has read more: each gets what it has not read, and nothing twice', async () => {
    t.says([{ pieces: words(LONG), everyMs: 45 }])
    const taken = await t.begin('Is A-17 paid?')
    const first = await new Screen().open(taken.conversation)
    await until(() => first.text().split(' ').length > 6)
    const second = await new Screen().open(taken.conversation, { after: 0 })
    await until(() => [first, second].every((screen) => screen.types().includes('turn.ended answered')))
    for (const { frames, text, types } of [first, second]) {
      const numbers = frames.flatMap((frame) => ('number' in frame ? [frame.number] : []))
      expect(numbers).toEqual([...new Set(numbers)].toSorted((a, b) => a - b))
      expect([text(), types()]).toEqual([LONG, ['turn.began', 'turn.ended answered']])
    }
    first.close()
    second.close()
  })

  test('begins at the number that came with the messages', async () => {
    const half = gate()
    t.says([{ pieces: [...words(LONG).slice(0, 7), half.wait, ...words(LONG).slice(7)] }])
    const taken = await t.begin('Is A-17 paid?')
    await until(async () => textOf(await t.answerNow(taken)) === 'The invoice A-17 was paid on')
    const page = (await t.talks.messages('finance', MIA.id, taken.conversation))!
    const screen = new Screen()
    screen.answers.set(1, textOf(page.messages[1]!)!)
    await screen.open(taken.conversation, { after: page.events })
    half.open()
    await until(() => screen.types().includes('turn.ended answered'))
    expect([screen.text(), screen.types()]).toEqual([LONG, ['turn.ended answered']])
  })

  test('for more events than one look brings gets all of them at once, and one that asks gets the next part each time', async () => {
    t.says(['Yes.'])
    const taken = await t.begin('One')
    await t.answer(taken)
    const screen = await new Screen().open(taken.conversation, { after: 0 })
    await until(() => screen.types().includes('turn.ended answered'))
    const seen = screen.last!
    screen.close()
    const events = Array.from({ length: 1_100 }, (_, at) => ({ type: 'tool.began' as const, facts: { call: `c${at}`, tool: { kind: 'read' as const, id: 'get-invoice' }, title: `Look ${at}` } }))
    await t.w.t.store.inArea('finance', (tx) => addTalkEvents(tx, { conversationId: taken.conversation, number: 1 }, events, t.w.clock.now()), 'test')
    const began = performance.now()
    await screen.open(taken.conversation)
    await until(() => screen.last === seen + 1_100)
    // sooner than the next look, which would find them too
    expect(performance.now() - began).toBeLessThan(4_000)
    expect(screen.types().filter((type) => type === 'tool.began')).toHaveLength(1_100)
    const parts: number[] = []
    for (let after = seen; after < seen + 1_100; ) {
      const more = (await other.since({ areaId: 'finance', personId: MIA.id, conversation: taken.conversation, after }))!
      parts.push(more.frames.length)
      after = more.last
    }
    expect(parts).toEqual([500, 500, 100])
  })

  test('for so long that the events are deleted reads the messages again, and what was shown of a stopped answer stays', async () => {
    t.says([{ pieces: [...words(LONG).slice(0, 6), () => new Promise(() => {})] }])
    const taken = await t.begin('Is A-17 paid?')
    await until(async () => textOf(await t.answerNow(taken)) === 'The invoice A-17 was paid')
    await stop(taken)
    await over(taken.runId)
    await t.talks.foldEvents('finance')
    expect(await eventsIn(taken.conversation)).toBeGreaterThan(2)
    // whoever gives a person the copy of what is held of them gives them this too
    const before = await inTheCopy(taken)
    expect(before).toEqual([['person', 'Is A-17 paid?'], ['agent', 'The invoice A-17 was paid']])
    t.w.clock.forward(11 * 60_000)
    while ((await t.talks.foldEvents('finance')) > 0);
    expect([await eventsIn(taken.conversation), textOf(await t.answerNow(taken))]).toEqual([0, 'The invoice A-17 was paid'])
    expect(await inTheCopy(taken)).toEqual(before)
    const screen = await new Screen().open(taken.conversation, { after: 1 })
    await until(() => screen.frames.length > 0)
    expect(screen.frames).toEqual([{ type: 'again', number: (await t.talks.messages('finance', MIA.id, taken.conversation))!.events }])
    t.says(['Go on.'])
    await t.answer(await t.send(taken.conversation, 'Two'))
    await until(() => screen.types().includes('turn.ended answered'))
    expect(screen.text(2)).toBe('Go on.')
  })

  test('is told that the conversation is gone, and nobody else gets a word or a number of it', async () => {
    t.says([{ pieces: ['One ', () => new Promise(() => {})] }])
    const taken = await t.begin('One')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.types().includes('turn.began'))
    const strange = await new Screen().open(taken.conversation, { person: TOM.id })
    expect([strange.isOpen, await other.since({ areaId: 'finance', personId: TOM.id, conversation: taken.conversation }), await other.since({ areaId: 'finance', personId: MIA.id, conversation: 'none' })]).toEqual([false, null, null])
    expect(await t.talks.remove('finance', MIA.id, taken.conversation)).toBe(true)
    await until(() => screen.ended === 'gone')
    expect((await new Screen().open(taken.conversation)).isOpen).toBe(false)
  })
})

describe('when something fails', () => {
  const invoices = () => new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'A-17', amount: '20.00', status: 'paid' }) } } })

  test('the vendor cuts it before a word was shown: it is tried again', async () => {
    let count = 0
    t.says(() => (count++ === 0 ? { pieces: ['Hal'], breaks: 'broken_answer' } : { pieces: words('Now it is whole.') }))
    const taken = await t.begin('One')
    const forward = setInterval(() => t.w.clock.forward(5_000), 50)
    try {
      expect(textOf(await t.answer(taken))).toBe('Now it is whole.')
    } finally {
      clearInterval(forward)
    }
    expect(count).toBe(2)
  })

  test('the vendor cuts it behind the first words: the person keeps them, and decides', async () => {
    let count = 0
    t.says(() => (count++ === 0 ? { pieces: [...words('It is paid, and the money')], everyMs: 45, breaks: 'broken_answer' } : { pieces: words('It is paid. The money comes tomorrow.'), everyMs: 20 }))
    const taken = await t.begin('One')
    const screen = await new Screen().open(taken.conversation)
    const failed = await t.answer(taken)
    expect([failed.state, textOf(failed), failed.canTryAgain, count]).toEqual(['failed', 'It is paid, and the', true, 1])
    await until(() => screen.types().includes('turn.failed'))
    expect(screen.frames.find(({ type }) => type === 'turn.failed')).toMatchObject({ problem: failed.problem!, canTryAgain: true })
    // whoever finds the end of the run once more says nothing again
    const events = await eventsIn(taken.conversation)
    await t.w.t.store.inArea('finance', async (tx) => turnIsOver(tx, (await holdTurnOfRun(tx, taken.runId))!, 'failed', t.w.clock.now()), 'test')
    expect(await eventsIn(taken.conversation)).toBe(events)
    expect((await t.talks.again('finance', MIA, taken.conversation)).kind).toBe('taken')
    await until(() => screen.types().includes('turn.ended answered'))
    expect(screen.types()).toEqual(['turn.began', 'turn.failed', 'turn.began', 'turn.ended answered'])
    expect([screen.text(), textOf(await t.answer(taken))]).toEqual(['It is paid. The money comes tomorrow.', 'It is paid. The money comes tomorrow.'])
  })

  test('the program stops in the middle of it: another one writes the answer, and the window follows', async () => {
    const model = t.says((_request, _place, signal) => (model.requests.length === 1 ? { pieces: [...words(LONG).slice(0, 6), () => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error)))] } : { pieces: words('The invoice A-17 is not paid yet.'), everyMs: 20 }))
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.text() === 'The invoice A-17 was paid')
    await t.w.restart()
    expect(textOf(await t.answer(taken))).toBe('The invoice A-17 is not paid yet.')
    await until(() => screen.types().includes('turn.ended answered'))
    expect([screen.text(), screen.types(), model.requests.length]).toEqual(['The invoice A-17 is not paid yet.', ['turn.began', 'turn.ended answered'], 2])
  })

  test('the program stops while a tool works: the window hears of the tool once', async () => {
    let calls = 0
    t.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: () => (calls++ === 0 ? new Promise<never>(() => {}) : { invoiceId: 'A-17', amount: '20.00', status: 'paid' }) } } })
    t.says([{ text: 'I look.', calls: [{ name: 'get-invoice', input: { invoiceId: 'A-17' } }] }, 'It is paid.'])
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    await until(() => calls === 1 && screen.types().includes('tool.began'))
    await t.w.restart()
    expect((await t.answer(taken)).state).toBe('answered')
    await until(() => screen.types().includes('turn.ended answered'))
    expect([screen.types().filter((type) => type.startsWith('tool')), calls]).toEqual([['tool.began', 'tool.ended done'], 2])
  })

  test('an empty piece, half of an emoji and an answer of spaces: nothing of them shows', async () => {
    t.says([{ pieces: ['Done ', '', '\uD83D', '\uDE00', ' and good. ', ' \n '], everyMs: 45 }] satisfies ScriptedAnswer[])
    const taken = await t.begin('One')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.types().includes('turn.ended answered'))
    expect(screen.text()).toBe('Done 😀 and good.')
    for (const text of screen.seen) expect(text.isWellFormed()).toBe(true)
  })

  test('one that is longer than it may be is written again, and the shorter one takes its place', async () => {
    const model = t.says(() => (model.requests.length === 1 ? { pieces: words(LONG), everyMs: 20, cut: true } : { pieces: words('The invoice A-17 is paid.'), everyMs: 20 }))
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.types().includes('turn.ended answered'))
    expect([screen.text(), textOf(await t.answer(taken)), screen.types()]).toEqual(['The invoice A-17 is paid.', 'The invoice A-17 is paid.', ['turn.began', 'turn.ended answered']])
    expect(screen.seen.some((text) => text.startsWith('The invoice A-17 was paid on 4 January'))).toBe(true)
  })

  test('the vendor takes no more calls behind the first words: they stay, and every call that was made counts', async () => {
    t.gateway = invoices()
    const model = t.says(() => (model.requests.length === 1 ? { pieces: words('I will look. '), everyMs: 45, calls: [{ name: 'get-invoice', input: { invoiceId: 'A-17' } }] } : { fails: 'bad_request' }))
    const taken = await t.begin('Is A-17 paid?')
    const screen = await new Screen().open(taken.conversation)
    const failed = await t.answer(taken)
    expect([failed.state, textOf(failed), model.requests.length]).toEqual(['failed', 'I will look.', 2])
    await until(() => screen.types().includes('turn.failed'))
    expect([screen.text(), screen.types()]).toEqual(['I will look.', ['turn.began', 'tool.began', 'tool.ended done', 'turn.failed']])
    expect(failed.tokens).toBeGreaterThan(0)
  })

  test('the money of the conversation is used up in the middle: it says so, what was shown stays, and what was spent is right', async () => {
    t.gateway = invoices()
    await t.activate((agent) => agent.replace('tokens: 400000 }', 'tokens: 17000 }').replace('max_model_calls: 12', 'max_model_calls: 12\nmax_answer_tokens: 1000'))
    try {
      const model = t.says(() => ({ pieces: words('I will look. '), everyMs: 45, calls: [{ name: 'get-invoice', input: { invoiceId: `A-${model.requests.length}` } }] }))
      const taken = await t.begin('Is it paid?')
      const screen = await new Screen().open(taken.conversation)
      const failed = await t.answer(taken)
      expect(failed).toMatchObject({ state: 'failed', problem: { code: 'costs_too_much' }, canTryAgain: true })
      const calls = model.requests.length
      expect(calls).toBeGreaterThan(2)
      expect(textOf(failed)).toBe(Array.from({ length: calls }, () => 'I will look.').join('\n\n'))
      await until(() => screen.types().includes('turn.failed'))
      expect(screen.text()).toBe(textOf(failed)!)
      // the call that would have gone over it was not made
      expect(failed.tokens).toBeLessThanOrEqual(17_000)
      expect(failed.tokens).toBeGreaterThan(17_000 - 4_000)
    } finally {
      await t.activate()
    }
  })

  test('an answer that the area refuses is written again, and the window shows the new one', async () => {
    t.policy = parseContentPolicy({ own: [{ name: 'Code names', words: ['Falkenhorst'], places: { to_system: 'refuse' } }] })
    const model = t.says((request) => (request.messages.at(-1)!.role === 'user' && model.requests.length === 1 ? { pieces: words('It is called Falkenhorst by us.'), everyMs: 45 } : { pieces: words('It is about a house.'), everyMs: 20 }))
    const taken = await t.begin('What is it called?')
    const screen = await new Screen().open(taken.conversation)
    await until(() => screen.types().includes('turn.ended answered'))
    expect([screen.text(), textOf(await t.answer(taken))]).toEqual(['It is about a house.', 'It is about a house.'])
    expect(JSON.stringify(screen.frames)).not.toContain('Falken')
  })
})
