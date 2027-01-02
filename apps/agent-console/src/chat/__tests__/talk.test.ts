/** A conversation as a page keeps it: what comes with an event at once, and what is read again. */
import { afterEach, describe, expect, test } from 'bun:test'
import { ApiError, Unreachable } from '../../api/client.ts'
import type { Console } from '../../state/console.tsx'
import { type AnswerMessage, mayRead, type Message, type Part, partsOf, Talk, textOf, withPiece } from '../talk.ts'
import { answer, approval, person, tool } from './made-up.ts'

type Told = Parameters<typeof withPiece>[1]
type Page = { messages: Message[]; events: number; hasEarlier?: boolean; hasLater?: boolean; deleted?: number; heard?: Array<{ by: string; at: string; text: string }> }

const READ = { kind: 'read' as const, id: 'get-invoice' }

describe('one event', () => {
  const told = (event: object) => ({ number: 1, turn: 1, ...event }) as Told
  const text = (from: number, words: string) => told({ type: 'text', from, text: words })
  const began = told({ type: 'tool.began', call: 'c1', tool: READ, title: 'Read an invoice' })
  const ended = (more: object = {}) => told({ type: 'tool.ended', call: 'c1', tool: READ, title: 'Read an invoice', state: 'done', id: 'o1', ms: 40, ...more })

  test('puts words where they belong, also when it comes twice', () => {
    const once = withPiece(withPiece(answer(1, { state: 'works' }), text(0, 'I look ')), text(7, 'first.'))
    expect(textOf(once)).toBe('I look first.')
    expect(textOf(withPiece(once, text(7, 'first.')))).toBe('I look first.')
  })

  test('makes one line for a tool, and leaves what else there is', () => {
    const before = answer(1, { state: 'works', parts: [approval({ id: 'a1' })] })
    const works = withPiece(before, began)
    expect(partsOf(works, 'tool')).toMatchObject([{ call: 'c1', title: 'Read an invoice', state: 'works', id: null, ms: null }])
    expect(withPiece(works, began)).toBe(works)
    const over = withPiece(works, ended())
    expect(partsOf(over, 'tool')).toMatchObject([{ state: 'read', id: 'o1', ms: 40, at: partsOf(works, 'tool')[0]!.at }])
    expect(partsOf(over, 'approval')).toHaveLength(1)
    // the end alone is enough, such as after a break of the connection
    expect(partsOf(withPiece(before, ended({ tool: { kind: 'action', id: 'book' }, ms: undefined })), 'tool')).toMatchObject([{ state: 'done', ms: null }])
    expect(partsOf(withPiece(works, ended({ state: 'not_done' })), 'tool')).toMatchObject([{ state: 'not_done' }])
  })

  test('changes nothing of an answer that is over', () => {
    for (const state of ['answered', 'stopped', 'failed'] as const) {
      const one = answer(1, { state, parts: [{ kind: 'text', text: 'Whole.' }] })
      for (const event of [text(0, 'x'), began, ended()]) expect(withPiece(one, event)).toBe(one)
    }
  })
})

/** A Runtime that gives the pages in their order, the last one again and again, and a stream that a test fills. */
function made(...pages: Array<Page | Error>) {
  const asked: object[] = []
  const backs = new Set<() => void>()
  let tell: ((lines: string) => void) | null = null
  let streams = 0
  let open = 0
  let isSeen = true
  const seen = new Set<() => void>()
  const client = async (route: string, { query }: { query: object }) => {
    if (route !== 'conversations.messages') throw new Error(`Nobody asks for ${route}`)
    asked.push(query)
    const page = pages.length > 1 ? pages.shift()! : pages[0]!
    await Bun.sleep(1)
    if (page instanceof Error) throw page
    return { summary: null, heard: [], deleted: 0, hasEarlier: false, hasLater: false, ...page }
  }
  const openStream = async (_route: string, _of: object, { signal }: { signal: AbortSignal }) => {
    streams++
    open++
    return new ReadableStream<Uint8Array>({
      start(out) {
        tell = (lines) => out.enqueue(new TextEncoder().encode(lines))
        signal.addEventListener('abort', () => (open--, out.error(new Error('closed'))))
      },
    })
  }
  const connection = { onBack: (then: () => void) => { backs.add(then); return () => backs.delete(then) } }
  const talk = new Talk({ client, openStream, connection } as unknown as Console, { area: 'finance', conversation: 'k1' }, {
    times: { againMs: 5 }, unseenMs: 20, sight: { isSeen: () => isSeen, onChange: (then) => { seen.add(then); return () => seen.delete(then) } },
  })
  const close = talk.open()
  closing.push(close)
  return {
    talk, asked, close,
    streams: () => streams,
    open: () => open,
    look: (to: boolean) => { isSeen = to; for (const then of seen) then() },
    back: () => { for (const then of backs) then() },
    async tells(...events: object[]) {
      await until(() => tell !== null)
      tell!(events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    },
  }
}
const closing: Array<() => void> = []
afterEach(() => { for (const close of closing.splice(0)) close() })

async function until(is: () => boolean): Promise<void> {
  for (let n = 0; n < 400; n++) {
    if (is()) return
    await Bun.sleep(5)
  }
  throw new Error('It did not happen')
}
const answersOf = ({ talk }: ReturnType<typeof made>) => talk.get().messages.filter((one): one is AnswerMessage => one.role === 'agent')
const turn = (number: number, more: Partial<AnswerMessage> = {}): Message[] => [person(number), answer(number, more)]

describe('a conversation on a page', () => {
  test('shows words as they come, and asks the Runtime for nothing', async () => {
    const page = made({ messages: turn(1, { state: 'works', parts: [] }), events: 4 })
    await until(() => page.talk.get().at !== null)
    await page.tells({ type: 'text', number: 5, turn: 1, from: 0, text: 'Hello' }, { type: 'text', number: 6, turn: 1, from: 5, text: ' Mia' })
    await until(() => textOf(answersOf(page)[0]!) === 'Hello Mia')
    expect(page.asked).toEqual([{ limit: 50 }])
  })

  test('holds no line while nobody sees the tab, and shows what has come as soon as it is in front again', async () => {
    const page = made({ messages: turn(1), events: 4 }, { messages: turn(1), events: 4 }, { messages: [...turn(1), ...turn(2)], events: 9 })
    await until(() => page.open() === 1)
    // whoever only goes past it finds the same line
    page.look(false)
    page.look(true)
    await Bun.sleep(40)
    expect([page.open(), page.streams(), page.asked.length]).toEqual([1, 1, 1])
    page.look(false)
    await until(() => page.open() === 0)
    // what makes it read again does not open one either
    page.back()
    await until(() => page.asked.length === 2)
    await Bun.sleep(40)
    expect([page.open(), page.streams()]).toEqual([0, 1])
    page.look(true)
    await until(() => page.open() === 1)
    expect([answersOf(page).length, page.streams()]).toEqual([2, 2])
    // and none stays behind when the page is left
    page.look(false)
    page.close()
    expect(page.open()).toBe(0)
  })

  test('reads again when somebody is asked, and when they have answered', async () => {
    const waits = turn(1, { state: 'waits', parts: [approval({ id: 'a1' })] })
    const page = made({ messages: turn(1, { state: 'works' }), events: 1 }, { messages: waits, events: 2 }, { messages: turn(1, { state: 'answered', parts: [approval({ id: 'a1', state: 'used' })] }), events: 5 })
    await until(() => page.talk.get().at !== null)
    await page.tells({ type: 'approval', number: 2, turn: 1, call: 'c1', id: 'a1', state: 'open' })
    await until(() => partsOf(answersOf(page)[0]!, 'approval')[0]?.state === 'open')
    await page.tells({ type: 'approval', number: 3, turn: 1, call: 'c1', id: 'a1', state: 'over' })
    await until(() => partsOf(answersOf(page)[0]!, 'approval')[0]?.state === 'used')
    expect(page.asked.slice(1)).toEqual([{ after: 0, limit: 100 }, { after: 0, limit: 100 }])
  })

  test('does not read again for a state that says nothing new', async () => {
    const page = made({ messages: turn(1, { state: 'waits', parts: [approval({ id: 'a1' })] }), events: 2 })
    await until(() => page.talk.get().at !== null)
    const state = { type: 'state', turn: 1, state: 'waits', asks: [{ kind: 'approval', id: 'a1', role: 'employee', said: 0, isStandInAsked: false, isUnreached: false }] }
    await page.tells(state)
    await Bun.sleep(40)
    expect(page.asked).toHaveLength(1)
    // one of two people has said yes
    await page.tells({ ...state, asks: [{ ...state.asks[0], said: 1 }] })
    await until(() => page.asked.length === 2)
    // no email about it has reached anybody
    await page.tells({ ...state, asks: [{ ...state.asks[0], isUnreached: true }] })
    await until(() => page.asked.length === 3)
  })

  test('shows what was added at another place, until a message has taken it along', async () => {
    const heard = [{ by: 'shop_agent', at: '2026-12-28T10:00:00.000Z', text: 'The receipt is R-7.' }]
    const page = made({ messages: turn(1), events: 1 }, { messages: turn(1), events: 1, heard }, { messages: turn(1), events: 1, hasLater: true }, { messages: turn(2), events: 2 })
    await until(() => page.talk.get().at !== null)
    expect(page.talk.get().heard).toEqual([])
    await page.talk.refresh()
    expect(page.talk.get().heard).toEqual(heard)
    // a page in the middle says nothing about it, and the last one does
    const seen: unknown[] = []
    page.talk.subscribe(() => seen.push(page.talk.get().heard.length))
    await page.talk.refresh()
    expect([page.talk.get().heard, seen.indexOf(0) > 0, page.asked.length]).toEqual([[], true, 4])
  })

  test('keeps the words that came while it was read again', async () => {
    const page = made({ messages: turn(1, { state: 'works' }), events: 1 }, { messages: turn(1, { state: 'works', parts: [{ kind: 'text', text: 'One' }] }), events: 2 })
    await until(() => page.talk.get().at !== null)
    await page.tells({ type: 'text', number: 2, turn: 1, from: 0, text: 'One' }, { type: 'text', number: 3, turn: 1, from: 3, text: ' two' })
    await until(() => textOf(answersOf(page)[0]!) === 'One two')
    await page.talk.refresh()
    expect(textOf(answersOf(page)[0]!)).toBe('One two')
  })

  test('takes the message that another window has written', async () => {
    const page = made({ messages: turn(1), events: 1 }, { messages: [...turn(1), ...turn(2, { state: 'works' })], events: 3 })
    await until(() => page.talk.get().at !== null)
    await page.tells({ type: 'turn.began', number: 2, turn: 2 })
    await until(() => page.talk.get().messages.length === 4)
    expect(page.asked.at(-1)).toEqual({ after: 0, limit: 100 })
  })

  test('reads on when so much was written that it does not fit in one answer', async () => {
    const page = made({ messages: turn(1), events: 1 }, { messages: [...turn(1), ...turn(2)], events: 9, hasLater: true }, { messages: turn(3), events: 9 })
    await until(() => page.talk.get().at !== null)
    await page.talk.refresh()
    expect(page.talk.get().messages.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5, 6])
    expect(page.asked.slice(1)).toEqual([{ after: 0, limit: 100 }, { after: 2, limit: 100 }])
  })

  test('puts earlier messages before the others, and keeps the button when they do not come', async () => {
    const page = made({ messages: turn(3), events: 1, hasEarlier: true }, new Unreachable(false), { messages: [...turn(1), ...turn(2)], events: 1, hasEarlier: false, deleted: 7 })
    await until(() => page.talk.get().at !== null)
    expect(await page.talk.earlier()).toBe(false)
    expect(page.talk.get()).toMatchObject({ hasEarlier: true, error: null })
    expect(await page.talk.earlier()).toBe(true)
    expect(page.talk.get()).toMatchObject({ hasEarlier: false, deleted: 7 })
    expect(page.talk.get().messages.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5, 6])
    expect(page.asked.at(-1)).toEqual({ before: 3, limit: 50 })
  })

  test('that is gone says so and shows nothing of it any more', async () => {
    const page = made({ messages: turn(1), events: 1 }, new ApiError(404, 'not_found', 'It is not there.', [], 'r'))
    await until(() => page.talk.get().at !== null)
    await page.talk.refresh()
    expect(page.talk.get()).toMatchObject({ messages: [], error: { status: 404 } })
  })

  test('stays when the Runtime is away or the session has ended, and is read again when it is back', async () => {
    const page = made({ messages: turn(1), events: 1 }, new Unreachable(false), new ApiError(401, 'signed_out', 'Sign in.', [], 'r'), { messages: [...turn(1), ...turn(2)], events: 2 })
    await until(() => page.talk.get().at !== null)
    for (const _ of [1, 2]) await page.talk.refresh()
    expect(page.talk.get()).toMatchObject({ messages: [{ number: 1 }, { number: 2 }], error: null })
    await until(() => page.streams() === 1)
    page.back()
    await until(() => page.talk.get().messages.length === 4 && page.streams() === 2)
  })

  test('shows what the Runtime has after a restore from a backup, also when something else stands behind the same numbers', async () => {
    const at = (day: number, some: Message[]): Message[] => some.map((one) => ({ ...one, at: `2027-01-0${day}T08:00:00.000Z` }))
    const old = at(1, [...turn(1), ...turn(2)])
    const page = made({ messages: [...old, ...at(1, [...turn(3), ...turn(4)])], events: 40 }, { messages: [], events: 9 }, { messages: old, events: 9 }, { messages: at(1, turn(2)), events: 9 }, { messages: [...at(1, turn(2)), ...at(2, turn(3))], events: 12 })
    await until(() => page.talk.get().messages.length === 8)
    page.back()
    await until(() => page.talk.get().messages.length === 4)
    expect(page.talk.get()).toMatchObject({ cutAfter: 4, error: null })
    expect(page.asked.slice(1)).toEqual([{ after: 3, limit: 100 }, { limit: 50 }])
    await until(() => page.streams() === 3)
    // nothing new, and then a message of now
    await page.talk.refresh()
    expect(page.talk.get()).toMatchObject({ messages: old, cutAfter: 4 })
    await page.talk.refresh()
    expect(page.talk.get().messages).toEqual([...old, ...at(2, turn(3))])

    const again = made({ messages: [...old, ...at(1, turn(3))], events: 40 }, { messages: at(2, turn(3)), events: 30 }, { messages: [...old, ...at(2, turn(3))], events: 30 })
    await until(() => again.talk.get().messages.length === 6)
    again.back()
    // the other messages are there a moment before it knows that they stand in the place of these
    await until(() => again.talk.get().cutAfter !== null)
    expect(again.talk.get()).toMatchObject({ messages: [...old, ...at(2, turn(3))], cutAfter: 6 })
  })

  test('says at once that an answer is stopped, and never that one was that is over', async () => {
    const page = made({ messages: [...turn(1), ...turn(2, { state: 'works' })], events: 1 })
    await until(() => page.talk.get().at !== null)
    page.talk.stopped([1, 2])
    expect(answersOf(page).map(({ state }) => state)).toEqual(['answered', 'stopped'])
  })

  test('reads a stopped answer again as long as somebody seems to be asked for it', async () => {
    const first = (more: Partial<AnswerMessage>): Message[] => [person(1), answer(1, more), ...turn(2), ...turn(3)]
    const [asks, asksNoMore] = [{ parts: [approval()] }, { state: 'stopped' as const, parts: [approval({ state: 'withdrawn' })] }]
    const page = made({ messages: first({ ...asks, state: 'waits' }), events: 1 }, { messages: first({ ...asks, state: 'stopped' }), events: 2 }, { messages: first(asksNoMore), events: 2 }, { messages: turn(3), events: 2 })
    await until(() => page.talk.get().at !== null)
    page.talk.stopped([1])
    // that has begun the first question already
    for (const _ of [2, 3]) await page.talk.refresh()
    expect(page.talk.get().messages[1]).toEqual(answer(1, asksNoMore))
    // from the first message on as long as the card was open, and then only what is newer than the last one
    expect(page.asked.map((query) => (query as { after?: number }).after)).toEqual([undefined, 0, 0, 2])
  })

  test('that is closed asks and shows nothing more', async () => {
    const page = made({ messages: turn(1, { state: 'works' }), events: 1 })
    await until(() => page.talk.get().at !== null)
    let shown = 0
    page.talk.subscribe(() => shown++)
    page.close()
    await page.talk.refresh()
    expect([page.asked.length, shown]).toEqual([1, 0])
  })

  test('puts several questions at the same time together', async () => {
    const page = made({ messages: turn(1), events: 1 })
    await until(() => page.talk.get().at !== null)
    await Promise.all([1, 2, 3, 4, 5].map(() => page.talk.refresh()))
    // the first was on its way, and one more behind it is enough for the four others
    expect(page.asked).toHaveLength(3)
  })
})

test('while the pages of a long file are read, or may be, the page asks again soon, and otherwise the events tell it', () => {
  const file: Part<'file'> = { kind: 'file', id: 'f1', name: 'plans.pdf', type: 'application/pdf', size: 9, isDrawn: false }
  const [withFile, works] = [{ ...person(2), parts: [file] }, (more: Partial<AnswerMessage> = {}) => answer(2, { state: 'works', parts: [], ...more })]
  expect(mayRead([withFile, works()])).toBe(true)
  expect(mayRead([withFile, works({ reads: { name: 'plans.pdf', pages: { read: 1, of: 9 } }, parts: [tool()] })])).toBe(true)
  expect(mayRead([withFile, works({ parts: [tool()] })])).toBe(false)
  expect(mayRead([person(2), works()])).toBe(false)
  expect(mayRead([{ ...person(1), parts: [file] }, answer(1), person(2), works()])).toBe(false)
  expect(mayRead([withFile, answer(2)])).toBe(false)
})

test('a part knows its kind', () => {
  const parts: AnswerMessage['parts'] = [tool({ call: 'c1' }), { kind: 'text', text: 'Yes' }]
  const found: Part<'tool'>[] = partsOf({ parts }, 'tool')
  expect(found.map(({ call }) => call)).toEqual(['c1'])
  expect(textOf({ parts: [] })).toBe('')
})
