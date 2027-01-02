/** RUL-5: what the person who is asked and the editor who asks see. Clicks are in the browser test. */
import { describe, expect, test } from 'bun:test'
import type { ExpertInterview, ExpertStatement, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { en, ORG_ID, project, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { DraftQuestions } from '../DraftQuestions'
import { QuestionCard, StatementCard, type QuestionCardProps } from '../ExpertCards'
import { InterviewState, SentQuestions, type InterviewActions } from '../InterviewPage'
import { InterviewRow } from '../InterviewsSection'
import { draftOf } from '../model'
import { ExpertQuestions, MyAnswersToQuestions, type ExpertQuestionsProps } from '../MyExpertQuestions'
import { StartForm } from '../StartInterviewDialog'
import { answered, AREAS, EVE, id, interview, LIMIT, MIA, mine, ORDERS, question, statement, summary } from './world'

const nothing = () => {}
const w = (key: string, values?: Record<string, unknown>) => en(`specs.expertInterviews.${key}`, values)
const ON = 'Dec 20, 2026'

const card = (over: Partial<QuestionCardProps> = {}) => render(<QuestionCard question={question(1)} busy={false} focus={false} onSend={nothing} onLater={null} {...over} />)

describe('a question', () => {
  test('stands with its context, its example and its rule, and one field', () => {
    const text = textOf(card({ question: question(1, { context: 'Nobody wrote it down.', example: 'Last May.', feature: ORDERS, rule: LIMIT }), onLater: nothing }))
    expect(text).toBe(`About: Orders Question number 1? Nobody wrote it down. For example: Last May. What we have written down: ${LIMIT.text} Your answer Send I do not know Later`)
  })
  test('with answers to choose from it says that one\'s own words are as good', () => {
    const html = card({ question: question(1, { options: ['The office', 'The baker'] }) })
    expect(textOf(html)).toBe('Question number 1? Choose an answer, or write your own below The office The baker Your own words, or more about it Send I do not know')
    expect(html.match(/type="radio"/g)).toHaveLength(2)
  })
  test('an answer that is changed is in the form, and can be kept', () => {
    const html = card({ question: question(1, { options: ['The office', 'The baker'] }), before: { option: 'The baker', text: 'Since May.' }, onKeep: nothing })
    expect(html).toMatch(/data-expert-option="The baker"[^>]*checked=""/)
    expect(html).toContain('>Since May.</textarea>')
    expect(textOf(html)).toEndWith('Send I do not know Keep my answer')
  })
  // #1112: the field took the first 4,000 characters of a pasted text and dropped the rest without a word
  test('an answer that is too long is kept whole, and the page says so', () => {
    const html = card({ before: { option: null, text: 'x'.repeat(4_001) } })
    expect(html).toContain(`>${'x'.repeat(4_001)}</textarea>`)
    expect(html).not.toContain('maxLength')
    expect(textOf(html)).toContain('This is longer than 4000 characters. Shorten it.')
    expect(textOf(card({ before: { option: null, text: 'x'.repeat(4_000) } }))).not.toContain('Shorten it')
  })
  test('the last one is every interview\'s', () => {
    expect(textOf(card({ question: question(1, { kind: 'last', question: 'x' }) }))).toStartWith('What did we not ask? Something about this work that somebody new would have to know.')
  })
})

describe('a sentence that was made of an answer', () => {
  const shown = (over: Partial<ExpertStatement>) => textOf(render(<StatementCard statement={statement(1, over)} busy={false} focus={false} onSend={nothing} />))
  const BUTTONS = 'Yes, that is right Correct it No, that is wrong'
  test('says what will become of it', () => {
    expect(shown({})).toBe(`We understood that this holds: About: Orders Sentence number 1. ${BUTTONS}`)
    expect(shown({ what: 'change', rule: LIMIT })).toBe(`We understood that a rule has to say this: About: Orders Sentence number 1. Until now it says: ${LIMIT.text} ${BUTTONS}`)
    expect(shown({ what: 'reason', rule: LIMIT })).toBe(`We understood this as the reason: About: Orders Sentence number 1. The rule: ${LIMIT.text} ${BUTTONS}`)
    expect(shown({ what: 'same', rule: LIMIT, text: LIMIT.text })).toBe(`We understood that this rule is right as it is: About: Orders ${LIMIT.text} ${BUTTONS}`)
  })
  test('names a contradiction with the software, and words that nobody said', () => {
    expect(shown({ what: 'change', rule: LIMIT, readInCode: true })).toContain(w('statement.code'))
    expect(shown({ what: 'same', rule: LIMIT, readInCode: true })).not.toContain(w('statement.code'))
    expect(shown({ added: ['online', 'storage'] })).toContain('These words are ours, not yours: online and storage. Are they right?')
  })
  test("stands beside the person's own words, which may be in another language", () => {
    const mineNow = mine({ statements: [statement(1)], answered: [{ ...question(1, { state: 'answered', answer: { option: 'By finance', text: '超过 500 元要主管签字。', at: '2026-12-25T03:00:00.000Z' } }), mayChange: true }] })
    const page = textOf(ask({ mine: { ...mineNow, questions: [], statements: [{ ...statement(1), questionId: mineNow.answered[0]!.id }] } }))
    expect(page).toContain('Sentence number 1. You said: By finance 超过 500 元要主管签字。')
  })
})

const ask = (over: Partial<ExpertQuestionsProps> = {}) =>
  render(<ExpertQuestions client={{ call: () => Promise.reject(new Error('none')) } as never} org={{ orgId: ORG_ID, slug: 'acme-dev' } as CurrentOrg} project={project() as SpecProjectDetail} mine={mine()} mayAnswer onRulesFirst={null} onMine={nothing} onRefresh={nothing} {...over} />)

describe('what waits for the person', () => {
  test('one question at a time, who asks since when, and how far they are', () => {
    const text = textOf(ask({ mine: mine({ answered: [{ ...answered(3, 'In May.'), mayChange: true }] }), onRulesFirst: nothing }))
    expect(text).toStartWith(`Eve Editor has asked you these questions since ${ON}, because you know the work.`)
    expect(text).toContain('2 questions wait, 1 answered Check rules first Question number 1?')
    expect(text).not.toContain('Question number 2?')
    expect(text).toContain('What you said (1 answer) Question number 3? In May.')
    expect(textOf(ask({ mine: mine({ from: { person: null, at: '2026-12-20T10:00:00.000Z' } }) }))).toStartWith('Somebody has asked you')
  })
  test('sentences wait behind the questions, and come by themselves after the last one', () => {
    const between = textOf(ask({ mine: mine({ statements: [statement(1), statement(2)] }) }))
    expect(between).toContain('Read the 2 sentences we made from your answers')
    expect(between).not.toContain('Sentence number 1.')
    const after = textOf(ask({ mine: mine({ questions: [], statements: [statement(1), statement(2)] }) }))
    expect(after).toStartWith('We made these sentences from your answers.')
    expect(after).toContain('2 sentences to read Did we understand you? We understood that this holds: About: Orders Sentence number 1.')
    expect(after).not.toContain('questions wait')
  })
  test('while the agent reads the person knows that something comes, and then they are thanked', () => {
    expect(textOf(ask({ mine: mine({ questions: [], reading: true }) }))).toStartWith(w('reading.title'))
    expect(textOf(ask({ mine: mine({ questions: [] }) }))).toBe(`${w('thanks.title')} ${w('thanks.hint')}`)
  })
  test('somebody who may not suggest reads why they have no field', () => {
    const html = ask({ mayAnswer: false, mine: mine({ answered: [{ ...answered(3, 'In May.'), mayChange: true }] }) })
    expect(textOf(html)).toContain(w('mayNot'))
    expect(html).not.toContain('data-expert-change')
    expect(html).not.toContain('<textarea')
  })
  test('what they said, with a way back only while nothing of it was confirmed', () => {
    const list = [{ ...answered(1, 'In May.\nOr June.', { answer: { option: 'The baker', text: 'In May.', at: '2026-12-20T10:00:00.000Z' } }), mayChange: true }, { ...question(2, { state: 'unknown', who: { words: 'Purchasing', person: null } }), mayChange: false }, { ...question(3, { state: 'unknown', who: { words: 'ask Eve', person: EVE } }), mayChange: true }, { ...question(4, { state: 'unknown' }), mayChange: true }]
    const html = render(<MyAnswersToQuestions answered={list} busy={false} onChange={nothing} />)
    expect(textOf(html)).toBe(`Question number 1? The baker In May. ${ON} Change Question number 2? I do not know. May know it: Purchasing Question number 3? I do not know. May know it: Eve Editor Change Question number 4? I do not know. Change`)
    expect(html).toContain('aria-label="Change the answer to “Question number 1?”"')
    expect(render(<MyAnswersToQuestions answered={[]} busy={false} onChange={nothing} />)).toBe('')
  })
})

describe('for who asks', () => {
  test('the list: who, how far, and what needs them', () => {
    const row = (over: Parameters<typeof summary>[0]) => textOf(render(<InterviewRow interview={summary(over)} href="/x" />))
    expect(row({})).toBe(`Mia Member Sent ${ON} 11 of 15 questions answered`)
    expect(row({ state: 'draft', sentAt: null })).toBe(`Mia Member Not sent yet ${ON}`)
    expect(row({ expertActive: false, counts: { questions: 1, waiting: 1, statements: 0, attention: 2 } })).toBe(`Mia Member Sent ${ON} 0 of 1 question answered ${w('list.gone')} 2 answers need you`)
    expect(row({ state: 'done', expert: null })).toStartWith(`${en('specs.ruleChecks.overview.deleted')} Everything is answered`)
  })
  test('the start: one person, everything or some features', () => {
    const form = (every: boolean) => render(<StartForm data={AREAS} expertId="" picked={new Set()} every={every} busy={false} onExpert={nothing} onEvery={nothing} onPicked={nothing} />)
    expect(textOf(form(true))).toContain('What about? The whole product Only these features')
    expect(form(true)).not.toContain('data-expert-feature')
    expect(form(false)).toContain(`data-expert-feature="${ORDERS.id}"`)
  })
  test('the questions before they are sent: each with its place, what is wrong only once it was tried', () => {
    const draft = [...draftOf(interview({ questions: [{ ...question(1, { rule: LIMIT }), passedTo: null }] })), { key: 'new-1', id: null, question: '', context: '', example: '', options: 'One', about: null }]
    const form = (checked: boolean) => render(<DraftQuestions questions={draft} busy={false} checked={checked} onChange={nothing} />)
    expect(textOf(form(false))).toContain(`Question 1 About: REQ-ORD-001: ${LIMIT.text}`)
    expect(textOf(form(false))).toContain('What did we not ask? Every interview ends with this question. Add a question')
    expect(form(false)).not.toContain('aria-invalid=')
    expect(form(true)).toMatch(/aria-invalid="true" aria-describedby="[^"]*new-1-problem"[^>]*data-draft="question"/)
    expect(textOf(form(true))).toContain(w('draft.empty'))
    expect(form(false)).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Move question 1 up"/)
    // fifteen with the last one
    const full = Array.from({ length: 14 }, (_, i) => ({ ...draft[0]!, key: `k${i}` }))
    expect(render(<DraftQuestions questions={full} busy={false} checked={false} onChange={nothing} />)).not.toContain('data-draft-add')
  })
  test('where it stands', () => {
    const state = (over: Partial<ExpertInterview>) => textOf(render(<InterviewState projectId="p" interview={interview(over)} />))
    expect(state({ state: 'preparing', sentAt: null })).toBe(`${w('states.preparing')} ${w('page.preparing')}`)
    expect(state({ state: 'draft', sentAt: null, gaps: { found: 9, answered: 4 } })).toBe(`Not sent yet ${w('page.draft', { name: 'Mia Member' })} The agent looked at 9 gaps in what is known; files answer 4 of them.`)
    expect(state({ state: 'failed', sentAt: null, error: 'agent_not_ready' })).toBe(`${w('states.failed')} ${w('errors.agentNotReady')}`)
    expect(state({ statements: [statement(1)], leftOut: 1 })).toBe(`Sent · Sent on ${ON} 1 question waits for Mia Member. Mia Member has not read yet the sentence we made from the answers. ${w('page.leftOut_one', { count: 1 })}`)
    // one answer can become several sentences: they are counted, not the answers
    expect(state({ statements: [statement(1), statement(2), statement(3)] })).toContain('Mia Member has not read yet the 3 sentences we made from the answers.')
    expect(state({ unread: 2, error: 'quota_exceeded' })).toContain(`The agent could not read 2 answers. ${w('errors.agentLimit')}`)
    // while it reads, an older failure is not one
    expect(state({ unread: 2, error: 'quota_exceeded', reading: true })).not.toContain('could not read')
    expect(state({ expertActive: false })).toContain(w('list.gone'))
  })

  const actions: InterviewActions = { busy: false, areas: { status: 'ready', data: AREAS }, onPass: nothing, onPlace: nothing, onRead: nothing }
  const sent = (over: Partial<ExpertInterview>) => render(<SentQuestions interview={interview(over)} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} actions={actions} />)
  const became = (over: Partial<ExpertStatement>) => textOf(sent({ questions: [{ ...answered(1, 'In May.'), passedTo: null }], statements: [statement(1, over)] }))
  test('each answer, and what became of its sentences', () => {
    const START = `Question number 1? In May. ${ON}`
    expect(became({})).toBe(`${START} A new rule: Sentence number 1. Not confirmed yet Orders`)
    expect(became({ state: 'refused' })).toBe(`${START} A new rule: Sentence number 1. Not what was meant Orders`)
    expect(became({ state: 'confirmed', outcome: { kind: 'suggestion', id: id(9), status: 'accepted' } })).toEndWith('In the document Orders')
    expect(became({ state: 'confirmed', what: 'change', rule: LIMIT, outcome: { kind: 'point', number: 7 } })).toBe(`${START} A rule has to say: Sentence number 1. Until now it says: ${LIMIT.text} The software does something else: open point Orders`)
    expect(became({ state: 'confirmed', what: 'reason', rule: LIMIT, outcome: { kind: 'written' } })).toEndWith('Kept as a source of the rule Orders')
    expect(became({ state: 'confirmed', what: 'same', rule: LIMIT, outcome: { kind: 'written' } })).toEndWith('Confirmed Orders')
    expect(became({ state: 'confirmed', what: 'same', rule: LIMIT, outcome: { kind: 'counted' } })).toEndWith('This answer counts. The rule itself is not confirmed yet. Progress of the checks Orders')
    expect(sent({ statements: [statement(1, { state: 'confirmed', what: 'change', rule: LIMIT, outcome: { kind: 'point', number: 7 } })] })).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-7"')
  })
  test('a sentence without a place asks for one; one that was left out does not', () => {
    const lost = became({ state: 'confirmed', feature: null, outcome: { kind: 'waiting', problem: 'no_feature' } })
    expect(lost).toEndWith('It belongs to no feature yet. Feature Choose a feature Orders Put it there Leave it out')
    expect(became({ state: 'confirmed', what: 'change', rule: LIMIT, outcome: { kind: 'waiting', problem: 'reworded' } })).toEndWith('The rule reads otherwise by now. Orders Try again Leave it out')
    expect(became({ state: 'confirmed', outcome: { kind: 'waiting', problem: 'left' } })).toEndWith('Left out Orders')
  })
  test('what the person does not know goes to who does: the one they named is chosen', () => {
    const unknown = (over: object) => sent({ questions: [{ ...question(1, { state: 'unknown', ...over }), passedTo: null }], expert: EVE })
    const html = unknown({ who: { words: 'ask Mia', person: MIA } })
    expect(textOf(html)).toContain('May know it: Mia Member Ask somebody else')
    expect(html).toMatch(new RegExp(`<option[^>]*value="${MIA.id}"[^>]*selected=""`))
    expect(textOf(unknown({ who: { words: 'Purchasing', person: null } }))).toContain('May know it: Purchasing')
    expect(textOf(unknown({}))).toContain('I do not know.')
    const passed = textOf(sent({ questions: [{ ...question(1, { state: 'unknown', who: { words: 'Purchasing', person: null } }), passedTo: MIA }] }))
    expect(passed).toBe('Question number 1? May know it: Purchasing Mia Member was asked.')
  })
  test('#2544: in a project that can only be read the answers stand there, and nothing is passed on, placed or waited for', () => {
    const over: Partial<ExpertInterview> = { questions: [{ ...answered(1, 'In May.'), passedTo: null }, { ...question(2, { state: 'unknown', who: { words: 'Purchasing', person: null } }), passedTo: null }], statements: [statement(1, { state: 'confirmed', feature: null, outcome: { kind: 'waiting', problem: 'no_feature' } })], expert: EVE }
    const read = (readOnly: boolean) => render(<SentQuestions interview={interview(over)} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} actions={{ ...actions, readOnly }} />)
    expect(read(false)).toMatch(/<select[\s\S]*<button/)
    expect(read(true)).not.toMatch(/<select|<button/)
    for (const words of ['In May.', 'Sentence number 1.', 'May know it: Purchasing']) expect(textOf(read(true))).toContain(words)
    const state = textOf(render(<InterviewState projectId="p" interview={interview({ statements: [statement(1)], expertActive: false })} readOnly />))
    expect(state).toBe(`Sent · Sent on ${ON}`)
  })
  test('a further question says what it is about, and one that waits that it waits', () => {
    expect(textOf(sent({ questions: [{ ...question(2, { kind: 'further', follows: id(101) }), passedTo: null }] }))).toBe('Asked about the answer above Question number 2? No answer yet')
  })
})

describe('the AI provider refuses', () => {
  const shown = (over: Partial<ExpertInterview>) => renderRefused(<InterviewState projectId={REFUSED_PROJECT} interview={interview({ updatedAt: minutesAgo(2), ...over })} />)
  test('no questions, and answers that nobody read: an owner reads why', async () => {
    expect(refusals(await shown({ state: 'failed', sentAt: null, error: 'turn_failed' }))).toBe(1)
    expect(refusals(await shown({ state: 'sent', unread: 2, error: 'turn_failed' }))).toBe(1)
    expect(refusals(await shown({ state: 'failed', sentAt: null, error: 'quota_exceeded' }))).toBe(0)
    // the agent tries again now; and nothing is left to read
    expect(refusals(await shown({ state: 'sent', unread: 2, error: 'turn_failed', reading: true }))).toBe(0)
    expect(refusals(await shown({ state: 'sent', unread: 0, error: null }))).toBe(0)
  })
})
