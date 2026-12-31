/**
 * RVW-2: the open findings of a document in the text, in the bar and in the list: how many there are, which of its kind one is, the heaviest
 * of a line, what a filter and Hide leave, the marks of a paragraph, a table, a heading and a block of code, and what a card says to
 * whom.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { DIFFERENCE_STATES, FINDING_KINDS, PlatformApiError, type CommentPlace, type FindingKind, type SpecCommentThread } from '@nexgile/platform-client'
import { yjsAdapter } from '@nexgile/spec-editor'
import { render, textOf } from '../../__tests__/fixtures'
import { kindDecorations } from '../CommentHighlights'
import { chipLabel } from '../finding-marks'
import { ALL_FINDINGS, searchWithView, viewFor, viewOfSearch, type FindingsView } from '../findings-view'
import { CARDS_AT_FIRST, FindingCards, type FindingCardsProps } from '../FindingCards'
import { FindingChips } from '../FindingsBar'
import { allOf, countKinds, heaviestFirst, inOrder, isOpenFinding, numberKinds } from '../kinds'
import { DIFFERENCE_STATE_WORDS, differenceHref, DifferenceLink } from '../OpenDifference'
import { existingThreadOf, commentErrorKey } from '../model'
import { anchorWords, otherHref } from '../other-place'
import { ANA, BEN, comment, t, thread } from './fixtures'

const finding = (kind: FindingKind, extra: Partial<SpecCommentThread> = {}) => thread({ kind, ...extra })
const starts = (...threads: SpecCommentThread[]) => new Map(threads.map((one, i) => [one.id, 10 * (i + 1)]))

describe('the numbers', () => {
  const [missing, clash, unclear, clash2] = [finding('missing'), finding('contradicts'), finding('unclear'), finding('contradicts')]
  const all = [missing, clash, thread(), unclear, finding('missing', { status: 'resolved' }), clash2]

  test('open threads with a kind are counted, resolved ones and normal comments are not', () => {
    expect(countKinds(all)).toEqual({ contradicts: 2, missing: 1, unclear: 1, twice: 0, differs: 0 })
    expect(allOf(countKinds(all))).toBe(4)
    expect(allOf(countKinds([]))).toBe(0)
  })

  test('each is numbered within its kind in the order of the text; one without a place comes last', () => {
    const numbers = numberKinds(all, starts(clash2, missing))
    expect(numbers.get(clash2.id)).toEqual({ n: 1, of: 2 })
    expect(numbers.get(clash.id)).toEqual({ n: 2, of: 2 })
    expect(numbers.get(missing.id)).toEqual({ n: 1, of: 1 })
    expect(numbers.size).toBe(4)
  })

  test('the heaviest kind first, each once; by weight each kind keeps the order of the text', () => {
    expect(heaviestFirst(['differs', 'unclear', 'contradicts', 'unclear', 'missing', 'twice'])).toEqual([...FINDING_KINDS])
    const found = all.filter(isOpenFinding)
    const at = starts(unclear, clash2, missing, clash)
    expect(inOrder(found, at, 'weight').map((one) => one.id)).toEqual([clash2.id, clash.id, missing.id, unclear.id])
    expect(inOrder(found, at, 'text').map((one) => one.id)).toEqual([unclear.id, clash2.id, missing.id, clash.id])
  })

  test('the words of a chip in the text', () => {
    expect(chipLabel('contradicts', 1, 2, t)).toBe('Contradicts, 1 of 2')
    expect(chipLabel('twice', 3, 3, t)).toBe('Written twice, 3 of 3')
    expect(chipLabel('differs', 1, 2, t, true)).toBe('Differs, decided, 1 of 2')
  })
})

describe('how a person looks at them', () => {
  test('the address says it and keeps its other parameters; what is usual is not written', () => {
    const view: FindingsView = { kind: 'missing', hidden: true, order: 'text', isUnfolded: true }
    expect(searchWithView('?thread=abc', view)).toBe('?thread=abc&findings=missing&marks=off&order=text&flags=open')
    expect(viewOfSearch('?thread=abc&findings=missing&marks=off&order=text&flags=open')).toEqual(view)
    expect(searchWithView('?findings=missing&marks=off&order=text&flags=open&x=1', ALL_FINDINGS)).toBe('?x=1')
    expect(searchWithView('?findings=missing', ALL_FINDINGS)).toBe('')
  })

  test('an address that somebody typed wrong shows all', () => {
    for (const search of ['', '?', '?findings=', '?findings=wrong&marks=on&order=2', '?findings=MISSING']) expect(viewOfSearch(search)).toEqual(ALL_FINDINGS)
  })

  test('a kind that nothing is left of is not looked for, and nothing is hidden without a finding', () => {
    const view: FindingsView = { kind: 'missing', hidden: true, order: 'text', isUnfolded: false }
    expect(viewFor(view, countKinds([finding('unclear')]))).toEqual({ kind: null, hidden: true, order: 'text', isUnfolded: false })
    expect(viewFor(view, countKinds([thread()]))).toEqual({ kind: null, hidden: false, order: 'text', isUnfolded: false })
    expect(viewFor(view, countKinds([finding('missing')]))).toEqual(view)
  })
})

const TEXT = `# Requirements

## Requirement 1: Merge

1. If an item is in both baskets, the numbers are added.
2. The customer sees the merged basket.

A paragraph with some words.

| Name | Price |
| --- | --- |
| Tea | 4.50 |

\`\`\`json
{
  "total": 3,
  "items": []
}
\`\`\`
`

describe('the marks in the text', () => {
  const doc = yjsAdapter.read(yjsAdapter.fromMarkdown(TEXT, 'requirements'), 'requirements')

  function rangeOf(from: string, to = from): { from: number; to: number } {
    const at = (words: string) => {
      let found = -1
      doc.descendants((node, pos) => {
        if (found < 0 && node.isText && node.text!.includes(words)) found = pos + node.text!.indexOf(words)
      })
      if (found < 0) throw new Error(`no ${words}`)
      return found
    }
    return { from: at(from), to: at(to) + to.length }
  }

  interface Drawn {
    from: number
    to: number
    spec: { key?: string }
    type: { attrs?: Record<string, string> }
  }
  function marks(placed: Array<[SpecCommentThread, { from: number; to: number }]>, view: Partial<FindingsView> = {}, active: string | null = null) {
    const threads = placed.map(([one]) => one)
    const drawn = kindDecorations(doc, new Map(placed.map(([one, range]) => [one.id, range])), new Map(threads.map((one) => [one.id, one])), { ...ALL_FINDINGS, ...view }, active, t, () => {}).find() as unknown as Drawn[]
    const text = (one: Drawn) => doc.textBetween(one.from, one.to, '\n')
    const of = (name: string) => drawn.filter((one) => one.type.attrs?.class?.split(' ').includes(name))
    return {
      blocks: of('spec-finding-block').map((one) => [text(one), one.type.attrs!['data-finding-worst']]),
      lines: of('spec-finding-lines').map((one) => [text(one), one.type.attrs!['data-finding-worst']]),
      words: of('spec-finding-words').map((one) => [text(one), one.type.attrs!.class!.replace('spec-finding-words', '').trim(), one.type.attrs!['data-comment-thread']]),
      normal: of('spec-comment-range').map(text),
      chips: drawn.filter((one) => one.spec.key?.startsWith('finding-chips:')).map((one) => ({ at: one.from, ids: one.spec.key!.slice('finding-chips:'.length).split(',').map((chip) => chip.split('/')[0]!) })),
      markers: drawn.filter((one) => one.spec.key?.startsWith('comment-marker-')).length,
    }
  }

  test('the whole criterion has the colour of the finding, its chip stands first in it, and the exact words are underlined', () => {
    const clash = finding('contradicts')
    const range = rangeOf('the numbers are added')
    const drawn = marks([[clash, range]])
    expect(drawn.blocks).toEqual([['If an item is in both baskets, the numbers are added.', 'contradicts']])
    expect(drawn.words).toEqual([['the numbers are added', 'spec-finding-part', clash.id]])
    expect(drawn.chips).toEqual([{ at: rangeOf('If an item').from, ids: [clash.id] }])
    expect([drawn.normal, drawn.markers]).toEqual([[], 0])
  })

  test('a finding on all of a paragraph is not underlined as well', () => {
    expect(marks([[finding('unclear'), rangeOf('A paragraph with some words.')]]).words.map(([, look]) => look)).toEqual([''])
  })

  test('two kinds on one line: the colour of the worse one, both chips in one place, the worse first, and passages that overlap', () => {
    const [unclear, clash] = [finding('unclear'), finding('contradicts')]
    const drawn = marks([
      [unclear, rangeOf('If an item is in both')],
      [clash, rangeOf('in both baskets')],
    ])
    expect(drawn.blocks).toEqual([['If an item is in both baskets, the numbers are added.', 'contradicts']])
    expect(drawn.chips.map((one) => one.ids)).toEqual([[clash.id, unclear.id]])
    expect(drawn.words.map(([words]) => words)).toEqual(['If an item is in both', 'in both baskets'])
    const other = marks([
      [clash, rangeOf('If an item is in both')],
      [unclear, rangeOf('in both baskets')],
    ])
    expect(other.blocks.map(([, worst]) => worst)).toEqual(['contradicts'])
  })

  test('over several blocks: each is coloured, the chip stands once, in the first', () => {
    const drawn = marks([[finding('missing'), rangeOf('the numbers are added', 'The customer sees')]])
    expect(drawn.blocks.map(([text]) => text)).toEqual(['If an item is in both baskets, the numbers are added.', 'The customer sees the merged basket.'])
    expect(drawn.chips).toHaveLength(1)
  })

  test('a heading and the text of a cell are marked like a paragraph', () => {
    const drawn = marks([
      [finding('twice'), rangeOf('Merge')],
      [finding('differs'), rangeOf('4.50')],
    ])
    expect(drawn.blocks).toEqual([
      ['Requirement 1: Merge', 'twice'],
      ['4.50', 'differs'],
    ])
  })

  test('in a block of code only the lines are marked, with the chip behind the first of them', () => {
    const one = marks([[finding('unclear'), rangeOf('"total"')]])
    expect([one.blocks, one.lines]).toEqual([[], [['  "total": 3,', 'unclear']]])
    expect(one.chips[0]!.at).toBe(rangeOf('"total": 3,').to)
    const two = marks([[finding('unclear'), rangeOf('total', 'items')]])
    expect(two.lines).toEqual([['  "total": 3,\n  "items": []', 'unclear']])
    expect(two.chips[0]!.at).toBe(rangeOf('"total": 3,').to)
    // the first and the last line, and a passage that ends with the line
    expect(marks([[finding('unclear'), rangeOf('{')]]).lines).toEqual([['{', 'unclear']])
    expect(marks([[finding('unclear'), rangeOf('}')]]).lines).toEqual([['}', 'unclear']])
    expect(marks([[finding('unclear'), rangeOf('"total": 3,\n')]]).lines).toEqual([['  "total": 3,', 'unclear']])
  })

  test('a normal comment keeps its mark; with a kind chosen only that kind is marked; hidden, nothing is; the open thread always is', () => {
    const [clash, missing, plain] = [finding('contradicts'), finding('missing'), thread()]
    const placed: Parameters<typeof marks>[0] = [
      [clash, rangeOf('both baskets')],
      [missing, rangeOf('merged basket')],
      [plain, rangeOf('some words')],
    ]
    const all = marks(placed)
    expect([all.words.length, all.normal, all.markers]).toEqual([2, ['some words'], 1])
    const some = marks(placed, { kind: 'missing' })
    expect([some.words.map(([words]) => words), some.normal]).toEqual([['merged basket'], []])
    const none = marks(placed, { hidden: true })
    expect([none.words, none.normal, none.blocks, none.chips]).toEqual([[], [], [], []])
    const open = marks(placed, { hidden: true }, clash.id)
    expect(open.words).toEqual([['both baskets', 'spec-finding-part spec-finding-active', clash.id]])
    // the kind of the address has nothing left: all are shown
    expect(marks(placed, { kind: 'twice' }).words).toHaveLength(2)
  })
})

describe('the other place', () => {
  const place = (extra: Partial<Extract<CommentPlace, { readable: true }>>): Extract<CommentPlace, { readable: true }> => ({ readable: true, type: 'document', name: 'Saved basket', document: null, anchor: null, fileId: null, code: null, quote: null, offer: null, ...extra })
  const document = { id: ANA, projectKey: 'SC', specSlug: 'saved-basket', kind: 'requirements', docName: null }

  test('leads to the page of the document or the file; lines of code have none', () => {
    const here = '/o/acme/specs/SC/s/basket-merge/requirements'
    expect(otherHref(place({ document }), here)).toBe('/o/acme/specs/SC/s/saved-basket/requirements')
    expect(otherHref(place({ document: { ...document, specSlug: null, kind: 'feature', docName: 'basket' } }), here)).toBe('/o/acme/specs/SC/features/basket')
    expect(otherHref(place({ type: 'file', fileId: ANA }), here)).toBe(`/o/acme/specs/SC/knowledge/${ANA}`)
    // with the comment that quotes it, at its words
    expect(otherHref(place({ type: 'file', fileId: ANA, quote: '14 days' }), here, BEN)).toBe(`/o/acme/specs/SC/knowledge/${ANA}?passage=${BEN}`)
    expect(otherHref(place({ type: 'file', fileId: ANA, quote: null }), here, BEN)).toBe(`/o/acme/specs/SC/knowledge/${ANA}`)
    expect(otherHref(place({ type: 'code', code: { repository: null, path: 'src/a.ts', line: 1, endLine: 2 } }), here)).toBeNull()
    expect(otherHref(place({ document }), '/somewhere')).toBeNull()
  })

  test('a criterion by its number, a heading by its words', () => {
    expect([anchorWords('1.2'), anchorWords('REQ-MRG-001~2'), anchorWords('#payment-rules'), anchorWords('#payment-rules', 'Payment rules')]).toEqual(['1.2', 'REQ-MRG-001', 'payment rules', 'Payment rules'])
  })
})

describe('the cards', () => {
  const clash = finding('contradicts', { comments: [comment({ body: 'Saved basket 1.3 keeps the **higher** number.' })], other: { readable: true, type: 'document', name: 'Saved basket', document: { id: ANA, projectKey: 'SC', specSlug: 'saved', kind: 'requirements', docName: null }, anchor: '1.3', fileId: null, code: null, quote: 'the higher number', offer: null } })
  const missing = finding('missing', { comments: [comment({ body: 'Nothing says what happens to an item that is no longer sold.' }), comment()] })
  const gone = finding('unclear', { orphanedAt: '2026-12-27T10:00:00.000Z', comments: [comment({ body: 'Fast enough can mean anything.' })] })

  function cards(threads: SpecCommentThread[], extra: Partial<FindingCardsProps> = {}): string {
    return render(
      createElement(FindingCards, {
        threads,
        counts: countKinds(threads),
        view: ALL_FINDINGS,
        positions: starts(...threads.filter((one) => !one.orphanedAt)),
        reviewedAt: null,
        active: null,
        placeAt: (position) => (position === undefined ? null : { id: `1.${position / 10}`, kind: 'criterion', text: '', line: 1, endLine: 1 }),
        mayReply: true,
        mayDecide: () => true,
        offers: null,
        hasSheet: true,
        onView: () => {},
        onOpen: () => {},
        onReply: () => {},
        onNotAProblem: async () => null,
        onAsk: () => {},
        ...extra,
      }),
    )
  }
  const order = (html: string) => [...html.matchAll(/data-finding-card-kind="(\w+)"/g)].map(([, kind]) => kind)

  test('the sentence with the number, the numbers of each kind, and the cards with what each says and where', () => {
    const html = cards([missing, gone, clash])
    expect(textOf(html)).toContain('3 things stand in the way of building this.')
    expect(textOf(html)).toContain('1 contradicts')
    expect(order(html)).toEqual(['contradicts', 'missing', 'unclear'])
    expect(textOf(html)).toMatch(/1\.2 and Saved basket Saved basket 1\.3 keeps the higher number\./)
    expect(html).toContain('data-sheet-link="passage:')
    expect(html).toContain('aria-label="Reply: Contradicts, 1 of 1"')
    expect(html).toContain('aria-label="Not a problem: Missing, 1 of 1"')
    expect(textOf(html)).toContain('1 reply')
    expect(textOf(cards([clash]))).toContain('1 thing stands in the way of building this.')
  })

  test('one whose text was deleted stands at the end under "The text is gone", also when it is heavier', () => {
    const heavy = finding('contradicts', { orphanedAt: '2026-12-27T10:00:00.000Z' })
    const html = cards([heavy, missing])
    expect(order(html)).toEqual(['missing', 'contradicts'])
    expect(html.match(/data-findings-gone/g)).toHaveLength(1)
    expect(html.indexOf('data-findings-gone')).toBeGreaterThan(html.indexOf('data-finding-card-kind="missing"'))
  })

  test('with a kind chosen only its cards are there and its number is pressed; the sentence still counts all', () => {
    const html = cards([missing, clash], { view: { ...ALL_FINDINGS, kind: 'missing' } })
    expect(order(html)).toEqual(['missing'])
    expect(html).toMatch(/aria-pressed="true"[^>]*data-findings-kind="missing"/)
    expect(html).toMatch(/aria-pressed="false"[^>]*data-findings-kind="contradicts"/)
    expect(textOf(html)).toContain('2 things stand in the way')
  })

  test('who may not comment sees kinds, numbers and places, and no button that changes something', () => {
    const html = cards([missing, clash], { mayReply: false, mayDecide: () => false })
    expect(order(html)).toEqual(['contradicts', 'missing'])
    expect(html).not.toMatch(/data-finding-(reply|dismiss|actions)/)
    expect(html).toContain('data-finding-open')
  })

  test('the card of the open thread has no buttons of its own, a place that the person may not open has no name', () => {
    expect(cards([missing], { active: missing.id })).not.toContain('data-finding-actions')
    expect(cards([missing], { active: missing.id })).toContain('aria-current="true"')
    const html = cards([finding('contradicts', { other: { readable: false, type: 'document' } })])
    expect(textOf(html)).toContain('and a place that you may not open')
    expect(html).not.toContain('data-sheet-link')
  })

  test('QAL-2: a difference that somebody decided is not in the way any more; its card says what is still to come', () => {
    const differs = (number: number, state: 'open' | 'asked' | 'text_wrong') => finding('differs', { id: `d-${number}`, difference: { projectKey: 'SC', number, state } })
    const said = (...threads: SpecCommentThread[]) => textOf(cards(threads))
    const both = said(differs(1, 'text_wrong'), differs(2, 'open'), differs(3, 'asked'))
    expect(both).toContain('2 things stand in the way of building this.')
    expect(both).toContain('1 is decided, and the change is still to come.')
    expect(both).toContain('Difference 1 is decided: the documents have to change.')
    expect(both).not.toContain('Difference 2')
    const all = said(differs(1, 'text_wrong'), differs(4, 'text_wrong'))
    expect(all).toContain('Nothing that stands in the way of building.')
    expect(all).toContain('2 are decided, and the changes are still to come.')
    expect(all).not.toContain('stand in the way of building this')
    expect(said(differs(2, 'open'))).not.toContain('decided')
  })

  test('one that marks a difference has no "Not a problem": that is decided on the page of the difference', () => {
    const mark = finding('differs', { difference: { projectKey: 'SC', number: 12, state: 'open' } })
    const html = cards([mark, missing])
    expect(html.match(/data-finding-dismiss/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Reply: Differs, 1 of 1"')
    expect(html).not.toContain('aria-label="Not a problem: Differs, 1 of 1"')
    // whoever may only read still gets to it
    expect(cards([mark], { mayReply: false, mayDecide: () => false })).toContain('data-finding-actions')
  })

  test('without a page of a project around it the other place is a link to its page', () => {
    expect(cards([clash], { hasSheet: false })).not.toContain('data-sheet-link')
  })

  test('of many the first ten, and how many more there are', () => {
    const many = Array.from({ length: 23 }, () => finding('unclear'))
    const html = cards(many)
    expect(order(html)).toHaveLength(CARDS_AT_FIRST)
    expect(textOf(html)).toContain('13 more')
  })

  test('nothing is open: after a review it says so with the day, without one there is nothing', () => {
    const resolved = finding('missing', { status: 'resolved' })
    expect(textOf(cards([resolved], { reviewedAt: '2026-12-27T10:00:00.000Z' }))).toMatch(/Nothing that stands in the way of building\. Reviewed on .*2026/)
    expect(cards([resolved])).toBe('')
  })
})

describe('the difference of a mark', () => {
  const difference = { projectKey: 'SC', number: 12, state: 'open' as const }

  test('its address is in the organisation of the page, also when the document of another project is shown', () => {
    expect(differenceHref(difference, '/o/acme/specs/OTHER/s/basket/requirements')).toBe('/o/acme/specs/SC/differences/12')
    expect(differenceHref(difference, '/o/acme%20dev/specs/SC')).toBe('/o/acme%20dev/specs/SC/differences/12')
    expect(differenceHref(difference, '/shared/abc')).toBeNull()
  })

  test('the link says what it opens, and of which comment', () => {
    const html = render(createElement(DifferenceLink, { href: '/o/acme/specs/SC/differences/12', difference, name: 'Differs, 1 of 2' }))
    expect(textOf(html)).toBe('Open the difference')
    expect(html).toContain('href="/o/acme/specs/SC/differences/12"')
    expect(html).toContain('aria-label="Open the difference: Differs, 1 of 2"')
  })

  test('every state has words of its own, which name its number', () => {
    const words = DIFFERENCE_STATES.map((state) => t(DIFFERENCE_STATE_WORDS[state], { number: 12 }))
    expect(new Set(words).size).toBe(DIFFERENCE_STATES.length)
    for (const said of words) expect(said).toStartWith('Difference 12')
  })
})

test('the bar has a button for each kind that there is, with the number in words', () => {
  const html = render(createElement(FindingChips, { counts: countKinds([finding('missing'), finding('missing'), finding('twice')]), kind: 'twice', onKind: () => {} }))
  expect([...html.matchAll(/data-findings-kind="(\w+)"/g)].map(([, kind]) => kind)).toEqual(['missing', 'twice'])
  expect(textOf(html)).toBe('2 missing 1 written twice')
  expect(html).toContain('role="group" aria-label="Findings by kind"')
})

test('a comment that an open one says already names that one', () => {
  const error = new PlatformApiError({ status: 409, code: 'conflict' as never, message: 'x', details: { reason: 'finding_exists', threadId: ANA } })
  expect([existingThreadOf(error), commentErrorKey(error)]).toEqual([ANA, 'specs.comments.errors.findingExists'])
  expect(existingThreadOf(new PlatformApiError({ status: 409, code: 'conflict' as never, message: 'x' }))).toBeNull()
})
