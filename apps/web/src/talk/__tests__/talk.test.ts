import { describe, expect, test } from 'bun:test'
import type { TalkCall, TalkDoBody, TalkDone, TalkProposal, TalkTurnBody } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import type { AnswerRefusal } from '@nexgile/shared/all-work/cloud'
import type { EarEvents } from '../ear'
import { type DeedEntry, phaseWords, Talk, TALK_RULES, type TalkDeps, type TalkTurn, wayTo } from '../talk'
import type { Sentence, VoiceEvents } from '../voice'

const WORKSPACE = '0197a1c2-0000-7000-8000-000000000001'
const settled = async (times = 8) => { for (let i = 0; i < times; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0)) }
const wordsOf = (key: string, values: Record<string, string> = {}): string =>
  ((en as Record<string, string>)[key] ?? `?${key}`).replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '')

/** A voice that reads for as long as the test wants. */
class MadeUpVoice {
  queue: Sentence[] = []
  now: Sentence | null = null
  heard: string[] = []
  soft = false
  constructor(private readonly events: VoiceEvents) {}
  get isSpeaking() { return this.now !== null }
  say(sentence: Sentence) {
    if (this.now) return void this.queue.push(sentence)
    this.events.onSpeaking(true)
    this.read(sentence)
  }
  private read(sentence: Sentence) {
    this.now = sentence
    this.heard.push(sentence.text)
    sentence.onStart?.()
  }
  /** The sentence is over. */
  next() {
    const next = this.queue.shift()
    if (next) return this.read(next)
    this.now = null
    this.events.onSpeaking(false)
  }
  all() { while (this.now) this.next() }
  stop() {
    const begun = this.now ? [this.now.text] : []
    this.queue = []
    if (this.now) {
      this.now = null
      queueMicrotask(() => { if (!this.now) this.events.onSpeaking(false) })
    }
    return begun
  }
  soften(isSoft: boolean) { this.soft = isSoft }
  recent() { return this.now?.text ?? '' }
}

const tell = (change: Partial<TalkProposal> = {}): TalkProposal => ({ deed: { do: 'tell', workspaceId: WORKSPACE, kind: 'thread', id: 't1', text: 'Only new ones.' }, title: 'The export', needsTap: false, ...change }) as TalkProposal
type Line = object
type Answer = readonly Line[] | Error | ((body: TalkTurnBody, signal: AbortSignal) => Response | Promise<Response>)
const streamed = (lines: readonly Line[]) => new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
const text = (...parts: string[]): Line[] => [...parts.map((part) => ({ text: part })), { done: true }]
/** An answer whose lines come when the test gives them. */
function slow() {
  let at!: ReadableStreamDefaultController<Uint8Array>
  const response = new Response(new ReadableStream<Uint8Array>({ start(controller) { at = controller } }))
  return {
    answer: (_: TalkTurnBody, signal: AbortSignal) => {
      signal.addEventListener('abort', () => { try { at.error(new DOMException('', 'AbortError')) } catch { /* Over */ } })
      return response
    },
    line: async (line: Line) => { at.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`)); await settled() },
    end: async () => { at.close(); await settled() },
    break: async () => { at.error(new TypeError('network')); await settled() },
  }
}

function talk(answers: Answer[], options: {
  call?: TalkCall | Error; beat?: () => TalkCall | Promise<TalkCall>; does?: (body: TalkDoBody, count: number) => TalkDone | Promise<TalkDone>; refusal?: AnswerRefusal; microphone?: () => Error | null
  deps?: Partial<TalkDeps>
} = {}) {
  let now = 1_000
  let ear!: EarEvents & { isSpeaking: () => boolean }
  let voice!: MadeUpVoice
  let microphone!: Parameters<TalkDeps['listen']>[0]
  const asked: TalkTurnBody[] = []
  const did: TalkDoBody[] = []
  const beats: boolean[] = []
  const kept: Array<readonly TalkTurn[]> = []
  const ears: string[] = []
  const learnt: string[] = []
  const opened: boolean[] = []
  let isStopped = 0
  let isAwake = false
  const it = new Talk({
    api: {
      begin: async () => { const call = options.call ?? { state: 'on', secondsLeft: 600 } as TalkCall; if (call instanceof Error) throw call; return call },
      beat: async (_, isOver) => { beats.push(isOver); return options.beat ? options.beat() : { state: 'on', secondsLeft: 500 } as TalkCall },
      turn: async (_, body, signal) => {
        asked.push(body)
        const answer = answers.shift()
        if (!answer) throw new Error('no answer was made up for this')
        if (answer instanceof Error) throw answer
        return typeof answer === 'function' ? answer(body, signal) : streamed(answer as readonly Line[])
      },
      do: async (_, body) => { did.push(body); return options.does ? options.does(body, did.length) : { result: 'taken', thread: null } as TalkDone },
    },
    listen: async (events, isUsual) => {
      const error = options.microphone?.()
      if (error) throw error
      microphone = events
      opened.push(isUsual)
      return { stop: () => { isStopped += 1 } }
    },
    microphoneProblem: () => 'denied' as never,
    ear: async (events) => {
      ear = events
      return { push: () => void ears.push('push'), setDeaf: (isDeaf) => void ears.push(isDeaf ? 'deaf' : 'hears'), sendNow: () => void ears.push('sendNow'), tryAgain: () => void ears.push('tryAgain'), drop: () => {}, close: () => void ears.push('closed') }
    },
    voice: (events) => (voice = new MadeUpVoice(events)),
    words: () => wordsOf, learn: (language) => void learnt.push(language), language: 'en',
    refusalOf: () => options.refusal ?? 'failed', isTapNeeded: (error) => String(error).includes('needs_tap'),
    keep: (turns) => void kept.push(turns), stayAwake: (isOn) => { isAwake = isOn }, now: () => now, ...options.deps,
  })
  const said = async (words: string, language: 'en' | 'de' | null = 'en') => { ear.onWords(words); ear.onTurn({ text: words, language }); await settled() }
  return {
    it, asked, did, beats, kept, ears, learnt, opened, said,
    get voice() { return voice }, get ear() { return ear }, get microphone() { return microphone },
    get state() { return it.snapshot() }, get isAwake() { return isAwake }, get stopped() { return isStopped },
    later: async (ms: number) => { now += ms; it.tick(); await settled() },
    kinds: () => it.snapshot().entries.map((entry) => entry.kind),
    deed: () => it.snapshot().entries.findLast((entry): entry is DeedEntry => entry.kind === 'deed')!,
    async begin() { await it.start(); await settled(); return this },
  }
}
const asks = (proposal = tell()): Line[] => [{ text: 'I can tell it. ' }, { proposal }, { done: true }]

describe('a talk', () => {
  test('ten turns with two interruptions end with the right message at the right thread', async () => {
    const t = await talk([
      text('Two things wait. ', 'The export asks for the rows. ', 'The tests are red.'), text('It asks whether old rows count.'), text('They are from today. ', 'And there are forty of them. '), text('Three.'), text('Yes, they do.'),
      text('Four dollars.'), text('The blue one.'), text('Nothing else.'), asks(), text('Gladly.'),
    ]).begin()
    expect(t.state.phase).toBe('listening')
    await t.said('What waits for me?')
    expect(t.state.phase).toBe('speaking')
    expect(t.voice.heard).toEqual(['Two things wait.'])
    // 1: in the middle of the answer
    t.ear.onWords('What does it')
    expect(t.state.phase).toBe('listening')
    expect(t.voice.queue).toEqual([])
    await t.said('What does it ask?')
    t.voice.all()
    await t.said('From when are the tests?')
    // 2: the next sentence of it is never read
    await t.said('How many are red?')
    t.voice.all()
    expect(t.voice.heard).not.toContain('And there are forty of them.')
    for (const words of ['Do they wait?', 'How much did it cost?', 'Which one was it?', 'What else?']) { await t.said(words); t.voice.all() }
    await t.said('Tell the export: only new ones.')
    t.voice.all()
    expect(t.voice.heard.slice(-3)).toEqual(['I can tell it.', 'I tell “The export”: Only new ones.', 'Shall I?'])
    await t.said('Yes.')
    expect(t.did).toHaveLength(1)
    expect(t.did[0]).toMatchObject({ yes: 'voice', deed: { do: 'tell', workspaceId: WORKSPACE, kind: 'thread', id: 't1', text: 'Only new ones.' } })
    expect(t.deed()).toMatchObject({ state: 'done' })
    // What became of it stands below the yes
    expect(t.state.entries.slice(-2)).toMatchObject([{ kind: 'you', text: 'Yes.' }, { kind: 'note', text: 'Done.', isAnswer: true }])
    t.voice.all()
    await t.said('Thank you, what now?')
    // Every turn hears all that was said before it, the yes and what became of it too
    const last = t.asked.at(-1)!
    expect(last.turns).toHaveLength(10)
    expect(last.turns.at(-1)).toEqual({ question: 'Yes.', answer: 'Done.' })
    expect(last.turns.at(-2)!.answer).toBe('I can tell it.\n\nI tell “The export”: Only new ones. Shall I?')
    expect(last.turns[0]!.answer).toBe('Two things wait. The export asks for the rows. The tests are red. …')
    expect(t.kept.at(-1)!.length).toBeGreaterThanOrEqual(10)
  })

  test('an answer that was read to its end is not marked as interrupted, also not by the end of the talk', async () => {
    const t = await talk([text('Two things wait.')]).begin()
    await t.said('What waits for me?')
    t.voice.all()
    t.it.finish()
    expect(t.state.entries.at(-1)).toMatchObject({ kind: 'agent', wasCut: false, isOpen: false })
    expect(t.kept.at(-1)).toEqual([{ question: 'What waits for me?', answer: 'Two things wait.' }])
  })

  test('ended while it is read: what was read until there is kept as interrupted', async () => {
    const t = await talk([text('Two things wait. ', 'One is the export. ')]).begin()
    await t.said('What waits for me?')
    t.it.finish()
    expect(t.state.entries.at(-1)).toMatchObject({ kind: 'agent', wasCut: true })
    expect(t.stopped).toBe(1)
    expect(t.isAwake).toBe(false)
    expect(t.ears.at(-1)).toBe('closed')
    expect(t.beats).toEqual([true])
  })

  test('goodbye: the last sentence is read, then it ends', async () => {
    const t = await talk([[{ text: 'Until later.' }, { bye: true }, { done: true }]]).begin()
    await t.said('Goodbye.')
    expect(t.state.phase).toBe('speaking')
    t.voice.all()
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'bye' } })
  })

  test('the language of the person is the language of the voice from their first sentence on', async () => {
    const t = await talk([text('Zwei Dinge.')]).begin()
    await t.said('Was wartet auf mich?', 'de')
    expect(t.asked[0]!.language).toBe('de')
    expect(t.learnt).toEqual(['en', 'de'])
    expect(t.voice.now!.language).toBe('de')
  })
})

describe('a yes', () => {
  const asked = async (proposal?: TalkProposal, more: Answer[] = [], options: Parameters<typeof talk>[1] = {}) => {
    const t = await talk([asks(proposal), ...more], options).begin()
    await t.said('Tell it: only new ones.')
    return t
  }

  test.each([
    ['No, only new ones', 'I tell “The export”: No, only new ones.'],
    ['Is it done?', 'I tell “The export”: Is it done?'],
    ['はい', 'I tell “The export”: はい。'],
  ])('"Shall I?" never runs into the words before it: %s', async (words, said) => {
    const t = await asked({ ...tell(), deed: { ...tell().deed, text: words } as TalkProposal['deed'] })
    expect(t.state.entries.at(-1)).toMatchObject({ kind: 'deed', words: said, proposal: { deed: { text: words } } })
  })

  test('counts only once the question was read: before it, everything is read again', async () => {
    const t = await asked()
    expect(t.voice.heard.at(-1)).toBe('I can tell it.')
    await t.said('Yes.')
    expect(t.did).toEqual([])
    expect(t.voice.heard.slice(-1)).toEqual(['I tell “The export”: Only new ones.'])
    t.voice.all()
    await t.said('Yes.')
    expect(t.did).toHaveLength(1)
  })

  test('is heard in the language of the question, and only while there is one', async () => {
    const t = await talk([asks(), text('Done.')]).begin()
    expect(t.ear.askedIn()).toBeNull()
    await t.said('Sag ihm: nur die neuen.', 'de')
    expect(t.ear.askedIn()).toBe('de')
    t.voice.all()
    await t.said('Ja, bitte.', 'de')
    expect(t.did).toHaveLength(1)
    expect(t.ear.askedIn()).toBeNull()
  })

  test('twice after one another is one yes, and no second message to the model', async () => {
    const t = await asked()
    t.voice.all()
    await t.said('Yes.')
    await t.said('Yes, do it.')
    expect(t.did).toHaveLength(1)
    expect(t.asked).toHaveLength(1)
  })

  test('no: nothing happens', async () => {
    const t = await asked()
    t.voice.all()
    await t.said('No.')
    expect(t.did).toEqual([])
    expect(t.deed()).toMatchObject({ state: 'left' })
    expect(t.voice.heard.at(-1)).toBe('Good, I leave it.')
  })

  test('a doubtful word is asked back twice at most, then the model hears it', async () => {
    const t = await asked(undefined, [text('What do you mean?')])
    t.voice.all()
    for (let i = 0; i < TALK_RULES.again; i++) {
      await t.said('Hmm.')
      expect(t.voice.heard.at(-1)).toBe('That was no clear yes.')
      t.voice.all()
    }
    await t.said('Hmm.')
    expect(t.did).toEqual([])
    expect(t.asked).toHaveLength(2)
    expect(t.deed().state).toBe('left')
  })

  test('"yes, but …" is no yes: the model hears the whole sentence and proposes anew', async () => {
    const t = await asked(undefined, [asks(tell({ deed: { do: 'tell', workspaceId: WORKSPACE, kind: 'thread', id: 't1', text: 'Only the blue ones.' } }))])
    t.voice.all()
    await t.said('Yes, but use only the blue ones please.')
    expect(t.did).toEqual([])
    expect(t.asked[1]!.message).toBe('Yes, but use only the blue ones please.')
    t.voice.all()
    await t.said('Yes.')
    expect(t.did).toHaveLength(1)
    expect(t.did[0]!.deed).toMatchObject({ text: 'Only the blue ones.' })
  })

  test('where a yes is not enough, only the button does it', async () => {
    const t = await asked(tell({ needsTap: true }))
    t.voice.all()
    expect(t.voice.heard.at(-1)).toBe('For this I need you to press the button.')
    await t.said('Yes.')
    expect(t.did).toEqual([])
    t.it.tap(t.deed().id, true)
    await settled()
    expect(t.did).toMatchObject([{ yes: 'tap' }])
  })

  test('the platform wants a tap: the button stays, and the same deed goes out with it', async () => {
    const t = await asked(undefined, [], { does: ({ yes }) => { if (yes === 'voice') throw new Error('needs_tap'); return { result: 'taken', thread: null } as TalkDone } })
    t.voice.all()
    await t.said('Yes.')
    expect(t.deed()).toMatchObject({ state: 'open', needsTap: true })
    t.it.tap(t.deed().id, true)
    await settled()
    expect(t.did.map(({ id, yes }) => [id, yes])).toEqual([[t.deed().id, 'voice'], [t.deed().id, 'tap']])
    expect(t.deed().state).toBe('done')
  })

  test('two proposals are asked one after the other, each with its own yes', async () => {
    const t = await talk([[{ text: 'Both. ' }, { proposal: tell() }, { proposal: tell({ title: 'The tests', deed: { do: 'tell', workspaceId: WORKSPACE, kind: 'chat', id: 'c2', text: 'Go on.' } }) }, { done: true }]]).begin()
    await t.said('Tell both of them to go on with it.')
    t.voice.all()
    expect(t.state.entries.filter((entry) => entry.kind === 'deed').map((entry) => (entry as DeedEntry).state)).toEqual(['open', 'waits'])
    await t.said('Yes.')
    t.voice.all()
    await t.said('No.')
    expect(t.did).toHaveLength(1)
    expect(t.state.entries.filter((entry) => entry.kind === 'deed').map((entry) => (entry as DeedEntry).state)).toEqual(['done', 'left'])
  })

  for (const [result, outcome] of [['over', 'It does not wait for this any more.'], ['gone', 'This chat is not there any more.']] as const) test(`${result}: it is said, and nothing is called done`, async () => {
    const t = await asked(undefined, [], { does: () => ({ result, thread: null }) as TalkDone })
    t.voice.all()
    await t.said('Yes.')
    expect(t.deed()).toMatchObject({ state: 'left' })
    expect(t.state.entries.at(-1)).toMatchObject({ kind: 'note', text: outcome })
    expect(t.voice.heard.at(-1)).toBe(outcome)
  })

  test('the line breaks: the same deed goes out again, with the same id', async () => {
    const t = await asked(undefined, [], { refusal: 'offline', does: (_, count) => { if (count === 1) throw new Error('network'); return { result: 'taken', thread: null } as TalkDone } })
    t.voice.all()
    await t.said('Yes.')
    expect(t.deed().state).toBe('failed')
    t.it.tap(t.deed().id, true)
    await settled()
    expect(new Set(t.did.map(({ id }) => id)).size).toBe(1)
    expect(t.deed().state).toBe('done')
  })

  test('silence is no yes: it asks once more, and no third time', async () => {
    const t = await asked()
    t.voice.all()
    await t.later(TALK_RULES.againMs)
    expect(t.voice.heard.filter((line) => line === 'Shall I?')).toHaveLength(2)
    t.voice.all()
    await t.later(TALK_RULES.againMs * 2)
    expect(t.voice.heard.filter((line) => line === 'Shall I?')).toHaveLength(2)
    expect(t.did).toEqual([])
  })
})

test('a thread that was started just now has a way to it at once: its workspace, and its own page when it has one', () => {
  const thread = { id: 'a', workspaceId: 'w1', title: 'Write the tests', link: null }
  expect(wayTo(thread, 'acme dev')).toBe('/o/acme%20dev/agents/w/w1')
  expect(wayTo({ ...thread, link: 'https://app.example.test/o/acme/agents/w/w1?route=projects%2Fproject%2Fshop&thread=t1' }, 'acme')).toBe('/o/acme/agents/w/w1?route=projects%2Fproject%2Fshop&thread=t1')
})

describe('who speaks on', () => {
  test('before there is an answer: both halves are one message, and the first one is asked for no more', async () => {
    const first = slow()
    const t = await talk([first.answer, text('Yes.')]).begin()
    await t.said('How far is the export')
    expect(t.state.phase).toBe('thinking')
    await t.said('and the tests?')
    expect(t.asked.map(({ message }) => message)).toEqual(['How far is the export', 'How far is the export and the tests?'])
    expect(t.asked[1]!.turns).toEqual([])
    expect(t.kinds()).toEqual(['you', 'agent'])
  })

  test('while the answer still comes: it stops, and what came of it stays as interrupted', async () => {
    const first = slow()
    const t = await talk([first.answer, text('Forty.')]).begin()
    await t.said('How far is the export?')
    await first.line({ text: 'It is at half. ' })
    expect(t.voice.heard).toEqual(['It is at half.'])
    t.ear.onWords('How many')
    await t.said('How many rows?')
    expect(t.state.entries[1]).toMatchObject({ kind: 'agent', text: 'It is at half. ', wasCut: true, isOpen: false })
    expect(t.asked[1]!.turns).toEqual([{ question: 'How far is the export?', answer: 'It is at half. …' }])
  })

  test('a noise makes the voice softer for a moment only', async () => {
    const t = await talk([text('Two things wait.')]).begin()
    await t.said('What waits for me?')
    t.ear.onVoice(true)
    expect(t.voice.soft).toBe(true)
    await t.later(TALK_RULES.softMs)
    expect(t.voice.soft).toBe(false)
    expect(t.state.phase).toBe('speaking')
  })

  test('one word of a radio does not stop it where it is loud, two words do', async () => {
    const t = await talk([text('Two things wait.')]).begin()
    await t.said('What waits for me?')
    t.ear.onLoud(true)
    t.ear.onWords('Hello')
    expect(t.state.phase).toBe('speaking')
    t.ear.onWords('Hello there')
    expect(t.state.phase).toBe('listening')
  })
})

describe('when something does not work', () => {
  test('the answer breaks off: it says so, and the same message goes out again without standing there twice', async () => {
    const first = slow()
    const t = await talk([first.answer, text('Half.')]).begin()
    await t.said('How far is the export?')
    await first.break()
    expect(t.state.problem).toEqual({ kind: 'answer', code: 'line' })
    expect(t.voice.heard).toEqual(['I have no answer just now. Press Try again.'])
    t.voice.all()
    t.it.tryAgain()
    await settled()
    expect(t.asked.map(({ message }) => message)).toEqual(['How far is the export?', 'How far is the export?'])
    expect(t.kinds()).toEqual(['you', 'agent'])
    expect(t.state.problem).toBeNull()
  })

  test('an answer without its end is none: what it proposed is not asked', async () => {
    const t = await talk([[{ text: 'I can. ' }, { proposal: tell() }]]).begin()
    await t.said('Tell it: only new ones.')
    expect(t.state.problem).toEqual({ kind: 'answer', code: 'line' })
    expect(t.kinds()).toEqual(['you', 'agent'])
  })

  test('the next sentence after a failure is a new message', async () => {
    const t = await talk([[{ error: 'timeout' }], text('Yes.')]).begin()
    await t.said('How far is the export?')
    expect(t.state.problem).toEqual({ kind: 'answer', code: 'timeout' })
    await t.said('What waits for me?')
    expect(t.asked[1]!.message).toBe('What waits for me?')
    expect(t.state.problem).toBeNull()
  })

  test('a rule asks first: nothing goes to the model until the person answers, and then with the key of the question', async () => {
    const ruled = { ruled: 'asks', of: 'f1', rules: ['Names'], asked: [], key: 'k1' }
    const t = await talk([[ruled], [{ ruled: 'through', message: 'Tell [name]', key: 'k2', through: [] }, ...text('Good.')]]).begin()
    await t.said('Tell Anna')
    expect(t.state.asks).toMatchObject({ rules: ['Names'] })
    expect(t.kinds()).toEqual(['you'])
    await t.later(TALK_RULES.endMs + 1)
    expect(t.state.phase).not.toBe('ended')
    t.it.answerRule(true)
    await settled()
    expect(t.asked[1]!.rules).toMatchObject({ key: 'k1', said: { of: 'f1', goesOn: true } })
    expect(t.state.entries[0]).toMatchObject({ kind: 'you', text: 'Tell [name]' })
  })

  test('a rule refuses: its name and whom to ask, and no second try', async () => {
    const t = await talk([[{ ruled: 'refused', rules: ['Secrets'], contact: 'the office' }]]).begin()
    await t.said('My secret')
    expect(t.state.problem).toEqual({ kind: 'refused', rules: ['Secrets'], contact: 'the office', isUnchecked: false })
    t.it.tryAgain()
    await settled()
    expect(t.asked).toHaveLength(1)
  })

  test('the microphone is not allowed: the talk ends with the reason and costs no minute', async () => {
    const t = talk([], { microphone: () => new Error('denied') })
    await t.it.start()
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'microphone', problem: 'denied' } })
    expect(t.beats).toEqual([])
  })

  for (const state of ['limit', 'elsewhere'] as const) test(`${state} at the begin`, async () => {
    const t = await talk([], { call: { state, secondsLeft: 0 } as TalkCall }).begin()
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: state } })
    expect(t.stopped).toBe(1)
  })

  test('the right is gone in the middle: it ends and says so', async () => {
    const t = await talk([new Error('403')], { refusal: 'right' }).begin()
    await t.said('What waits for me?')
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'access' } })
  })

  test('a network that is gone for a while ends nothing', async () => {
    let isAway = true
    const t = await talk([], { refusal: 'offline', beat: () => { if (isAway) throw new Error('network'); return { state: 'on', secondsLeft: 40 } as TalkCall } }).begin()
    await t.later(TALK_RULES.beatMs)
    expect(t.state.phase).toBe('listening')
    isAway = false
    await t.later(TALK_RULES.beatMs)
    expect(t.voice.heard).toEqual(['Your minutes for today are nearly used up.'])
    t.voice.all()
    await t.later(TALK_RULES.beatMs)
    expect(t.voice.heard).toHaveLength(1)
  })

  test('the headset is pulled out: it goes on with the other microphone and says so; without one it ends', async () => {
    let isThere = true
    const t = talk([], { microphone: () => (isThere ? null : new Error('none')) })
    await t.begin()
    t.microphone.onGone()
    await settled()
    expect(t.opened).toEqual([false, true])
    expect(t.voice.heard).toEqual(['The headset is gone. I go on with the microphone of this device.'])
    expect(t.state.entries).toMatchObject([{ kind: 'note' }])
    isThere = false
    t.microphone.onGone()
    await settled()
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'microphone', problem: 'gone' } })
  })
})

describe('what comes at the wrong moment', () => {
  test('the button pressed twice does it once, and a button that is over does nothing', async () => {
    const t = await talk([asks()]).begin()
    await t.said('Tell it: only new ones.')
    const { id } = t.deed()
    t.it.tap(id, true)
    t.it.tap(id, true)
    await settled()
    t.it.tap(id, false)
    await settled()
    expect(t.did).toHaveLength(1)
    expect(t.deed().state).toBe('done')
  })

  test('words and sound after the end are nobody\'s', async () => {
    const t = await talk([]).begin()
    t.microphone.onSamples(new Float32Array(10))
    expect(t.ears.filter((one) => one === 'push')).toHaveLength(1)
    t.it.finish()
    t.microphone.onSamples(new Float32Array(10))
    await t.said('What waits for me?')
    expect(t.ears.filter((one) => one === 'push')).toHaveLength(1)
    expect(t.asked).toEqual([])
  })

  test('its text takes long: the page says that it works on it', async () => {
    const t = await talk([]).begin()
    t.ear.onWaiting(true)
    expect(phaseWords(t.state)).toBe('talk.phase.starting')
    t.ear.onWaiting(false)
    expect(phaseWords(t.state)).toBe('talk.phase.listening')
  })

  test('only a noise: the voice is as loud again as before, and what was no word leaves the page', async () => {
    const t = await talk([text('A long answer. ', 'And more.')]).begin()
    await t.said('What waits for me?')
    t.ear.onVoice(true)
    expect(t.voice.soft).toBe(true)
    t.ear.onVoice(false)
    expect(t.voice.soft).toBe(false)
    t.voice.all()
    await settled()
    t.ear.onWords('What')
    t.ear.onWords('What is')
    expect(t.state.entries.filter((entry) => entry.kind === 'you' && entry.isOpen)).toMatchObject([{ text: 'What is' }])
    t.ear.onWords('')
    expect(t.kinds()).toEqual(['you', 'agent'])
  })

  test('lines of an answer that nobody waits for any more stand nowhere', async () => {
    const first = slow()
    const t = await talk([() => new Response(new ReadableStream({ async start(controller) {
      const send = (line: object) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`))
      send({ text: 'Two things wait. ' })
      await settled()
      // The line does not notice at once that it is over
      send({ text: 'The first one is old. ' })
      send({ proposal: tell() })
      send({ done: true })
      controller.close()
    } })), first.answer]).begin()
    t.ear.onTurn({ text: 'What waits for me?', language: 'en' })
    await settled(3)
    await t.said('How far is the export?')
    await settled(20)
    expect(t.deed()).toBeUndefined()
    expect(t.state.entries.filter((entry) => entry.kind === 'agent').map((entry) => 'text' in entry && entry.text).join('')).not.toContain('The first one is old')
  })

  test('steps and links of an answer stand there once each, and an answer without a word leaves nothing', async () => {
    const show = { id: 't1', title: 'The export', workspaceId: WORKSPACE, kind: 'thread' }
    const held = slow()
    const t = await talk([held.answer, [{ done: true }]]).begin()
    await t.said('What waits for me?')
    for (const line of [{ step: 'waiting' }, { step: 'find' }, { step: 'waiting' }, { show }, { show: { ...show, title: 'The export, newer' } }]) await held.line(line)
    expect(t.state.entries.at(-1)).toMatchObject({ steps: ['find', 'waiting'], shown: [{ title: 'The export, newer' }] })
    await held.line({ done: true })
    await held.end()
    await t.said('And?')
    expect(t.kinds()).toEqual(['you', 'agent', 'you'])
  })

  test('the minutes are used up, or another tab took over: it ends, by an answer and by the clock', async () => {
    for (const why of ['limit', 'elsewhere', 'access'] as const) {
      const t = await talk([[{ error: why }]]).begin()
      await t.said('What waits for me?')
      expect(t.state).toMatchObject({ phase: 'ended', end: { why } })
    }
    for (const state of ['limit', 'elsewhere'] as const) {
      const t = await talk([], { beat: () => ({ state, secondsLeft: 0 }) as TalkCall }).begin()
      await t.later(TALK_RULES.beatMs)
      expect(t.state).toMatchObject({ phase: 'ended', end: { why: state } })
    }
    const t = await talk([], { refusal: 'right', beat: () => { throw new Error('403') } }).begin()
    await t.later(TALK_RULES.beatMs)
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'access' } })
  })

  test('what had no text is heard again by the ear, and no second message goes out', async () => {
    const t = await talk([text('Nothing waits.')]).begin()
    await t.said('What waits for me?')
    t.voice.all()
    t.ear.onFailed({ ok: false, code: 'network' })
    expect(t.state.problem).toMatchObject({ kind: 'heard' })
    t.it.tryAgain()
    expect(t.ears).toContain('tryAgain')
    expect(t.state.problem).toBeNull()
    await settled()
    expect(t.asked).toHaveLength(1)
  })

  test('something else than a yes: the question is closed without a word, and what was said is answered', async () => {
    const t = await talk([asks(), text('It is done.')]).begin()
    await t.said('Tell it: only new ones.')
    t.voice.all()
    await t.said('How far is the export by now, and what did it cost?')
    expect(t.deed().state).toBe('left')
    expect(t.voice.heard).not.toContain('Good, I leave it.')
    expect(t.voice.heard.at(-1)).toBe('It is done.')
  })

  test('while it is carried out it says that it works, and listens again afterwards', async () => {
    let done!: (result: TalkDone) => void
    const t = await talk([asks()], { does: () => new Promise((resolve) => { done = resolve }) }).begin()
    await t.said('Tell it: only new ones.')
    t.voice.all()
    await settled()
    await t.said('Yes.')
    expect(t.state.phase).toBe('thinking')
    expect(t.deed().state).toBe('doing')
    done({ result: 'taken', thread: null })
    await settled()
    t.voice.all()
    await settled()
    expect(t.state.phase).toBe('listening')
  })
})

describe('nobody there', () => {
  test('asked after a minute, over after two; who answers stays', async () => {
    const t = await talk([text('Fine.')]).begin()
    await t.later(TALK_RULES.quietMs)
    expect(t.voice.heard).toEqual(['Are you still there?'])
    t.voice.all()
    await t.said('I am here, go on.')
    t.voice.all()
    await t.later(TALK_RULES.quietMs)
    expect(t.voice.heard.filter((line) => line === 'Are you still there?')).toHaveLength(2)
    t.voice.all()
    await t.later(TALK_RULES.endMs - TALK_RULES.quietMs)
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'quiet' } })
  })

  test('silenced: nothing is heard, it does not ask, and it ends after ten minutes', async () => {
    const t = await talk([]).begin()
    t.it.silence(true)
    expect(t.ears).toEqual(['deaf'])
    await t.later(TALK_RULES.endMs * 2)
    expect(t.voice.heard).toEqual([])
    expect(t.state.phase).toBe('listening')
    await t.later(TALK_RULES.awayMs)
    expect(t.state).toMatchObject({ phase: 'ended', end: { why: 'quiet' } })
  })

  test('a call comes: it holds still, and afterwards asks the open question again from its beginning', async () => {
    const t = await talk([asks()]).begin()
    await t.said('Tell it: only new ones.')
    t.voice.next()
    t.microphone.onMuted(true)
    await settled()
    expect(t.state.phase).toBe('held')
    expect(t.voice.now).toBeNull()
    await t.later(60_000)
    expect(t.state.phase).toBe('held')
    t.microphone.onMuted(false)
    await settled()
    expect(t.voice.heard.at(-1)).toBe('I tell “The export”: Only new ones.')
    await t.said('Yes.')
    expect(t.did).toEqual([])
    t.voice.all()
    await t.said('Yes.')
    expect(t.did).toHaveLength(1)
  })

  test('the screen goes dark while it thinks: the same message is asked again afterwards', async () => {
    const first = slow()
    const t = await talk([first.answer, text('Half.')]).begin()
    await t.said('How far is the export?')
    t.it.hide(true)
    await settled()
    expect(t.state.phase).toBe('held')
    t.it.hide(false)
    await settled()
    expect(t.asked.map(({ message }) => message)).toEqual(['How far is the export?', 'How far is the export?'])
    expect(t.kinds()).toEqual(['you', 'agent'])
  })
})

test('a talk of 300 turns: no more goes to the model than it takes, the last ones of it', async () => {
  const t = await talk(Array.from({ length: 300 }, (_, i) => text(`Answer ${i}. ${'x'.repeat(900)}`))).begin()
  for (let i = 0; i < 300; i++) { await t.said(`Question ${i}?`); t.voice.all() }
  const { turns } = t.asked.at(-1)!
  expect(turns.reduce((sum, { question, answer }) => sum + question.length + answer.length, 0)).toBeLessThanOrEqual(60_000)
  expect(turns.at(-1)!.question).toBe('Question 298?')
  expect(t.state.entries).toHaveLength(600)
}, 60_000)
