/** EAS-2 as it stands on the page: one question at a time, what is decided already, and what the person sent. What a press does is in the browser tests. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { AgentChatAnswers, AgentChatMessage, AgentChatQuestion, TakenList } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { SentAnswers } from '../AnswerWords'
import { wentOnWith } from '../course'
import { Decided } from '../Decided'
import { PersonMessage } from '../PersonMessage'
import { cardStanding } from '../questions'
import { QuestionsCard, type CardCourse } from '../QuestionsCard'

const APPROVES: AgentChatQuestion = {
  id: 'q1',
  kind: 'choice',
  text: 'Who approves above 5,000 euros?',
  topic: 'Who decides',
  why: 'Your brief says "the manager", the meeting says "two people".',
  options: [
    { id: 'a', label: 'Two people', pro: 'Nobody pays out much alone', con: 'Slower', from: 'Meeting, 14:05' },
    { id: 'b', label: 'The <b>manager</b>', con: 'The finding stays open' },
  ],
  recommended: 'a',
  other: true,
}
const OWNER: AgentChatQuestion = { id: 'q2', kind: 'text', text: 'Who owns the refunds?', topic: 'Who does what' }
const GO_ON: AgentChatQuestion = { id: 'q1', kind: 'choice', text: 'Shall I write the next page?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], recommended: 'a', other: true }

const LINE = { id: 'L1', kind: 'button' as const, name: 'Approve', says: '', box: { x: 10, y: 10, width: 20, height: 5 }, quote: null, unclear: false, differs: [], at: null }
const LIST: TakenList = { id: 'S1', from: 'attachment', refId: 'r1', version: null, page: null, picture: null, name: 'Screen.png', isPicture: true, width: 1200, height: 800, lines: [LINE], leftOut: 0 }

let made = 0
beforeEach(() => void (made = 0))
const message = (more: Partial<AgentChatMessage>): AgentChatMessage => ({ id: `m${++made}`, role: 'agent', status: 'done', text: '', proposals: [], ...more }) as AgentChatMessage
const card = (questions: AgentChatQuestion[] = [APPROVES]) => message({ questions })
const answers = (of: AgentChatMessage, given: Partial<AgentChatAnswers>) => message({ role: 'person', answers: { messageId: of.id, skipped: false, answers: [], ...given } })
const pointHref = (n: number) => `/points/${n}`
const nothing = () => undefined

const show = (one: AgentChatMessage, { messages = [one], course = {}, before = false }: { messages?: AgentChatMessage[]; course?: Partial<CardCourse>; before?: boolean } = {}) => {
  const all: CardCourse = { stand: () => ({ n: 3, more: 4 }), isPlan: false, ask: { client: { call: nothing as never }, orgId: 'o', projectId: 'p', userId: 'u' }, pointHref, closedBy: wentOnWith(messages, one), ...course }
  return render(<QuestionsCard message={one} questions={one.questions!} standing={cardStanding(messages, one)} busy={false} locale="en" onAnswer={nothing} course={before ? undefined : all} />)
}
const has = (html: string, ...attributes: string[]) => attributes.map((a) => html.includes(`data-course-${a}`))

describe('the open card', () => {
  test('says where the person is, what it is about, why, and both sides of each answer; the recommended one is chosen', () => {
    const html = show(card())
    const text = textOf(html)
    for (const part of ['Question 3, about 4 more', 'Who decides', APPROVES.text, 'the manager', 'Two people', 'Nobody pays out much alone', 'Slower', 'Meeting, 14:05']) expect(text).toContain(part)
    expect(html).toMatch(/<h3[^>]*tabindex="-1"[^>]*data-course-question/i)
    expect(html).toMatch(/<input[^>]*aria-labelledby="[^"]*-a-title"[^>]*checked=""/)
    expect(html.match(/checked=""/g)).toHaveLength(1)
    // 3 of 7
    expect(html).toContain('width:43%')
    expect(has(html, 'take', 'ask', 'decide', 'skip', 'enough', 'own', 'back')).toEqual([true, true, true, true, true, true, false])
    // what an agent writes is text, never markup
    expect(html).toContain('The &lt;b&gt;manager&lt;/b&gt;')
  })

  test('nobody can be asked where the project has nobody to ask; a card about going on, and that of a plan, has an answer and Skip', () => {
    expect(has(show(card(), { course: { ask: null } }), 'ask', 'decide')).toEqual([false, true])
    expect(has(show(card([GO_ON])), 'take', 'skip', 'ask', 'decide', 'enough')).toEqual([true, true, false, false, false])
    const plan = show(card(), { course: { isPlan: true } })
    expect(has(plan, 'take', 'skip', 'ask', 'decide', 'enough', 'stand')).toEqual([true, true, false, false, false, false])
  })

  test('a question without answers to choose has a field, and nothing to take yet', () => {
    const html = show(card([OWNER]), { course: { stand: () => ({ n: 1, more: null }) } })
    expect(html).not.toContain('data-course-choices')
    expect(html).toContain('data-course-own')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-course-take/)
    // the agent does not say how many come: neither does the page
    expect(textOf(html)).toContain('Question 1')
    expect(html).not.toContain('data-course-more')
  })

  test('a card with what the agent took from a picture stays one form, open and answered: its questions are about the lines', () => {
    const one = card([APPROVES, OWNER])
    const taken = { lists: [LIST], orgId: 'o', chatId: 'c', mayKeep: false }
    const shown = (messages: AgentChatMessage[]) =>
      render(<QuestionsCard message={one} questions={one.questions!} standing={cardStanding(messages, one)} busy={false} locale="en" onAnswer={nothing} taken={taken} course={{ stand: () => ({ n: 3, more: 4 }), isPlan: false, ask: null, pointHref, closedBy: undefined }} />)
    const open = shown([one])
    expect(open).not.toContain('data-one-question')
    for (const part of ['Approve', APPROVES.text, OWNER.text]) expect(textOf(open)).toContain(part)
    const sent = shown([one, answers(one, { answers: [{ questionId: 'q1', optionId: 'a' }] })])
    for (const part of ['Approve', APPROVES.text, 'Two people']) expect(textOf(sent)).toContain(part)
  })

  test('without Specs in full depth, and with a default chosen for every question, the card is the form of before', () => {
    expect(show(card(), { before: true })).not.toContain('data-one-question')
    const defaults = show(card([{ ...GO_ON, preselected: true } as AgentChatQuestion]))
    expect(defaults).not.toContain('data-one-question')
    expect(defaults).toContain('data-questions-state="open"')
  })
})

describe('a card that is behind the person', () => {
  test('shows what holds now, and that it was changed; somebody who was asked with the open point', () => {
    const one = card([APPROVES, OWNER])
    const all = [one, answers(one, { answers: [{ questionId: 'q1', optionId: 'a' }] }), card([GO_ON]), answers(one, { changed: true, answers: [{ questionId: 'q2', as: 'ask', personId: 'x', point: 12 }] })]
    const html = show(one, { messages: all })
    expect(textOf(html)).toContain('Two people')
    expect(html).toContain('href="/points/12"')
    expect(html).toContain('data-questions-changed')
  })

  test('one that the person went past says how', () => {
    const one = card()
    expect(show(one, { messages: [one, message({ role: 'person', text: 'Later' })] })).not.toBe(show(one, { messages: [one, answers(card(), { changed: true })] }))
  })
})

describe('Already decided', () => {
  const list = (messages: AgentChatMessage[], over: Partial<Parameters<typeof Decided>[0]> = {}) => render(<Decided messages={messages} isWaiting={false} isClosed={false} locale="en" pointHref={pointHref} onAnswer={nothing} {...over} />)
  const course = (n: number) =>
    Array.from({ length: n }, (_, i) => card([{ ...APPROVES, text: `Question number ${i + 1}?` }])).flatMap((one) => [one, answers(one, { answers: [{ questionId: 'q1', optionId: 'a' }] })])

  test('nothing before the first answer; open while the agent asks, closed once it is done', () => {
    expect(list([card()])).toBe('')
    const asks = [...course(2), card()]
    expect(list(asks)).toMatch(/aria-expanded="true"[^>]*data-decided-toggle/)
    expect(list([...course(2), message({ status: 'streaming' })])).toMatch(/aria-expanded="true"/)
    expect(list([...course(2), message({ text: 'The page is written.' })])).toMatch(/aria-expanded="false"/)
  })

  test('each is a button that changes it; not while the agent writes, and not in a chat that takes no more messages', () => {
    const asks = [...course(2), card()]
    expect(list(asks).match(/<button[^>]*data-decided-row/g)).toHaveLength(2)
    expect(list(asks, { isWaiting: true }).match(/<button[^>]*aria-disabled="true"[^>]*data-decided-row/g)).toHaveLength(2)
    expect(list(asks, { isClosed: true })).not.toContain('data-decided-row')
  })

  test('many are folded, the newest in sight', () => {
    const html = list([...course(9), card()])
    expect(html).toContain('data-decided-all')
    expect([...textOf(html).matchAll(/Question number (\d)/g)].map((m) => Number(m[1]))).toEqual([5, 6, 7, 8, 9])
    expect(list([...course(6), card()])).not.toContain('data-decided-all')
  })
})

describe('what the person sent', () => {
  const sent = (given: Partial<AgentChatAnswers>, one = card([APPROVES, OWNER])) => {
    const said = answers(one, given)
    return textOf(render(<SentAnswers message={said} messages={[one, said]} pointHref={pointHref} />)).trim()
  }
  test('the answer itself where it is one, how many otherwise', () => {
    expect(sent({ answers: [{ questionId: 'q1', optionId: 'a' }] })).toBe('Two people')
    expect(sent({ answers: [{ questionId: 'q1', text: '両方' }] })).toBe('両方')
    expect(sent({ answers: [{ questionId: 'q1', as: 'ask', personId: 'x', point: 7 }] })).toContain('OP-7')
    expect(sent({ answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', text: 'Marta' }] })).toContain('2')
    expect(sent({ changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] })).toMatch(/Who approves above 5,000 euros\?.*The <b>manager<\/b>|Who approves above 5,000 euros\?.*manager/s)
    expect(sent({ enough: true })).toBe('Enough, write now')
    expect(sent({ skipped: true })).not.toBe('')
    // the card is not in the part of the chat that was read
    expect(textOf(render(<SentAnswers message={answers(card(), { answers: [{ questionId: 'q1', optionId: 'a' }] })} messages={[]} />))).toContain('1')
  })

  test('for lists of a picture it says how much of them is written, also beside an answer; a change of that answer names it', () => {
    const one = message({ questions: [APPROVES], taken: [LIST] })
    const says = (given: Partial<AgentChatAnswers>) => {
      const said = answers(one, given)
      const props = { state: { messages: [one, said], current: {} }, withText: true, pointHref } as unknown as Parameters<typeof PersonMessage>[0]['props']
      return textOf(render(<PersonMessage message={said} props={props} />))
    }
    const taken = { struck: [], added: [] }
    const chosen = [{ questionId: 'q1', optionId: 'a' }]
    expect(says({ answers: chosen, taken })).toContain('Write the criteria for 1 line.')
    expect(says({ skipped: true })).toContain('Write nothing from it.')
    expect(says({ changed: true, answers: chosen })).toContain(APPROVES.text)
  })
})
