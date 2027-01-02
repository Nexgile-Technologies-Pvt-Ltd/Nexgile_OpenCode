/**
 * The rules of a one-page summary (PGE-7) for what the tests with a database do not reach: limits, statements that stay, and which parts of
 * the page get a suggestion.
 */
import { describe, expect, test } from 'bun:test'
import { ONE_PAGE_LIMITS } from '@nexgile/platform-client'
import { SUMMARY_LIMITS, SUMMARY_PARTS, summaryMarkdown, type SummaryPart } from '@nexgile/spec-model/one-page-summary'
import { checkStatements, type GivenStatement, type KnownSources, type SummaryParts, type SummaryPlace } from '../check.ts'
import { changedParts } from '../service.ts'
import { keyOf, parseRef, refOf as refOfSource, storedOf, type ParsedRef, type SourceNow } from '../sources.ts'
import type { WrittenStatement } from '../store.ts'

const phase = (n: number, over: Partial<SourceNow> = {}): SourceNow => {
  const id = `01a2bda2-0000-7000-8000-${String(n).padStart(12, '0')}`
  return { kind: 'phase', id, mark: `mark ${n}`, title: `Phase ${n}`, label: `Phase ${n}`, path: `/o/a/specs/SHOP/items/roadmap#phase-${id}`, file: null, owner: null, changedAt: new Date(0), ...over }
}
const refOf = (s: SourceNow) => `phase:${s.id}`
const place: SummaryPlace = { place: { roots: {} as never, file: 'specs/one-page.md', publicUrl: 'https://app.example.test' }, language: 'en', current: [], stored: [] }
const known = (sources: readonly SourceNow[], now: KnownSources['now'] = new Map()): KnownSources => ({
  named: new Map(sources.map((s) => [refOf(s), { ref: parseRef(refOf(s))!, source: s }])),
  texts: new Map(sources.map((s) => [keyOf(s), s.title])),
  summaries: new Set(),
  now,
})
const [one, two] = [phase(1), phase(2)]
const check = (given: readonly GivenStatement[], to: Partial<SummaryPlace> = {}, sources = known([one, two])) => checkStatements(given, { ...place, ...to }, sources)
const says = (part: SummaryPart, text: string, ...sources: SourceNow[]): GivenStatement => ({ part, text, sources: sources.map(refOf) })
const written = (part: SummaryPart, text: string, ...sources: SourceNow[]): WrittenStatement => ({ part, text, links: sources.map((s) => ({ label: s.label, href: `https://app.example.test${s.path}` })), sources: sources.map(keyOf) })

describe('a statement', () => {
  test('of no words, or of too many characters, is said with its place', () => {
    expect(check([says('risk', 'It is late.', one), says('risk', ' - ', one), says('risk', '## …', one)]).problems).toEqual(['risk 2: has no words. Leave it out: a part without a statement says that nothing is decided yet.', 'risk 3: has no words. Leave it out: a part without a statement says that nothing is decided yet.'])
    const long = 'x'.repeat(SUMMARY_LIMITS.statementChars)
    expect(check([says('risk', long, one)]).problems).toEqual([])
    expect(check([says('risk', `${long}x`, one)]).problems).toEqual([`risk 1: has more than ${SUMMARY_LIMITS.statementChars} characters. Say one thing in one statement.`])
  })

  test('names a source twice and has one link to it', () => {
    expect(check([says('risk', 'It is late.', one, two, one)]).checked.parts.risk[0]!.sources.map((l) => l.label)).toEqual(['Phase 1', 'Phase 2'])
  })
})

describe('a reference', () => {
  const id = one.id
  test('is taken as the facts, a search or a citation names it', () => {
    const page = { kind: 'document', id } as const
    const said: Array<[string, ParsedRef]> = [
      [`doc:${id}`, page], [` [doc:${id.toUpperCase()}] `, page], [`DOC:${id}`, page], [`doc:${id}#what-it-is`, { ...page, heading: 'what-it-is' }], [`doc:${id}#what-it-is :: line 3`, { ...page, heading: 'what-it-is' }], [`doc:${id}#`, page],
      [`phase:${id}`, { kind: 'phase', id }], [`release:${id}#x`, { kind: 'release', id }], [`kb:${id}`, { kind: 'knowledge', id }],
      ['OP-1', { kind: 'point', key: 'OP-1' }], ['op-12', { kind: 'point', key: 'OP-12' }], ['THM-3', { kind: 'theme', key: 'THM-3' }], ['[SHOP-7]', { kind: 'item', key: 'SHOP-7' }], ['item:SHOP-7', { kind: 'item', key: 'SHOP-7' }],
      // a project from before #2543 can have the key OP
      ['item:OP-3', { kind: 'item', key: 'OP-3' }], ['[item:thm-3]', { kind: 'item', key: 'THM-3' }],
    ]
    expect(said.map(([ref]) => [ref, parseRef(ref)])).toEqual(said)
    for (const nothing of ['', '[]', 'the overview', 'doc:', `doc:${id.slice(1)}`, `page:${id}`, id, 'OP-0', 'OP-', 'SHOP-1.2', 'https://app.example.test/o/a', 'item:', 'item:OP-0', `item:${id}`]) expect([nothing, parseRef(nothing)]).toEqual([nothing, null])
  })

  test('that an answer gives leads to the same source again, also in a project whose key is OP', () => {
    const at = (kind: SourceNow['kind'], label = '') => parseRef(refOfSource({ kind, id, label }))
    for (const kind of ['document', 'knowledge', 'phase', 'release'] as const) expect(at(kind)).toEqual({ kind, id })
    for (const [kind, key] of [['point', 'OP-3'], ['theme', 'THM-3'], ['item', 'OP-3'], ['item', 'THM-3'], ['item', 'SHOP-3']] as const) expect(at(kind, key)).toEqual({ kind, key })
    expect(refOfSource({ kind: 'item', id, label: 'SHOP-3' })).toBe('SHOP-3')
  })
})

describe('the page', () => {
  test('rests on as many sources as are kept, and on no more', () => {
    const all = Array.from({ length: ONE_PAGE_LIMITS.sources + 1 }, (_, n) => phase(n + 1))
    const parts: SummaryPart[] = ['why_now', 'not_included', 'when', 'needs', 'decisions', 'risk']
    const over = (count: number) => {
      const given = Array.from({ length: Math.ceil(count / 5) }, (_, n) => says(parts[n % parts.length]!, `It is late, ${'abcdefghi'[n]}.`, ...all.slice(n * 5, Math.min(count, n * 5 + 5))))
      return check(given, {}, known(all))
    }
    expect(over(ONE_PAGE_LIMITS.sources)).toMatchObject({ problems: [], checked: { sources: { length: ONE_PAGE_LIMITS.sources } } })
    expect(over(ONE_PAGE_LIMITS.sources + 1).problems).toEqual([`The page rests on ${ONE_PAGE_LIMITS.sources + 1} different sources, and at most ${ONE_PAGE_LIMITS.sources} are taken. Name the ones that matter most.`])
  })
})

describe('a statement that stands there already', () => {
  const current = [written('not_included', 'Paying in instalments.', one)]
  const stored = [storedOf(one)]

  test('keeps its links and is not asked for its source again; under another heading it is another one', () => {
    const stays = check([{ part: 'not_included', text: 'Paying in instalments.', sources: [] }], { current, stored }, known([], new Map([[keyOf(one), one]])))
    expect([stays.problems, stays.checked.parts.not_included]).toEqual([[], [{ text: 'Paying in instalments.', sources: current[0]!.links }]])
    expect(check([{ part: 'included', text: 'Paying in instalments.', sources: [] }], { current, stored }).problems).toEqual(['included 1: names no source. Name the page that says it, or leave the statement out.'])
  })

  test('is compared with its source as it is now, where its link leads to the address of then', () => {
    const moved = { ...one, mark: 'another mark', path: '/o/a/specs/NEW/items/roadmap' }
    const { sources } = check([{ part: 'not_included', text: 'Paying in instalments.', sources: [] }], { current, stored }, known([], new Map([[keyOf(one), moved]]))).checked
    expect(sources).toEqual([{ ...stored[0]!, mark: 'another mark' }])
  })

  test('keeps a source that this person may not open, and none that is gone', () => {
    const after = (now: 'hidden' | 'gone') => check([{ part: 'not_included', text: 'Paying in instalments.', sources: [] }], { current, stored }, known([], new Map([[keyOf(one), now]]))).checked.sources
    expect([after('hidden'), after('gone')]).toEqual([stored, []])
  })
})

describe('the parts that get a suggestion', () => {
  const none = check([]).checked.parts
  const page = (parts: Partial<SummaryParts>) => summaryMarkdown({ title: 'A shop on one page', language: 'en', parts: { ...none, ...parts } })
  const late = { text: 'It is late.', sources: written('risk', '', one).links }

  test('are those whose words or links are other ones, and not one that a person took off the page', () => {
    const markdown = page({ risk: [late] })
    const current = SUMMARY_PARTS.map((part) => (part === 'risk' ? written(part, 'It is late.', one) : written(part, 'Not decided yet.')))
    expect(changedParts(markdown, current, { ...none, risk: [late] })).toEqual({ changed: [], gone: [] })
    expect(changedParts(markdown, current, { ...none, risk: [{ ...late, sources: written('risk', '', two).links }] }).changed).toEqual(['risk'])
    const withoutRisk = markdown.slice(0, markdown.indexOf('## Biggest risk'))
    expect(changedParts(withoutRisk, current.slice(0, -1), { ...none, risk: [late] })).toEqual({ changed: [], gone: ['risk'] })
  })
})
