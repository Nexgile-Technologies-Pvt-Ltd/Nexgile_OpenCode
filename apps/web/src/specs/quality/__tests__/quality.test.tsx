/**
 * SCP-5 in the web app, without a browser: the answers of **Choose quality targets** and what is wrong with them, the
 * questions as they stand in the dialog, the blocks written into a document (at once, and as suggestions), who sees the
 * button, what the Approve dialog reads and says, the form of an organisation's own question, and the page that lists
 * them. The clicks are checked in a browser (`e2e/specs/specs-quality.e2e.ts`).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { PlatformApiError, type PlatformErrorCode, type SpecQualityEntry } from '@nexgile/platform-client'
import { parseSpecMarkdown, serializeSpecDoc, specSchema, suggestionsIn } from '@nexgile/spec-editor'
import { QUALITY_CATALOGUE, QUALITY_SYSTEMS, QUALITY_TOPICS } from '@nexgile/spec-model/quality-catalogue'
import { organisationCatalogue } from '@nexgile/spec-model/quality-entries'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { en, render, textOf } from '../../__tests__/fixtures'
import { askAboutQualityShown, QUALITY_AGENT_FLAGS } from '../ask-agent'
import { forgetQuality, organisationQuality } from '../catalogue'
import { entriesProblem } from '../entries-problem'
import { blankNames, entryOf, formOf, LANGUAGE_KEYS, PROBLEM_KEYS, problemText, type EntryForm } from '../entry-form'
import { insertQualityTargets } from '../insert'
import { SYSTEM_KEYS, TOPIC_KEYS } from '../labels'
import { answered, calledOf, change, choose, counts, inDocument, ISSUE_KEYS, startDraft, startDraftOf, topicsFor, type QualityDraft } from '../model'
import { draftOf, keepDraft, qualityTargetsVisible } from '../open-state'
import { QualityApproveView, readQualityApproval } from '../QualityApproveNotice'
import { QualityEntriesView } from '../QualityEntriesPage'
import { QualityForm } from '../QualityTargetsDialog'
import { hasQualityTarget, testedCriteria } from '../tested'

const PRODUCT = organisationCatalogue([])
const refusal = (status: number, code: PlatformErrorCode, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'no', details })
const noop = () => {}
const shop = (): QualityDraft => ({ system: 'web_shop', called: null, entries: {} })
const entryNamed = (id: string) => PRODUCT.find((e) => e.id === id)!
/** Every blank of an entry with its English example. */
const examples = (id: string) => Object.fromEntries(entryNamed(id).blanks.map((b) => [b.id, typeof b.example === 'string' ? b.example : b.example.en!]))

const DOC = `# Requirements Document

## Introduction

A shop.

### Requirement 1: Search

**User Story:** As a buyer, I want to search, so that I find things.

#### Acceptance Criteria

1. WHEN a buyer searches THEN THE shop SHALL list the products that match
`
const WITH_TARGETS = `${DOC}
### Requirement 2: Quality targets

**User Story:** As the owner of this system, I want targets with numbers, so that we can test how well it works.

**Kind of system:** Web shop

#### Acceptance Criteria

1. WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms

   _Quality target: Answer time. Measured by: nightly load test_

2. THE shop SHALL keep 2 backups

   _Quality target: Data lost after a failure_

#### Not relevant

- **Languages:** Everyone who uses it reads English.
- **Accessibility:**
`

describe('the words', () => {
  test('every topic, kind of system, language and problem has its English words', () => {
    for (const topic of QUALITY_TOPICS) expect(en(TOPIC_KEYS[topic])).not.toBe(TOPIC_KEYS[topic])
    for (const system of QUALITY_SYSTEMS) expect(en(SYSTEM_KEYS[system])).not.toBe(SYSTEM_KEYS[system])
    for (const key of [...Object.values(LANGUAGE_KEYS), ...Object.values(ISSUE_KEYS), ...Object.values(PROBLEM_KEYS)]) expect(en(key)).not.toBe(key)
  })

  test('a refused change says what to do, and whether the list is out of date', () => {
    expect(entriesProblem(refusal(409, 'stale_revision', { revision: 3 }))).toEqual({ key: 'specs.quality.entries.errors.stale', stale: true })
    expect(entriesProblem(refusal(404, 'not_found'))).toMatchObject({ stale: true })
    const full = entriesProblem(refusal(422, 'limit_reached'))
    expect(en(full.key!, full.values)).toContain('100 questions of your own')
    expect(entriesProblem(refusal(403, 'forbidden')).stale).toBeUndefined()
  })
})

describe('the answers', () => {
  test('a document that names its kind of system starts with it; another word starts with none', () => {
    expect(startDraft({ system: 'Web shop' })).toEqual(shop())
    expect(startDraft({ system: 'Webshop' }).system).toBe('web_shop')
    expect(startDraft({ system: 'Spaceship' }).system).toBeNull()
    expect(startDraft({ system: null }).system).toBeNull()
  })

  test('a document whose criteria name the system starts with that name, so later targets call it the same', () => {
    const portal = (criterion: string) =>
      `# Requirements Document: Portal\n\n## Introduction\n\nA portal.\n\n## Requirements\n\n### Requirement 1: Quality targets\n\n**User Story:** As an owner, I want numbers, so that a test shows them\n\n**Kind of system:** Data platform\n\n#### Acceptance Criteria\n\n1. ${criterion}\n\n   _Quality target: Availability_\n`
    const draft = startDraftOf(portal('THE data portal SHALL answer in 99.5 % of the minutes of each month'), 'en')
    expect(draft.system).toBe('data_platform')
    expect(calledOf(draft, 'en')).toBe('data portal')
    // German keeps the article of the name
    expect(calledOf(startDraftOf(portal('WENN eine Person eine Seite öffnet, MUSS das Datenportal den Hauptinhalt innerhalb von 800 ms anzeigen'), 'de'), 'de')).toBe('das Datenportal')
    // a placeholder is no name: the usual word of the kind
    expect(calledOf(startDraftOf(portal('WHEN <trigger> THEN THE <system> SHALL <response>'), 'en'), 'en')).toBe('platform')
    // somebody who writes another name, or none, is not overruled
    expect(calledOf({ ...draft, called: '' }, 'en')).toBe('')
  })

  test('the same button again takes the answer back; another one keeps what was typed', () => {
    let draft = choose(shop(), 'answer-time', 'target')
    draft = change(draft, 'answer-time', { answers: { people: '500' }, measuredBy: 'load test' })
    draft = choose(draft, 'answer-time', 'not_relevant')
    expect(draft.entries['answer-time']).toMatchObject({ choice: 'not_relevant', answers: { people: '500' }, measuredBy: 'load test' })
    expect(choose(draft, 'answer-time', null).entries).toEqual({})
    // a change of an entry nobody chose does nothing
    expect(change(shop(), 'answer-time', { reason: 'x' })).toEqual(shop())
  })

  test('the questions of a web shop come by topic in the order of the catalogue, hidden ones left out', () => {
    const { groups, leftOut } = topicsFor(PRODUCT, 'web_shop', 'en')
    expect(leftOut).toBe(0)
    expect(groups.map((g) => g.topic)).toEqual(QUALITY_TOPICS.filter((topic) => groups.some((g) => g.topic === topic)))
    expect(groups.flatMap((g) => g.entries)).toHaveLength(QUALITY_CATALOGUE.filter((e) => e.systems.includes('web_shop')).length)
    const hidden = organisationCatalogue([{ entryId: 'answer-time', hidden: true, entry: null }])
    expect(topicsFor(hidden, 'web_shop', 'en').groups.flatMap((g) => g.entries).some((e) => e.id === 'answer-time')).toBe(false)
  })

  test('answers become criteria in the document’s language; empty and wrong ones are named', () => {
    let draft = choose(shop(), 'answer-time', 'target')
    expect(answered(PRODUCT, draft, 'en').issues.map((i) => i.problem)).toEqual(entryNamed('answer-time').blanks.map(() => 'empty'))
    draft = change(draft, 'answer-time', { answers: examples('answer-time'), measuredBy: ' load  test ' })
    draft = change(choose(draft, 'languages', 'not_relevant'), 'languages', { reason: '  ' })
    const out = answered(PRODUCT, draft, 'en')
    expect(out.issues).toEqual([{ entry: 'languages', problem: 'no_reason' }])
    expect(out.targets[0]).toMatchObject({ entry: 'answer-time', measuredBy: 'load test' })
    expect(out.targets[0]!.text).toStartWith('WHEN ')
    expect(out.targets[0]!.text).toContain('THE shop SHALL')
    expect(answered(PRODUCT, draft, 'de').targets[0]!.text).not.toBe(out.targets[0]!.text)
    expect(counts(PRODUCT, draft, 'en')).toEqual({ targets: 1, notRelevant: 1 })
  })

  test('another kind of system keeps answers it does not ask for out, without forgetting them', () => {
    const only = QUALITY_CATALOGUE.find((e) => e.systems.includes('machine_control') && !e.systems.includes('web_shop'))!
    const draft = choose({ system: 'machine_control', called: null, entries: {} }, only.id, 'not_relevant')
    expect(counts(PRODUCT, draft, 'en')).toEqual({ targets: 0, notRelevant: 1 })
    const other = { ...draft, system: 'web_shop' as const }
    expect(counts(PRODUCT, other, 'en')).toEqual({ targets: 0, notRelevant: 0 })
    expect(answered(PRODUCT, other, 'en')).toEqual({ targets: [], notRelevant: [], issues: [] })
    expect(counts(PRODUCT, { ...other, system: 'machine_control' }, 'en').notRelevant).toBe(1)
    expect(counts(PRODUCT, { ...draft, system: null }, 'en')).toEqual({ targets: 0, notRelevant: 0 })
  })

  test('what the system is called is the usual word until somebody writes another', () => {
    expect(calledOf(shop(), 'en')).toBe('shop')
    expect(calledOf({ system: 'web_shop', called: '' }, 'en')).toBe('')
    expect(calledOf({ system: null, called: null }, 'en')).toBe('')
  })

  test('what the document says already is found by the entry’s name in any language; a target wins over “not relevant”', () => {
    const says = inDocument(PRODUCT, qualityTargetsOf(WITH_TARGETS))
    expect(says.get('answer-time')).toEqual({ kind: 'target', criterionIds: ['2.1'] })
    expect(says.get('languages')).toEqual({ kind: 'not_relevant', reason: 'Everyone who uses it reads English.' })
    expect(says.get('accessibility')).toEqual({ kind: 'not_relevant', reason: '' })
    const german = entryNamed('answer-time').name.de!
    const twice = inDocument(PRODUCT, { targets: ['7.1', '7.4'].map((criterionId) => ({ criterionId, requirementId: '7', text: '', name: german, measuredBy: null, line: 1 })), notRelevant: [{ name: german, reason: 'no', line: 9 }] })
    expect(twice.get('answer-time')).toEqual({ kind: 'target', criterionIds: ['7.1', '7.4'] })
  })

  test('a document’s answers stay for as long as the page', () => {
    keepDraft('d1', shop())
    expect(draftOf('d1')).toEqual(shop())
    expect(draftOf('d2')).toBeUndefined()
    keepDraft('d1', null)
    expect(draftOf('d1')).toBeUndefined()
  })
})

describe('the dialog', () => {
  const quality = { enabled: true, entries: PRODUCT }
  const form = (draft: QualityDraft, overrides: Partial<Parameters<typeof QualityForm>[0]> = {}) =>
    render(<QualityForm quality={quality} language="en" draft={draft} says={new Map()} issues={[]} calledMissing={false} openTopics={new Set(QUALITY_TOPICS)} onDraft={noop} onTopic={noop} {...overrides} />)

  test('nothing is asked before the kind of system is chosen', () => {
    const html = form({ system: null, called: null, entries: {} })
    expect(html).not.toContain('data-quality-entry')
    expect(html).not.toContain('data-quality-called')
    expect(textOf(html)).toContain('Kind of system')
  })

  test('each question has its usual values with a link to their source, or says that there is none', () => {
    const html = form(shop())
    const cards = [...html.matchAll(/<li[^>]*data-quality-entry="([a-z-]+)".*?(?=<li[^>]*data-quality-entry=|$)/gs)].map((m) => [m[1]!, m[0]] as const)
    expect(cards.map(([id]) => id).sort()).toEqual(QUALITY_CATALOGUE.filter((e) => e.systems.includes('web_shop')).map((e) => e.id).sort())
    for (const [id, card] of cards) {
      const usual = Number(/data-quality-usual="(\d+)"/.exec(card)![1])
      if (usual === 0) expect(textOf(card)).toContain('No usual value.')
      else expect([id, (card.match(/href="https:\/\/[^"]+" target="_blank" rel="noreferrer noopener"/g) ?? []).length]).toEqual([id, usual])
      expect(textOf(card)).toContain('Tested by: ')
    }
  })

  test('a closed topic has no fields in the page, and says how many of its questions are answered', () => {
    const html = form(choose(shop(), 'answer-time', 'target'), { openTopics: new Set() })
    expect(html).not.toContain('data-quality-entry')
    expect(textOf(html)).toMatch(/Answer time 1 of \d+ questions? answered/)
    expect(textOf(html)).toMatch(/Load \d+ questions?/)
  })

  test('the topic somebody came for is named before a kind of system is chosen, and is the first one then (DSI-7)', () => {
    const none = form({ ...shop(), system: null }, { first: 'ai_answers', openTopics: new Set(['ai_answers']) })
    expect(textOf(none)).toContain('Choose the kind of system first. The questions about “Answers of an AI” come right after it.')
    expect(textOf(form({ ...shop(), system: null }))).not.toContain('Choose the kind of system first.')
    const topics = (html: string) => [...html.matchAll(/data-quality-topic="([^"]+)"/g)].map((m) => m[1])
    const html = form(shop(), { first: 'ai_answers', openTopics: new Set(['ai_answers']) })
    expect([topics(html)[0], html.includes('data-quality-first')]).toEqual(['ai_answers', false])
    expect(topics(html).toSorted()).toEqual(topics(form(shop())).toSorted())
    expect(topics(html).slice(1)).toEqual(topics(form(shop())).filter((topic) => topic !== 'ai_answers'))
  })

  test('a target shows its fields and the sentence as it is filled in; a problem is tied to its field', () => {
    const draft = change(choose(shop(), 'answer-time', 'target'), 'answer-time', { answers: { ...examples('answer-time'), [entryNamed('answer-time').blanks[0]!.id]: 'many' } })
    const html = form(draft, { issues: answered(PRODUCT, draft, 'en').issues })
    expect(html).toContain('data-quality-problem="not_a_number"')
    // a comma is no decimal point in an English document, and the other way round: the example shows which one it is
    expect(textOf(html)).toContain('Write a number in digits, such as 99.5.')
    expect(textOf(form(draft, { language: 'de', issues: answered(PRODUCT, draft, 'de').issues }))).toContain('Write a number in digits, such as 99,5.')
    const invalid = /<input id="([^"]+)"[^>]*aria-invalid="true" aria-describedby="([^"]+)"/.exec(html)!
    expect(invalid[2]).toBe(`${invalid[1]}-problem`)
    expect(html).toContain(`id="${invalid[2]}"`)
    expect(html).toContain('data-quality-preview')
  })

  test('“Not relevant” asks why, and is not offered for what the document says already', () => {
    const html = form(choose(shop(), 'languages', 'not_relevant'), { issues: [{ entry: 'languages', problem: 'no_reason' }], says: inDocument(PRODUCT, qualityTargetsOf(WITH_TARGETS.replace(/- \*\*Languages.*\n/, ''))) })
    expect(textOf(html)).toContain('Say why, so that whoever approves this can agree or not.')
    const card = (id: string) => new RegExp(`data-quality-entry="${id}".*?data-quality-skip=""`, 's').exec(html)![0]
    expect(card('answer-time')).toContain('In this document: criterion 2.1.')
    expect(card('answer-time')).toContain('disabled=""')
    expect(card('accessibility')).toContain('without a reason')
    expect(card('page-load')).not.toContain('disabled=""')
  })

  test('questions without a sentence in the document’s language are counted, not asked', () => {
    const own = { topic: 'load', systems: ['web_shop'], name: { en: 'Baskets' }, question: 'How many baskets?', sentence: { en: 'THE {system} SHALL hold {n} baskets' }, blanks: [{ id: 'n', label: 'Baskets', kind: 'number', example: '10' }], usual: [], proof: 'A test.' } as const
    const entries = organisationCatalogue([{ entryId: 'own-1', hidden: false, entry: own as never }])
    const html = form(shop(), { quality: { enabled: true, entries }, language: 'de' })
    expect(html).toContain('data-quality-left-out="1"')
    expect(html).not.toContain('data-quality-entry="own-1"')
    expect(form(shop(), { quality: { enabled: true, entries } })).toContain('data-quality-entry="own-1"')
  })
})

describe('in the document', () => {
  const schema = specSchema('requirements')
  const stateOf = (markdown: string) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc) })
  const input = { language: 'en' as const, idStyle: 'numbered' as const, system: 'Web shop', targets: [{ name: 'Answer time', text: 'THE shop SHALL answer within 800 ms', measuredBy: 'nightly load test' }], notRelevant: [{ name: 'Languages', reason: 'All read English.' }] }

  test('a direct change writes a section the checks read back; the words are the ones the agent’s tool writes', () => {
    const state = stateOf(DOC)
    const made = insertQualityTargets(state, 'requirements', input)!
    expect(made.suggestionIds).toEqual([])
    const says = qualityTargetsOf(serializeSpecDoc(state.apply(made.tr).doc))
    expect(says).toMatchObject({ system: 'Web shop', targets: [{ criterionId: made.criterionIds[0], name: 'Answer time', measuredBy: 'nightly load test' }], notRelevant: [{ name: 'Languages', reason: 'All read English.' }] })
  })

  test('in Suggesting each block is a suggestion, and more targets wait until it is decided', () => {
    const state = stateOf(DOC)
    let n = 0
    const made = insertQualityTargets(state, 'requirements', input, () => `00000000-0000-4000-8000-00000000000${++n}`)!
    expect(made.suggestionIds).toHaveLength(1)
    const next = state.apply(made.tr)
    expect([...suggestionsIn(next.doc).keys()]).toEqual(made.suggestionIds)
    expect(insertQualityTargets(next, 'requirements', input)).toBeNull()
  })

  test('the button is there for people who may write a spec’s requirements or the constraints', () => {
    const ctx = { orgId: 'o', kind: 'requirements', mode: 'editing', editor: { isEditable: true }, allowed: ['document.edit'], shared: false } as unknown as Parameters<typeof qualityTargetsVisible>[0]
    const on = () => true
    expect(qualityTargetsVisible(ctx, on)).toBe(true)
    expect(qualityTargetsVisible({ ...ctx, mode: 'suggesting' }, on)).toBe(true)
    expect(qualityTargetsVisible({ ...ctx, kind: 'product', name: 'constraints' }, on)).toBe(true)
    for (const other of [
      { kind: 'design' },
      { kind: 'product', name: 'tech' },
      { mode: 'viewing' },
      { shared: true },
      { allowed: ['document.suggest', 'document.comment'] },
      { editor: null },
      { editor: { isEditable: false } },
    ]) expect(qualityTargetsVisible({ ...ctx, ...other } as never, on)).toBe(false)
    expect(qualityTargetsVisible(ctx, () => false)).toBe(false)
  })

  test('“Let the agent ask” needs the agent, its questions, its skills and the right to suggest', () => {
    const ctx = { orgId: 'o', allowed: ['document.suggest'], shared: false } as unknown as Parameters<typeof askAboutQualityShown>[0]
    expect(askAboutQualityShown(ctx, () => true)).toBe(true)
    for (const off of QUALITY_AGENT_FLAGS) expect(askAboutQualityShown(ctx, (_o, key) => key !== off)).toBe(false)
    expect(askAboutQualityShown({ ...ctx, allowed: ['document.read'] } as never, () => true)).toBe(false)
    expect(askAboutQualityShown({ ...ctx, shared: true } as never, () => true)).toBe(false)
  })
})

describe('the proof of a target', () => {
  const criteria = (answer: () => Promise<unknown>) => ({ call: answer }) as never
  const target = { orgId: 'o', projectId: 'p', specId: 's' }

  test('criteria with an Active test case count; no right or no Tests tab counts as none; a failure says nothing', async () => {
    expect(await testedCriteria(criteria(async () => ({ counts: [{ criterionId: '2.2', active: 1 }, { criterionId: '2.1', active: 0 }, { criterionId: '1.1', active: 3 }] })), target)).toEqual(['1.1', '2.2'])
    expect(await testedCriteria(criteria(async () => Promise.reject(refusal(403, 'feature_disabled'))), target)).toEqual([])
    expect(await testedCriteria(criteria(async () => Promise.reject(refusal(503, 'unavailable'))), target)).toBeNull()
  })

  test('test cases are read only for a document with a target', () => {
    expect(hasQualityTarget(WITH_TARGETS)).toBe(true)
    expect(hasQualityTarget(DOC)).toBe(false)
    expect(hasQualityTarget('The words Quality target: are no note.')).toBe(false)
  })
})

describe('what an approver sees', () => {
  const client = (markdown: string, tested: () => Promise<unknown> = async () => ({ counts: [] })) => {
    const asked: string[] = []
    return {
      asked,
      api: { call: async (route: string) => (asked.push(route), route === 'specs.document.get' ? { markdown, projectId: 'p', specId: 's' } : tested()) } as never,
    }
  }

  test('the number of targets, the ones without proof, and each “not relevant” with its reason', async () => {
    const value = (await readQualityApproval(client(WITH_TARGETS).api, 'o', 'd'))!
    expect(value).toEqual({
      targets: 2,
      unproven: [{ criterionId: '2.2', name: 'Data lost after a failure' }],
      notRelevant: [{ name: 'Languages', reason: 'Everyone who uses it reads English.' }, { name: 'Accessibility', reason: '' }],
    })
    const html = render(<QualityApproveView value={value} />)
    const text = textOf(html)
    expect(text).toContain('These requirements have 2 quality targets.')
    expect(text).toContain('1 has no proof yet, neither a test case nor a named measurement:')
    expect(text).toContain('2.2 Data lost after a failure')
    expect(text).toContain('Languages: Everyone who uses it reads English.')
    expect(text).toContain('Accessibility: no reason given')
  })

  test('a test case is a proof; when that cannot be read the notice does not guess', async () => {
    expect((await readQualityApproval(client(WITH_TARGETS, async () => ({ counts: [{ criterionId: '2.2', active: 1 }] })).api, 'o', 'd'))!.unproven).toEqual([])
    const unknown = (await readQualityApproval(client(WITH_TARGETS, async () => Promise.reject(refusal(503, 'unavailable'))).api, 'o', 'd'))!
    expect(unknown.unproven).toBeNull()
    expect(render(<QualityApproveView value={unknown} />)).not.toContain('data-approve-unproven')
  })

  test('requirements without quality targets have no notice, and their test cases are not read', async () => {
    const plain = client(DOC)
    expect(await readQualityApproval(plain.api, 'o', 'd')).toBeNull()
    expect(plain.asked).toEqual(['specs.document.get'])
  })
})

describe('an organisation’s own question', () => {
  const filled = (): EntryForm => ({
    ...formOf(null),
    systems: ['web_shop'],
    question: 'How many baskets does the shop hold?',
    name: { en: 'Baskets', de: '', fr: '' },
    sentence: { en: 'WHEN {n} people have a basket THEN THE {system} SHALL answer within {ms} ms', de: '', fr: '' },
    blanks: { n: { label: 'People', kind: 'number', min: '1', max: '', example: { en: '200', de: '', fr: '' } }, ms: { label: 'Milliseconds', kind: 'number', min: '', max: '', example: { en: '800', de: '', fr: '' } } },
    proof: 'A load test.',
  })
  const codes = (form: EntryForm) => entryOf(form).problems.map((p) => p.code)

  test('the blanks are the names in braces, once each, and {system} is not one', () => {
    expect(blankNames(filled().sentence)).toEqual(['n', 'ms'])
    expect(blankNames({ en: '{a} {a} {system} {B} {}', de: '{c}', fr: '' })).toEqual(['a', 'c'])
  })

  test('a complete form makes the entry the server takes', () => {
    const { entry, problems } = entryOf(filled())
    expect(problems).toEqual([])
    expect(entry).toEqual({
      topic: 'answer_time',
      systems: ['web_shop'],
      name: { en: 'Baskets' },
      question: 'How many baskets does the shop hold?',
      sentence: { en: 'WHEN {n} people have a basket THEN THE {system} SHALL answer within {ms} ms' },
      blanks: [
        { id: 'n', label: 'People', kind: 'number', min: 1, example: '200' },
        { id: 'ms', label: 'Milliseconds', kind: 'number', example: '800' },
      ],
      usual: [],
      proof: 'A load test.',
    } as never)
  })

  test('every product question goes through the form unchanged, its text blanks and usual values with it', () => {
    for (const entry of QUALITY_CATALOGUE) {
      const { id: _id, ...content } = entry
      const back = entryOf(formOf(entry))
      expect([entry.id, back.problems]).toEqual([entry.id, []])
      expect(back.entry).toMatchObject({ topic: content.topic, question: content.question, sentence: content.sentence, name: content.name, usual: content.usual, proof: content.proof } as never)
      expect(back.entry.blanks.map((b) => [b.id, b.kind, b.min, b.max])).toEqual(content.blanks.map((b) => [b.id, b.kind, b.min, b.max]))
    }
  })

  test('an empty form, a vague word, a sentence that is no requirement, a range that is none and a source without an address are named', () => {
    expect(codes(formOf(null))).toEqual(expect.arrayContaining(['missing', 'no_sentence', 'no_systems']))
    expect(codes({ ...filled(), sentence: { en: 'WHEN {n} people have a basket THEN THE {system} SHALL answer quickly within {ms} ms', de: '', fr: '' } })).toContain('vague')
    expect(codes({ ...filled(), sentence: { en: '{n} people and {ms}', de: '', fr: '' } })).toContain('not_ears')
    const range = filled()
    expect(codes({ ...range, blanks: { ...range.blanks, n: { ...range.blanks.n!, min: '9', max: '3' } } })).toContain('blank_range')
    expect(codes({ ...range, blanks: { ...range.blanks, n: { ...range.blanks.n!, min: 'a few' } } })).toContain('blank_range')
    for (const min of ['1,500', '1e', '5-', '-1']) expect([min, codes({ ...range, blanks: { ...range.blanks, n: { ...range.blanks.n!, min } } })]).toEqual([min, ['blank_range']])
    expect(entryOf({ ...range, blanks: { ...range.blanks, n: { ...range.blanks.n!, min: '2,5', max: ' 1 000 ' } } })).toMatchObject({ problems: [], entry: { blanks: [{ min: 2.5, max: 1000 }, {}] } })
    expect(codes({ ...range, blanks: { ...range.blanks, n: { ...range.blanks.n!, label: ' ' } } })).toContain('blank_label')
    const usual = { key: 'a', text: '800 ms', title: 'Our contract', url: 'http://intranet.test/x', read: '2026-12-22' }
    expect(codes({ ...filled(), usual: [usual] })).toEqual(['source_not_https'])
    expect(codes({ ...filled(), usual: [{ ...usual, title: '' }] })).toContain('usual_without_source')
    expect(codes({ ...filled(), usual: [{ ...usual, url: 'https://intranet.test/x', read: '' }] })).toEqual(['missing'])
    expect(codes({ ...filled(), usual: [{ ...usual, url: 'https://intranet.test/x' }] })).toEqual([])
    const said = entryOf({ ...filled(), name: { en: '', de: '', fr: '' } }).problems.map((p) => problemText(p, en))
    expect(said).toEqual(['English: the name is missing.'])
  })

  test('a blank whose name left the sentence is not sent, and its words come back with the name', () => {
    const form = filled()
    const without = { ...form, sentence: { ...form.sentence, en: 'WHEN {n} people have a basket THEN THE {system} SHALL answer within 800 ms' } }
    expect(entryOf(without).entry.blanks.map((b) => b.id)).toEqual(['n'])
    expect(entryOf({ ...without, sentence: form.sentence }).entry.blanks[1]).toMatchObject({ id: 'ms', label: 'Milliseconds' })
  })
})

describe('the organisation’s page', () => {
  const change1: SpecQualityEntry = { entryId: 'answer-time', hidden: true, entry: null, revision: 2, updatedBy: 'u', updatedByName: 'Adam Admin', updatedAt: '2026-12-22T10:00:00.000Z' }
  const view = (overrides: Partial<Parameters<typeof QualityEntriesView>[0]> = {}) =>
    render(<QualityEntriesView value={{ enabled: true, items: [change1] }} system="" words="" mayManage busy={null} onSystem={noop} onWords={noop} onAdd={noop} onChange={noop} onHide={noop} onReset={noop} {...overrides} />)

  test('every question with its sentence and sources; a hidden one says so, and who changed it', () => {
    const html = view()
    expect((html.match(/data-entry-id=/g) ?? []).length).toBe(QUALITY_CATALOGUE.length)
    const row = /data-entry-id="answer-time".*?<\/li><li|data-entry-id="answer-time".*/s.exec(html)![0]
    expect(row).toContain('data-entry-hidden="true"')
    expect(textOf(html)).toContain('Last changed by Adam Admin on')
    expect(html).toContain('aria-label="Show again: Answer time"')
    expect(html).toContain('data-entries-add')
  })

  test('a kind of system leaves the others out', () => {
    const html = view({ system: 'machine_control' })
    expect((html.match(/data-entry-id=/g) ?? []).length).toBe(QUALITY_CATALOGUE.filter((e) => e.systems.includes('machine_control')).length)
  })

  test('words find a question by its name, by its topic and by what it asks; words that nothing has say so', () => {
    expect(view()).toContain('data-entries-words')
    expect(textOf(view({ words: 'ANSWER time' }))).toContain('Answer time')
    const count = (words: string) => (view({ words }).match(/data-entry-id=/g) ?? []).length
    expect(count('answer time')).toBeGreaterThan(0)
    expect(count('answer time')).toBeLessThan(QUALITY_CATALOGUE.length)
    expect(count('quokka')).toBe(0)
    expect(textOf(view({ words: 'quokka' }))).toContain('Nothing here has these words.')
  })

  test('someone who may not change them, and everyone while the switch is off, reads only', () => {
    for (const html of [view({ mayManage: false }), view({ value: { enabled: false, items: [change1] } })]) {
      expect(html).toContain('data-entry-id="answer-time"')
      for (const part of ['data-entries-add', 'data-entry-change', 'data-entry-hide', 'data-entry-reset']) expect(html).not.toContain(`${part}=""`)
    }
    expect(textOf(view({ value: { enabled: false, items: [] } }))).toContain('Quality targets are turned off right now.')
  })
})

describe('the questions of an organisation', () => {
  afterEach(() => forgetQuality())

  test('are read once for a while, and again after a change', async () => {
    let reads = 0
    const client = { call: async () => (reads += 1, { enabled: true, items: [{ entryId: 'answer-time', hidden: true, entry: null, revision: 1, updatedBy: null, updatedByName: null, updatedAt: '' }] }) } as never
    const first = await organisationQuality(client, 'o')
    expect(first.entries.find((e) => e.id === 'answer-time')!.hidden).toBe(true)
    await organisationQuality(client, 'o')
    expect(reads).toBe(1)
    forgetQuality()
    await organisationQuality(client, 'o')
    expect(reads).toBe(2)
  })
})
