/** What a person reads of an answer while the model writes it (CHT-2): through the same rules as the whole one, and soon. */
import { describe, expect, test } from 'bun:test'
import { contactBeginsAt, contactsIn } from '@nexgile/agent-spec/unfinished'
import { type ContentPolicy, createContentChecks, MemoryHiddenValues, parseContentPolicy, topicCheck } from '../../content-checks/index.ts'
import type { ContentChecks, ModelAnswer } from '../../contracts/index.ts'
import { type AnswerReader, LiveAnswer } from '../live-answer.ts'
import { Sources } from '../sources.ts'

const HIDES = parseContentPolicy({ own: [{ name: 'Code names', words: ['Project Falcon'] }] })
const contentOf = (policy: ContentPolicy, more: Partial<Parameters<typeof createContentChecks>[0]> = {}) => createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, ...more })

function setUp(content: ContentChecks = contentOf(HIDES), { before = '', holdsAt }: { before?: string; holdsAt?: ConstructorParameters<typeof LiveAnswer>[0]['holdsAt'] } = {}) {
  const shown: string[] = []
  const heard: Array<() => void> = []
  const problems: unknown[] = []
  const stop = new AbortController()
  const reader: AnswerReader = {
    enough: stop.signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(),
    show: ({ text }) => {
      shown.push(text)
      for (const one of heard) one()
      return Promise.resolve()
    },
  }
  const answer = new LiveAnswer({ reader, content, scope: { areaId: 'finance', caseId: 'chat-1', runId: 'run-1' }, sources: new Sources([]), before, onProblem: (error) => void problems.push(error), ...(holdsAt && { holdsAt }) })
  return { answer, shown, heard, problems, stop }
}
const write = async (answer: LiveAnswer, pieces: string[], everyMs = 0) => {
  for (const piece of pieces) {
    answer.text(piece)
    if (everyMs > 0) await Bun.sleep(everyMs)
  }
}

describe('an answer that is read while it is written', () => {
  test('grows, and never says what the whole one does not say', async () => {
    const { answer, shown } = setUp()
    await write(answer, 'Pay to DE59 6474 3673 4820 9907 88 for Project Falcon today, please.'.match(/.{1,3}/gs)!, 15)
    await answer.ends()
    const whole = 'Pay to [iban 1 kfzqt] for [own 1 kfzqt] today, please.'
    expect(shown.length).toBeGreaterThan(3)
    expect(shown.filter((text) => !whole.startsWith(text))).toEqual([])
    expect(answer.hasShown()).toBe(true)
  })

  test('stops before a telephone number that the agent has made up, and shows no half of one that is right', async () => {
    const holdsAt = (text: string) => {
      const first = contactsIn(text).find(({ written }) => written !== '0800 123 4567')
      const at = first?.start ?? contactBeginsAt(text)
      return at === null ? null : { at, isForGood: first !== undefined }
    }
    const { answer, shown } = setUp(undefined, { holdsAt })
    await write(answer, 'It is late. Call 0800 123 4567 before ten. Or call 0800 765 4321 then, and say who you are.'.match(/.{1,3}/gs)!, 15)
    await answer.ends()
    expect(shown.at(-1)).toBe('It is late. Call 0800 123 4567 before ten. Or call')
    expect(shown.filter((text) => /\d/u.test(text) && !text.includes('0800 123 4567'))).toEqual([])
  })

  test('begins with what the agent said before it used its tools, and shows it no second time', async () => {
    const { answer, shown } = setUp(undefined, { before: 'I will look.\n\n' })
    await write(answer, ['It ', 'was paid ', 'on Monday. '], 50)
    await answer.ends()
    expect(shown[0]).toStartWith('I will look.\n\nIt')
    // the last word waits: the whole answer comes when it was looked at as a whole
    expect(shown.at(-1)).toBe('I will look.\n\nIt was paid on')
  })

  test('shows nothing more from the word on that the area does not let out: the model hears of it at the end', async () => {
    const { answer, shown } = setUp(contentOf(parseContentPolicy({ own: [{ name: 'Code names', words: ['Project Falcon'], places: { to_system: 'refuse' } }] })))
    await write(answer, ['It ', 'is for ', 'Project ', 'Falcon ', 'and ', 'more ', 'words. '], 50)
    await answer.ends()
    expect(shown.at(-1)).toBe('It is for')
  })

  test('is shown whole where another one judges it, such as a rule about topics', async () => {
    const policy = parseContentPolicy({ topics: [{ name: 'Advice', about: 'Which shares to buy', then: 'refuse' }] })
    const models = { call: () => Promise.reject<ModelAnswer>(new Error('Nobody asks before the answer is whole')) }
    const { answer, shown, problems } = setUp(contentOf(policy, { outside: [topicCheck({ models })] }))
    await write(answer, ['Buy ', 'these ', 'shares. '], 50)
    await answer.ends()
    expect([shown, problems, answer.hasShown()]).toEqual([[], [], false])
  })

  test('a check that fails shows nothing more, tells of it once, and does not end the answer', async () => {
    const content = contentOf(HIDES)
    let looks = 0
    const { answer, shown, problems } = setUp({ ...content, check: (...args) => (++looks === 2 ? Promise.reject(new Error('Away')) : content.check(...args)) } as ContentChecks)
    await write(answer, ['One ', 'two ', 'three ', 'four '], 60)
    await answer.ends()
    expect([shown, problems.length]).toEqual([['One'], 1])
  })

  test('ends with the person who stops it, and with a call that was cut off', async () => {
    for (const end of ['stop', 'drop'] as const) {
      const { answer, shown, stop } = setUp()
      await write(answer, ['One ', 'two '], 60)
      if (end === 'stop') stop.abort()
      else answer.drop()
      const count = shown.length
      await write(answer, ['three ', 'four '], 60)
      await answer.ends()
      expect(shown.length).toBe(count)
    }
  })

  /** How long 200 pieces are held back, the shortest first. */
  async function heldBack(): Promise<number[]> {
    const { answer, shown, heard } = setUp()
    // each word is a piece, and the one before it is settled by it
    const words = Array.from({ length: 201 }, (_, n) => (n % 25 === 7 ? 'DE59 6474 3673 4820 9907 88 ' : n % 10 === 3 ? `${n}.50 EUR ` : `word${n} `))
    const waits: number[] = []
    let open: Array<{ at: number; length: number }> = []
    let sent = ''
    const whole = (await contentOf(HIDES).check({ areaId: 'finance', caseId: 'chat-1', place: 'to_system', value: words.join(''), forPerson: true, isBeginning: true })).value
    const lengthOf = async (text: string) => (await contentOf(HIDES).check({ areaId: 'finance', caseId: 'chat-1', place: 'to_system', value: text, forPerson: true, isBeginning: true })).value.trimEnd().length
    const lengths: number[] = []
    for (const word of words) lengths.push(await lengthOf((sent += word)))
    heard.push(() => {
      const now = performance.now()
      waits.push(...open.filter(({ length }) => length <= shown.at(-1)!.length).map(({ at }) => now - at))
      open = open.filter(({ length }) => length > shown.at(-1)!.length)
    })
    for (const [n, word] of words.entries()) {
      // this piece is what the one before it has waited for
      if (n > 0) open.push({ at: performance.now(), length: lengths[n - 1]! })
      answer.text(word)
      await Bun.sleep(13)
    }
    await answer.ends()
    expect(whole).toBe(`${shown.at(-1)} word200 `)
    expect(waits.length).toBeGreaterThan(190)
    return waits.toSorted((a, b) => a - b)
  }

  test('200 pieces: how long the look at each one holds it back', async () => {
    const most = process.env.CI ? 500 : 60
    // what is slow by itself is so each time, and not only while the machine has other work
    let least = Infinity
    for (let round = 1; round <= 3 && least >= most; round++) {
      const sorted = await heldBack()
      const at = (share: number) => sorted[Math.ceil(sorted.length * share) - 1]!
      console.log(`[cht-2] the check holds a piece back for ${at(0.5).toFixed(1)} ms in the middle, ${at(0.95).toFixed(1)} ms for 95 of 100 (${sorted.length} pieces)`)
      least = Math.min(least, at(0.95))
    }
    expect(least).toBeLessThan(most)
  }, 40_000)
})
