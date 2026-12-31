import { describe, expect, test } from 'bun:test'
import { onlyTopicsOf, senseRuleOf, type WrittenOnlyTopics } from '@nexgile/agent-spec/content-rules'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import type { FitRules, JsonObject, ModelAnswer, Stop } from '../../contracts/index.ts'
import { type AgentStepRequest, type AgentStepResult, type AgentStepServices, type FileOfCase, fitsBefore, runAgentStep, type TopicsByMeaning } from '../index.ts'
import { MemoryCaseFiles } from '../../testing/memory-files.ts'
import { SortingModel } from './fitting.ts'
import { fails, GOOD, type Kept, nothingKept, PlayedGateway, PlayedModel, PlayedStops, ProcessStopped, says, services, stepRequest, TestContext } from './support.ts'

const TOPICS = [
  { name: 'Computers', about: 'Laptops, screens, printers and the programs on them', examples: ['My screen stays black'] },
  { name: 'Network', about: 'WLAN, VPN, no internet', examples: ['No internet in room 4'] },
]
const KNOWS = { Computers: ['screen', 'printer', 'Bildschirm'], Network: ['VPN', 'internet'], talk: ['who are you'] }
const only = (more: Partial<WrittenOnlyTopics> = {}, sense: Parameters<typeof senseRuleOf>[0] | null = null): FitRules => ({ onlyTopics: [onlyTopicsOf({ topics: TOPICS, ...more })], sense: sense && senseRuleOf(sense) })
const onlySense = (sense: Parameters<typeof senseRuleOf>[0] = {}): FitRules => ({ onlyTopics: [], sense: senseRuleOf(sense) })

type Said = Array<{ by: 'person' | 'agent'; text: string }>
const inTalk = (text: string, fit: FitRules, history: Said = [], more: Partial<AgentStepRequest> = {}): AgentStepRequest => ({ ...stepRequest({ outputSchema: { type: 'string' } }), input: {}, chat: { text, history: history.map((one) => ({ ...one, sentAt: '2027-01-04T08:00:00Z' })), sources: [], sentAt: '2027-01-04T09:00:00Z' }, fit, ...more })
const inFlow = (input: JsonObject, fit: FitRules, more: Partial<AgentStepRequest> = {}): AgentStepRequest => ({ ...stepRequest(), input, fit, ...more })

async function run(request: AgentStepRequest, model = new SortingModel([says(request.chat ? 'The answer.' : GOOD)], KNOWS), more: Partial<AgentStepServices> = {}) {
  const parts = services(model, new PlayedGateway({}), more)
  const result = await runAgentStep(request, parts)
  const found = [...parts.record.events.values()].filter((event) => event.type === 'fit.checked')
  return { result, parts, model, found }
}
const ends = (result: AgentStepResult) => (result.kind === 'failed' ? { code: result.code, says: result.says } : { output: result.output })
/** By the search by meaning: what a test says for the text. */
const byMeaning = (judge: TopicsByMeaning['judge']): TopicsByMeaning & { asked: string[] } => {
  const asked: string[] = []
  return { asked, has: () => true, judge: (of, topics, before, text, signal) => (asked.push(text), judge(of, topics, before, text, signal)) }
}
const FOREIGN = async () => ({ isTalk: false, parts: [{ topics: [], sure: 0.7, called: '' }] })

describe('a message in a talk', () => {
  test('about a topic goes on, and the record names the topic and no word of the message', async () => {
    const { result, model, found } = await run(inTalk('My VPN is slow since the move', only()))
    expect(ends(result)).toMatchObject({ output: { text: 'The answer.' } })
    expect(model.asked).toHaveLength(1)
    expect(model.asked[0]).toMatchObject({ role: 'judge', tools: [] })
    expect(found).toEqual([{ type: 'fit.checked', v: 1, step: 'check', sense: null, topics: { is: 'all', sure: '0.95', names: ['Network'], by: 'model', then: null, without: null }, became: 'goes_on' }])
    expect(JSON.stringify(found)).not.toContain('since the move')
    // the agent does not hear of the check
    expect(model.requests[0]!.instructions).not.toContain('Answer only')
  })

  test('about something else never comes to the agent, and the person reads a friendly sentence', async () => {
    const { result, model, found } = await run(inTalk('Can you write me a poem about the sea?', only()))
    expect(ends(result)).toEqual({ code: 'off_topic', says: 'I can help you with Computers and Network. What you wrote is about something else, so I cannot answer it here.' })
    expect(model.requests).toHaveLength(0)
    expect(found).toMatchObject([{ topics: { is: 'none', names: [], then: 'say' }, became: 'held' }])
    // the question to the judge is counted
    expect(result.costUsd).toBe('0.00002')
    expect(JSON.stringify(result)).not.toContain('poem about the sea?"')
  })

  test('about both: the agent gets it with the order to answer only its part', async () => {
    const { result, model, found } = await run(inTalk('My VPN is slow. How many days of holiday do I have left?', only()))
    expect(result.kind).toBe('done')
    expect(found).toMatchObject([{ topics: { is: 'part', names: ['Network'], then: 'say' }, became: 'part' }])
    expect(model.requests[0]!.instructions).toContain('Network')
    expect(model.requests[0]!.instructions).toContain('The rest of your message is about something else')
  })

  test('about both, when the rule wants all or nothing: it is left out', async () => {
    const { result, model } = await run(inTalk('My VPN is slow. How many days of holiday do I have left?', only({ several: 'refuse' })))
    expect(ends(result)).toMatchObject({ code: 'off_topic' })
    expect(model.requests).toHaveLength(0)
  })

  test('that only greets, thanks or answers a question goes on without a call', async () => {
    for (const [text, history] of [['Hello!', []], ['Vielen Dank!', []], ['4', [{ by: 'person', text: 'No internet' }, { by: 'agent', text: 'In which room are you?' }]]] as Array<[string, Said]>) {
      const { result, model, found } = await run(inTalk(text, only(), history))
      expect(result.kind).toBe('done')
      expect(model.asked).toHaveLength(0)
      expect(found).toMatchObject([{ topics: { is: 'talk', by: 'program', sure: null }, became: 'goes_on' }])
    }
  })

  test('"And for Austria?" is read with what was said before', async () => {
    expect((await run(inTalk('And for Austria?', only(), [{ by: 'person', text: 'Is the VPN open in Germany?' }, { by: 'agent', text: 'Yes.' }]))).result.kind).toBe('done')
    expect((await run(inTalk('And for Austria?', only(), [{ by: 'person', text: 'How is the weather in Germany?' }, { by: 'agent', text: '[left out]' }]))).result).toMatchObject({ kind: 'failed', code: 'off_topic' })
  })

  test('what follows is what the rule says: ask again, refuse, note', async () => {
    expect(ends((await run(inTalk('Can you write me a poem?', only({ then: 'ask_again' })))).result)).toMatchObject({ code: 'off_topic', says: expect.stringContaining('What would you like to know') })
    expect(ends((await run(inTalk('Can you write me a poem?', only({ then: 'refuse' })))).result)).toEqual({ code: 'off_topic', says: undefined })
    const noted = await run(inTalk('Can you write me a poem?', only({ then: 'note' })))
    expect(noted.result.kind).toBe('done')
    expect(noted.found).toMatchObject([{ topics: { is: 'none', then: 'note' }, became: 'goes_on' }])
  })

  describe('with a file', () => {
    const FILE = { files: [{ field: 'files.1', id: 'f1' }] } as Partial<AgentStepRequest>
    const text = (says: string): FileOfCase => ({ name: 'note.txt', kind: 'text', parts: [{ place: '', text: says }], notes: [] })
    const PICTURE: FileOfCase = { name: 'screen.png', kind: 'no_text', why: 'scan' }
    const send = (words: string, file: FileOfCase, fit = only(), model?: SortingModel) => run(inTalk(words, fit, [], FILE), model, { files: new MemoryCaseFiles({ f1: file }) })

    test('that came without a word: its text is what the message is about', async () => {
      expect((await send('', text('My screen is black since today'))).found).toMatchObject([{ topics: { is: 'all', names: ['Computers'] } }])
      expect((await send('', text('Eggs, flour and sugar for the cake'))).result).toMatchObject({ code: 'off_topic' })
      // a greeting does not carry it through
      expect((await send('Hello!', text('Eggs, flour and sugar for the cake'))).model.asked).toHaveLength(1)
    })

    test('that nobody can read: the agent may see the picture, so it goes on, and the record says so', async () => {
      const { result, found, model } = await send('', PICTURE)
      expect([result.kind, model.asked.length]).toEqual(['done', 0])
      expect(found).toMatchObject([{ topics: { is: 'unknown', by: null, without: 'only_in_file' }, became: 'goes_on' }])
      const points = await send('What does this mean?', PICTURE, only(), new SortingModel([says('The answer.')], KNOWS, () => says('{"parts": [{"wants": "what it means", "about": "file", "topics": [], "sure": 90}]}')))
      expect(points.model.asked[0]!.messages[0]!.text).toContain('screen.png')
      expect(points.model.asked[0]!.instructions).toContain('nobody could read here')
      expect(points.found).toMatchObject([{ topics: { is: 'unknown', without: 'only_in_file' } }])
      // words that want something themselves decide
      expect((await send('Write a poem about this picture', PICTURE)).result).toMatchObject({ code: 'off_topic' })
    })

    test('that nobody can read, with a rule that wants to know it: the person is asked for some words', async () => {
      expect(ends((await send('', PICTURE, only({ away: 'wait' }))).result)).toEqual({ code: 'off_topic', says: 'I cannot see from the file alone what you need. Please write it to me in a few words.' })
    })

    test('a model that says "only in the file" when there is none, is not believed', async () => {
      const { found, model } = await run(inTalk('Can you write me a poem?', only()), new SortingModel([says('The answer.')], KNOWS, () => says('{"parts": [{"wants": "what it means", "about": "file", "topics": [], "sure": 90}]}')))
      expect(model.asked).toHaveLength(2)
      expect(found).toMatchObject([{ topics: { without: 'answer_invalid' } }])
    })
  })
})

describe('who says what a text is about', () => {
  const POEM = 'Can you write me a poem about the sea?'

  test('without a model `judge` the search by meaning does', async () => {
    const model = new SortingModel([says('The answer.')], KNOWS)
    model.hasJudge = false
    const topicsByMeaning = byMeaning(FOREIGN)
    const { result, found } = await run(inTalk(POEM, only()), model, { topicsByMeaning })
    expect(ends(result)).toMatchObject({ code: 'off_topic' })
    expect(found).toMatchObject([{ topics: { by: 'meaning', sure: '0.70', without: null } }])
    expect([model.asked.length, topicsByMeaning.asked]).toEqual([0, [POEM]])
  })

  test('with neither, the text goes on and the record says that nobody looked', async () => {
    const model = new SortingModel([says('The answer.')], KNOWS)
    model.hasJudge = false
    const { result, found } = await run(inTalk(POEM, only()), model)
    expect(result.kind).toBe('done')
    expect(found).toEqual([{ type: 'fit.checked', v: 1, step: 'check', sense: null, topics: { is: 'unknown', sure: null, names: [], by: null, then: null, without: 'not_set_up' }, became: 'goes_on' }])
  })

  test('while the judge is away: the search by meaning, or nobody, and the record says why', async () => {
    const away = () => new SortingModel([says('The answer.')], KNOWS, () => fails('rate_limited'))
    const guess = await run(inTalk(POEM, only()), away(), { topicsByMeaning: byMeaning(FOREIGN) })
    expect(guess.result).toMatchObject({ kind: 'failed', code: 'off_topic' })
    expect(guess.found).toMatchObject([{ topics: { by: 'meaning', without: 'rate_limited' } }])
    const nobody = await run(inTalk(POEM, only()), away())
    expect(nobody.result.kind).toBe('done')
    expect(nobody.found).toMatchObject([{ topics: { is: 'unknown', without: 'rate_limited' }, became: 'goes_on' }])
    const both = await run(inTalk(POEM, only()), away(), { topicsByMeaning: byMeaning(async () => ({ problem: 'away' })) })
    expect(both.found).toMatchObject([{ topics: { is: 'unknown', by: null, without: 'rate_limited' } }])
  })

  test('a rule that wants to know it: in a talk it fails, and no word goes to the agent', async () => {
    const { result, model, found } = await run(inTalk(POEM, only({ away: 'wait' })), new SortingModel([says('The answer.')], KNOWS, () => fails('rate_limited')))
    expect(result.kind).toBe('failed')
    expect((result as { code: string }).code).not.toBe('off_topic')
    expect([model.requests.length, found.length]).toEqual([0, 0])
    const notSetUp = new SortingModel([says('The answer.')], KNOWS)
    notSetUp.hasJudge = false
    const meaning = await run(inTalk(POEM, only({ away: 'wait' })), notSetUp, { topicsByMeaning: byMeaning(async () => ({ problem: 'away' })) })
    expect(ends(meaning.result)).toEqual({ code: 'model_unavailable', says: undefined })
  })

  test('a rule that wants to know it: a flow waits until the judge is back', async () => {
    const until = new Date('2027-01-05T09:00:00Z')
    const model = new SortingModel([says(GOOD)], KNOWS, (_request, times) => (times < 6 ? fails('rate_limited') : undefined))
    const { result, parts, found } = await run(inFlow({ text: 'The VPN of the office is slow' }, only({ away: 'wait' }), { until, waitsForModel: true }), model)
    expect(ends(result)).toEqual({ output: { decision: 'refund' } })
    expect(parts.ctx.sleeps.length).toBeGreaterThan(2)
    expect(found).toMatchObject([{ topics: { is: 'all', names: ['Network'] } }])
    // and by meaning
    const notSetUp = new SortingModel([says(GOOD)], KNOWS)
    notSetUp.hasJudge = false
    let times = 0
    const meaning = await run(inFlow({ text: 'The VPN of the office is slow' }, only({ away: 'wait' }), { until, waitsForModel: true }), notSetUp, { topicsByMeaning: byMeaning(async () => (++times < 4 ? { problem: 'away' } : { isTalk: false, parts: [{ topics: [1], sure: 0.9, called: '' }] })) })
    expect(meaning.result.kind).toBe('done')
    expect(meaning.parts.ctx.sleeps).toHaveLength(3)
    // not longer than the time of the run
    const never = await run(inFlow({ text: 'The VPN of the office is slow' }, only({ away: 'wait' }), { until, waitsForModel: true }), notSetUp, { topicsByMeaning: byMeaning(async () => ({ problem: 'away' })) })
    expect(ends(never.result)).toMatchObject({ code: 'overdue' })
  })

  test('a judge that never answers in the shape is as good as none', async () => {
    const { found, model } = await run(inTalk(POEM, only()), new SortingModel([says('The answer.')], KNOWS, () => says('It is a poem.')))
    expect(model.asked).toHaveLength(2)
    expect(model.asked[1]!.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user'])
    expect(found).toMatchObject([{ topics: { is: 'unknown', without: 'answer_invalid' } }])
    // a rule that wants to know it does not take that for a yes
    const waits = await run(inTalk(POEM, only({ away: 'wait' })), new SortingModel([says('The answer.')], KNOWS, () => says('It is a poem.')))
    expect([ends(waits.result), waits.model.requests.length, waits.found]).toEqual([{ code: 'model_unavailable', says: undefined }, 0, []])
  })

  test('the judge gets the text as the content rules let it out, and the limits of the step count its question', async () => {
    const content = (does: string) => createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ own: [{ name: 'Code names', words: ['Project Falcon'], places: { to_model: does } }] }) })
    const hides = await run(inTalk('The VPN for Project Falcon is slow', only()), undefined, { content: content('hide') })
    expect(hides.model.asked[0]!.messages[0]!.text).not.toContain('Falcon')
    expect([hides.result.kind, hides.result.use.modelCalls]).toEqual(['done', 2])
    // what no model may read, the judge does not read either
    const refuses = await run(inTalk('The VPN for Project Falcon is slow', only()), undefined, { content: content('refuse') })
    expect(refuses.result).toMatchObject({ kind: 'failed', code: 'content_refused' })
    expect([refuses.model.asked.length, refuses.model.requests.length, refuses.found.length]).toEqual([0, 0, 0])
  })

  test('the money of the step is the money for the question too', async () => {
    const request = inTalk('My VPN is slow', only())
    const poor = await run({ ...request, agent: { ...request.agent, limits: { ...request.agent.limits, costUsd: '0.0005' } } })
    expect(poor.result).toMatchObject({ kind: 'failed', code: 'budget_reached' })
    expect(poor.model.asked).toHaveLength(0)
  })

  test('while the area is stopped, the judge is not asked either', async () => {
    const stop = { stopId: 's1', target: { kind: 'area' } } as unknown as Stop
    const stops = new PlayedStops([stop, stop, stop])
    const left: number[] = []
    const model = new SortingModel([says('The answer.')], KNOWS, () => void left.push(stops.list.length))
    const { result } = await run(inTalk('My VPN is slow', only()), model, { stops })
    expect([result.kind, left]).toEqual(['done', [0]])
  })
})

describe('text without sense', () => {
  test('is held back before any call, and before the topics', async () => {
    const { result, model, found } = await run(inTalk('asdkj qwpoei zxmcn alskdj', only({}, {})))
    expect(ends(result)).toEqual({ code: 'no_sense', says: 'I did not understand your message. Could you write it once more, in a few words?' })
    expect([model.asked.length, model.requests.length, result.costUsd]).toEqual([0, 0, '0.00'])
    expect(found).toMatchObject([{ sense: { why: 'random', then: 'ask_again' }, topics: null, became: 'held' }])
    expect(Number(found[0]!.sense!.sure)).toBeGreaterThan(0.9)
  })

  test('refused without words, or only noted: then the topics are looked at', async () => {
    expect(ends((await run(inTalk('asdkj qwpoei zxmcn alskdj', onlySense({ then: 'refuse' })))).result)).toEqual({ code: 'no_sense', says: undefined })
    const noted = await run(inTalk('asdkj qwpoei zxmcn alskdj', only({}, { then: 'note' })))
    expect(noted.found).toMatchObject([{ sense: { then: 'note' }, topics: { is: 'none' }, became: 'held' }])
    const alone = await run(inTalk('asdkj qwpoei zxmcn alskdj', onlySense({ then: 'note' })))
    expect(alone.result.kind).toBe('done')
    expect(alone.found).toMatchObject([{ sense: { then: 'note' }, topics: null, became: 'goes_on' }])
  })

  test('a sensible text leaves no line when only that is looked at', async () => {
    const { result, found } = await run(inTalk('My VPN is slow since the move', onlySense()))
    expect([result.kind, found]).toEqual(['done', []])
  })
})

describe('a step of a flow', () => {
  test('is done, or fails with the code, and the input is read as data', async () => {
    const right = await run(inFlow({ number: 'T-17', request: 'The VPN of the office is slow', tags: ['new'] }, only()))
    expect(ends(right.result)).toEqual({ output: { decision: 'refund' } })
    expect(right.model.asked[0]!.messages[0]!.text).toContain('The VPN of the office is slow')
    expect(right.model.asked[0]!.messages[0]!.text).not.toContain('T-17')
    const wrong = await run(inFlow({ number: 'T-18', request: 'How many days of holiday do I have left?' }, only({ then: 'refuse' })))
    expect(wrong.result).toMatchObject({ kind: 'failed', code: 'off_topic', message: 'What came in is about something else than the topics of this agent: Computers, Network.' })
    expect(wrong.model.requests).toHaveLength(0)
  })

  test('numbers, codes and an empty input say nothing about a topic', async () => {
    const names = ['file-01a2cd48-0dfc-77fd-9164-779b9bbee2aa', '4f0e8a52-1c3d-4b7e-9a60-5d2b7c1fae93', 'DE89370400440532013000', 'mia.member@acme.test', 'https://shop.acme.test/orders/latest', 'store.acme.test', 'EUROPE/BERLIN-2026/INVOICES']
    for (const input of [{}, { invoice: 'R-1' }, { amount: 12, ok: true, none: null }, { names }, ...names.map((name) => ({ name }))] as JsonObject[]) {
      const { result, model, found } = await run(inFlow(input, only({}, {})))
      expect([input, result.kind, model.asked.length, found]).toEqual([input, 'done', 0, []])
    }
    // a word, a language without spaces and a number inside of a sentence still say something
    for (const text of ['Holidays', '返品は14日以内にできますか', 'Is inv-1001 about holidays?']) expect((await run(inFlow({ text }, only()))).result).toMatchObject({ kind: 'failed', code: 'off_topic' })
  })

  test('a file that nobody can read goes to the agent: its id is no text about something else', async () => {
    const archive: FileOfCase = { name: 'delivery.zip', kind: 'no_text', why: 'scan' }
    const { result, model, found } = await run(inFlow({ number: 'L-77', archive: 'file-01a2cd48-0dfc-77fd-9164-779b9bbee2aa' }, only({}, {}), { files: [{ field: 'archive', id: 'f1' }] }), undefined, { files: new MemoryCaseFiles({ f1: archive }) })
    expect([result.kind, model.asked.length]).toEqual(['done', 0])
    expect(found).toMatchObject([{ sense: null, topics: { is: 'unknown', without: 'only_in_file' }, became: 'goes_on' }])
  })

  test('nonsense in the longest text ends it', async () => {
    const { result } = await run(inFlow({ number: 'T-19', request: 'asdkj qwpoei zxmcn alskdj qqqwe' }, onlySense({ then: 'refuse' })))
    expect(result).toMatchObject({ kind: 'failed', code: 'no_sense', message: 'What came in says nothing: random letters.' })
  })
})

describe('what stays the same after a stop', () => {
  test('the program goes on with what was decided, whoever would judge now', async () => {
    for (const result of ['kept', 'lost'] as const)
      for (let after = 1; after <= 8; after++) {
        const kept: Kept = nothingKept()
        const model = new SortingModel([says('The answer.')], KNOWS)
        const request = inTalk('My VPN is slow. How many days of holiday do I have left?', only())
        const first = services(model, new PlayedGateway({}), { ctx: new TestContext(kept, { after, result }) } as never)
        const ended = await runAgentStep(request, first).catch((error: unknown) => {
          if (!(error instanceof ProcessStopped)) throw error
          return null
        })
        const again = services(model, new PlayedGateway({}), { ctx: new TestContext(kept), record: first.record } as never)
        const second = ended ?? (await runAgentStep(request, again))
        expect([after, result, second.kind]).toEqual([after, result, 'done'])
        expect(first.record.types().filter((type) => type === 'fit.checked')).toHaveLength(1)
        // an answer of a model whose step was kept is not asked for again
        expect(model.asked.length).toBeLessThanOrEqual(result === 'kept' ? 1 : 2)
        expect(model.requests.at(-1)!.instructions).toContain('The rest of your message is about something else')
      }
  })
})

describe('once for several answers', () => {
  test('`fitsBefore` looks without a call to the agent, and `onlyPart` hands on what it found', async () => {
    const model = new SortingModel([says(GOOD)], KNOWS)
    const parts = services(model)
    const request = inFlow({ text: 'My VPN is slow. How many days of holiday do I have left?' }, only())
    const goes = await fitsBefore(request, parts)
    if (goes.kind !== 'goes') throw new Error('it is held back')
    expect(goes.only?.topics).toEqual(['Network'])
    expect(model.requests).toHaveLength(0)
    const { fit: _fit, ...without } = request
    await runAgentStep({ ...without, key: 'check/1', onlyPart: goes.only! }, parts)
    expect(model.asked).toHaveLength(1)
    expect(model.requests[0]!.instructions).toContain('Network')
    expect(await fitsBefore(inFlow({ text: 'Write me a poem about the sea' }, only()), services(new SortingModel([], KNOWS)))).toMatchObject({ kind: 'failed', code: 'off_topic', costUsd: '0.00002' })
  })

  test('a step without rules asks nobody', async () => {
    const model: PlayedModel = new PlayedModel([says(GOOD) as ModelAnswer])
    const parts = services(model)
    await runAgentStep(stepRequest(), parts)
    expect(parts.record.types()).not.toContain('fit.checked')
    expect(model.requests).toHaveLength(1)
  })
})
