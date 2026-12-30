/**
 * SOU-2: a difference that an agent raised with the page: when it stands in a row under its line and when only as a chip, the answers with one
 * press, "Both are right, because …", the words that ask somebody, and what the page shows after a press, also when somebody else was faster.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { DecidedFlag, SpecCommentThread, ThreadFlag } from '@nexgile/platform-client'
import { yjsAdapter } from '@nexgile/spec-editor'
import { render, textOf } from '../../__tests__/fixtures'
import { kindDecorations } from '../CommentHighlights'
import { FlagDecision, FlagWords } from '../FlagDecision'
import { answersOf, askWords, countFlags, FLAG_ROWS_MOST, hasRows, isFlagged, keepsAt, type Flagged } from '../flags'
import { ALL_FINDINGS, type FindingsView } from '../findings-view'
import { createOfferDesk } from '../offers'
import { createCommentStore } from '../store'
import type { Offers } from '../useOffers'
import { ANA, BEN, comment, DOCUMENT, ORG, t, thread } from './fixtures'

const MADE_AT = '2026-12-30T10:00:00.000Z'
const other = '01a2273d-97a2-7000-9e62-0000000000f1'
const flagOf = (extra: Partial<ThreadFlag> = {}): ThreadFlag => ({
  says: 'The handbook allows it "until shipped" (page 11).',
  wrote: 'What the code does today.',
  question: {
    madeAt: MADE_AT,
    text: 'Is "refused after payment" what you want?',
    answers: [
      { title: 'The code is right', pro: 'Nothing changes', con: '', side: 'here', change: 'keep', text: '' },
      { title: 'The handbook', pro: '', con: 'Work in the shop', side: 'here', change: 'replace', text: 'IF the order is shipped' },
    ],
    recommended: 1,
  },
  kept: false,
  alsoOn: [],
  ...extra,
})
const flagged = (extra: Partial<SpecCommentThread> = {}, flag: Partial<ThreadFlag> = {}) => {
  const one = thread({ kind: 'contradicts', byAgent: true, comments: [comment({ source: 'agent', body: 'Is "refused after payment" what you want?' })], flag: flagOf(flag), ...extra })
  if (!isFlagged(one)) throw new Error('not a flag')
  return one
}
const withoutKeep = (): Partial<ThreadFlag> => ({ question: { ...flagOf().question!, answers: flagOf().question!.answers.slice(1), recommended: null } })

describe('a flag', () => {
  test('is an open finding whose other place the reader may open', () => {
    expect(isFlagged(thread({ kind: 'contradicts' }))).toBe(false)
    expect(isFlagged({ ...flagged(), status: 'resolved' })).toBe(false)
    expect(countFlags([flagged(), thread(), flagged()])).toBe(2)
  })

  test('its answers are those of the walk: the one that keeps the text changes nothing', () => {
    const one = flagged()
    expect(answersOf(one).map(({ title, change, isRecommended }) => [title, change?.offer.text ?? null, isRecommended])).toEqual([['The code is right', null, false], ['The handbook', 'IF the order is shipped', true]])
    expect(keepsAt(one)).toBe(0)
    expect(keepsAt(flagged({}, withoutKeep()))).toBe(-1)
    // the sentence is another one now
    expect(answersOf(flagged({}, { question: null }))).toEqual([])
  })

  test('who is asked reads the question and its answers', () => {
    expect(askWords(flagged(), { userId: BEN, name: 'Ben' }, ' by Friday ')).toBe(`@[Ben](user:${BEN}) Is "refused after payment" what you want?\n\n- The code is right\n- The handbook\n\nby Friday`)
    expect(askWords(flagged({}, { question: null }), { userId: BEN, name: 'Ben' }, '')).toBe(`@[Ben](user:${BEN}) Is "refused after payment" what you want?`)
  })
})

const TEXT = `# Cancel an order

## Requirements

### Requirement 1: Refused

**User Story:** As a customer, I want to know it.

#### Acceptance Criteria

1. WHEN the order waits, THE SYSTEM SHALL cancel it.
2. IF the order is paid, THEN THE SYSTEM SHALL refuse.

| Case | Answer |
| --- | --- |
| Paid | Refused |
`

describe('in the text', () => {
  const doc = yjsAdapter.read(yjsAdapter.fromMarkdown(TEXT, 'requirements'), 'requirements')
  const rangeOf = (words: string) => {
    let found = -1
    doc.descendants((node, pos) => {
      if (found < 0 && node.isText && node.text!.includes(words)) found = pos + node.text!.indexOf(words)
    })
    if (found < 0) throw new Error(`no ${words}`)
    return { from: found, to: found + words.length }
  }
  function drawn(placed: Array<[SpecCommentThread, string]>, view: Partial<FindingsView> = {}, active: string | null = null) {
    const threads = new Map(placed.map(([one]) => [one.id, one]))
    const all = kindDecorations(doc, new Map(placed.map(([one, words]) => [one.id, rangeOf(words)])), threads, { ...ALL_FINDINGS, ...view }, active, t, () => {}, true).find() as unknown as { from: number; spec: { key?: string } }[]
    const of = (name: string) => all.filter((one) => one.spec.key?.startsWith(name)).map((one) => ({ at: one.from, ids: one.spec.key!.slice(name.length).replace(/^(true|false):/, '').split(',').map((x) => x.split('/')[0]!) }))
    return { rows: of('flag-rows:'), chips: of('finding-chips:') }
  }

  test('its row stands behind the line, with those of the same line in order of weight, and it needs no chip', () => {
    const [open, clash, normal] = [flagged({ kind: 'unclear' }), flagged(), thread({ kind: 'missing' })]
    const { rows, chips } = drawn([[open, 'is paid'], [clash, 'SHALL refuse'], [normal, 'order waits']])
    expect(rows.map((one) => one.ids)).toEqual([[clash.id, open.id]])
    expect(rows[0]!.at).toBeGreaterThan(rangeOf('refuse').to)
    expect(chips.map((one) => one.ids)).toEqual([[normal.id]])
  })

  test('a cell of a table has only the chip', () => {
    const one = flagged()
    expect(drawn([[one, 'Refused']])).toMatchObject({ rows: [{ ids: [one.id] }], chips: [] })
    expect(drawn([[one, 'Paid']])).toMatchObject({ rows: [], chips: [{ ids: [one.id] }] })
  })

  test('many are folded: one chip for each kind of a line, which goes on to the next; the person opens them all', () => {
    const many: Array<[SpecCommentThread, string]> = Array.from({ length: FLAG_ROWS_MOST + 1 }, (_, i) => [flagged({ kind: i % 3 === 0 ? 'missing' : 'contradicts' }), i % 2 === 0 ? 'is paid' : 'order waits'])
    expect(hasRows(FLAG_ROWS_MOST, false)).toBe(true)
    const { rows, chips } = drawn(many)
    expect(rows).toEqual([])
    expect(chips.map((one) => one.ids.length)).toEqual([2, 2])
    expect(drawn(many, { isUnfolded: true }).rows.map((one) => one.ids.length).toSorted()).toEqual([4, 5])
    // the open one shows on its chip
    const second = many.filter(([one, words]) => one.kind === 'contradicts' && words === 'is paid')[1]![0]
    expect(drawn(many, {}, second.id).chips.flatMap((one) => one.ids)).toContain(second.id)
  })

  test('hidden with all the marks, and with another kind chosen', () => {
    const one = flagged()
    expect(drawn([[one, 'is paid']], { hidden: true })).toEqual({ rows: [], chips: [] })
    expect(drawn([[one, 'is paid'], [thread({ kind: 'missing' }), 'order waits']], { kind: 'missing' }).rows).toEqual([])
  })
})

const offers = (extra: Partial<Offers> = {}): Offers => ({ userId: ANA, maySuggest: true, right: 'yes', isApproved: false, atOnce: false, isBusy: () => false, isOld: () => false, step: null, ...extra }) as unknown as Offers
const decision = (finding: Flagged, extra: Partial<Parameters<typeof FlagDecision>[0]> = {}) => render(createElement(FlagDecision, { finding, name: 'Contradicts, 1 of 1', offers: offers(), isWhole: true, ...extra }))

describe('deciding', () => {
  test('each answer is a button that says what it changes, the one that the agent would take first in look', () => {
    const html = decision(flagged())
    expect([...html.matchAll(/data-flag-answer="(\w+)"/g)].map((m) => m[1])).toEqual(['keep', 'here'])
    expect(html).toContain('aria-label="The handbook: Contradicts, 1 of 1"')
    expect(textOf(html)).toContain('“lock the account” becomes “IF the order is shipped”.')
    expect(textOf(html)).toContain('The text stays as it is')
    expect(textOf(html)).toContain('Both are right, because …')
    expect(html.match(/data-flag-recommended/g)).toHaveLength(1)
  })

  test('something missing or unclear has no two sides', () => {
    expect(textOf(decision(flagged({ kind: 'unclear' })))).toContain('It stays as it is, because …')
  })

  test('without an answer that keeps the text the reason closes it, for who may', () => {
    expect(decision(flagged({}, withoutKeep()))).not.toContain('data-flag-open="stays"')
    expect(decision(flagged({}, withoutKeep()), { onStays: async () => null })).toContain('data-flag-open="stays"')
  })

  test('a viewer reads the answers and has no button; a card says nothing of them', () => {
    const html = decision(flagged(), { offers: offers({ maySuggest: false }) })
    expect(html).not.toContain('<button')
    expect(textOf(html)).toContain('The handbook')
    expect(decision(flagged(), { offers: offers({ maySuggest: false }), isWhole: false })).toBe('')
  })

  test('without answers to choose from: the reason why the text stays, and the person to ask', () => {
    const html = decision(flagged({}, { question: null }), { onStays: async () => null, asking: { people: [], onAsk: async () => null } })
    expect(html).not.toContain('data-flag-answer=')
    expect(html).not.toContain('data-flag-old')
    expect(html).toContain('data-flag-open="stays"')
    expect(html).toContain('data-flag-open="ask"')
  })

  test('the words in the text are others now, before the server read them; an answer for the other place goes when the words there changed', () => {
    const isHere = decision(flagged(), { offers: offers({ isOld: (_, { side }) => side === 'here' }), onStays: async () => null })
    expect(isHere).toContain('data-flag-old')
    expect(isHere).not.toContain('data-flag-answer=')
    expect(isHere).toContain('data-flag-open="stays"')
    const there = { ...flagOf().question!, answers: [...flagOf().question!.answers, { title: 'Change the handbook', pro: '', con: '', side: 'there' as const, change: 'replace' as const, text: 'until paid' }] }
    const html = decision(flagged({}, { question: there }), { offers: offers({ isOld: (_, { side }) => side === 'there' }) })
    expect(html).not.toContain('data-flag-old')
    expect(html.match(/data-flag-answer="[a-z]+"/g)).toEqual(['data-flag-answer="keep"', 'data-flag-answer="here"'])
  })

  test('while its change waits there is nothing to press here', () => {
    const waits = flagged({ suggestion: { id: 's1', documentId: DOCUMENT, status: 'pending', side: 'here', authorUserId: ANA, authorName: 'Ana', canUndo: false } })
    expect(decision(waits)).toBe('')
  })

  test('the same in other places: named with their words, and chosen where they are about the same words', () => {
    const page = (n: number) => ({ threadId: `${other.slice(0, -1)}${n}`, documentId: n === 1 ? DOCUMENT : other, name: `Page ${n}`, quote: `it is paid ${n}`, projectKey: 'SC', specSlug: 'basket', kind: 'requirements', docName: null })
    const html = decision(flagged({}, { alsoOn: [1, 2, 3, 4, 5].map(page) }))
    expect(textOf(html)).toContain('Decide it the same way in 5 other places')
    const isTicked = /data-flag-also-choice=""[^>]*checked|checked=""[^>]*data-flag-also-choice/
    expect(html).not.toMatch(isTicked)
    const here = flagged().anchor
    const words = here.type === 'range' ? here.quote.exact : ''
    expect(decision(flagged({}, { alsoOn: [1, 2].map((n) => ({ ...page(n), quote: ` ${words.toUpperCase()} ` })) }))).toMatch(isTicked)
    expect(textOf(html)).toContain('This page: "it is paid 1"')
    expect(textOf(html)).toContain('Page 3: "it is paid 3"')
    expect(textOf(html)).not.toContain('Page 4')
    expect(textOf(html)).toContain('2 more')
  })

  test('what the other place says, and what was written for now', () => {
    const html = textOf(render(createElement(FlagWords, { finding: flagged() })))
    expect(html).toContain('The handbook allows it "until shipped" (page 11).')
    expect(html).toContain('Written for now: What the code does today.')
  })
})

describe('a press', () => {
  type Item = Partial<DecidedFlag>
  function world(one: SpecCommentThread, items: Item[] | Error) {
    const bodies: Record<string, unknown>[] = []
    let reads = 0
    const client = {
      call: async (route: string, input: { params: { threadId: string }; body: Record<string, unknown> }) => {
        if (route === 'specs.comments.listThreads') {
          reads++
          return new Promise(() => {})
        }
        bodies.push({ route, ...input.params, ...input.body })
        if (items instanceof Error) throw items
        return { items: items.map((item, i) => ({ threadId: i === 0 ? input.params.threadId : `${other.slice(0, -1)}${i}`, state: 'accepted', reason: null, suggestionId: null, documentId: null, ...item })) }
      },
    }
    const store = createCommentStore({ client: client as never, orgId: ORG, documentId: DOCUMENT, subscribe: (() => ({ close: () => {} })) as never })
    store.upsert(one)
    return { bodies, store, reads: () => reads, desk: createOfferDesk({ client: client as never, store, me: () => ({ id: BEN, name: 'Ben' }) }) }
  }
  const answer = (extra = {}) => ({ madeAt: MADE_AT, n: 0, isKept: true, side: 'here' as const, accept: false, also: [], ...extra })

  test('the text stays: the flag is resolved with the reason, and only what is needed is sent', async () => {
    const one = flagged()
    const { desk, store, bodies } = world(one, [{ state: 'kept' }])
    expect(await desk.decide(one, 'x', answer({ reason: 'Two kinds of order' }))).toEqual([one.id])
    expect(bodies).toEqual([{ route: 'specs.flags.decide', orgId: ORG, documentId: DOCUMENT, threadId: one.id, madeAt: MADE_AT, n: 0, accept: false, reason: 'Two kinds of order' }])
    expect(store.get(one.id)).toMatchObject({ status: 'resolved', resolvedByName: 'Ben', flag: { kept: true } })
    expect(desk.step()).toMatchObject({ kept: 1, accepted: 0, waits: 0, undo: [] })
  })

  test('a change waits, and the same was decided on other pages but one; Undo takes this one back', async () => {
    const one = flagged()
    const { desk, store, bodies } = world(one, [{ state: 'waits', suggestionId: 's9', documentId: DOCUMENT }, { state: 'waits' }, { state: 'refused', reason: 'no_such_answer' }])
    await desk.decide(one, 'x', answer({ n: 1, isKept: false, also: ['a', 'b'] }))
    expect(bodies[0]!.also).toEqual(['a', 'b'])
    expect(store.get(one.id)).toMatchObject({ status: 'open', suggestion: { id: 's9', status: 'pending' } })
    expect(desk.step()).toMatchObject({ waits: 1, elsewhere: 1, notElsewhere: 1, undo: ['s9'] })
  })

  test('pressed twice it is sent once', async () => {
    const one = flagged()
    const { desk, bodies } = world(one, [{ state: 'kept' }])
    const [first, second] = await Promise.all([desk.decide(one, 'x', answer()), desk.decide(one, 'x', answer())])
    expect([first, second]).toEqual([[one.id], []])
    expect(bodies).toHaveLength(1)
  })

  test('somebody else was faster, may not, or the line is gone: it says so, stays open, and the comments are read again', async () => {
    for (const [items, note] of [
      [[{ state: 'refused', reason: 'settled' }], 'specs.comments.offers.reason.settled'],
      [[{ state: 'refused', reason: 'may_not_accept' }], 'specs.comments.flags.reason.mayNotKeep'],
    ] as [Item[], string][]) {
      const one = flagged()
      const { desk, store, reads } = world(one, items)
      expect(await desk.decide(one, 'x', answer())).toEqual([])
      expect(desk.step()!.notes).toEqual([{ name: 'x', key: note }])
      expect([store.get(one.id)!.status, reads()]).toEqual(['open', 1])
    }
    const one = flagged()
    const { desk, store } = world(one, new TypeError('fetch failed'))
    await desk.decide(one, 'x', answer())
    expect(desk.step()!.failed).toStartWith('specs.')
    expect(store.get(one.id)!.status).toBe('open')
  })
})
