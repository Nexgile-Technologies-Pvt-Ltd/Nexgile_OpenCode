/**
 * DPH-5: an open question under its requirement: where its place is, that a change of the text leaves it alone, what each person can press, and what the
 * page does after a press, also when somebody else was faster or the server does not answer.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { SpecCommentThread, ThreadFlag } from '@nexgile/platform-client'
import { yjsAdapter } from '@nexgile/spec-editor'
import { render, textOf } from '../../__tests__/fixtures'
import { kindDecorations } from '../CommentHighlights'
import { isFlagged, isOpenQuestion, wasAsked, type Flagged } from '../flags'
import { ALL_FINDINGS, type FindingsView } from '../findings-view'
import { OpenQuestion, type OpenQuestionProps } from '../OpenQuestions'
import { createQuestionHosts } from '../question-hosts'
import { createCommentStore } from '../store'
import type { Offers } from '../useOffers'
import { ANA, BEN, comment, DOCUMENT, ORG, t, thread } from './fixtures'

const ASKED = 'What happens to a voucher when the order is given up?'
const flagOf = (extra: Partial<ThreadFlag> = {}): ThreadFlag => ({
  says: 'Handbook, meeting and code do not say.',
  wrote: '',
  question: {
    madeAt: '2026-12-30T10:00:00.000Z',
    text: ASKED,
    answers: [
      { title: 'Give it back', pro: '', con: '', side: 'here', change: 'insert', text: '\nWHEN the order is given up, the shop SHALL give the voucher back.' },
      { title: 'It is lost', pro: '', con: '', side: 'here', change: 'insert', text: '\nWHEN the order is given up, the voucher SHALL be lost.' },
    ],
    recommended: null,
  },
  kept: false,
  alsoOn: [],
  ...extra,
})
const question = (extra: Partial<SpecCommentThread> = {}, flag: Partial<ThreadFlag> = {}): Flagged => {
  const one = thread({ kind: 'missing', byAgent: true, comments: [comment({ source: 'agent', body: ASKED })], flag: flagOf(flag), ...extra })
  if (!isFlagged(one)) throw new Error('not a flag')
  return one
}

describe('an open question', () => {
  test('is something missing with answers to choose from; every other flag stays a row', () => {
    expect(isOpenQuestion(question())).toBe(true)
    expect(isOpenQuestion(question({ kind: 'contradicts' }))).toBe(false)
    // told without answers, or the sentence is another one now
    expect(isOpenQuestion(question({}, { question: null }))).toBe(false)
    expect(isOpenQuestion(question({}, { question: { ...flagOf().question!, answers: [] } }))).toBe(false)
  })

  test('somebody was asked when a comment under it names them, unless that comment was deleted', () => {
    const mention = comment({ body: `@[Ben](user:${BEN}) ${ASKED}`, mentions: [BEN] })
    expect(wasAsked(question(), BEN)).toBe(false)
    expect(wasAsked(question({ comments: [comment({ body: ASKED }), mention] }), BEN)).toBe(true)
    expect(wasAsked(question({ comments: [comment({ body: ASKED }), mention] }), ANA)).toBe(false)
    expect(wasAsked(question({ comments: [comment({ body: ASKED }), { ...mention, deletedAt: '2026-12-30T11:00:00.000Z' }] }), BEN)).toBe(false)
  })
})

const TEXT = `# Orders

## Requirements

### Requirement 1: Given up

**User Story:** As a customer, I want to give an order up.

#### Acceptance Criteria

1. WHEN the order waits, THE SYSTEM SHALL cancel it.
2. IF the order is paid, THEN THE SYSTEM SHALL refuse.

### Requirement 2: Kept

**User Story:** As a customer, I want to keep an order.

#### Acceptance Criteria

1. WHEN the order is kept, THE SYSTEM SHALL say so.

| Case | Answer |
| --- | --- |
| Paid | Refused |
`

describe('its place', () => {
  const doc = yjsAdapter.read(yjsAdapter.fromMarkdown(TEXT, 'requirements'), 'requirements')
  const rangeOf = (words: string) => {
    let found = -1
    doc.descendants((node, pos) => {
      if (found < 0 && node.isText && node.text!.includes(words)) found = pos + node.text!.indexOf(words)
    })
    if (found < 0) throw new Error(`no ${words}`)
    return { from: found, to: found + words.length }
  }
  const NOWHERE = { show: () => {}, hide: () => {} }
  type Drawn = { from: number; to: number; spec: { key?: string }; type: { attrs?: Record<string, string> } }
  function drawn(placed: Array<[SpecCommentThread, string]>, { view = {}, isDrawing = true, active = null as string | null } = {}) {
    const threads = new Map(placed.map(([one]) => [one.id, one]))
    const all = kindDecorations(doc, new Map(placed.map(([one, words]) => [one.id, rangeOf(words)])), threads, { ...ALL_FINDINGS, ...(view as Partial<FindingsView>) }, active, t, () => {}, true, isDrawing ? NOWHERE : undefined).find() as unknown as Drawn[]
    const keyed = (name: string) => all.filter((one) => one.spec.key?.startsWith(name))
    return {
      questions: keyed('open-question:').map((one) => ({ at: one.from, id: one.spec.key!.slice('open-question:'.length) })),
      rows: keyed('flag-rows:').length,
      chips: keyed('finding-chips:').length,
      marked: all.filter((one) => one.type.attrs?.['data-finding-worst']).length,
      words: all.filter((one) => one.type.attrs?.['data-comment-thread']).map((one) => one.type.attrs!.class),
    }
  }
  /** The heading or passage that begins at `at`. */
  const after = (at: number) => doc.nodeAt(at)?.textContent

  test('is under the whole requirement when it is asked on its last criterion, which is not marked for it', () => {
    const one = question()
    const { questions, rows, chips, marked, words } = drawn([[one, 'the order is paid']])
    expect(questions).toEqual([{ at: questions[0]!.at, id: one.id }])
    expect(doc.resolve(questions[0]!.at).depth).toBe(0)
    expect(after(questions[0]!.at)).toContain('Kept')
    expect({ rows, chips, marked }).toEqual({ rows: 0, chips: 0, marked: 0 })
    expect(words).toEqual(['spec-question-words'])
  })

  test('is under its line when more lines follow, and that line is marked', () => {
    const { questions, marked } = drawn([[question(), 'the order waits']])
    expect(questions[0]!.at).toBeGreaterThan(rangeOf('the order waits').to)
    expect(questions[0]!.at).toBeLessThan(rangeOf('the order is paid').from)
    expect(marked).toBe(1)
  })

  test('two on one requirement stand one below the other, each in a place of its own', () => {
    const [first, second] = [question(), question()]
    const { questions } = drawn([[first, 'the order is paid'], [second, 'the order is paid']])
    expect(questions.map((one) => one.id).toSorted()).toEqual([first.id, second.id].toSorted())
    expect(new Set(questions.map((one) => one.at)).size).toBe(1)
  })

  test('a cell of a table keeps the chip, and a page that draws no questions the row', () => {
    expect(drawn([[question(), 'Paid']])).toMatchObject({ questions: [], chips: 1 })
    expect(drawn([[question(), 'the order is paid']], { isDrawing: false })).toMatchObject({ questions: [], rows: 1 })
  })

  test('hidden with all the marks; the open one shows on its words', () => {
    expect(drawn([[question(), 'the order is paid']], { view: { hidden: true } }).questions).toEqual([])
    const one = question()
    expect(drawn([[one, 'the order is paid']], { active: one.id }).words).toEqual(['spec-question-words spec-finding-active'])
  })
})

describe('the places by their questions', () => {
  const host = () => ({}) as HTMLElement
  test('are told once after several changes', async () => {
    const hosts = createQuestionHosts()
    let told = 0
    const stop = hosts.subscribe(() => told++)
    const [a, b] = [host(), host()]
    hosts.show('a', a)
    hosts.show('b', b)
    expect(told).toBe(0)
    await Promise.resolve()
    expect(told).toBe(1)
    expect([...hosts.snapshot()]).toEqual([['a', a], ['b', b]])
    stop()
    hosts.hide('a', a)
    await Promise.resolve()
    expect(told).toBe(1)
    expect([...hosts.snapshot().keys()]).toEqual(['b'])
  })

  test('a place that was made again is not taken away with the old one', () => {
    const hosts = createQuestionHosts()
    const [old, now] = [host(), host()]
    hosts.show('a', old)
    hosts.show('a', now)
    hosts.hide('a', old)
    expect(hosts.snapshot().get('a')).toBe(now)
  })
})

const offers = (extra: Partial<Offers> = {}): Offers => ({ userId: ANA, maySuggest: true, right: 'yes', isApproved: false, atOnce: false, isBusy: () => false, isOld: () => false, shownAt: () => null, step: null, ...extra }) as unknown as Offers
const client = { call: async () => ({}) } as unknown as OpenQuestionProps['client']
const box = (finding: Flagged, extra: Partial<OpenQuestionProps> = {}) => render(createElement(OpenQuestion, { finding, ctx: { orgId: ORG, documentId: DOCUMENT, allowed: ['document.comment', 'document.suggest'], editor: null }, client, store: createCommentStore({ client, orgId: ORG, documentId: DOCUMENT }), offers: offers(), ...extra }))
const pressable = (html: string) => [...html.matchAll(/data-question-(answer|ask|more)=/g)].map((m) => m[1])
const KIM = { id: BEN, name: 'Kim Reyes' }

describe('what stands in it', () => {
  test('the question, who does not say it, its answers, and the person who might know', () => {
    const html = box(question({}, { who: KIM }))
    for (const words of ['Open question.', ASKED, 'Handbook, meeting and code do not say.', 'Give it back', 'It is lost', 'Ask Kim Reyes', 'Something else …']) expect(textOf(html)).toContain(words)
    expect(pressable(html)).toEqual(['answer', 'answer', 'ask', 'more'])
    // the box has the question as its name
    const id = /aria-labelledby="([^"]+)"/.exec(html)![1]!
    expect(html).toContain(`<p id="${id}"`)
  })

  test('nobody who might know: only the answers', () => {
    expect(pressable(box(question()))).toEqual(['answer', 'answer', 'more'])
  })

  test('the person who might know is the reader: no asking oneself', () => {
    expect(pressable(box(question({}, { who: { id: ANA, name: 'Ana' } })))).toEqual(['answer', 'answer', 'more'])
  })

  test('who may only comment asks and does not answer; a viewer reads', () => {
    const commenter = box(question({}, { who: KIM }), { offers: offers({ maySuggest: false }), ctx: { orgId: ORG, documentId: DOCUMENT, allowed: ['document.comment'], editor: null } })
    expect(pressable(commenter)).toEqual(['ask', 'more'])
    const viewer = box(question({}, { who: KIM }), { offers: offers({ maySuggest: false }), ctx: { orgId: ORG, documentId: DOCUMENT, allowed: ['document.view'], editor: null } })
    expect(pressable(viewer)).toEqual(['more'])
    expect(textOf(viewer)).toContain('Open the question')
    expect(textOf(viewer)).toContain(ASKED)
  })

  test('before it is known who is signed in nothing can be answered', () => {
    expect(pressable(box(question(), { offers: null }))).toEqual(['more'])
  })

  test('asked already: it says so and asks nobody twice, the answers stay', () => {
    const html = box(question({ comments: [comment({ body: ASKED }), comment({ body: `@[Kim Reyes](user:${BEN}) ${ASKED}`, mentions: [BEN] })] }, { who: KIM }))
    expect(pressable(html)).toEqual(['answer', 'answer', 'more'])
    expect(textOf(html)).toContain('Kim Reyes was asked.')
    expect(textOf(html)).toContain('1 reply')
  })

  test('an answer that waits as a suggestion takes the others away', () => {
    const suggestion = { id: '01a2273d-97a2-7000-9e62-0000000000e1', status: 'pending', authorUserId: ANA, authorName: 'Ana', canUndo: false } as unknown as SpecCommentThread['suggestion']
    const html = box(question({ suggestion }, { who: KIM }))
    expect(pressable(html)).toEqual(['more'])
    expect(html).toContain('data-offer-waits')
  })

  test('the text was changed since: it says so, and no old answer can be pressed', () => {
    const html = box(question(), { offers: offers({ isOld: () => true }) })
    expect(pressable(html)).toEqual(['more'])
    expect(html).toContain('data-question-old')
  })

  test('while it is taken no second press goes through, and the buttons keep the focus', () => {
    const html = box(question(), { offers: offers({ isBusy: () => true }) })
    expect(html).toContain('aria-busy="true"')
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(html).not.toContain('disabled=""')
  })

  test('words in another language say so, and nothing in them is markup', () => {
    const html = box(question({}, { says: '', question: { ...flagOf().question!, text: 'Was geschieht mit dem Gutschein, wenn die Bestellung aufgegeben wird? <b>x</b>' } }))
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain('lang="de"')
    expect(html).not.toContain('data-question-says')
  })
})
