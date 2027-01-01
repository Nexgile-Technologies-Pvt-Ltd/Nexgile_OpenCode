/**
 * NXT-2: what is said of a question that several models answer: on its card in the chat, and on its page. How it is asked, the keyboard and the
 * phone: `specs-several-answers.e2e.ts`. The work itself: `several-answers.integration.ts` of the API.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChatMessage, SeveralAnswersLine } from '@nexgile/platform-client'
import { SEVERAL_ANSWERS_HINDRANCES, SEVERAL_ANSWERS_REASONS } from '@nexgile/platform-client'
import { en as t, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView } from '../../chat/AskAgentPanel'
import { sendProblem } from '../../chat/model'
import { answer } from '../../chat/__tests__/progress-fixtures'
import { answerThatIsLeft, costLine, costSaid, farWords, HINDRANCE_KEYS, isJudged, keepRequest, mayKeep, noteWords, oneAnswerUsd, shortNote, stepWords, timesOne, titleWords, whyWords, wrongIn } from '../model'
import { AnswerSheet, SeveralResult } from '../SeveralAnswersPage'
import { SeveralCard } from '../SeveralCard'
import { A, B, C, line, PLACE, several } from './fixtures'

const words = (html: string) => textOf(html).replace(/\s+/g, ' ').trim()
const working = (over: Partial<SeveralAnswersLine> = {}) => line({ state: 'working', step: 'answering', answered: 0, judged: 0, costUsd: null, endedAt: null, ...over })
const without = { ...B, state: 'failed' as const, reason: 'timeout' as const, headline: '', line: '', text: '', place: null, places: [], sum: 0, judgementUsd: null }
/** One of three did not answer. */
const two = several({ line: line({ answered: 2, failed: 1, judged: 2 }), answers: [A, without, { ...C, place: 2 }] })
const one = several({ line: line({ answered: 1, failed: 2, judged: 0 }), answers: [{ ...A, place: null, places: [], sum: 0 }, without, { ...without, key: 'C', reason: 'refused' }], judgements: [], result: null })

describe('the words', () => {
  test('while it works: the step, how far it is, and the costs so far beside the named ones', () => {
    expect(stepWords(working({ state: 'waiting' }), t)).toBe('3 models are about to answer')
    expect([working(), working({ step: 'judging' }), working({ step: 'joining' })].map((l) => stepWords(l, t))).toEqual(['3 models answer, each alone', 'They judge the answers without the names', 'The answer that is left is being written'])
    expect(farWords(working({ answered: 1, failed: 1 }), t)).toBe('1 of 3 answered, 1 did not answer')
    expect(farWords(working({ step: 'judging', answered: 2, failed: 1, judged: 1 }), t)).toBe('1 of 2 judged, 1 did not answer')
    expect([working({ step: 'joining', failed: 1 }), working({ state: 'waiting' }), line()].map((l) => farWords(l, t))).toEqual(['', '', ''])
    expect(costSaid(working(), t, 'en')).toBe('')
    expect(costSaid(working({ costUsd: 0.21 }), t, 'en')).toBe('$0.21 of about $0.70')
    expect(costSaid(working({ costUsd: 0.21, namedUsd: null }), t, 'en')).toBe('$0.21 so far')
  })

  test('the title says how many answered, and that they judged only when they did', () => {
    expect([2, 3, 4].map((answered) => titleWords(line({ answered }), t))).toEqual(['Two models answered, and judged each other', 'Three models answered, and judged each other', 'Four models answered, and judged each other'])
    expect(titleWords(line({ judged: 0 }), t)).toBe('3 models answered, and nobody judged them')
    expect(titleWords(line({ answered: 1, failed: 2, judged: 0 }), t)).toBe('One model answered')
    expect([line({ state: 'stopped' }), line({ state: 'failed' }), working()].map((l) => titleWords(l, t))).toEqual(['You stopped the question to several models', 'None of the models answered', 'Several models answer your question'])
  })

  test('the costs: all of it, how many times one answer, and what was named before', () => {
    expect(oneAnswerUsd([A, B, C])).toBeCloseTo(0.183, 3)
    expect(costLine(several(), t, 'en')).toBe('Nobody knew whose answer they read. $0.65 in all, 4 times one answer. About $0.70 was named before.')
    expect(costLine(one, t, 'en')).toBe('$0.65 in all, 2 times one answer. About $0.70 was named before.')
    expect(costLine(several({ line: line({ namedUsd: null, costUsd: null, judged: 0 }) }), t, 'en')).toBe('No price was known before.')
    expect([timesOne(0.65, 0.13), timesOne(0.1, 0.13), timesOne(null, 0.13), timesOne(0.65, null), timesOne(0.65, 0)]).toEqual([5, 1, 1, 1, 1])
    expect(oneAnswerUsd([without])).toBe(null)
  })

  test('who is missing: with two the result stands on them; one alone is a normal answer, and says so', () => {
    expect(noteWords(several(), t, 'en')).toBeNull()
    expect(noteWords(two, t, 'en')).toBe('1 of 3 did not answer: B (it took too long). The others did, and the result stands on them.')
    expect(shortNote(two.line, t)).toBe('1 of 3 did not answer. The result stands on the others.')
    for (const said of [noteWords(one, t, 'en'), shortNote(one.line, t)]) expect(said).toBe('Only one of 3 models answered. So this is a normal answer that no other model judged.')
    expect(noteWords(several({ result: null }), t, 'en')).toBe('No model could write what is left of the answers. The one in the first place stands here.')
    expect(noteWords(several({ line: line({ judged: 0, reason: 'cost_limit' }), result: null }), t, 'en')).toBe('It reached its limit of $2.00 before all was judged. No model could put the answers in an order. Read them all, and decide yourself.')
    expect(noteWords(several({ line: line({ state: 'failed', reason: 'daily_limit' }) }), t, 'en')).toBe('No answer came: a limit of today or of the budget was reached.')
    expect(shortNote(line({ state: 'stopped', answered: 0 }), t)).toBeNull()
    expect(noteWords(several({ line: working() }), t, 'en')).toBeNull()
  })

  test('every reason and every hindrance has its sentence', () => {
    expect(new Set(SEVERAL_ANSWERS_REASONS.map((why) => whyWords(why, t))).size).toBe(SEVERAL_ANSWERS_REASONS.length)
    for (const why of SEVERAL_ANSWERS_HINDRANCES) expect(t(HINDRANCE_KEYS[why])).not.toContain('specs.')
  })

  test('a refusal: switched off, and a model that is not allowed any more', () => {
    expect(sendProblem({ code: 'feature_disabled', details: { flag: 'specs.several_answers' } }).key).toBe('specs.severalAnswers.errors.off')
    expect(sendProblem({ code: 'validation_failed', status: 400, details: [{ path: 'body.several.models[1]', message: 'x' }] }).key).toBe('specs.severalAnswers.errors.model')
  })
})

describe('what is kept', () => {
  test('the answer for the whole: what was written of all, else the best, else the only one, else none', () => {
    expect(answerThatIsLeft(several())).toEqual({ text: several().result!.recommendation, of: null })
    expect(answerThatIsLeft(several({ result: null }))).toEqual({ text: A.text, of: 'A' })
    expect(answerThatIsLeft(one)).toEqual({ text: A.text, of: 'A' })
    const nobodyJudged = [A, B, C].map((a) => ({ ...a, place: null }))
    expect(answerThatIsLeft(several({ result: null, answers: nobodyJudged }))).toBeNull()
  })

  test('the agent is asked for a suggestion with the question in it, shortened, and only by whoever may suggest', () => {
    const request = keepRequest(several(), t)
    expect(request).toContain('“Where shall the limits for an approval be kept')
    expect(request).toContain('Suggest it, and change nothing else.')
    expect(keepRequest(several({ document: { id: 'd', title: 'Design', kind: 'design' } }), t)).toContain('in this design')
    expect(keepRequest(several({ document: { id: 'd', title: 'Rules', kind: 'requirements' } }), t)).not.toContain('in this design')
    const long = keepRequest(several({ question: `${'😀'.repeat(400)}\nend` }), t)
    expect([...long.matchAll(/😀/gu)].length).toBe(300)
    expect(long).toContain('…”')
    expect(mayKeep(['document.suggest'], several())).toBe(true)
    expect(mayKeep(['document.comment'], several())).toBe(false)
    expect(mayKeep(['document.suggest'], several({ line: working() }))).toBe(false)
    expect(mayKeep(['document.suggest'], several({ line: line({ state: 'failed' }), result: null, answers: [without] }))).toBe(false)
  })

  test('what is wrong in an answer comes from everybody who judged it', () => {
    expect(wrongIn('A', several().judgements)).toEqual([{ judge: 'B', what: 'It does not say who may read it.' }])
    expect(wrongIn('B', several().judgements).map((w) => w.judge)).toEqual(['A'])
  })
})

describe('the page', () => {
  const page = (of = several()) => render(<SeveralResult several={of} place={PLACE} locale="en" />)

  test('has the parts of the drawing in its order, and no name of a model outside Details', () => {
    const html = page()
    const said = words(html)
    const order = ['Where shall the limits', '1st place', '$0.31', 'In a table with a history', 'agree on 4 of 5 points', 'Read it', '3rd place', '$0.12', '2nd place', '$0.22', 'The answer that is left', 'All three agree', 'They do not agree', 'What none of them could say', 'What can go wrong with it', 'How they judged', 'by A', 'by B', 'by C', 'Sum', 'Nobody knew whose answer they read. $0.65 in all', 'Details']
    let at = -1
    for (const part of order) {
      const next = said.indexOf(part, at + 1)
      expect([part, next > at]).toEqual([part, true])
      at = next
    }
    const [before, details] = html.split('data-several-details')
    for (const { model } of [A, B, C]) {
      expect(before).not.toContain(model)
      expect(details).toContain(model)
    }
    expect(html.match(/data-place="1"/g)).toHaveLength(1)
  })

  test('the table: each place that was given, "own" for the own answer, and the sum', () => {
    const rows = [...page().matchAll(/<tr data-several-row="(\w)">(.*?)<\/tr>/g)].map(([, key, cells]) => [key, ...[...cells!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) => textOf(c[1]!))])
    expect(rows).toEqual([['A', 'own', '1', '1', '2'], ['B', '3', 'own', '3', '6'], ['C', '2', '2', 'own', '4']])
    const lost = [{ ...A, places: [{ judge: 'A' as const, place: null, isOwn: true }, { judge: 'B' as const, place: null, isOwn: false }] }]
    expect(words(page(several({ answers: lost })))).toContain('own none')
  })

  test('one is missing: its card says why, the others have their places, and both agree', () => {
    const said = words(page(two))
    expect(said).toContain('1 of 3 did not answer: B (it took too long).')
    expect(said).toContain('No answer')
    expect(said).toContain('Both agree')
    expect(page(two)).not.toContain('data-several-row="B"')
  })

  test('one alone: a normal answer, which nobody judged', () => {
    const said = words(page(one))
    expect(said).toContain('So this is a normal answer that no other model judged.')
    expect(said).toMatch(/The answer Keep them in a table ?\./)
    expect(said).toContain('How they judged Nobody judged.')
    expect(said).not.toContain('1st place')
  })

  test('while they answer: nothing of what is not there yet, and what will come', () => {
    const waits = { ...without, state: 'waiting' as const, reason: null, costUsd: null }
    const said = words(page(several({ line: working({ answered: 1, costUsd: 0.2 }), answers: [{ ...A, place: null, places: [] }, waits, { ...waits, key: 'C' }], judgements: [], result: null })))
    expect(said).toContain('3 models answer, each alone. 1 of 3 answered · $0.20 of about $0.70')
    expect(said).toContain('Answers now…')
    expect(said).toContain('It is written when all have judged.')
    expect(said).toContain('They judge when all have answered.')
    expect(isJudged(working({ answered: 3 }))).toBe(false)
  })

  test('nobody answered: why, and no empty cards of a result', () => {
    const said = words(page(several({ line: line({ state: 'failed', reason: 'runner_unavailable', answered: 0, failed: 3, judged: 0 }), answers: [without], judgements: [], result: null })))
    expect(said).toContain('No answer came: the workspace of the agent did not answer.')
    expect(said).not.toContain('The answer that is left')
  })

  test('texts of the models are shown as text: no element of theirs, no picture is loaded', () => {
    const odd = '<b onmouseover=alert(1)>x</b> ![p](https://evil.example.test/a.png)'
    const html = page(several({ question: odd, answers: [{ ...A, headline: odd, line: odd }, B, C], result: { ...several().result!, recommendation: odd, agree: [odd] } }))
    expect(html).not.toContain('<b onmouseover')
    expect(html).not.toContain('<img')
  })

  test('one answer in full: what the others found wrong in it, by their letters, and how its model judged', () => {
    const sheet = (key: 'A' | 'B' | 'C') => words(render(<AnswerSheet several={several()} answer={several().answers.find((a) => a.key === key)!} sheet={{ kind: 'answer', id: key }} place={PLACE} locale="en" />))
    expect(sheet('A')).toContain('Answer A, 1st place')
    expect(sheet('A')).toMatch(/What is wrong in it By B: ?It does not say who may read it\./)
    expect(sheet('A')).toContain('How A judged the others The second one ends with the release.')
    expect(sheet('C')).toContain('C gave no order that can be used.')
  })
})

describe('in the chat', () => {
  test('the card: Stop while it works, and the way to its page', () => {
    const card = (l: SeveralAnswersLine) => render(<SeveralCard line={l} place={PLACE} locale="en" busy={false} onStop={() => {}} />)
    expect(card(working({ answered: 1, costUsd: 0.2 }))).toContain('data-several-stop')
    expect(words(card(working({ answered: 1, costUsd: 0.2 })))).toContain('3 models answer, each alone')
    expect(card(line())).not.toContain('data-several-stop')
    expect(card(line())).toContain(`href="/o/acme/specs/IAP/answers/${line().id}"`)
    expect(words(card(line()))).toBe('Three models answered, and judged each other $0.65 in all, about $0.70 was named before See the answers')
  })

  const chat = (message: AgentChatMessage, over: Partial<Parameters<typeof AskAgentView>[0]> = {}) =>
    render(
      <AskAgentView
        state={{ chats: [], chatId: message.chatId, messages: [message], opening: false, busy: false, draft: 'More', skill: null, problem: null, references: [], files: [], notices: [] }}
        place={PLACE} locale="en" confirmingDelete={null} progress={{ steps: {}, onRead: () => {}, onGoOn: () => {}, onGoOnWork: () => {}, onStop: () => {}, connectingAgain: false }} queueOn
        onOpen={() => {}} onDraft={() => {}} onSend={() => {}} onCancel={() => {}} onAskDelete={() => {}} onDelete={() => {}} onApply={() => {}} onAskAgain={() => {}} onTell={() => {}} {...over}
      />,
    )

  test('one Stop only while they answer; a next question waits, and none can be put into it', () => {
    const html = chat(answer({ status: 'streaming', text: '', several: working() }))
    expect(html).toContain('data-several-card="working"')
    expect(html).not.toContain('data-chat-cancel')
    expect(html).toContain('data-chat-queue')
    expect(html).not.toContain('data-chat-steer')
    expect(words(html)).toContain('Your next question waits until the models are done.')
  })

  test('when it failed the card says why, once, and nobody offers to ask the one model again', () => {
    const html = chat(answer({ status: 'failed', errorCode: 'turn_failed', text: '', several: line({ state: 'failed', reason: 'not_answered', answered: 0, failed: 3, judged: 0 }) }))
    expect(words(html)).toContain('No answer came: what came back cannot be used.')
    expect(html).not.toContain('data-answer-problem')
    expect(html).not.toContain('data-answer-ask-again')
    expect(html).not.toContain('data-answer-empty')
  })

  test('Ask several is there only when it is switched on', () => {
    const on = { client: { call: async () => { throw new Error('not asked') } } as never, orgId: 'o', projectId: 'p', settingsHref: null, context: () => null, onAsk: () => {} }
    expect(chat(answer())).not.toContain('data-ask-several')
    expect(chat(answer(), { several: on })).toContain('data-ask-several')
  })
})
