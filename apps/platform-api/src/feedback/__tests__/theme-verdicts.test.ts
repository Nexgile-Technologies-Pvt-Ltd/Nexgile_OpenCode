/** FDB-1 without a database: which requirements a prompt holds, since when something is live, and when a verdict says something new. */
import { describe, expect, test } from 'bun:test'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { DecidedVerdict } from '@nexgile/spec-model/feedback-verdict'
import { placeLabel, rankPlaces, wordsAt, wordStems, type RequirementDocument } from '../verdict-candidates.ts'
import { releaseLiveAt } from '../verdict-facts.ts'
import { problemOf, saysTheSame } from '../verdicts.ts'
import { subjectOf, VERDICT_VERBS } from '../verdict-work.ts'

const requirements = (...parts: Array<[title: string, story: string, criteria: string[]]>) =>
  ['# Requirements', '', '## Requirements', '', ...parts.flatMap(([title, story, criteria], i) => [`### Requirement ${i + 1}: ${title}`, '', story, '', '#### Acceptance Criteria', '', ...criteria.map((c, n) => `${n + 1}. ${c}`), ''])].join('\n')
const doc = (id: string, title: string, markdown: string, over: Partial<RequirementDocument> = {}): RequirementDocument => ({ id, kind: 'requirements', title, markdown, approved: true, ...over })

describe('the words two texts share', () => {
  test('singular and plural are one word, short words count for nothing, letters of every language are letters', () => {
    expect([...wordStems('Baskets and the basket')]).toEqual(['baske', 'and', 'the'])
    expect(wordStems('Il est à la caisse').has('caiss')).toBe(true)
    expect(wordStems('Größe').size).toBe(1)
    expect(wordStems('购物车').size).toBeGreaterThan(0)
    expect(wordStems('')).toEqual(new Set())
    expect(wordStems('🌙 — !?')).toEqual(new Set())
  })
})

describe('the places of the requirements that may be about a theme', () => {
  const basket = doc('basket', 'Saved basket', requirements(['A basket stays', 'As a customer, I want my basket on every device.', ['WHEN a customer signs in on another device, THE SHOP SHALL show the basket they filled.', 'THE SHOP SHALL keep a basket for 30 days.']]))
  const export_ = doc('export', 'Export', requirements(['A file of the orders', 'As an owner, I want my orders as a file.', ['THE FILE SHALL hold every order of the month.']]), { approved: false })

  test('the best one first, with its document, its number and whether it was agreed', () => {
    const found = rankPlaces('I filled my basket, and signs of it are gone when I sign in on another device', [export_, basket], 10)
    expect(found[0]).toEqual({ documentId: 'basket', anchor: '1.1', label: 'Saved basket 1.1', text: expect.stringContaining('show the basket they filled'), approved: true })
    expect(found.map((f) => f.documentId)).not.toContain('export')
    expect(rankPlaces('The file of my orders is not whole', [export_, basket], 10)[0]).toMatchObject({ documentId: 'export', approved: false })
  })

  test('nothing in common gives nothing; so does a theme without words, and a project without documents', () => {
    expect(rankPlaces('Zebra quux', [basket, export_], 10)).toEqual([])
    expect(rankPlaces('', [basket], 10)).toEqual([])
    expect(rankPlaces('basket', [], 10)).toEqual([])
    expect(rankPlaces('basket', [doc('empty', 'Nothing', '')], 10)).toEqual([])
  })

  test('one long document leaves room for others, and there are never more than asked for', () => {
    const long = doc('long', 'Basket rules', requirements(['Rules', 'All of them.', Array.from({ length: 40 }, (_, i) => `THE SHOP SHALL follow basket rule ${i}.`)]))
    const found = rankPlaces('basket', [long, basket], 50)
    expect(found.filter((f) => f.documentId === 'long')).toHaveLength(5)
    expect(found.some((f) => f.documentId === 'basket')).toBe(true)
    expect(rankPlaces('basket', [long, basket], 3)).toHaveLength(3)
  })

  test('a document whose requirements have no numbers stands as a whole, by its title', () => {
    expect(rankPlaces('dark colours', [doc('look', 'Colours', '# Colours\n\nThe pages have dark colours at night.')], 5)).toEqual([{ documentId: 'look', anchor: null, label: 'Colours', text: 'The pages have dark colours at night.', approved: true }])
    expect([placeLabel('Colours', null), placeLabel('Colours', '#night'), placeLabel('Colours', 'REQ-1')]).toEqual(['Colours', 'Colours', 'Colours REQ-1'])
  })

  test("a requirement is said with its story, up to its first criterion; a text whose list nobody reads as criteria is said whole", () => {
    const of = (markdown: string, id: string, kind = 'requirements') => {
      const anchors = sourceAnchorsOf(markdown, kind)
      return wordsAt(markdown.split('\n'), anchors.find((a) => a.id === id)!, anchors)
    }
    const text = of(basket.markdown, '1')
    expect(text).toContain('A basket stays')
    expect(text).toContain('I want my basket on every device.')
    expect(text).not.toContain('SHALL')
    const loose = '# Requirements\n\n## Requirements\n\n### Requirement 1: A basket stays\n\n- it is there on every device\n- it is there for 30 days\n'
    expect(of(loose, '1')).toContain('it is there for 30 days')
    // on the page of a feature too (DPH-1); a rule of one line is its sentence
    const feature = '# Basket\n\n## Requirements\n\n- REQ-BAS-002 It is kept.\n\n### REQ-BAS-001: A basket stays\n\n**User Story:** As a buyer, I want my basket on every device.\n\n#### Acceptance Criteria\n\n1. The basket SHALL stay for 30 days.\n'
    expect(of(feature, 'REQ-BAS-001', 'feature')).toBe('A basket stays\n**User Story:** As a buyer, I want my basket on every device.')
    expect([of(feature, 'AC-BAS-001.1', 'feature'), of(feature, 'REQ-BAS-002', 'feature')]).toEqual(['The basket SHALL stay for 30 days.', 'It is kept.'])
  })
})

describe('since when a release is live', () => {
  const frozenAt = new Date('2026-12-15T09:30:00Z')
  test('from the moment it was recorded, or from the end of the day it names', () => {
    expect(releaseLiveAt({ frozenAt, releaseDate: null })).toBe(frozenAt.getTime())
    expect(releaseLiveAt({ frozenAt, releaseDate: '2026-12-15' })).toBe(frozenAt.getTime())
    // recorded later than it went out, or planned for later: nobody knows the hour, so the whole day passes first
    expect(releaseLiveAt({ frozenAt, releaseDate: '2026-12-12' })).toBe(Date.parse('2026-12-12T23:59:59.999Z'))
    expect(releaseLiveAt({ frozenAt, releaseDate: '2026-12-20' })).toBe(Date.parse('2026-12-20T23:59:59.999Z'))
  })
})

describe('when a verdict says something new', () => {
  const ref = (id: string) => ({ kind: 'work_item', id }) as const
  const current = { verdict: 'known_gap', against: false, answer: 'raise', backDays: null, question: null, restsOn: [ref('a'), ref('b')] } as const
  const next = (over: Partial<DecidedVerdict> = {}): DecidedVerdict => ({ verdict: 'known_gap', against: false, sentence: 'Other words.', question: null, answer: 'raise', back: null, restsOn: [ref('b'), ref('a')], ...over })

  test('other words and another order are the same; another verdict, advice, reason or day is new', () => {
    expect(saysTheSame({ ...current, restsOn: [...current.restsOn] }, next())).toBe(true)
    for (const over of [{ verdict: 'bug' }, { against: true }, { answer: 'fix' }, { restsOn: [ref('a')] }, { back: { days: 6, version: null } }] as Array<Partial<DecidedVerdict>>) {
      expect([over, saysTheSame({ ...current, restsOn: [...current.restsOn] }, next(over))]).toEqual([over, false])
    }
  })

  test('another question is new for a theme that is not clear', () => {
    const asked = { ...current, verdict: 'not_clear', question: 'Which page?', restsOn: [] } as const
    expect(saysTheSame({ ...asked, restsOn: [] }, next({ verdict: 'not_clear', question: 'Which page?', restsOn: [] }))).toBe(true)
    expect(saysTheSame({ ...asked, restsOn: [] }, next({ verdict: 'not_clear', question: 'On which phone?', restsOn: [] }))).toBe(false)
  })
})

test('why a look ended without a verdict: nothing while it runs, was stopped or gave one', () => {
  const of = (status: string, errorCode: string | null = null) => problemOf({ status, errorCode })
  expect(['queued', 'running', 'succeeded', 'canceled'].map((s) => of(s))).toEqual([null, null, null, null])
  expect([of('failed', 'no_ai_connection'), of('failed', 'no_verdict'), of('failed', 'runner_lost'), of('failed', 'cost_limit'), of('failed')]).toEqual(['no_ai_connection', 'no_answer', 'failed', 'failed', 'failed'])
})

test('what a change is about: the item and its spec, a document and its spec, a phase, a spec, or a release', () => {
  const of = (objectType: string, specId: string | null, verb: (typeof VERDICT_VERBS)[number] = 'specs.document.changed') => subjectOf({ verb, objectType, objectId: 'x', specId } as Parameters<typeof subjectOf>[0])
  expect(of('work_item', 's')).toEqual({ workItemIds: ['x'], specId: 's' })
  expect(of('spec_document', 's')).toEqual({ specId: 's', documentId: 'x' })
  expect(of('spec_document', null)).toEqual({ specId: null, documentId: 'x' })
  expect(of('approval', 's')).toEqual({ specId: 's', documentId: null })
  expect(of('spec', null)).toEqual({ specId: 'x', documentId: null })
  expect(of('release', null)).toEqual({ releases: true })
  expect(new Set(VERDICT_VERBS).size).toBe(VERDICT_VERBS.length)
})
