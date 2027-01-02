/** RUL-3.2: what the expert's queue, the sender's progress and the two dialogs show. Clicks are in the browser test. */
import { describe, expect, test } from 'bun:test'
import type { CheckedRule, FeatureRuleView, RuleCheck, RuleCheckProgress } from '@nexgile/platform-client'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { CheckedRuleRow, NO_PROGRESS_FILTERS, progressFiltersOf, progressSearch, ProgressView, type ProgressFilters } from '../CheckProgressPage'
import type { Choices } from '../model'
import { PassOnTo } from '../PassOnChecksDialog'
import type { QueueNote, Returned } from '../queue'
import { draftOf, RuleCard, type RuleCardProps } from '../RuleCard'
import { AnswerRow, LastAnswer, NothingWaits, QueueProgress, SamplesToGrade } from '../RuleChecksPage'
import { CodePlaces, RuleCode } from '../RuleCode'
import { sendableRules } from '../SendRules'
import { FIRST_STATES, SendForm, SentView, type SendFormProps } from '../SendChecksDialog'
import { answer, area, areasOf, BILLING, check, id, person, T0 } from './world'

const PLACE = { orgSlug: 'acme-dev', projectKey: 'NEX' }
const nothing = () => {}
const ON = 'Dec 20, 2026'

const card = (over: Partial<RuleCardProps> = {}) =>
  render(<RuleCard check={check(1)} back={null} mayAnswer keysOn people={{ status: 'loading' }} me={id(9)} featureHref="/f" code={null} focus={false} onAnswer={nothing} onWriting={nothing} onNeedPeople={nothing} onKeep={null} {...over} />)
const back = (body: Returned['body']): Returned => ({ body, problem: { key: 'specs.ruleChecks.errors.off' } })

describe('one rule', () => {
  test('stands between the rules next to it, with the question and four answers, each with its key', () => {
    const html = card({ check: check(2, { before: 'Rule number 1 holds.', after: 'Rule number 3 holds.', rule: { ...check(2).rule, heading: 'Invoices' } }) })
    expect(textOf(html)).toBe('About: Billing · Invoices · REQ-BIL-002 The rule before it: Rule number 1 holds. Is this rule right? Rule number 2 holds. The rule after it: Rule number 3 holds. 1 Right 2 Not right 3 I do not know 4 Not my area')
    expect([...html.matchAll(/aria-keyshortcuts="(\d)"/g)].map((m) => m[1])).toEqual(['1', '2', '3', '4'])
    // a screen reader hears the question with the rule, and the letters of the keys only as keys
    expect(html).toMatch(/<h2[^>]*aria-describedby="([^"]+)-question"/)
    expect(html).toMatch(/<kbd aria-hidden="true"/)
  })
  test('a confirmed rule whose code changed stands beside what the agent reads now, and the question is which is right', () => {
    const proposal = { suggestionId: id(70), text: 'Rule number 1 holds twice.', why: 'The loop runs twice.', confirmedAt: T0 }
    const html = card({ check: check(1, { proposal }) })
    expect(textOf(html)).toBe(`About: Billing · REQ-BIL-001 The software has changed. Which is right now? You confirmed on ${ON}: Rule number 1 holds. The agent reads in the software now: Rule number 1 holds twice. Why: The loop runs twice. 1 The new words are right 2 The old words are right 3 I do not know 4 Not my area Neither: say what is right`)
    expect([...html.matchAll(/data-answer="(\w+)"/g)].map((m) => m[1])).toEqual(['proposed', 'right', 'unknown', 'not_mine', 'wrong'])
    const gone = textOf(card({ check: check(1, { proposal: { ...proposal, text: null, confirmedAt: null } }) }))
    for (const words of ['You confirmed: Rule number 1 holds.', 'The agent no longer finds this in the software. Why:', '1 It is gone 2 The old words are right']) expect(gone).toContain(words)
    // an answer that was not stored: the two words are asked again; words of one's own are in the form again
    expect(draftOf(check(1, { proposal }), back({ answer: 'wrong', text: 'x', right: proposal.text }))).toBeNull()
    expect(draftOf(check(1, { proposal: { ...proposal, text: null } }), back({ answer: 'wrong', text: 'x' }))).toBeNull()
    expect(draftOf(check(1, { proposal }), back({ answer: 'wrong', text: 'x', right: 'Three times.' }))).toMatchObject({ form: 'wrong', right: 'Three times.' })
  })
  test('of two long wordings the words that differ are marked in both, and nothing when one is gone or they share nothing', () => {
    const marks = (text: string, now: string | null) => [...card({ check: { ...check(1, { proposal: { suggestionId: id(70), text: now, why: '', confirmedAt: T0 } }), rule: { ...check(1).rule, text } } }).matchAll(/<mark[^>]*>([^<]*)<\/mark>/g)].map((m) => m[1])
    expect(marks('A gap greater than 2^28 is refused, and the sequence stays.', 'A gap greater than 2^27 is refused, and the sequence stays.')).toEqual(['2^28', '2^27'])
    expect(marks('A gap greater than 2^28 is refused.', null)).toEqual([])
    expect(marks('Refused.', 'Nobody asks.')).toEqual([])
  })
  test('without the keys the buttons do not name them', () => {
    const html = card({ keysOn: false })
    expect(html).not.toContain('aria-keyshortcuts')
    expect(textOf(html)).toEndWith('Right Not right I do not know Not my area')
  })
  test('says what changed since it was sent, why it was concluded, and who named the person', () => {
    const html = card({ check: check(1, { changed: { from: 'Rule number 1 held.', code: true }, concluded: 'Three screens do it.', passedBy: { id: id(3), name: 'Cora Clerk' } }) })
    const text = textOf(html)
    expect(text).toContain('Cora Clerk says that you know this.')
    expect(text).toContain('This rule has changed since it was sent to you. Before, it said: Rule number 1 held. The part of the software that this rule was read from has changed since.')
    expect(text).toContain(`${en('specs.ruleChecks.card.concluded')} Three screens do it.`)
    expect(textOf(card({ check: check(1, { changed: { from: null, code: true }, passedBy: { id: id(3), name: null } }) }))).toContain('somebody says that you know this.')
    expect(textOf(card({ check: check(1, { changed: { from: null, code: true } }) }))).not.toContain('Before, it said')
  })
  test('an answer to change is shown first, and can be kept', () => {
    const html = card({ check: check(1, { answer: answer('unknown'), changed: { from: 'Old words.', code: false } }), onKeep: nothing })
    expect(textOf(html)).toContain(`You answered this on ${ON}: I do not know. A new answer takes its place.`)
    expect(textOf(html)).toContain('This rule has changed since you answered.')
    expect(html).toContain('data-rule-check-keep')
    expect(card()).not.toContain('data-rule-check-keep')
  })
  test('who may only read sees the rule and why there are no buttons', () => {
    const html = card({ mayAnswer: false })
    expect(html).not.toContain('data-answer=')
    expect(textOf(html)).toContain('your role in this project does not let you answer')
  })
  test('markup in a rule stays text', () => {
    const html = card({ check: check(1, { rule: { ...check(1).rule, text: '<img src=x onerror=alert(1)> costs 5 €' } }) })
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('onerror=alert(1)> costs 5 €')
  })
})

describe('an answer that was not stored', () => {
  test('comes back with what the person wrote and why', () => {
    const wrong = back({ answer: 'wrong', text: 'Rule number 1 holds.', right: 'Rule number one holds.', codeWrong: true })
    expect(draftOf(check(1), wrong)).toEqual({ form: 'wrong', right: 'Rule number one holds.', today: 'rule', person: null, wanted: null })
    const html = card({ back: wrong })
    expect(html).toContain('data-answer-form="wrong"')
    expect(html).toMatch(/<textarea[^>]*>Rule number one holds\.<\/textarea>/)
    expect([...html.matchAll(/data-answer-today="(\w+)"( checked="")?/g)].map((m) => [m[1], m[2] !== undefined])).toEqual([['rule', true], ['right', false], ['unknown', false]])
    expect(textOf(html)).toContain(`${en('specs.ruleChecks.card.returned')} ${en('specs.ruleChecks.errors.off')}`)
  })
  test('each kind of answer opens its own form again, a plain one none', () => {
    expect(draftOf(check(1), back({ answer: 'wrong', text: 'x', codeWrong: false }))).toMatchObject({ right: 'Rule number 1 holds.', today: 'right' })
    expect(draftOf(check(1), back({ answer: 'wrong', text: 'x' }))).toMatchObject({ today: 'unknown' })
    // SCP-10: the values behind the rule's words are changed in the document, so nobody types over them here
    const kept = 'At most {Limit} pieces. (Limit: 5; BANK: 2)'
    expect(draftOf({ ...check(1), rule: { ...check(1).rule, text: kept } }, back({ answer: 'wrong', text: kept }))).toMatchObject({ right: 'At most {Limit} pieces.' })
    expect(draftOf(check(1), back({ answer: 'not_mine', passTo: id(5) }))).toMatchObject({ form: 'not_mine', wanted: id(5) })
    expect(draftOf(check(1), back({ answer: 'right', text: 'x' }))).toBeNull()
    expect(draftOf(check(1), null)).toBeNull()
    expect(card({ back: back({ answer: 'right', text: 'x' }) })).toContain('data-answer="right"')
  })
  test('who knows is asked with a list that leaves the person out', () => {
    const html = card({ back: back({ answer: 'not_mine' }), people: { status: 'ready', value: { people: [], truncated: false } } })
    expect(textOf(html)).toContain('Who knows?')
    expect(html).toContain('data-answer-nobody')
  })
})

describe('the code of a rule', () => {
  const client = { call: () => new Promise<never>(nothing) }
  test('is closed until it is asked for, and is not offered where there is none', () => {
    const html = render(<RuleCode client={client} orgId={id(8)} projectId={id(9)} check={check(1, { code: 2 })} />)
    expect(html).toContain('aria-expanded="false"')
    expect(textOf(html)).toBe('Show the code The lines of the software that this rule was read from. You do not need them to answer.')
    expect(render(<RuleCode client={client} orgId={id(8)} projectId={id(9)} check={check(1)} />)).toBe('')
  })
  test('says so when no line is named any more', () => {
    expect(textOf(render(<CodePlaces sources={[]} />))).toBe('No lines of code are named for this rule any more.')
  })
})

describe('how far the person is', () => {
  test('is counted by the server, with what is on its way beside it', () => {
    const html = render(<QueueProgress counts={{ waiting: 1_200, answered: 300 }} sending={2} />)
    expect(textOf(html)).toBe('1,200 rules still to go, 300 answered Storing 2 answers…')
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuemax="1500"[^>]*aria-valuenow="300"/)
    expect(textOf(render(<QueueProgress counts={{ waiting: 1, answered: 0 }} sending={0} />))).toBe('1 rule still to go, 0 answered')
    expect(render(<QueueProgress counts={{ waiting: 0, answered: 0 }} sending={0} />)).toBe('')
  })
  test('nothing waits: never asked, all answered, or the last answer still on its way', () => {
    const view = (waiting: number, answered: number, sending = 0, isMore = false) => textOf(render(<NothingWaits counts={{ waiting, answered }} sending={sending} isMore={isMore} onAnswers={nothing} />))
    // a sample of rules waits still: it thanks, and does not say that nothing waits
    expect(view(0, 1, 0, true)).toBe('You answered 1 rule. Thank you. See your answers')
    expect(view(0, 0, 1, true)).toBe('That was the last one. Storing your answers…')
    expect(view(0, 0)).toBe('Nobody has sent you rules to check When somebody asks you whether a rule is right, you get a notification and find the rule here.')
    expect(view(0, 30)).toBe('Nothing waits for you You answered 30 rules. Thank you. See your answers')
    expect(view(1, 29, 1)).toStartWith('That was the last one. Storing your answers…')
  })
})

describe('a sample that waits somewhere else', () => {
  const place = { orgSlug: 'acme', projectKey: 'NEX' }
  test('is named with its number, and the way leads to the page where it is graded', () => {
    const html = render(<SamplesToGrade place={place} samples={[{ sampleId: id(1), systemId: id(2), systemName: 'The <old> till', waiting: 1_038 }, { sampleId: id(3), systemId: id(4), systemName: 'Letters', waiting: 1 }]} />)
    expect(textOf(html)).toContain('1,038 rules wait for you to grade them')
    expect(textOf(html)).toContain('1 rule waits for you to grade it')
    expect(html).toContain('The &lt;old&gt; till')
    expect(html).toContain(`href="/o/acme/specs/NEX/old-system?system=${id(2)}&amp;step=experts"`)
  })
  test('of one that is graded in part it says of how many', () => {
    const says = (waiting: number, size: number) => textOf(render(<SamplesToGrade place={place} samples={[{ sampleId: id(1), systemId: id(2), systemName: 'Till', waiting, size }]} />))
    expect(says(40, 61)).toStartWith('40 of the 61 rules of a sample wait for you to grade them')
    expect(says(1, 1_061)).toStartWith('1 of the 1,061 rules of a sample waits for you to grade it')
    expect(says(40, 40)).toStartWith('40 rules wait for you to grade them')
  })
  test('without one there is nothing', () => {
    expect(render(<SamplesToGrade place={place} samples={[]} />)).toBe('')
  })
})

describe('the last answer', () => {
  const note = (state: Parameters<typeof answer>[0], over: Partial<Extract<QueueNote, { kind: 'stored' }>> = {}, checkOver: Partial<RuleCheck> = {}): QueueNote => ({
    kind: 'stored',
    proposal: null,
    check: check(1, { answer: answer(state, state === 'corrected' ? { right: 'Rule number one holds.' } : {}), ...checkOver }),
    confirmed: state === 'confirmed',
    passedTo: null,
    notSuggested: null,
    ...over,
  })
  const view = (n: QueueNote, onChange: (() => void) | null = nothing) => textOf(render(<LastAnswer note={n} place={PLACE} onChange={onChange} />))
  test('says what became of it', () => {
    expect(view(note('confirmed'))).toBe('Your last answer: Right. Rule number 1 holds. Change')
    expect(view(note('confirmed', { confirmed: false }))).toContain('Somebody else is asked too.')
    expect(view(note('corrected'))).toContain('Rule number one holds. Your words are a suggestion in the document now.')
    expect(view(note('corrected', { notSuggested: 'full' }))).toContain('as many suggestions as it can take')
    expect(view(note('corrected', { notSuggested: 'overlap' }))).toContain('already suggested other words for the same place')
    expect(view(note('not_mine', { passedTo: { id: id(5), name: 'Cora Clerk' } }))).toContain('Your last answer: Not my area. Rule number 1 holds. The rule went to Cora Clerk.')
    expect(view(note('unknown'), null)).toBe('Your last answer: I do not know. Rule number 1 holds.')
  })
  test('RUL-7: which words are right now is said back in the words of the button', () => {
    const proposal = { suggestionId: id(70), text: 'Rule number one holds.', why: 'The loop runs twice.', confirmedAt: T0 }
    expect(view(note('corrected', { proposal }))).toBe(`Your last answer: The new words are right. Rule number one holds. ${en('specs.ruleChecks.last.agents')} Change`)
    expect(view(note('confirmed', { proposal }))).toBe('Your last answer: The old words are right. Rule number 1 holds. Change')
    expect(view(note('rejected', { proposal: { ...proposal, text: null } }))).toBe('Your last answer: It is gone. Rule number 1 holds. Change')
    // words of the person's own are neither
    expect(view(note('corrected', { proposal: { ...proposal, text: 'Rule number 1 holds twice.' } }))).toStartWith('Your last answer: Not right. Rule number 1 holds. Rule number one holds. Your words are a suggestion')
  })
  test('leads to the open point when somebody said something else, and does not say that another is asked', () => {
    const html = render(<LastAnswer note={note('confirmed', { confirmed: false }, { openPoint: 12 })} place={PLACE} onChange={null} />)
    expect(textOf(html)).toBe('Your last answer: Right. Rule number 1 holds. Somebody else gave another answer. See both answers')
    expect(html).toMatch(/href="\/o\/acme-dev\/specs\/NEX\/[^"]*12"/)
  })
  test('RUL-4: the software does it wrong too: the document stays, and the way to the point that asks', () => {
    const doubted = { answer: answer('corrected', { right: 'Rule number one holds.', codeWrong: true }), openPoint: 12 }
    const html = render(<LastAnswer note={note('corrected', { notSuggested: 'code_wrong' }, doubted)} place={PLACE} onChange={null} />)
    expect(textOf(html)).toBe('Your last answer: Not right. Rule number 1 holds. Rule number one holds. Your words are stored. The document says what the software does today, so it stays as it is. The person who asked you decides whether the software is changed. See the question whether the software is wrong')
    expect(html).toMatch(/href="\/o\/acme-dev\/specs\/NEX\/[^"]*12"/)
    expect(textOf(render(<AnswerRow check={check(1, doubted)} place={PLACE} onChange={nothing} />))).toContain('See the question whether the software is wrong')
    // while that is turned off the words are a suggestion: the point is about two answers
    expect(textOf(render(<AnswerRow check={check(1, { ...doubted, suggestion: { id: id(70), status: 'pending' } })} place={PLACE} onChange={nothing} />))).toContain('Somebody else gave another answer. See both answers')
  })
  test('a rule that left the queue by itself is named, without a way to change an answer that is not there', () => {
    expect(view({ kind: 'gone', check: check(4) })).toBe('This rule no longer needs your answer: Rule number 4 holds.')
  })
  test('in the list of answers: the words answered about, those now, and the fate of a correction', () => {
    const row = (over: Partial<RuleCheck>) => textOf(render(<AnswerRow check={check(1, over)} place={PLACE} onChange={nothing} />))
    const suggestion = (status: 'pending' | 'accepted' | 'rejected' | 'outdated' | 'withdrawn') => ({ id: id(70), status })
    const corrected = answer('corrected', { right: 'Rule number one holds.' })
    expect(row({ answer: answer('confirmed') })).toBe(`Rule number 1 holds. You answered on ${ON}: Right Billing Change`)
    expect(row({ answer: corrected, suggestion: suggestion('pending') })).toContain('Your words wait as a suggestion in the document.')
    expect(row({ answer: corrected, suggestion: suggestion('accepted') })).toContain('Your words are in the document.')
    expect(row({ answer: corrected, suggestion: suggestion('rejected') })).toContain('were not taken over')
    expect(row({ answer: corrected, suggestion: suggestion('outdated') })).toContain('The text changed before')
    expect(row({ answer: corrected, suggestion: suggestion('withdrawn') })).toBe(`Rule number 1 holds. You answered on ${ON}: Not right Rule number one holds. Billing Change`)
    expect(row({ answer: answer('confirmed'), changed: { from: 'Rule number 1 holds.', code: false }, rule: { ...check(1).rule, text: 'Rule number 1 holds twice.' } })).toContain('The rule says now: Rule number 1 holds twice.')
  })
})

describe('the sender sees', () => {
  const counts = (over: Partial<RuleCheckProgress['counts']> = {}) => ({ waiting: 0, confirmed: 0, corrected: 0, rejected: 0, unknown: 0, not_mine: 0, ...over })
  const progress = (over: Partial<RuleCheckProgress> = {}): RuleCheckProgress => ({
    rules: 1_400,
    confirmed: 8,
    counts: counts({ waiting: 1_388, confirmed: 8, corrected: 3, unknown: 1 }),
    people: [
      { id: id(1), name: 'Anna Adams', active: true, counts: counts({ waiting: 1_380 }) },
      { id: id(2), name: null, active: true, counts: counts({ confirmed: 8, corrected: 3, unknown: 1 }) },
    ],
    areas: [{ feature: BILLING, rules: 1_400, confirmed: 8, counts: counts({ waiting: 1_388, confirmed: 8 }) }],
    attention: { nobody: 0, wrong: 0, disagree: 0 },
    ...over,
  })
  const view = (p: RuleCheckProgress, filters: ProgressFilters = NO_PROGRESS_FILTERS) => render(<ProgressView progress={p} place={PLACE} filters={filters} onFilters={nothing} onPassOn={nothing} />)

  test('how many are answered and confirmed, by person and by feature', () => {
    const html = view(progress())
    const text = textOf(html)
    expect(html).toMatch(/aria-valuemax="1400"[^>]*aria-valuenow="8"[^>]*aria-valuetext="8 of 1,400"/)
    expect([...html.matchAll(/<dd[^>]*data-progress-number="(\w+)">([\d,]+)</g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['rules 1,400', 'confirmed 8', 'answers 12', 'waiting 1,388'])
    expect(text).toContain('12 (8 right, 3 corrected, 1 does not know)')
    expect(text).toMatch(/Billing .*8 of 1,400/)
    // nothing needs the sender, so nothing says so; who has nothing waiting has nothing to pass on
    expect(text).not.toContain('Needs you')
    expect([...html.matchAll(/data-progress-pass-on="([^"]+)"/g)].map((m) => m[1])).toEqual([id(1)])
  })
  test('what needs them: rules nobody could answer, corrections that are missing, disagreements, and people who left', () => {
    const left = { id: id(3), name: 'Leo Left', active: false, counts: counts({ waiting: 2 }) }
    const html = view(progress({ attention: { nobody: 3, wrong: 1, disagree: 2 }, people: [left, { id: null, name: null, active: false, counts: counts({ waiting: 1 }) }, { ...left, id: id(4), name: 'Gone Fully', counts: counts({ confirmed: 4 }) }] }), { ...NO_PROGRESS_FILTERS, show: 'nobody' })
    const text = textOf(html)
    expect(text).toContain('Needs you 3 rules that need somebody else to answer 1 rule that is not right, and no correction of it waits in the document 2 rules on which people disagree 2 rules wait for Leo Left, who can no longer answer Pass on 1 rule waits for Deleted accounts, who can no longer answer Pass on')
    expect([...html.matchAll(/data-progress-gone="([^"]+)"/g)].map((m) => m[1])).toEqual([id(3), 'deleted'])
    // each of them once: not again in their line of the table
    expect(html.match(/data-progress-pass-on=/g)).toHaveLength(2)
    expect(html).toMatch(/aria-pressed="true"[^>]*data-progress-attention="nobody"/)
    expect(html).toMatch(/aria-pressed="false"[^>]*data-progress-attention="wrong"/)
  })
  test('#2544: in a project that can only be read nothing waits for anybody: no one is passed on, and nobody is said to be gone', () => {
    const left = { id: id(3), name: 'Leo Left', active: false, counts: counts({ waiting: 2 }) }
    const p = progress({ attention: { nobody: 3, wrong: 1, disagree: 0 }, people: [left, { id: id(1), name: 'Anna Adams', active: false, counts: counts({ waiting: 4 }) }] })
    const html = render(<ProgressView progress={p} place={PLACE} filters={NO_PROGRESS_FILTERS} onFilters={nothing} onPassOn={null} />)
    const text = textOf(html)
    for (const gone of ['data-progress-pass-on', 'data-progress-gone', 'data-progress-attention="nobody"', 'data-progress-own']) expect(html).not.toContain(gone)
    for (const gone of ['can no longer answer', 'Needs you']) expect(text).not.toContain(gone)
    expect(text).toContain('What stayed open 1 rule that is not right')
    for (const who of ['Leo Left', 'Anna Adams']) expect(text).toContain(who)
    const waits = { id: id(80), person: { id: id(1), name: 'Anna Adams' }, active: false, state: 'waiting', sentAt: T0, earlierWording: false, passedBy: null, suggestionId: null, answers: [] } as unknown as CheckedRule['checks'][number]
    expect(textOf(render(<ul><CheckedRuleRow readOnly place={PLACE} item={{ rule: { id: id(1), ref: 'REQ-1', text: 'It holds.' }, feature: BILLING, confirmed: false, needed: 1, openPoint: null, checks: [waits] } as unknown as CheckedRule} /></ul>))).toContain(`waits · asked on ${ON}`)
  })
  test('EAS-6: an expert without an account stands with their name, and nobody can be shown by it or passed on to', () => {
    const outside = { id: null, name: 'Kim <b>', active: true, isOutside: true, counts: counts({ confirmed: 5, corrected: 1 }) }
    const html = view(progress({ people: [outside, { id: id(1), name: 'Anna Adams', active: true, counts: counts({ waiting: 2 }) }] }))
    expect(textOf(html)).toContain('Kim <b> has no account here')
    expect(html).toContain('data-progress-person="outside"')
    expect(textOf(html)).not.toContain('Deleted accounts')
    expect([...html.matchAll(/data-progress-pass-on="([^"]+)"/g)].map((m) => m[1])).toEqual([id(1)])
    expect(html).not.toMatch(/<option[^>]*>Kim/)
    const check = { id: id(80), person: null, outside: { name: 'Kim <b>', broughtBy: null }, active: true, state: 'confirmed', sentAt: T0, earlierWording: false, passedBy: null, suggestionId: null, answers: [answer('confirmed')], waits: false } as unknown as CheckedRule['checks'][number]
    const row = textOf(render(<ul><CheckedRuleRow place={PLACE} item={{ rule: { id: id(1), ref: 'REQ-1', text: 'It holds.' }, feature: BILLING, confirmed: true, needed: 1, openPoint: null, checks: [check] } as unknown as CheckedRule} /></ul>))
    expect(row).toBe(`REQ-1 It holds. Confirmed Billing Kim <b> (has no account here) : right · ${ON}`)
  })
  test('a rule with the answer of each person, the newest first, and what it was about', () => {
    const one = (over: Partial<CheckedRule['checks'][number]>): CheckedRule['checks'][number] => ({ id: id(80), person: { id: id(1), name: 'Anna Adams' }, active: true, state: 'waiting', sentAt: T0, earlierWording: false, passedBy: null, suggestionId: null, answers: [], ...over })
    const row = (checks: CheckedRule['checks'], over: Partial<CheckedRule> = {}) => textOf(render(<ul><CheckedRuleRow place={PLACE} item={{ rule: { id: id(1), ref: 'REQ-1', text: 'It holds.' }, feature: BILLING, confirmed: false, needed: 1, openPoint: null, checks, ...over }} /></ul>))
    expect(row([one({})])).toBe(`REQ-1 It holds. Not confirmed Billing Anna Adams : waits · asked on ${ON}`)
    expect(row([one({ active: false })])).toContain('waits · can no longer answer')
    // somebody else confirmed it
    expect(row([one({ waits: false })], { confirmed: true })).toBe('REQ-1 It holds. Confirmed Billing Anna Adams : need not answer any more, the rule is confirmed')
    expect(row([one({ person: null, active: false })])).toContain('Deleted accounts : waits')
    expect(row([one({ state: 'confirmed', answers: [answer('confirmed')] })], { confirmed: true })).toBe(`REQ-1 It holds. Confirmed Billing Anna Adams : right · ${ON}`)
    expect(row([one({ state: 'corrected', answers: [answer('corrected', { right: 'It holds twice.', codeWrong: true }), answer('unknown')] })])).toBe(`REQ-1 It holds. Not confirmed Billing Anna Adams : corrected · ${ON} It holds twice. Says that the software does it wrong too. 1 earlier answer does not know · ${ON}`)
    // asked again because the rule has other words: what was said before is an earlier answer
    expect(row([one({ earlierWording: true, answers: [answer('confirmed', { wording: 'It held.' })] })])).toContain(`waits · asked on ${ON} The answer was about other words: It held. 1 earlier answer right`)
    expect(row([one({ state: 'confirmed', answers: [answer('confirmed')] })], { needed: 2, openPoint: 7 })).toContain('Not confirmed: two people must say that it is right Billing People disagree: decide')
    // RUL-4: the point asks whether the software is wrong, unless the words became a suggestion
    const doubted = (over: Partial<CheckedRule['checks'][number]> = {}) => row([one({ state: 'corrected', answers: [answer('corrected', { right: 'It holds twice.', codeWrong: true })], ...over })], { openPoint: 7 })
    expect(doubted()).toContain('Is the software wrong? Decide')
    expect(doubted({ suggestionId: id(9) })).toContain('People disagree: decide')
    // nothing is left to decide
    expect(row([one({ state: 'confirmed', answers: [answer('confirmed')] })], { openPoint: 7, pointDecided: true })).toContain('Billing It was decided: read how Anna Adams')
  })
  test('what they chose to see stays in the address, and a made-up address is ignored', () => {
    const chosen: ProgressFilters = { by: 'me', show: 'nobody', person: id(3), feature: id(4) }
    expect(progressSearch(chosen)).toBe(`?by=me&show=nobody&person=${id(3)}&feature=${id(4)}`)
    expect(progressFiltersOf(progressSearch(chosen))).toEqual(chosen)
    expect(progressSearch(NO_PROGRESS_FILTERS)).toBe('')
    expect(progressFiltersOf('?person=deleted')).toMatchObject({ person: 'deleted' })
    expect(progressFiltersOf('?by=<x>&show=drop&person=1&feature=..')).toEqual(NO_PROGRESS_FILTERS)
  })
})

describe('sending', () => {
  const sales = area(10, 'Sales', { proposed: [id(2)] })
  const orders = area(11, 'Orders', { parentId: sales.feature.id, level: 2, rules: [1, 0, 0] })
  const PEOPLE = [person(1, 'Anna Adams'), person(2, 'Ben Brown', 40)]
  const form = (over: Partial<SendFormProps> = {}, made: Record<string, string[]> = {}) =>
    render(<SendForm data={areasOf([sales, orders], PEOPLE)} only={null} states={FIRST_STATES} picked={new Set()} choices={new Map(Object.entries(made)) satisfies Choices} added={[]} needed={1} busy={false} short={[]} onStates={nothing} onPicked={nothing} onChoices={nothing} onAdded={nothing} onNeeded={nothing} {...over} />)

  test('starts with what nobody found in the code, and never with what is confirmed', () => {
    const html = form()
    expect([...html.matchAll(/data-send-state="(\w+)"( checked="")?/g)].map((m) => [m[1], m[2] !== undefined])).toEqual([['concluded', true], ['without_evidence', true], ['read', false]])
    expect(textOf(html)).toContain('Concluded: no line of code says them (4) Without evidence (2) Read in the code (4) Rules that somebody has confirmed are not sent.')
  })
  test('rules that were only seen on a screen go too, and are named only where there are any', () => {
    const lost = area(12, 'Invoices', { rules: [0, 0, 0, 7] })
    const html = render(<SendForm data={areasOf([lost], PEOPLE)} only={null} states={FIRST_STATES} picked={new Set()} choices={new Map()} added={[]} needed={1} busy={false} short={[]} onStates={nothing} onPicked={nothing} onChoices={nothing} onAdded={nothing} onNeeded={nothing} />)
    expect([...html.matchAll(/data-send-state="(\w+)"( checked="")?/g)].map((m) => [m[1], m[2] !== undefined])).toEqual([['concluded', true], ['observed', true], ['without_evidence', true], ['read', false]])
    expect(textOf(html)).toContain('Seen on a screen: the source of the program is lost (7)')
    expect(form()).not.toContain('data-send-state="observed"')
  })
  test('one choice for all, and each feature says whom it has from above', () => {
    const html = form({}, { '': [id(1)], [sales.feature.id]: [id(2)] })
    expect([...html.matchAll(/data-send-area-rules="(\d+)"/g)].map((m) => m[1])).toEqual(['5', '1'])
    const [, , under] = html.split('data-send-area="')
    expect(html).toContain('aria-label="Who checks the rules of All features"')
    expect(textOf(`<i ${html.split(`data-send-area="${sales.feature.id}"`)[1]!}`)).toContain('As above: Anna Adams')
    expect(textOf(`<i ${html.split(`data-send-area="${orders.feature.id}"`)[1]!}`)).toContain('As above: Ben Brown')
    expect(under).toBeDefined()
    expect(textOf(form())).toContain('Not sent Do not send')
  })
  test('who may know a feature stands first, with what waits for each person already', () => {
    const html = form()
    expect(html).toContain('data-send-proposed')
    expect(html).toMatch(/<optgroup label="May know it"><option value="[^"]*2">Ben Brown \(40 rules wait\)<\/option><\/optgroup><optgroup label="Everybody else"><option value="[^"]*1">Anna Adams<\/option>/)
    expect(form({}, { [sales.feature.id]: [id(2)] })).not.toContain('data-send-proposed')
  })
  test('when two must agree, a second person is asked for and marked where one is missing', () => {
    const html = form({ needed: 2, short: [sales.feature.id] }, { [sales.feature.id]: [id(2)] })
    expect(html).toContain('aria-label="Who else checks the rules of Sales"')
    expect(html).toMatch(/aria-label="Who else checks the rules of Sales" aria-invalid="true"/)
    expect(html).not.toMatch(/aria-label="Who checks the rules of Sales" aria-invalid/)
  })
  test('of one feature single rules can be left out', () => {
    const rules = [{ id: id(1), ref: 'REQ-1', text: 'One.', state: 'concluded' as const }, { id: id(2), ref: null, text: 'Two.', state: 'read' as const }]
    const html = form({ only: { documentId: sales.feature.id, rules }, picked: new Set([id(1)]) })
    expect(textOf(html)).toContain('1 of 2 rules is sent. Choose single rules REQ-1 One. Two.')
    expect(textOf(html)).toContain('Concluded: no line of code says them (1) Without evidence (0) Read in the code (1)')
    expect(html).toContain('data-send-areas="1"')
    expect(textOf(html)).not.toContain('All features')
  })
  test('nothing to send, and more people than fit a list', () => {
    expect(textOf(form({ data: areasOf([area(10, 'Sales', { rules: [0, 0, 3] })], PEOPLE) }))).toContain('No rule fits. Tick more kinds of rules above.')
    const many = Array.from({ length: 13 }, (_, i) => person(i + 1, `Person ${i + 1}`))
    const html = form({ data: areasOf([sales], many), added: [id(7)] })
    expect(html).toContain('data-send-people="2"')
    expect(textOf(html)).toContain('To choose from: Person 2, Person 7')
  })
  test('says what was sent, and what was there already', () => {
    const sent = (rules: number, n: number, there: number) => textOf(render(<SentView result={{ rules, sent: n, there, people: [{ id: id(1), sent: n }, { id: id(2), sent: 0 }] }} />))
    expect(sent(400, 400, 0)).toBe('400 rules went to 1 person.')
    expect(sent(2, 2, 1)).toBe('2 rules went to 1 person. 1 question was there already and was not sent again.')
    expect(sent(0, 0, 5)).toBe(en('specs.ruleChecks.sent.none'))
  })
  test('only rules of the text that nobody confirmed can be sent from the Rules tab', () => {
    const rule = (n: number, state: string | null, inText = true) => ({ id: id(n), ref: `REQ-${n}`, text: 'x', inText, certainty: state === null ? null : { state } }) as unknown as FeatureRuleView
    expect(sendableRules([rule(1, 'concluded'), rule(2, 'confirmed'), rule(3, 'read', false), rule(4, 'without_evidence'), rule(5, null)]).map((r) => [r.id, r.state])).toEqual([[id(1), 'concluded'], [id(4), 'without_evidence']])
  })
})

describe('passing on what waits for somebody', () => {
  test('offers people with what waits for them already, or nobody', () => {
    const html = render(<PassOnTo people={[person(1, 'Anna Adams', 40), person(2, 'Ben Brown')]} value="" busy={false} onChange={nothing} />)
    expect(textOf(html)).toBe('Who checks them instead? Choose Anna Adams (40 rules wait) Ben Brown Nobody: take the rules back')
  })
})

test('the role Viewer may read the queue and not answer; who edits may send', () => {
  expect(ALLOWED.viewer).not.toContain('document.suggest')
  expect(ALLOWED.commenter).toContain('document.suggest')
  expect(ALLOWED.commenter).not.toContain('document.edit')
  expect(ALLOWED.editor).toContain('document.edit')
})
