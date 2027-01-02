/** Whether an answer leaves something out that was asked (docs/agents/sources-of-answers.md#what-was-asked): what the model reads, and what a program makes of its words. */
import { describe, expect, test } from 'bun:test'
import type { HeldAsk } from '../../contracts/index.ts'
import { ASKS_INSTRUCTIONS, holdAsks, readAsks } from '../asks.ts'
import type { AskModel } from '../hold-answer.ts'

const LETTER = 'Dear team,\n\nI ordered two lamps on 3 May. Where is my parcel? And please send the invoice to my new address: Hill Road 4, Graz.\n\nKind regards\nAda Example'
const ANSWER = 'Dear Ada Example, your parcel comes on Friday. We are glad that you like our lamps.'
type Question = Parameters<AskModel>[1]

async function ask(answers: readonly string[], { letter = { texts: [{ place: '', text: LETTER }] }, answer = ANSWER, whole = answer, note }: { letter?: Parameters<typeof holdAsks>[0]; answer?: string; whole?: string; note?: string } = {}) {
  const questions: Question[] = []
  const held = await holdAsks(letter, { texts: answer === '' ? [] : [{ field: '', text: answer }], whole, ...(note !== undefined && { note }) }, async (nth, question) => {
    questions.push(question)
    return { text: answers[nth - 1]! }
  })
  return { ...held, questions }
}

describe('what the model reads', () => {
  test('the letter with a number before each sentence that says something, and the answer with its signs', async () => {
    const { questions: [{ instructions, text }] } = (await ask(['none'])) as unknown as { questions: [Question] }
    expect(instructions).toBe(ASKS_INSTRUCTIONS)
    expect(text).toContain('Dear team,\n\n[1] I ordered two lamps on 3 May. [2] Where is my parcel? [3] And please send the invoice to my new address: Hill Road 4, Graz.\n\nKind regards\n')
    expect(text).toContain('[A1] Dear Ada Example, your parcel comes on Friday.\n[A2] We are glad that you like our lamps.')
    // the answer is its sentences, so it does not stand there twice
    expect(text).not.toContain('the whole answer')
    expect(text).not.toContain('what the program has said before')
  })

  test('an older mail below the letter keeps its signs, so that the model sees what is older', async () => {
    const { questions } = await ask(['none'], { letter: { texts: [{ place: 'text', text: 'Please cancel it.\n\nOn 3 May Ms Lind wrote:\n> Shall we send it again?\n> Kind regards' }] } })
    expect(questions[0]!.text).toContain('(text)\n[1] Please cancel it.\n\n[2] On 3 May Ms Lind wrote:\n> [3] Shall we send it again?\n> Kind regards')
  })

  test('what was said before, what the answer is, and an answer with more than its sentences', async () => {
    const { questions: [{ text }] } = (await ask(['none'], { letter: { texts: [{ place: '', text: 'Yes, please do.' }], before: 'Shall I cancel the order?' }, whole: '{"letter":"…","paid_on":"2027-01-04"}', note: 'This answer is the text of a mail.' })) as unknown as { questions: [Question] }
    expect(text).toContain('source="what the program has said before">\nShall I cancel the order?\n')
    expect(text).toContain('This answer is the text of a mail.')
    expect(text).toContain('source="the whole answer">\n{"letter":"…","paid_on":"2027-01-04"}\n')
  })

  test('of more than there is room for, the letter stays and the subject goes', async () => {
    const long = `Where is my parcel? ${'I wait. '.repeat(5_010)}`
    const { questions: [{ text }] } = (await ask(['none'], { letter: { texts: [{ place: 'subject', text: 'My parcel again?' }, { place: 'text', text: long }, { place: 'note', text: 'Is this left out?' }] } })) as unknown as { questions: [Question] }
    expect(text.length).toBeLessThan(85_000)
    expect(text).toContain('Where is my parcel?')
    expect(text).not.toContain('My parcel again?')
  })

  test('nobody is asked about a letter that only greets, or about no answer', async () => {
    expect(await ask([], { letter: { texts: [{ place: '', text: 'Dear team,\n\nKind regards' }] } })).toEqual({ asks: [], problem: null, asked: 0, questions: [] })
    expect(await ask([], { letter: { texts: [] } })).toMatchObject({ asks: [], asked: 0 })
    expect(await ask([], { answer: '' })).toMatchObject({ asks: [], asked: 0 })
  })
})

describe('what becomes of its words', () => {
  const LINES = '2 | where the parcel is | A1 | yes\n3 | send the invoice to the new address | - | no'
  const PARCEL: HeldAsk = { quote: 'Where is my parcel?', says: 'where the parcel is', is: 'answered', by: [0] }
  const INVOICE: HeldAsk = { quote: 'And please send the invoice to my new address: Hill Road 4, Graz.', says: 'send the invoice to the new address', is: 'left_out', by: [] }

  test('each thing has the words of the letter, and the sentences of the answer that deal with it', async () => {
    expect(await ask([LINES])).toMatchObject({ asks: [PARCEL, INVOICE], problem: null, asked: 1 })
  })

  const sentences = ['I ordered two lamps.', 'Where is my parcel, and can I change the colour?', 'Send the invoice.']
  const read = (text: string) => readAsks(text, sentences, 3)?.map(({ says, is, by }) => [says, is, by]) ?? null
  for (const [name, text, is] of [
    ['one sentence asks for two things', '2 | where the parcel is | A1 | yes\n2 | change the colour | A3 | later', [['where the parcel is', 'answered', [0]], ['change the colour', 'put_off', [2]]]],
    ['signs around the words, and capital letters', '| [2] | where it is | [A1], [A2] | **Yes** |', [['where it is', 'answered', [0, 1]]]],
    ['a bar in the words', '2 | red | or blue | A2 | yes', [['red | or blue', 'answered', [1]]]],
    ['"yes" without a sentence that says it is no answer', '2 | where the parcel is | - | yes\n3 | send the invoice | A9 | later', [['where the parcel is', 'left_out', []], ['send the invoice', 'left_out', []]]],
    ['a value beside the sentences is one', '2 | when it comes | whole | yes', [['when it comes', 'answered', []]]],
    ['a sentence that the letter does not have', '9 | what is this | A1 | no\n3 | send the invoice | - | no', [['send the invoice', 'left_out', []]]],
    ['said twice, and differently: the stricter one', '3 | send the invoice | A1 | yes\n3 | Send the invoice | - | no', [['Send the invoice', 'left_out', []]]],
    ['a word around the lines', 'Here is what I found:\n3 | send the invoice | - | no\nThat is all.', [['send the invoice', 'left_out', []]]],
    ['nothing is asked', 'None.', []],
    ['nothing that can be read', 'The answer is fine.', null],
  ] as const)
    test(name, () => expect(read(text)).toEqual(is as never))

  test('a letter that asks for a hundred things: the first fifty are kept', () => {
    const many = Array.from({ length: 100 }, (_, at) => `Send me part ${at + 1}.`)
    expect(readAsks(many.map((_, at) => `${at + 1} | part ${at + 1} | - | no`).join('\n'), many, 1)).toHaveLength(50)
  })

  test('words that cannot be read are asked for once more, with what was wrong', async () => {
    const { asks, questions } = await ask(['The answer is fine.', LINES])
    expect(asks).toEqual([PARCEL, INVOICE])
    expect(questions[1]!.before).toMatchObject({ answer: 'The answer is fine.', message: expect.stringContaining('No line of your answer can be read') })
    expect(await ask(['Fine.', 'It is fine.'])).toMatchObject({ asks: null, problem: 'answer_invalid', asked: 2 })
  })

  test('a model that is away: nobody knows, and nobody says that all of it is answered', async () => {
    expect(await holdAsks({ texts: [{ place: '', text: LETTER }] }, { texts: [{ field: '', text: ANSWER }], whole: ANSWER }, () => Promise.resolve({ problem: 'unavailable' }))).toEqual({ asks: null, problem: 'unavailable', asked: 1 })
  })
})
