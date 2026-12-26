/**
 * DSI-7 (#1103): **AI behaviour** without a browser: what the dialog says of a document, the section written into it (at once, and
 * as a suggestion), who sees the button and the agent's one, the links to the law, the finding that opens the targets, and the
 * test sets beside "Measured by". The clicks are checked in a browser (`e2e/specs/specs-ai-features.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc, specSchema, suggestionsIn } from '@nexgile/spec-editor'
import { AI_PARTS, aiBehaviorOf } from '@nexgile/spec-model/ai-behavior'
import { SPEC_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { organisationCatalogue } from '@nexgile/spec-model/quality-entries'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { i18n, render, textOf } from '../../__tests__/fixtures'
import { QualityForm } from '../../quality/QualityTargetsDialog'
import { AiBehaviorView } from '../AiBehaviorDialog'
import { askAboutAiShown } from '../ask-agent'
import { insertAiBehavior, isAiBehaviorWaiting } from '../insert'
import { LEGAL_KEYS, LEGAL_TOPICS } from '../legal-topics'
import { aiBehaviorState } from '../model'
import { aiBehaviorVisible } from '../open-state'

const noop = () => undefined
const ID = '00000000-0000-4000-8000-000000000001'
const DOC = `# Requirements Document: Support assistant

## Introduction

Answers questions about orders.

## AI behaviour

- **Task:** Answers questions about orders.
- **A person takes over:** <When, who that is, how soon, and what they see of what was said before.>

## Requirements

### Requirement 1: Answers

#### Acceptance Criteria

1. WHEN a customer asks about an order THEN THE assistant SHALL give the right answer in at least 95 of 100 cases of a test with at least 100 cases

   _Quality target: Right answers. Measured by: test set customer questions_

2. WHEN a customer asks about an order THEN THE assistant SHALL limit dangerous answers to at most 0 of 100 cases

   _Quality target: Dangerous answers. Measured by: test set Refunds_

3. WHEN a customer asks for a person THEN THE assistant SHALL hand over at least 10 of 100 cases

   _Quality target: Handed over to a person_
`
const WITHOUT = DOC.replace(/## AI behaviour[\s\S]*?(?=## Requirements)/, '')

describe('what the document says', () => {
  test('each part, the targets, and whether the project has their test sets', () => {
    const state = aiBehaviorState(DOC, 'en', [{ id: ID, name: 'Customer questions' }])
    expect([state.hasSection, state.open, state.parts.filter((p) => p.text).map((p) => p.part)]).toEqual([true, AI_PARTS.length - 1, ['task']])
    expect(state.targets.map((t) => [t.criterionId, t.kind, t.set])).toEqual([
      ['1.1', 'right', { name: 'Customer questions', is: 'there', id: ID }],
      ['1.2', 'dangerous', { name: 'Refunds', is: 'missing' }],
      ['1.3', 'handed_over', null],
    ])
    // the name of a set is enough, without "test set" before it
    expect(aiBehaviorState(DOC.replace('test set customer', 'customer'), 'en', [{ id: ID, name: 'Customer questions' }]).targets[0]!.set).toEqual({ name: 'Customer questions', is: 'there', id: ID })
    // while the test sets are not known, nothing is called missing
    expect(aiBehaviorState(DOC, 'en', null).targets.map((t) => t.set?.is)).toEqual(['unknown', 'unknown', undefined])
    expect(aiBehaviorState('', 'de', null)).toMatchObject({ hasSection: false, open: AI_PARTS.length, targets: [] })
  })
  test('stands in the dialog, with a way to each test set', () => {
    const state = aiBehaviorState(DOC, 'en', [{ id: ID, name: 'Customer questions' }])
    const html = render(<AiBehaviorView state={state} language="en" at={{ orgSlug: 'acme-dev', projectKey: 'SHOP' }} onSetTargets={noop} />)
    const said = textOf(html)
    for (const part of ['11 things are still open.', '✓ Task Answers questions about orders.', '○ A person takes over (open)', 'Test set: Customer questions.', 'The project has no test set Refunds.', 'No test set: write which one it is measured by.']) expect(said).toContain(part)
    expect(html).toContain(`href="/o/acme-dev/specs/SHOP/tests/ai/${ID}"`)
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/tests/ai?new=Refunds"')
    // somebody with a part of the project has no page of the test sets
    const part = render(<AiBehaviorView state={state} language="en" at={null} />)
    expect(part).not.toMatch(/tests\/ai|data-ai-set-targets/)
  })
  test('a document that says nothing yet names what is asked for', () => {
    const said = textOf(render(<AiBehaviorView state={aiBehaviorState('# Requirements', 'de', [])} language="de" at={null} />))
    expect(said).toContain('The document does not have the section yet.')
    expect(said).toContain('Ein Mensch übernimmt')
    expect(said).toContain('No target yet.')
  })
})

test('the law is named by topic, with its official text and nothing more', () => {
  const html = render(<AiBehaviorView state={aiBehaviorState('', 'en', null)} language="en" at={null} />)
  for (const { id, url } of LEGAL_TOPICS) {
    for (const key of LEGAL_KEYS[id]) expect([key, i18n.exists(key)]).toEqual([key, true])
    expect(html).toContain(`href="${url}" target="_blank" rel="noreferrer noopener"`)
    expect(['eur-lex.europa.eu', 'ai-act-service-desk.ec.europa.eu', 'www.legislation.gov.uk']).toContain(new URL(url).host)
  }
  expect(textOf(html)).toContain('not advice')
})

describe('the section written into the document', () => {
  const schema = specSchema('requirements')
  const stateOf = (markdown: string) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc) })

  test('goes before the requirements, in the language of the document', () => {
    const open = stateOf(WITHOUT)
    const text = serializeSpecDoc(open.apply(insertAiBehavior(open, 'en')).doc)
    expect(text.indexOf('## Introduction')).toBeLessThan(text.indexOf('## AI behaviour'))
    expect(text.indexOf('## AI behaviour')).toBeLessThan(text.indexOf('## Requirements'))
    // only that was added
    expect(text.replace(/## AI behaviour[\s\S]*?(?=## Requirements)/, '')).toBe(serializeSpecDoc(open.doc))
    for (const language of SPEC_LANGUAGES) {
      const start = stateOf(buildStarterDocument('requirements', 'Shop', undefined, 'feature', undefined, undefined, { language }))
      const made = serializeSpecDoc(start.apply(insertAiBehavior(start, language)).doc)
      expect([language, Object.keys(aiBehaviorOf(made)?.parts ?? {}).length]).toEqual([language, AI_PARTS.length])
    }
  })
  test('before the first requirement without that heading, and at the end without any', () => {
    const bare = stateOf('# Shop\n\nWords.\n\n### Requirement 1: Search\n\nText.\n')
    const text = serializeSpecDoc(bare.apply(insertAiBehavior(bare, 'en')).doc)
    expect(text.indexOf('## AI behaviour')).toBeLessThan(text.indexOf('Requirement 1'))
    const none = stateOf('# Shop\n\nWords.\n')
    expect(serializeSpecDoc(none.apply(insertAiBehavior(none, 'en')).doc)).toMatch(/Words\.\n\n## AI behaviour/)
  })
  test('in Suggesting it is one suggestion, which is told while it waits', () => {
    const open = stateOf(WITHOUT)
    expect(isAiBehaviorWaiting(open.doc)).toBe(false)
    const next = open.apply(insertAiBehavior(open, 'en', ID))
    expect([[...suggestionsIn(next.doc).keys()], isAiBehaviorWaiting(next.doc)]).toEqual([[ID], true])
    // until it is accepted, the document does not say it
    expect(aiBehaviorOf(serializeSpecDoc(next.doc))).toBeNull()
  })
})

describe('who sees it', () => {
  const ctx = { orgId: 'o', kind: 'requirements', mode: 'editing', allowed: ['document.edit', 'document.suggest'], editor: { isEditable: true } } as unknown as Parameters<typeof aiBehaviorVisible>[0]
  test('people who write in the requirements of a spec, while it is on', () => {
    const on = () => true
    expect([aiBehaviorVisible(ctx, on), aiBehaviorVisible({ ...ctx, mode: 'suggesting' }, on)]).toEqual([true, true])
    for (const other of [{ kind: 'design' }, { kind: 'product' }, { kind: 'bugfix' }, { mode: 'viewing' }, { allowed: ['document.suggest'] }, { shared: true }, { editor: null }, { editor: { isEditable: false } }]) {
      expect([other, aiBehaviorVisible({ ...ctx, ...other } as typeof ctx, on)]).toEqual([other, false])
    }
    expect(aiBehaviorVisible(ctx, () => false)).toBe(false)
  })
  test('the agent only while the chat, its writes, its skills and this are on', () => {
    expect(askAboutAiShown(ctx, () => true)).toBe(true)
    for (const off of ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills', 'specs.ai_features']) expect([off, askAboutAiShown(ctx, (_, key) => key !== off)]).toEqual([off, false])
    expect(askAboutAiShown({ ...ctx, shared: true }, () => true)).toBe(false)
    expect(askAboutAiShown({ ...ctx, allowed: [] }, () => true)).toBe(false)
  })
})

test('a target about answers of an AI is offered the test sets of the project, in the words of the note', () => {
  const quality = { enabled: true, entries: organisationCatalogue([]) } as never
  const draft = { system: 'web_shop', called: null, entries: { 'ai-right': { choice: 'target', answers: {}, measuredBy: '', reason: '' }, 'search-time': { choice: 'target', answers: {}, measuredBy: '', reason: '' } } } as never
  const form = (language: SpecLanguage, testSets: Array<{ name: string }>) =>
    render(<QualityForm quality={quality} language={language} draft={draft} says={new Map()} issues={[]} calledMissing={false} openTopics={new Set(['ai_answers', 'answer_time'] as const)} testSets={testSets} onDraft={noop} onTopic={noop} />)
  const html = form('de', [{ name: 'Customer questions' }, { name: '"Refunds"' }])
  expect(html.match(/<datalist/g)).toHaveLength(1)
  expect(html).toContain('<option value="Testsatz Customer questions"></option><option value="Testsatz &quot;Refunds&quot;"></option>')
  expect(textOf(html)).toContain('The test set, as “Testsatz” and its name.')
  expect(form('en', [])).not.toContain('<datalist')
})
