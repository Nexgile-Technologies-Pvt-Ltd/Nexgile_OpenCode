/**
 * RVW-5: what the card, the numbers, the sentences between two cards, the end and the row with **Start** say: the parts of a question and
 * their order, the answer that is chosen first, a finding without answers, and what stands there while the agent still writes.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { ReviewWalk, ReviewWalkStep } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { ANA, BEN, comment, DOCUMENT, ORG, PROJECT, t } from '../../__tests__/fixtures'
import { NOBODY } from '../../model'
import type { Offers } from '../../useOffers'
import type { Finding } from '../../kinds'
import type { WalkState } from '../store'
import { ownText, WalkCard, type WalkCardProps } from '../WalkCard'
import { mayWalk } from '../useWalk'
import { phaseOf, WalkPanel } from '../WalkPanel'
import { WalkStart, type WalkStartProps } from '../WalkStart'
import { finding, question, step, walk, world } from './walk-world'

test('who may start it: who may suggest and reads the whole project, for the agent reads all of it', () => {
  const member = { allowed: ['document.read', 'document.suggest'], shared: false, guest: false, part: null } as unknown as Parameters<typeof mayWalk>[0]
  expect(mayWalk(member)).toBe(true)
  for (const no of [{ allowed: ['document.read', 'document.comment'] }, { shared: true }, { guest: true }, { part: { id: BEN } }]) expect([no, mayWalk({ ...member, ...(no as object) })]).toEqual([no, false])
})

const noop = () => undefined
const card = (extra: Partial<WalkCardProps> = {}) =>
  render(
    createElement(WalkCard, {
      finding: finding() as Finding, words: 'Nothing says what happens.', reply: null, question: question(), place: null, isGone: false, isOld: false, hasSheet: false, isApproved: false, missing: null, draft: '', busy: null, people: [], userId: ANA,
      onDraft: noop, onPreview: noop, onTake: noop, onSkip: noop, onAsk: async () => null, onStop: noop, onWriteAgain: noop,
      ...extra,
    }),
  )
/** The tag of the element with this attribute. */
const tag = (html: string, attribute: string) => new RegExp(`<[a-z0-9]+[^>]*${attribute}[^>]*>`).exec(html)?.[0] ?? ''
/** Not to be pressed now: the classes of every button hold the word `disabled` too. */
const isLocked = (button: string) => button.includes('disabled=""')
const count = (html: string, part: string) => html.split(part).length - 1

describe('a card', () => {
  test('has the parts of the picture in their order: question, why, the answers with their sides, own words, the buttons', () => {
    const text = textOf(card())
    const parts = ['Missing', 'What happens to an item that is no longer sold?', '001.3 says nothing about it.', 'It stays, greyed out, and is not counted', 'I would take this', 'Nobody loses sight of what they wanted', 'The basket can fill with old things', 'It is taken out, with a note', 'It is taken out silently', 'Take 1 and go on', 'Skip', 'Ask somebody', 'Stop here']
    expect(parts.map((part) => text.indexOf(part))).toEqual(parts.map((part) => text.indexOf(part)).toSorted((a, b) => a - b))
    expect(parts.filter((part) => !text.includes(part))).toEqual([])
    expect(card()).toContain('placeholder="Or say it in your own words"')
  })

  test('opens with the answer that the agent would take, marked once; without one nothing is chosen and nothing can be taken', () => {
    const html = card({ question: question({ recommended: 1 }) })
    expect([...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map(([input]) => input.includes('checked'))).toEqual([false, true, false])
    expect([count(html, 'data-walk-recommended'), textOf(html).includes('Take 2 and go on')]).toEqual([1, true])
    const open = card({ question: question({ recommended: null }) })
    expect(open).not.toContain('checked')
    expect([open.includes('data-walk-recommended'), isLocked(tag(open, 'data-walk-take'))]).toEqual([false, true])
  })

  test('each answer says to who listens what is for it, what against it, and what it changes', () => {
    const text = textOf(card())
    expect(text).toContain('For: Nobody loses sight of what they wanted')
    expect(text).toContain('Against: The basket can fill with old things')
    expect(text).toContain('“An item that is no longer sold stays, greyed out.” is added after “lock the account”.')
    const html = card()
    for (const [, id] of html.matchAll(/aria-(?:describedby|labelledby)="([^"]+)"/g)) for (const one of id!.split(' ')) expect(html).toContain(`id="${one}"`)
  })

  test('an answer that changes the other document says so on the card, since the text beside it cannot show it', () => {
    const [first] = question().answers
    const other = { readable: true as const, type: 'document' as const, name: 'Saved basket', document: { id: BEN, projectKey: 'SC', specSlug: 'saved', kind: 'requirements' as const, docName: null }, anchor: null, fileId: null, code: null, quote: 'keep the higher number', offer: null }
    const html = card({ finding: finding({ kind: 'contradicts', other }) as Finding, question: question({ answers: [{ ...first!, side: 'there', change: 'replace', text: 'add the numbers' }], recommended: 0 }) })
    expect(textOf(html)).toContain('In Saved basket: “keep the higher number” becomes “add the numbers”.')
    expect(tag(html, 'data-walk-what')).not.toContain('sr-only')
    expect(tag(card(), 'data-walk-what')).toContain('sr-only')
  })

  test('own words are taken instead, and say where they go: added to what misses something, in place of the rest', () => {
    const own = (extra: Partial<WalkCardProps> = {}) => card({ draft: 'It stays for 30 days', ...extra })
    expect(textOf(own())).toContain('Take my words and go on')
    expect([...own().matchAll(/<input[^>]*data-walk-own-change="(\w+)"[^>]*>/g)].map(([input, change]) => [change, input.includes('checked')])).toEqual([['insert', true], ['replace', false]])
    expect([...own({ finding: finding({ kind: 'unclear' }) as Finding }).matchAll(/<input[^>]*data-walk-own-change="(\w+)"[^>]*>/g)].map(([input, change]) => [change, input.includes('checked')])).toEqual([['insert', false], ['replace', true]])
    expect(card({ draft: '   ' })).not.toContain('data-walk-own-where')
    expect([ownText('It stays', 'insert'), ownText('“It” stays', 'insert'), ownText(', for 30 days', 'insert'), ownText(' It stays ', 'replace')]).toEqual([' It stays', ' “It” stays', ', for 30 days', 'It stays'])
  })

  test('without a place in the text there is the field alone, and it says that the answer becomes a comment', () => {
    for (const extra of [{ isGone: true, finding: finding({ orphanedAt: '2026-12-28T05:00:00.000Z' }) as Finding }, { finding: finding({ anchor: { type: 'document' } }) as Finding, question: null }]) {
      const html = card({ ...extra, draft: 'It stays' })
      expect(html).not.toContain('data-walk-choices')
      expect(html).not.toContain('data-walk-own-where')
      expect(textOf(html)).toContain('your answer becomes a comment')
    }
  })

  test('without a question the comment asks; the changes that it offers can be taken, and the agent can be asked again', () => {
    const offering = finding({ offer: { change: 'insert', text: ' x', label: 'Add: it stays, greyed out' } }) as Finding
    const html = card({ finding: offering, question: null, missing: 'none' })
    expect(textOf(html)).toContain('Nothing says what happens.')
    expect(textOf(html)).toContain('Add: it stays, greyed out')
    expect(textOf(html)).toContain('The agent wrote no answers for this one.')
    expect(html).not.toContain('checked')
    expect(html).toContain('data-walk-write-again')
    const bare = card({ question: null, missing: { sentence: 'The agent has no AI connection.' } })
    // what the AI provider said stands below the sentence, above the button
    expect(textOf(card({ question: null, missing: { sentence: 'The agent stopped.', trouble: 'No credit.' } }))).toContain(`The agent stopped. No credit. ${t('specs.comments.walk.again')}`)
    expect(textOf(bare)).toContain('The agent has no AI connection.')
    expect(bare).toContain('placeholder="Say it in your own words"')
    const writing = card({ question: null, missing: 'writing' })
    expect([writing.includes('data-walk-write-again'), textOf(writing).includes('still writes')]).toEqual([false, true])
    expect(textOf(card({ question: null, missing: 'none', words: '' }))).toContain(t('specs.comments.thread.deleted'))
    // all that the comment says is on the card then; a question of the agent says it shorter
    const words = 'Who owns this page?\n\nNobody is named.'
    expect(card({ question: null, missing: 'none', words })).toMatch(/data-walk-question="">Who owns this page\?<.*data-walk-more="">Nobody is named\.</)
    expect(card({ words })).not.toContain('Nobody is named.')
  })

  test('the text was changed since: no answer can be taken, new ones can be asked for, own words still go', () => {
    const html = card({ isOld: true })
    expect(html).not.toContain('data-walk-choices')
    expect(textOf(html)).toContain('do not fit it any more')
    expect(html).toContain('data-walk-write-again')
    expect(isLocked(tag(card({ isOld: true, draft: 'Mine' }), 'data-walk-take'))).toBe(false)
  })

  test('while an answer is on its way every button is locked and says so', () => {
    const html = card({ busy: 'answer' })
    for (const name of ['data-walk-take', 'data-walk-skip', 'data-walk-ask']) expect([name, isLocked(tag(html, name))]).toEqual([name, true])
    expect(tag(html, 'data-walk-take')).toContain('aria-busy="true"')
    expect(tag(html, 'data-walk-own=')).toContain('readonly')
    // the way out is open
    expect(isLocked(tag(html, 'data-walk-stop'))).toBe(false)
  })

  test('the last answer under the comment is told with who wrote it', () => {
    const { authorUserId, authorName, source, sourceRef } = comment({ authorName: 'Ben Okoro' })
    expect(textOf(card({ reply: { authorUserId, authorName, source, sourceRef, text: 'We said 30 days.' } }))).toContain('Ben Okoro: We said 30 days.')
  })
})

describe('what stands around the cards', () => {
  const [A, B, C] = [finding(), finding(), finding()]
  function panel(now: ReviewWalk | null, extra: Partial<WalkState> = {}, drafts: Record<string, string> = {}): string {
    const page = world([A, B, C], now ?? walk([]))
    for (const [id, words] of Object.entries(drafts)) page.store.setDraft(id, words)
    const state: WalkState = { walk: now, isOpen: true, at: A.id, busy: null, said: null, hasFailed: false, isWithout: false, ...extra }
    return render(
      createElement(WalkPanel, {
        ctx: { orgId: ORG, projectId: PROJECT, documentId: DOCUMENT, kind: 'requirements', editor: null, allowed: ['document.suggest'] } as never,
        client: { call: async () => undefined } as never,
        comments: page.comments,
        walk: { store: page.store, state },
        offers: { userId: ANA, isApproved: false, atOnce: false } as Offers,
        people: NOBODY,
        placeAt: () => null,
        plain: (body: string) => body,
      }),
    )
  }
  const phase = (html: string) => /data-walk-phase="(\w+)"/.exec(html)?.[1]
  const said = (extra: Partial<NonNullable<WalkState['said']>>) => ({ kind: 'waits', reason: null, dropped: 0, name: null, undo: null, ...extra }) as const

  test('the numbers: which one, how many are settled and skipped, and asked where somebody was', () => {
    const steps = [step(A.id, { state: 'answered' }), step(B.id, { question: question() }), step(C.id)]
    expect(textOf(panel(walk(steps), { at: B.id }))).toStartWith('2 of 3 1 settled, 0 skipped')
    const asked = step(C.id, { state: 'asked', by: { id: ANA, name: null }, asked: { id: BEN, name: 'Ben', hasAnswered: false } })
    expect(textOf(panel(walk([steps[0]!, steps[1]!, asked]), { at: B.id }))).toContain('1 settled, 0 skipped, 1 asked')
  })

  test('reading, a read that failed, writing, and begun without the agent', () => {
    expect([phase(panel(null)), phase(panel(null, { hasFailed: true }))]).toEqual(['loading', 'failed'])
    expect(panel(null, { hasFailed: true })).toContain('data-walk-retry')
    const writing = walk([step(A.id), step(B.id)], { writing: { state: 'writing', jobId: null, startedAt: null, left: 0, problem: null } })
    expect(textOf(panel(writing))).toContain('The agent writes the questions')
    expect(panel(writing)).toContain('data-walk-without')
    expect(phase(panel(writing, { isWithout: true }))).toBe('card')
    // one that has its question does not wait for the others
    expect(phase(panel({ ...writing, steps: [step(A.id, { question: question() }), step(B.id)] }))).toBe('card')
  })

  test('why the agent wrote none is said on the card, in words', () => {
    const failed = (code: string, reason: string | null = null) => textOf(panel(walk([step(A.id)], { writing: { state: 'failed', jobId: null, startedAt: null, left: 1, problem: { code, reason } } })))
    expect(failed('agent_not_ready')).toContain('no AI connection')
    expect(failed('quota_exceeded', 'specs.agent_jobs.daily')).toContain('all of today')
    expect(failed('timeout')).toContain('took too long')
    expect(textOf(panel(walk([step(A.id)])))).toContain('The agent wrote no answers for this one.')
  })

  test('who settled the finding of the card meanwhile, and what the person had typed', () => {
    const by = (state: ReviewWalkStep['state'], name: string | null, id: string | null = BEN) => textOf(panel(walk([step(A.id, { state, by: { id, name } }), step(B.id)])))
    expect(by('answered', 'Eddie Editor')).toContain('Eddie Editor answered this one.')
    expect(by('answered', null, null)).toContain('Somebody answered this one.')
    expect(by('answered', 'Ana Silva', ANA)).toContain('You answered this one.')
    expect(by('settled', 'Eddie Editor')).toContain('Eddie Editor settled this one.')
    expect(by('settled', 'Ana Silva', ANA)).toContain('You settled this one.')
    expect(textOf(panel(walk([step(A.id, { state: 'settled' })])))).toContain('Somebody settled this one.')
    expect(by('dropped', 'Eddie Editor')).toContain('The answer to another question settles this one too.')
    expect(textOf(panel(walk([step(A.id, { state: 'asked', by: { id: BEN, name: 'Ben' }, asked: { id: BEN, name: 'Eddie Editor', hasAnswered: false } })])))).toContain('Eddie Editor was asked about this one.')
    const html = panel(walk([step(A.id, { state: 'answered', by: { id: BEN, name: 'Ben' } })]), {}, { [A.id]: 'My words' })
    expect(textOf(html)).toContain('You wrote: My words')
    expect(html).toContain('data-walk-go-on')
  })

  test('what the last press did, with Undo where there is something to take back', () => {
    const steps = walk([step(A.id, { question: question() })])
    const line = (extra: Parameters<typeof said>[0]) => panel(steps, { said: said(extra) })
    expect(textOf(line({ undo: { suggestionId: 's', threadId: B.id }, dropped: 2 }))).toContain('Your answer waits as a suggestion. It settles 2 more. Undo')
    expect(textOf(line({ kind: 'accepted' }))).toContain('Your answer is in the text.')
    expect(line({ kind: 'accepted' })).not.toContain('data-walk-undo')
    expect(textOf(line({ kind: 'asked', name: 'Ben' }))).toContain('Ben was asked.')
    expect(textOf(line({ kind: 'refused', reason: 'specs.comments.offers.reason.changed' }))).toContain('nothing was written')
    // the place for it is there from the start, so that a screen reader says it
    expect(panel(steps)).toContain('role="status"')
  })

  test('the end: what is left, the skipped ones once more, the new ones, or nothing', () => {
    const end = (steps: ReviewWalkStep[], others = 0) => panel(walk(steps, { others }), { at: null })
    const done = end([step(A.id, { state: 'answered' }), step(B.id, { state: 'dropped' })])
    expect(textOf(done)).toContain('All 2')
    expect(textOf(done)).toContain('Every question is answered 2 questions are settled.')
    expect([done.includes('data-walk-again'), done.includes('data-walk-others')]).toEqual([false, false])
    const skipped = end([step(A.id, { state: 'skipped' }), step(B.id, { state: 'skipped' }), step(C.id, { state: 'asked', by: null, asked: { id: BEN, name: 'Ben', hasAnswered: false } })], 1)
    expect(textOf(skipped)).toContain('That was the last question for now 1 question waits for the person who was asked. You skipped 2. 1 comment is new since you began. Go through the 2 skipped ones')
    expect(skipped).not.toContain('data-walk-others')
    expect(end([step(A.id, { state: 'answered' })], 3)).toContain('data-walk-others')
  })

  test('phases: a question of mine is open for me and settled for the others', () => {
    const asked = step(A.id, { state: 'asked', by: { id: ANA, name: null }, asked: { id: BEN, name: 'Ben', hasAnswered: false } })
    const state = { walk: walk([asked]), at: A.id, hasFailed: false, isWithout: false }
    expect([phaseOf(state, asked, ANA), phaseOf(state, asked, BEN), phaseOf({ ...state, at: null }, null, ANA)]).toEqual(['done', 'card', 'end'])
  })
})

describe('the row with Start', () => {
  const row = (extra: Partial<WalkStartProps> = {}) => render(createElement(WalkStart, { left: 7, isUnderWay: false, isBusy: false, onStart: noop, ...extra }))
  test('says how many there are, or how many are left; nothing without any', () => {
    expect(textOf(row())).toBe('Go through all 7, one question at a time Start')
    expect(textOf(row({ left: 1 }))).toBe('Settle it with one question Start')
    expect(textOf(row({ left: 4, isUnderWay: true }))).toBe('4 questions are left Go on')
    expect(textOf(row({ left: 1, isUnderWay: true }))).toBe('1 question is left Go on')
    expect(row({ left: 0 })).toBe('')
    expect([isLocked(tag(row({ isBusy: true }), 'data-walk-begin')), isLocked(tag(row(), 'data-walk-begin'))]).toEqual([true, false])
    expect(textOf(row({ problem: 'specs.suggestions.errors.notApplied' }))).toContain(t('specs.suggestions.errors.notApplied'))
  })
})
