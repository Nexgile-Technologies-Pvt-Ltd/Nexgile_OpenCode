/**
 * SCP-5: the quality targets written into a document: a new section, more targets and reasons in one that is there, in
 * the three languages, and that both parsers read back what was written and the editor writes the same text again.
 */
import { describe, expect, test } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { parseRequirements } from '@nexgile/spec-model/grammar'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { SPEC_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { exampleSentence, qualityEntryNamed } from '@nexgile/spec-model/quality-entries'
import { QUALITY_CATALOGUE, QUALITY_SYSTEM_NAMES } from '@nexgile/spec-model/quality-catalogue'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import { qualitySection, qualitySectionPending, type QualityDocumentKind, type QualitySectionInput } from '../quality-section.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeBlockSuggestion } from '../suggestions.ts'

const docOf = (markdown: string, kind: QualityDocumentKind = 'requirements') => specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)

/** The document with the section's blocks inserted, as the app inserts them. */
function insert(doc: ProseMirrorNode, kind: QualityDocumentKind, input: QualitySectionInput): { doc: ProseMirrorNode; ids: string[]; requirementId: string } {
  const out = qualitySection(doc, kind, input)
  if ('pending' in out) throw new Error('pending')
  const tr = EditorState.create({ doc }).tr
  for (const place of [...out.places].reverse()) tr.insert(place.at, docOf(place.markdown, kind).content)
  return { doc: tr.doc, ids: out.criterionIds, requirementId: out.requirementId }
}

const entry = (id: string) => QUALITY_CATALOGUE.find((e) => e.id === id)!
const target = (id: string, language: SpecLanguage, measuredBy?: string) => ({ text: exampleSentence(entry(id), language)!, name: entry(id).name[language]!, ...(measuredBy ? { measuredBy } : {}) })

const CHECKOUT = `# Requirements Document: Checkout

## Introduction

People pay for what they chose.

## Requirements

### Requirement 1: Pay

**User Story:** As a buyer, I want to pay by card, so that the order is sent

#### Acceptance Criteria

1. WHEN the buyer confirms the card THEN THE shop SHALL charge the total
2. IF the card is refused THEN THE shop SHALL keep the basket

## Behaviour and rules

Prices include tax.
`

describe('a new section', () => {
  for (const language of SPEC_LANGUAGES) {
    test(`${language}: written, read back by both parsers and written again the same`, () => {
      const before = docOf('')
      const out = insert(before, 'requirements', {
        language,
        system: QUALITY_SYSTEM_NAMES.web_shop.name[language],
        targets: [target('answer-time', language, 'load_test *every* night'), target('availability', language)],
        notRelevant: [{ name: entry('languages').name[language]!, reason: 'One town, one language.' }],
      })
      const markdown = serializeSpecDoc(out.doc)
      expect(out.ids).toEqual(['1.1', '1.2'])
      const read = qualityTargetsOf(markdown)
      expect(read.targets.map((t) => [t.criterionId, t.text, t.name, t.measuredBy])).toEqual([
        ['1.1', exampleSentence(entry('answer-time'), language), entry('answer-time').name[language]!, 'load_test *every* night'],
        ['1.2', exampleSentence(entry('availability'), language), entry('availability').name[language]!, null],
      ])
      expect(read.notRelevant.map(({ name, reason }) => ({ name, reason }))).toEqual([{ name: entry('languages').name[language]!, reason: 'One town, one language.' }])
      expect(read.system).toBe(QUALITY_SYSTEM_NAMES.web_shop.name[language])
      expect(qualityEntryNamed(QUALITY_CATALOGUE, read.targets[0]!.name)?.id).toBe('answer-time')
      // the grammar reads the same criteria, the note apart from the text
      expect(parseRequirements(markdown).criteria.map((c) => [c.id, c.text, c.quality?.measuredBy ?? null])).toEqual(read.targets.map((t) => [t.criterionId, t.text, t.measuredBy]))
      expect(parseRequirementsMd(markdown).language ?? 'en').toBe(language)
      // opened and saved again without an edit, the text stays byte for byte
      expect(roundTrip(markdown, 'requirements')).toBe(markdown)
      expect(serializeSpecDoc(docOf(markdown))).toBe(markdown)
      // nothing but the gaps of the empty document around it, and the target without a proof
      const findings = runSpecChecks([{ kind: 'requirements', markdown }], { tested: [] }).findings
      expect(findings.filter((f) => f.line > 1).map((f) => [f.code, f.criterionId])).toEqual([['SPEC_QUALITY_NO_PROOF', '1.2']])
    })
  }

  test('goes after the last requirement and before the section that follows, under the next number', () => {
    const out = insert(docOf(CHECKOUT), 'requirements', { language: 'en', system: 'Web shop', targets: [target('answer-time', 'en')], notRelevant: [] })
    const markdown = serializeSpecDoc(out.doc)
    expect(out.requirementId).toBe('2')
    expect(markdown.indexOf('### Requirement 2: Quality targets')).toBeGreaterThan(markdown.indexOf('keep the basket'))
    expect(markdown.indexOf('### Requirement 2: Quality targets')).toBeLessThan(markdown.indexOf('## Behaviour and rules'))
    // what stood there is untouched
    expect(markdown.startsWith(CHECKOUT.slice(0, CHECKOUT.indexOf('## Behaviour')))).toBe(true)
    expect(markdown.endsWith(CHECKOUT.slice(CHECKOUT.indexOf('## Behaviour')))).toBe(true)
  })

  test('takes the form of the IDs the document has, the one the project chose, or that of a product document', () => {
    const input: QualitySectionInput = { language: 'en', system: null, targets: [target('answer-time', 'en')], notRelevant: [] }
    const stable = CHECKOUT.replace('Requirement 1: Pay', 'REQ-CHK-004: Pay')
    expect(insert(docOf(stable), 'requirements', input)).toMatchObject({ requirementId: 'REQ-CHK-005', ids: ['AC-CHK-005.1'] })
    expect(insert(docOf('# Requirements Document: Password reset\n'), 'requirements', { ...input, idStyle: 'stable' }).requirementId).toBe('REQ-PR-001')
    const constraints = insert(docOf('---\ninclusion: always\n---\n\n# Constraints\n\nOnly in the EU.\n', 'product'), 'product', input)
    expect(constraints).toMatchObject({ requirementId: 'REQ-QT-001', ids: ['AC-QT-001.1'] })
    const markdown = serializeSpecDoc(constraints.doc)
    expect(markdown).toContain('## REQ-QT-001: Quality targets')
    expect(markdown).not.toContain('User Story')
    expect(qualityTargetsOf(markdown).targets).toHaveLength(1)
  })
})

describe('a document that has the section', () => {
  const first: QualitySectionInput = { language: 'en', system: 'Web shop', targets: [target('answer-time', 'en', 'load test'), target('availability', 'en')], notRelevant: [{ name: 'Languages', reason: 'All read German.' }] }

  test('gets the new targets after its own, with the next free numbers, and the new reasons after its own', () => {
    const start = insert(docOf(CHECKOUT), 'requirements', first).doc
    // read again from its text, as the next person opens it
    const reopened = docOf(serializeSpecDoc(start))
    const out = insert(reopened, 'requirements', { language: 'en', system: 'API', targets: [target('erasure', 'en')], notRelevant: [{ name: 'Small screens', reason: 'Tills only.' }] })
    const markdown = serializeSpecDoc(out.doc)
    expect(out.ids).toEqual(['2.3'])
    const read = qualityTargetsOf(markdown)
    expect(read.targets.map((t) => t.criterionId)).toEqual(['2.1', '2.2', '2.3'])
    expect(read.notRelevant.map((n) => n.name)).toEqual(['Languages', 'Small screens'])
    // the kind of system it names stays
    expect(read.system).toBe('Web shop')
    expect(markdown.match(/Kind of system/g)).toHaveLength(1)
    expect(markdown.match(/Quality targets/g)).toHaveLength(1)
    expect(serializeSpecDoc(docOf(markdown))).toBe(markdown)
  })

  test('a deleted number does not come back while a higher one is written', () => {
    const start = serializeSpecDoc(insert(docOf(CHECKOUT), 'requirements', first).doc).replace(/1\. WHEN 500 people[\s\S]*?load test_\n\n2\./, '2.')
    expect(qualityTargetsOf(start).targets.map((t) => t.criterionId)).toEqual(['2.2'])
    expect(insert(docOf(start), 'requirements', { ...first, notRelevant: [] }).ids).toEqual(['2.3', '2.4'])
  })

  test('without a list of criteria or of reasons gets the part it lacks', () => {
    const none = insert(docOf(CHECKOUT), 'requirements', { language: 'en', system: null, targets: [], notRelevant: [{ name: 'Languages', reason: 'All read German.' }] })
    const markdown = serializeSpecDoc(none.doc)
    // every question answered with "not relevant" is no requirement without criteria
    expect(runSpecChecks([{ kind: 'requirements', markdown }]).findings.filter((f) => /no acceptance criteria/.test(f.message))).toEqual([])
    const out = serializeSpecDoc(insert(docOf(markdown), 'requirements', { language: 'en', system: 'API', targets: [target('erasure', 'en')], notRelevant: [] }).doc)
    expect(qualityTargetsOf(out)).toMatchObject({ system: 'API', targets: [{ criterionId: '2.1' }], notRelevant: [{ name: 'Languages' }] })
    expect(out.indexOf('#### Acceptance Criteria', out.indexOf('Quality targets'))).toBeLessThan(out.indexOf('#### Not relevant'))
  })

  test('is found in another language than the one written now', () => {
    const start = serializeSpecDoc(insert(docOf(''), 'requirements', { ...first, language: 'de', targets: [target('answer-time', 'de')] }).doc)
    expect(insert(docOf(start), 'requirements', { ...first, notRelevant: [] }).ids).toEqual(['1.2', '1.3'])
  })
})

describe('as a suggestion', () => {
  test('waits, is left out of the text, stops a second one, and becomes the section when it is accepted', () => {
    const doc = docOf(CHECKOUT)
    const input: QualitySectionInput = { language: 'en', system: 'Web shop', targets: [target('answer-time', 'en', 'load test')], notRelevant: [{ name: 'Languages', reason: 'All read German.' }] }
    const out = qualitySection(doc, 'requirements', input)
    if ('pending' in out) throw new Error('pending')
    const place = out.places[0]!
    const tr = EditorState.create({ doc }).tr
    const blocks: ProseMirrorNode[] = []
    docOf(place.markdown).forEach((node) => blocks.push(node))
    proposeBlockSuggestion(tr, { id: 's1', from: place.at, to: place.at, blocks })
    expect(serializeSpecDoc(tr.doc)).toBe(CHECKOUT)
    expect(qualitySectionPending(tr.doc)).toBe('section')
    expect(qualitySection(tr.doc, 'requirements', input)).toEqual({ pending: true })
    decideSuggestion(tr, 's1', 'accept')
    expect(qualitySectionPending(tr.doc)).toBeNull()
    expect(qualityTargetsOf(serializeSpecDoc(tr.doc))).toMatchObject({ system: 'Web shop', targets: [{ criterionId: '2.1', measuredBy: 'load test' }], notRelevant: [{ name: 'Languages', reason: 'All read German.' }] })
  })

  test('more targets for a section that is there wait too: only reasons, which have no ID, may be added meanwhile', () => {
    const { doc } = insert(docOf(CHECKOUT), 'requirements', { language: 'en', system: 'Web shop', targets: [target('answer-time', 'en')], notRelevant: [] })
    const more: QualitySectionInput = { language: 'en', system: null, targets: [target('page-load', 'en')], notRelevant: [] }
    const out = qualitySection(doc, 'requirements', more)
    if ('pending' in out) throw new Error('pending')
    expect(out.criterionIds).toEqual(['2.2'])
    const tr = EditorState.create({ doc }).tr
    const blocks: ProseMirrorNode[] = []
    docOf(out.places[0]!.markdown).forEach((node) => blocks.push(node))
    proposeBlockSuggestion(tr, { id: 's2', from: out.places[0]!.at, to: out.places[0]!.at, blocks })
    expect(qualitySectionPending(tr.doc)).toBe('targets')
    expect(qualitySection(tr.doc, 'requirements', more)).toEqual({ pending: true })
    expect(qualitySection(tr.doc, 'requirements', { ...more, targets: [], notRelevant: [{ name: 'Languages', reason: 'All read German.' }] })).toMatchObject({ criterionIds: [] })
    decideSuggestion(tr, 's2', 'accept')
    expect(qualitySectionPending(tr.doc)).toBeNull()
    expect(qualityTargetsOf(serializeSpecDoc(tr.doc)).targets.map((t) => t.criterionId)).toEqual(['2.1', '2.2'])
  })
})

describe('what somebody types', () => {
  test('stays one line of the list, whatever it holds', () => {
    const nasty = 'a\n\n## Requirement 9: mine\n\n1. b'
    const out = serializeSpecDoc(insert(docOf(CHECKOUT), 'requirements', { language: 'en', system: null, targets: [{ text: 'THE shop SHALL answer in 5 ms', name: 'Answer time', measuredBy: nasty }], notRelevant: [{ name: 'Languages', reason: nasty }] }).doc)
    expect(parseRequirementsMd(out).requirements.map((r) => r.id)).toEqual(['1', '2'])
    expect(qualityTargetsOf(out).notRelevant).toHaveLength(1)
    expect(qualityTargetsOf(out).targets[0]!.measuredBy).toBe('a ## Requirement 9: mine 1. b')
  })
})
