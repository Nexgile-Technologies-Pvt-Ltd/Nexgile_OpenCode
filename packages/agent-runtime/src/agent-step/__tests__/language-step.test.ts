/** In which language an agent answers, and a word in other letters that it has read nowhere (docs/agents/their-language.md): in a conversation, and in an answer that a later step sends. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { ActionResult, Json, ModelRequest, UnfinishedText } from '../../contracts/index.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import type { StepTool } from '../types.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const GERMAN = 'Ihre Lampe ist seit Montag unterwegs und kommt morgen bei Ihnen an. Wenn sie bis dahin nicht da ist, melden Sie sich bitte noch einmal bei uns.'
const POLISH = 'Pana lampa jest w drodze od poniedziałku i dotrze jutro. Jeśli do tego czasu jej nie będzie, proszę napisać do nas jeszcze raz.'
const ENGLISH = 'Your lamp has been on its way since Monday and will reach you tomorrow. If it is not there by then, please write to us once more.'
const IN_POLISH = 'Dzień dobry, kiedy przyjdzie moja lampa? Zamówiłem ją już dwa tygodnie temu i nadal nic nie wiem.'
const IN_ENGLISH = 'Hello, when will my lamp be here? I ordered it two weeks ago and I still have not heard anything.'

const gateway = (note = 'Die Lampe ist seit Montag unterwegs.') => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { number: 'R-1', note }, receipt: 'seen-1' }) as never })
const lastOf = (model: PlayedModel) => (model.requests.at(-1) as ModelRequest).messages.at(-1)!.text

interface Talk {
  text?: string
  history?: Array<{ by: 'person' | 'agent'; text: string }>
  agent?: Partial<AgentStepRequest['agent']>
  reader?: AnswerReader
  note?: string
}
async function talk(script: readonly Played[], { text = IN_POLISH, history = [], agent = {}, reader, note }: Talk = {}) {
  const model = new PlayedModel(script)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' }, ...agent }),
    chat: { history: history.map((one) => ({ ...one, sentAt: '2027-01-04T08:00:00Z' })), sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>,
    ...(reader && { reader }),
  }, services(model, gateway(note)))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, model }
}
const INSTRUCTIONS = stepRequest().agent.instructions

describe('an answer in a conversation', () => {
  test('is in the language of the person: the agent hears it, and writes it again', async () => {
    const { said, times, model } = await talk([says(GERMAN), says(POLISH)])
    expect([said, times]).toEqual([POLISH, 2])
    expect(lastOf(model)).toStartWith('Your answer is in German, and the person writes in Polish.')
  })

  test('once: what it says again all the same, the person reads', async () => {
    expect(await talk([says(GERMAN), says(GERMAN)])).toMatchObject({ said: GERMAN, times: 2 })
  })

  test.each<[string, Talk, string]>([
    ['the one that the person asks for', { text: `${IN_POLISH} Proszę odpowiedzieć po niemiecku.` }, GERMAN],
    ['the one of the instructions', { agent: { instructions: `${INSTRUCTIONS}\nAlways answer in German.` } }, GERMAN],
    ['one of a few words, which say none', { text: 'R-1?' }, GERMAN],
    ['the one that the person has written before', { text: 'OK', history: [{ by: 'person', text: IN_ENGLISH }, { by: 'agent', text: ENGLISH }] }, ENGLISH],
    ['the one in which the person goes on', { text: IN_ENGLISH, history: [{ by: 'person', text: IN_POLISH }, { by: 'agent', text: POLISH }] }, ENGLISH],
  ])('%s is right', async (_what, given, answer) => expect(await talk([says(answer)], given)).toMatchObject({ said: answer, times: 1 }))

  test('the package can name those in which the company writes, and one for everybody else', async () => {
    const languages = { only: ['de', 'en'], others: 'en' } as const
    const agent = { languages: languages as never }
    expect(await talk([says(ENGLISH)], { agent })).toMatchObject({ said: ENGLISH, times: 1 })
    for (const wrong of [GERMAN, POLISH]) {
      const { said, model } = await talk([says(wrong), says(ENGLISH)], { agent })
      expect([said, lastOf(model)]).toEqual([ENGLISH, expect.stringContaining('and it should be in English.')])
    }
    // it is told so before it writes, and only then
    const { model } = await talk([says(ENGLISH)], { agent })
    expect(model.requests[0]!.instructions).toContain('when it is one of these: German, English. To whoever writes in another language, write in English.')
    expect((await talk([says(POLISH)])).model.requests[0]!.instructions).not.toContain('# Languages')
  })

  test('while it is written, nobody reads one in another language, and each word of the right one comes at once', async () => {
    const readAll = async (script: readonly Played[]) => {
      const shown: string[] = []
      const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
      await talk(script, { reader })
      return shown
    }
    const shown = await readAll([says(GERMAN), says(POLISH)])
    expect(shown.filter((text) => text.includes('Lampe'))).toEqual([])
  })

  test('a word in other letters that stands in nothing that it has read', async () => {
    const mixed = POLISH.replace('jutro', '明天')
    const { said, model } = await talk([says(mixed), says(POLISH)])
    expect([said, lastOf(model)]).toEqual([POLISH, expect.stringContaining('“明天” (the letters of Chinese)')])
    // what a tool has said, or the person, is right
    const looks = says('', calls(['get-invoice', { number: 'R-1' }]))
    const quoted = `${POLISH} Na paczce jest napis 明天.`
    expect(await talk([looks, says(quoted)], { note: '包裹上写着：明天' })).toMatchObject({ said: quoted, times: 2 })
    expect(await talk([says(quoted)], { text: `${IN_POLISH} Co znaczy 明天?` })).toMatchObject({ said: quoted, times: 1 })
  })

  test('where the step has no room for another answer, this one counts', async () => {
    const { limits } = stepRequest().agent
    expect(await talk([says(GERMAN), says(POLISH)], { agent: { limits: { ...limits, modelCalls: 1 } } })).toMatchObject({ said: GERMAN, times: 1 })
  })
})

describe('an answer that a later step sends as it stands', () => {
  const LETTER = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
  const letter = (text: string) => says(JSON.stringify({ letter: text }))
  const inGerman = (answer: Json): Promise<UnfinishedText[]> => Promise.resolve((answer as { letter: string }).letter === GERMAN ? [{ kind: 'language', path: '/text', written: 'Ihre Lampe …', language: 'de', theirs: ['pl'] }] : [])
  const run = async (script: readonly Played[], sentLater: AgentStepRequest['sentLater'] = inGerman) => {
    const model = new PlayedModel(script)
    const result = await runAgentStep({ ...stepRequest({ tools: [readInvoice], output: LETTER, outputSchema: LETTER as never }), sentLater }, services(model, gateway()))
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    return { letter: (result.output as { letter: string }).letter, nowhere: result.nowhere, times: model.requests.length, model }
  }

  test('the agent hears of its language once, because nobody asks it any more when the letter goes out', async () => {
    const { letter: sent, model } = await run([letter(GERMAN), letter(POLISH)])
    expect([sent, lastOf(model)]).toEqual([POLISH, expect.stringContaining('“Ihre Lampe …” is in German. Write it in Polish.')])
    expect(await run([letter(GERMAN), letter(GERMAN)])).toMatchObject({ letter: GERMAN, times: 2 })
  })

  test('nobody can say it now: the answer counts, and the later step asks', async () => {
    expect(await run([letter(GERMAN)], () => Promise.reject(new Error('No database')))).toMatchObject({ letter: GERMAN, times: 1 })
  })

  test('a word in other letters goes with the run, when the agent stays with it', async () => {
    const mixed = POLISH.replace('jutro', '明天')
    expect(await run([letter(mixed), letter(mixed)])).toMatchObject({ letter: mixed, nowhere: ['明天'], times: 2 })
  })
})

describe('an action of the agent', () => {
  const sendMail: StepTool = { ref: { kind: 'action', id: 'send-mail' }, name: 'send-mail', description: 'Sends a mail.', input: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string' } } } }
  const REFUSED: ActionResult = { kind: 'refused', code: 'other_language', message: 'Whoever gets this writes in Polish.' }
  const sends = (text: string) => says('', calls(['send-mail', { text }]))

  test('was refused for its language: the next try says that the agent keeps it, and another action does not', async () => {
    const gate = new PlayedGateway({ 'send-mail': () => REFUSED, 'send-note': () => REFUSED })
    const note: StepTool = { ...sendMail, ref: { kind: 'action', id: 'send-note' }, name: 'send-note' }
    await runAgentStep(stepRequest({ tools: [sendMail, note] }), services(new PlayedModel([sends(GERMAN), sends(`${GERMAN} Danke.`), says('', calls(['send-note', { text: GERMAN }])), says('{"decision":"refund"}')]), gate))
    expect(gate.requests.map(({ keepsLanguage }) => keepsLanguage)).toEqual([undefined, true, undefined])
  })
})
