/** RVW-5: the walk without a page: its address, which finding comes next for whom, what the numbers say, the answers of a card, and why there are none. */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERROR_CODES, type CommentPlace, type ReviewStepState } from '@nexgile/platform-client'
import { REVIEW_CARD_WORDS, wordCount } from '@nexgile/spec-model/review-questions'
import { ANA, BEN, CHEN, t } from '../../__tests__/fixtures'
import { askedIn, choicesOf, countSteps, isUnderWay, isWalkAddress, leftToAsk, needsMore, nextStep, ownChangeOf, paragraphsOf, searchWithWalk, writingProblem } from '../model'
import { finding, question, step, walk } from './walk-world'

const states = (...all: ReviewStepState[]) => all.map((state, i) => step(`t${i}`, { state }))
const asked = (id: string, by: string) => step(id, { state: 'asked', by: { id: by, name: null }, asked: { id: BEN, name: 'Ben', hasAnswered: false } })

describe('the address', () => {
  test('says that the walk is open, beside everything else that it says', () => {
    expect([isWalkAddress('?walk=1&findings=missing'), isWalkAddress('?walk=yes'), isWalkAddress('')]).toEqual([true, false, false])
    expect(searchWithWalk('?findings=missing', true)).toBe('?findings=missing&walk=1')
    expect(searchWithWalk('?walk=1&findings=missing', false)).toBe('?findings=missing')
    expect(searchWithWalk('?walk=1', false)).toBe('')
  })
})

describe('which one comes next', () => {
  test('the next that waits, then the first before it; none when nothing waits', () => {
    const steps = states('open', 'answered', 'open', 'dropped', 'skipped', 'open')
    expect([nextStep(steps, null, ANA), nextStep(steps, 't0', ANA), nextStep(steps, 't2', ANA), nextStep(steps, 't5', ANA)]).toEqual(['t0', 't2', 't5', 't0'])
    expect(nextStep(states('answered', 'open'), 't1', ANA)).toBeNull()
    expect(nextStep(states('answered', 'settled', 'dropped', 'skipped'), null, ANA)).toBeNull()
    expect(nextStep([], null, ANA)).toBeNull()
    // a finding that is no part of the walk any more
    expect(nextStep(steps, 'gone', ANA)).toBe('t0')
  })

  test('what somebody was asked waits for that person and for nobody else', () => {
    const steps = [asked('a', ANA), step('b')]
    expect([nextStep(steps, null, ANA), nextStep(steps, null, BEN), nextStep([steps[0]!], null, CHEN)]).toEqual(['b', 'a', null])
  })
})

describe('the numbers', () => {
  test('answered, settled and dropped are settled; skipped and asked are told apart; the rest is left', () => {
    const steps = [...states('open', 'answered', 'settled', 'dropped', 'skipped'), asked('a', ANA)]
    expect(countSteps(steps, ANA)).toEqual({ settled: 3, skipped: 1, asked: 1, left: 1 })
    expect(countSteps(steps, BEN)).toEqual({ settled: 3, skipped: 1, asked: 0, left: 2 })
  })

  test('how many are left: also the skipped and the new ones; none without a walk that was read', () => {
    expect(leftToAsk(walk(states('open', 'answered', 'skipped'), { others: 4 }), ANA)).toBe(6)
    expect(leftToAsk(walk([], { id: null, others: 7 }), ANA)).toBe(7)
    expect(leftToAsk(null, ANA)).toBe(0)
  })

  test('under way: somebody did something with one, and another waits', () => {
    expect([states('open', 'open'), states('answered', 'open'), states('skipped', 'open'), states('answered', 'settled'), []].map((steps) => isUnderWay(walk(steps)))).toEqual([false, true, true, false, false])
    expect(isUnderWay(null)).toBe(false)
  })

  test('more questions are asked for when one of the next ten has none, once the job ended and left some', () => {
    const long = Array.from({ length: 30 }, (_, i) => step(`t${i}`, { question: i < 15 ? question() : null }))
    const writing = { state: 'done', jobId: 'j', startedAt: null, left: 15, problem: null } as const
    const of = (extra: Partial<Parameters<typeof walk>[1]>) => walk(long, { writing, ...extra })
    expect([needsMore(of({}), 't0', ANA), needsMore(of({}), 't5', ANA), needsMore(of({}), 't6', ANA)]).toEqual([false, false, true])
    expect(needsMore(of({ writing: { ...writing, state: 'writing' } }), 't10', ANA)).toBe(false)
    expect(needsMore(of({ writing: { ...writing, left: 0 } }), 't10', ANA)).toBe(false)
    expect(needsMore(of({ writing: { ...writing, state: 'failed' } }), 't10', ANA)).toBe(false)
  })
})

describe('the answers of a card', () => {
  const other: CommentPlace = { readable: true, type: 'document', name: 'Saved basket', document: { id: CHEN, projectKey: 'SC', specSlug: 'saved', kind: 'requirements', docName: null }, anchor: null, fileId: null, code: null, quote: 'keep the higher number', offer: { change: 'replace', text: 'add the numbers', label: 'Add them' } }

  test('those of the agent: what each changes, where, and which one it would take', () => {
    const asks = question()
    const there = { ...asks.answers[1]!, side: 'there' as const, change: 'replace' as const, text: 'add the numbers' }
    const [first, second] = choicesOf(finding({ other }), question({ answers: [asks.answers[0]!, there], recommended: 1 }))
    expect(first).toMatchObject({ title: 'It stays, greyed out, and is not counted', isRecommended: false, take: { madeAt: asks.madeAt, n: 0 }, change: { side: 'here', before: 'lock the account', place: null } })
    expect(second).toMatchObject({ isRecommended: true, take: { n: 1 }, change: { side: 'there', before: 'keep the higher number', place: { name: 'Saved basket' }, offer: { change: 'replace', text: 'add the numbers' } } })
  })

  test('without a question the changes that the finding offers itself, none of them recommended; and none without any', () => {
    const offers = choicesOf(finding({ offer: { change: 'insert', text: ' x', label: 'Add: it stays' }, other }), null)
    expect(offers.map(({ title, take, isRecommended }) => ({ title, take, isRecommended }))).toEqual([
      { title: 'Add: it stays', take: 'offer', isRecommended: false },
      { title: 'Add them', take: 'offer', isRecommended: false },
    ])
    expect(choicesOf(finding(), null)).toEqual([])
  })

  test('own words are added to what misses something, and take the place of everything else', () => {
    expect((['missing', 'contradicts', 'unclear', 'twice', 'differs', null] as const).map(ownChangeOf)).toEqual(['insert', 'replace', 'replace', 'replace', 'replace', 'replace'])
  })

  test('the card of the target picture has 90 words at most', () => {
    const { question: asks, why, answers } = question()
    expect(wordCount([asks, why, ...answers.flatMap(({ title, pro, con }) => [title, pro, con])].join(' '))).toBeLessThanOrEqual(REVIEW_CARD_WORDS)
  })

  test('without a question the first paragraph of the comment asks, in one line; what else it says stands below', () => {
    expect(askedIn('Nothing says\n what happens.\n\nMia asked it.\n \nTwice.')).toEqual({ question: 'Nothing says what happens.', more: 'Mia asked it.\nTwice.' })
    expect(askedIn('Short.')).toEqual({ question: 'Short.', more: '' })
    expect(askedIn('  \n ')).toEqual({ question: '', more: '' })
  })

  test('a paragraph that is longer than a question is not cut: its start asks, and all of it stands below', () => {
    const long = '😀'.repeat(300)
    const { question: asks, more } = askedIn(`${long}\n\nMore.`)
    expect([[...asks].length, asks.endsWith('😀…'), more]).toEqual([200, true, `${long}\nMore.`])
  })

  test('the paragraphs of a comment as plain text, together not longer than a card can hold', () => {
    const plain = (body: string) => body.replace(/[*\s]+/g, ' ').trim()
    expect(paragraphsOf('One\n*two*\n\n\n  \nthree\n\n \n', plain)).toBe('One two\n\nthree')
    expect(paragraphsOf('', plain)).toBe('')
    const cut = paragraphsOf(`${'😀'.repeat(30)}\n\n${'b'.repeat(30)}`, plain, 40)
    expect(cut).toBe(`${'😀'.repeat(30)}\n\n${'b'.repeat(7)}…`)
  })
})

describe('why there are no answers', () => {
  test('each code of a job and each refusal has a sentence', () => {
    const codes = [...AGENT_JOB_ERROR_CODES, 'agent_not_ready', 'job_running', 'document_too_large', 'quota_exceeded', 'forbidden', 'rate_limited', 'something_new']
    for (const code of codes) {
      const { key, values } = writingProblem({ code, reason: null })
      expect(t(key, values)).not.toBe(key)
    }
  })

  test('the reason chooses between the sentences of a code', () => {
    const key = (code: string, reason: string | null) => writingProblem({ code, reason }).key
    expect(key('agent_not_ready', 'connection_failing')).not.toBe(key('agent_not_ready', null))
    expect(key('quota_exceeded', 'specs.agent_jobs.daily')).not.toBe(key('quota_exceeded', null))
  })
})
