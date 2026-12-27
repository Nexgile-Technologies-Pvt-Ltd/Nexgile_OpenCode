/**
 * SGN-6 in the web app: the words of how places stand and of every refusal, what a person can answer, the page of the project
 * that shares, and the lines under a source, in the Sources tab and on the page of the sources to check. Rendered with
 * `react-dom/server` and the real English strings; the requests run in the browser
 * (`e2e/specs/specs-shared-requirements.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import {
  PlatformApiError,
  RequirementSource,
  SHARED_USE_STATES,
  SharedRequirement,
  SharedRequirementDetail,
  SHARING_PROBLEMS,
  SourcesToCheck,
  type RequirementSourceShared,
  type SharedCounts,
  type SharedUse,
  type SourceToCheck,
} from '@nexgile/platform-client'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DOCUMENT, ORG, PROJECT, source } from '../../sources/__tests__/fixtures'
import { toCheck } from '../../sources/model'
import { SourceRow } from '../../sources-to-check/SourcesToCheckPage'
import { suggestionAuthorLabel } from '../../suggestions/marks-view'
import { sourceBadge } from '../../suggestions/panel-model'
import { AvailableList } from '../InsertDialog'
import { answerProblem, countWords, isDraftBehind, mayInsertShared, maySharePlace, PROBLEM_KEYS, requirementsIn, sharedActions, sharedAt, sharedProblem, STATE_KEYS } from '../model'
import { DraftState, WhereUsed } from '../SharedRequirementPage'
import { SharedList } from '../SharedRequirementsPage'
import { SharedLines, type SharedAnswering } from '../SharedLines'

const ID = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const noop = () => undefined
const said = (words: { key: string; values?: Record<string, string | number> }) => en(words.key, words.values)
const CHANGES = [{ was: '1. WHEN a session is 12 hours old THE system SHALL end it', now: '1. WHEN a session is 14 hours old THE system SHALL end it' }]
const COUNTS: SharedCounts = { places: 12, projects: 12, takenOver: 8, open: 3, different: 1, kept: 0 }
const NONE: SharedCounts = { places: 0, projects: 0, takenOver: 0, open: 0, different: 0, kept: 0 }
const AT = '2026-12-20T09:00:00.000Z'

const requirement = (over: Partial<SharedRequirement> = {}): SharedRequirement =>
  SharedRequirement.parse({
    id: ID(1), projectId: PROJECT, documentId: DOCUMENT, specSlug: 'rules', specTitle: 'Security rules', anchor: 'REQ-SEC-003', requirementId: 'REQ-SEC-003', title: 'Session timeout',
    version: 2, publishedAt: AT, publishedBy: { id: ID(7), name: 'Lea Lead' }, withdrawn: null, draft: { state: 'same', problem: null, changes: [], digest: 'a'.repeat(64) }, counts: COUNTS, ...over,
  })
const use = (n: number, over: Partial<SharedUse> = {}): SharedUse => ({
  project: { id: ID(100 + n), key: `P${n}`, name: `Project ${n}` }, documentId: ID(200 + n), specSlug: 'access', specTitle: 'Access', anchor: '4', title: 'Session timeout', version: 2, state: 'same', changedAt: null, different: null, suggested: false, ...over,
})
const REASON = { reason: 'nobody works at night', at: AT, by: 'Ben Builder' }
const detail = (over: Partial<SharedRequirementDetail> = {}): SharedRequirementDetail =>
  SharedRequirementDetail.parse({ enabled: true, mayPublish: true, requirement: requirement(), text: '### REQ-SEC-003: Session timeout\n', versions: [], uses: [], hidden: { places: 0, projects: 0 }, ...over })

type Shared = RequirementSource & { shared: RequirementSourceShared }
const shared = (over: Partial<RequirementSourceShared> = {}): Shared =>
  RequirementSource.parse(
    source({
      kind: 'shared', name: 'SEC REQ-SEC-003: Session timeout (v1)', refId: ID(1), quote: null, fileId: null, fileVersion: null, fileCurrentVersion: null, headingPath: null, fileState: null,
      shared: { sharedId: ID(1), project: { id: ID(2), key: 'SEC', name: 'Security programme' }, requirementId: 'REQ-SEC-003', title: 'Session timeout', version: 1, state: 'same', now: null, changedAt: null, different: null, withdrawnNote: null, suggestionId: null, ...over },
    }),
  ) as Shared
const CHANGED: Partial<RequirementSourceShared> = { state: 'changed', changedAt: AT, now: { version: 2, note: 'a new law', changes: CHANGES } }
const answering = (over: Partial<SharedAnswering> = {}): SharedAnswering => ({ client: { call: noop as never }, orgId: ORG, documentId: DOCUMENT, maySuggest: true, mayConfirm: true, onShow: noop, onDifferent: noop, onDone: noop, onStale: noop, ...over })
const lines = (of: Shared, given: SharedAnswering | null = answering(), isOn = true) => render(<SharedLines source={of} orgSlug="acme" isOn={isOn} answering={given} />)
const buttons = (markup: string) => [...markup.matchAll(/data-shared-action="(\w+)"/g)].map((m) => m[1])
const refusal = (code: string, details: Record<string, unknown>, status = 409) => new PlatformApiError({ status, code: code as never, message: 'no', details })

describe('in words', () => {
  test('how the places stand, of one that is withdrawn how many keep it, and that nobody uses it', () => {
    expect(said(countWords(COUNTS, false))).toBe('8 taken over, 3 open, 1 different on purpose')
    expect(said(countWords({ ...COUNTS, takenOver: 0, open: 2, different: 0, kept: 10 }, true))).toBe('2 open, 10 keep it')
    expect(said(countWords(NONE, false))).toBe('No project uses it yet.')
    expect(said(countWords({ ...COUNTS, takenOver: 1200 }, false))).toContain('1,200 taken over')
  })
  test('every state, every problem and every refusal has a sentence', () => {
    const keys = [...SHARED_USE_STATES.map((s) => STATE_KEYS[s]), ...SHARING_PROBLEMS.map((p) => PROBLEM_KEYS[p])]
    for (const key of keys) expect(en(key), key).not.toMatch(/specs\.shared|\{\{/)
    for (const problem of SHARING_PROBLEMS) expect(sharedProblem(refusal('requirement_not_shareable', { problem }, 422)).key).toBe(PROBLEM_KEYS[problem])
    expect(sharedProblem(refusal('requirement_not_shareable', { problem: 'a new one' }, 422)).key).toBe('specs.shared.errors.notShareable')
    for (const reason of ['changed_again', 'said_already', 'settled_already', 'no_change', 'withdrawn', 'document_changed']) expect(sharedProblem(refusal('conflict', { reason }))).toMatchObject({ key: expect.stringMatching(/^specs\.shared\.errors\./), stale: true })
    expect(sharedProblem(refusal('conflict', { reason: 'suggestion_in_the_way' })).stale).toBe(false)
    expect(said(sharedProblem(refusal('limit_reached', { limit: 'shared_requirement_places', max: 500 }, 422)))).toBe('This requirement is used in 500 places already. No more can use it.')
    expect(sharedProblem(refusal('feature_disabled', {}, 403)).key).toBe('specs.shared.off')
    expect(sharedProblem(refusal('forbidden', {}, 403)).notAllowed).toBe(true)
    // somebody accepted the new words while this person was answering: their source is another one
    expect(answerProblem(refusal('not_found', {}, 404))).toMatchObject({ key: 'specs.shared.errors.answered', stale: true })
    expect(answerProblem(refusal('conflict', { reason: 'said_already' })).key).toBe('specs.shared.errors.saidAlready')
    expect(answerProblem(refusal('conflict', { reason: 'settled_already' })).key).toBe('specs.shared.errors.settledAlready')
  })
  test('a suggestion that the platform prepared says of which requirement it is', () => {
    const made = { source: 'automation' as const, sourceRef: { sharedRequirement: 'SEC REQ-SEC-003: Session timeout (v2)' }, authorName: 'Olivia Owner' }
    expect(suggestionAuthorLabel(made, en)).toBe('the shared requirement SEC REQ-SEC-003: Session timeout (v2)')
    expect(sourceBadge(made, en)).toMatchObject({ label: 'Automation', name: 'SEC REQ-SEC-003: Session timeout (v2)' })
  })
})

describe('what a person can answer', () => {
  const both = { suggest: true, confirm: true }
  test('at a newer version: its words, that they are there already, or why it is different', () => {
    expect(sharedActions(shared(CHANGED).shared, both)).toEqual(['suggest', 'confirm', 'different'])
    expect(sharedActions({ ...shared(CHANGED).shared, suggestionId: ID(5) }, both)).toEqual(['show', 'confirm', 'different'])
    expect(sharedActions(shared(CHANGED).shared, { suggest: true, confirm: false })).toEqual(['suggest'])
    expect(sharedActions(shared(CHANGED).shared, { suggest: false, confirm: false })).toEqual([])
  })
  test('after it was withdrawn: keep it or take it out', () => {
    const { shared: withdrawn } = shared({ state: 'withdrawn', changedAt: AT })
    expect([sharedActions(withdrawn, both), sharedActions({ ...withdrawn, suggestionId: ID(5) }, both), sharedActions(withdrawn, { suggest: true, confirm: false })]).toEqual([['confirm', 'remove'], ['confirm', 'show'], ['remove']])
  })
  test('somebody who said that it is different can take the words after all; one that has the newest, or keeps it, has nothing to say', () => {
    expect(sharedActions(shared({ ...CHANGED, state: 'different', different: REASON }).shared, both)).toEqual(['suggest'])
    expect([sharedActions(shared().shared, both), sharedActions(shared({ state: 'different', different: REASON }).shared, both), sharedActions(shared({ state: 'kept' }).shared, both)]).toEqual([[], [], []])
  })
  test('the two that wait for somebody are sources to check', () => {
    expect(SHARED_USE_STATES.filter((state) => toCheck(shared({ state })))).toEqual(['changed', 'withdrawn'])
  })
  test('inserting is for who may suggest in a requirements document, sharing for who manages the project', () => {
    const ctx = { orgId: ORG, kind: 'requirements' as const, mode: 'editing' as const, editor: {} as never, allowed: ['document.edit', 'document.suggest', 'project.manage'] }
    const on = () => true
    expect([mayInsertShared(ctx, on), maySharePlace(ctx, on)]).toEqual([true, true])
    for (const over of [{ kind: 'design' as const }, { shared: true }, { part: true }, { editor: null }]) expect([mayInsertShared({ ...ctx, ...over }, on), maySharePlace({ ...ctx, ...over }, on)]).toEqual([false, false])
    expect([mayInsertShared(ctx, () => false), maySharePlace(ctx, () => false)]).toEqual([false, false])
    expect([mayInsertShared({ ...ctx, mode: 'viewing' }, on), mayInsertShared({ ...ctx, allowed: ['document.comment'] }, on), maySharePlace({ ...ctx, allowed: ['document.edit', 'document.suggest'] }, on)]).toEqual([false, false, false])
  })
})

describe('the lines under a source', () => {
  test('one with the newest version says where it came from, and links there', () => {
    const markup = lines(shared())
    expect(textOf(markup)).toBe('From Security programme, version 1. See it in SEC')
    expect(markup).toContain(`href="/o/acme/specs/SEC/shared-requirements/${ID(1)}"`)
  })
  test('for somebody who cannot open that project, of an imported one, and while it is switched off there is no link', () => {
    for (const markup of [lines(shared({ project: { id: null, key: 'SEC', name: 'Security programme' } })), lines(shared({ sharedId: null })), lines(shared(), answering(), false)]) {
      expect(markup).not.toContain('href=')
      expect(textOf(markup)).toBe('From Security programme, version 1.')
    }
  })
  test('a newer version: what is new, with the words that changed marked, and the answers', () => {
    const markup = lines(shared(CHANGED))
    expect(textOf(markup)).toContain('Version 2 is there since')
    expect(textOf(markup)).toContain('“a new law”')
    expect(markup).toMatch(/<del[^>]*>12<\/del>/)
    expect(markup).toMatch(/<ins[^>]*>14<\/ins>/)
    expect(buttons(markup)).toEqual(['suggest', 'confirm', 'different'])
    expect(markup).toContain('aria-label="Different on purpose…: SEC REQ-SEC-003: Session timeout (v1)"')
    expect(textOf(lines(shared({ ...CHANGED, suggestionId: ID(5) })))).toContain('A suggestion for it waits in the document.')
  })
  test('who only reads sees the same without a button', () => {
    for (const markup of [lines(shared(CHANGED), answering({ maySuggest: false, mayConfirm: false })), lines(shared(CHANGED), null), lines(shared(CHANGED), answering(), false)]) {
      expect(buttons(markup)).toEqual([])
      expect(textOf(markup)).toContain('Version 2 is there since')
    }
  })
  test('different on purpose, before and after the next version, withdrawn, and kept', () => {
    expect(textOf(lines(shared({ state: 'different', changedAt: AT, different: REASON })))).toContain('Different on purpose: “nobody works at night” (Ben Builder,')
    expect(textOf(lines(shared({ ...CHANGED, different: REASON })))).toContain('It was different on purpose before the newest version')
    expect(textOf(lines(shared({ state: 'different', changedAt: AT, different: { ...REASON, by: null } })))).not.toContain('null')
    const withdrawn = lines(shared({ state: 'withdrawn', changedAt: AT, withdrawnNote: 'not needed any more' }))
    expect(textOf(withdrawn)).toContain('withdrew it on')
    expect(textOf(withdrawn)).toContain('“not needed any more”')
    expect(buttons(withdrawn)).toEqual(['confirm', 'remove'])
    expect(textOf(withdrawn)).toContain('Keep it here')
    expect(textOf(lines(shared({ state: 'kept', changedAt: AT })))).toContain('It stays here.')
  })
  test('what a project or a person wrote is text', () => {
    const markup = lines(shared({ ...CHANGED, project: { id: ID(2), key: 'SEC', name: '<b>x</b>' }, now: { version: 2, note: '<img src=x onerror=alert(1)>', changes: [{ was: '', now: '<script>1</script>' }] } }))
    expect(markup).not.toMatch(/<(script|img|b)\b/)
  })
  test('the page of the sources to check has these answers instead of its own', () => {
    const item: SourceToCheck = {
      source: shared(CHANGED), openers: [], allowed: ['confirm', 'suggest', 'remove'],
      document: { id: DOCUMENT, kind: 'requirements', name: null, title: 'requirements.md', specId: ID(3), specSlug: 'access', specTitle: 'Access', approved: false, phase: null, ownerName: null },
    }
    SourcesToCheck.parse({ items: [item], counts: { all: 1, approved: 0, hidden: 0 }, nextCursor: null })
    const at = { orgId: ORG, orgSlug: 'acme', projectId: PROJECT, projectKey: 'PAY' }
    const markup = render(<SourceRow item={item} at={at} agent busy={false} onAction={noop} sharedAnswering={() => answering()} />)
    expect(buttons(markup)).toEqual(['suggest', 'confirm', 'different'])
    expect(markup).not.toContain('data-check-action')
    expect(textOf(markup)).toContain('A requirement of another project: SEC REQ-SEC-003: Session timeout (v1)')
  })
})

describe('the project that shares', () => {
  test('the requirement at the caret is the one to share: at its heading, its story and its criteria, not above it or under another heading', () => {
    const schema = specSchema('requirements')
    const criteria = (n: number) => `#### Acceptance Criteria\n\n1. WHEN a THEN THE shop SHALL say ${n}\n`
    const markdown = `# Requirements\n\n### Requirement 1: Sign in\n\n**User Story:** As a customer, I want a story\n\n${criteria(1)}\n### Requirement 2: Sign out\n\n${criteria(2)}\n### Notes\n\nSomething else\n`
    const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
    const at = (words: string) => {
      let pos = -1
      doc.descendants((node, here) => void (pos < 0 && node.isText && node.text!.includes(words) && (pos = here + 1)))
      return requirementsIn({ state: EditorState.create({ doc, selection: TextSelection.create(doc, pos) }) }).at
    }
    expect(['Requirements', 'Sign in', 'I want a story', 'say 1', 'Sign out', 'say 2', 'Something else'].map(at)).toEqual([null, '1', '1', '1', '2', '2', null])
  })
  const at = { orgSlug: 'acme', projectKey: 'SEC' }
  const names = (markup: string) => [...markup.matchAll(/data-shared-requirement="([^"]+)"/g)].map((m) => m[1])
  test('its list: those with something to do first, the withdrawn ones last', () => {
    const items = [
      requirement({ id: ID(11), requirementId: 'A', withdrawn: { at: AT, by: null, note: null }, counts: NONE }),
      requirement({ id: ID(12), requirementId: 'B', counts: { ...COUNTS, open: 0 } }),
      requirement({ id: ID(13), requirementId: 'C' }),
      requirement({ id: ID(14), requirementId: 'D', draft: { state: 'changed', problem: null, changes: CHANGES, digest: 'a'.repeat(64) } }),
    ]
    const markup = render(<SharedList value={{ enabled: true, mayPublish: true, items }} at={at} />)
    expect(names(markup)).toEqual(['D', 'C', 'B', 'A'])
    expect(textOf(markup)).toContain('Its document says something else')
    expect(textOf(markup)).toContain('Withdrawn on')
    expect(markup).toContain(`href="/o/acme/specs/SEC/shared-requirements/${ID(14)}"`)
  })
  test('an empty one says how it starts, to who can start it', () => {
    const empty = (mayPublish: boolean) => textOf(render(<SharedList value={{ enabled: true, mayPublish, items: [] }} at={at} />))
    expect(empty(true)).toContain('choose “For other projects”')
    expect(empty(false)).toContain('People who manage the project')
  })
  test('where it is used: "8 taken over, 3 open, 1 different on purpose", the reason, and the hidden ones as a number', () => {
    const uses = [use(1, { state: 'changed', version: 1, changedAt: AT, suggested: true }), use(2, { state: 'different', version: 1, changedAt: AT, different: REASON }), use(3), use(4, { specSlug: null, specTitle: null })]
    const markup = render(<WhereUsed value={detail({ uses, hidden: { places: 5, projects: 3 } })} orgSlug="acme" />)
    const text = textOf(markup)
    expect(text).toContain('8 taken over, 3 open, 1 different on purpose')
    expect(text).toContain('Different on purpose: “nobody works at night” (Ben Builder,')
    expect(text).toContain('It has version 1. A suggestion for it waits there.')
    expect(text).toContain('3 more projects use it that you cannot open.')
    // twelve places: four are listed, five are hidden
    expect(text).toContain('3 more places are not listed here.')
    expect(markup).toContain('href="/o/acme/specs/P1/s/access/requirements?')
    expect([...markup.matchAll(/data-shared-use="(\w+)"/g)].length).toBe(4)
  })
  test('what the document says by now: who manages the project can publish it', () => {
    const changed = requirement({ draft: { state: 'changed', problem: null, changes: CHANGES, digest: 'a'.repeat(64) } })
    const draft = (item: SharedRequirement, mayPublish = true) => render(<DraftState item={item} mayPublish={mayPublish} onPublish={noop} />)
    expect(textOf(draft(changed))).toContain('Publish version 3')
    expect(draft(changed, false)).not.toContain('<button')
    expect(draft(requirement())).toBe('')
    expect(textOf(draft(requirement({ draft: { state: 'unfit', problem: 'not_only_text', changes: [], digest: null } })))).toContain('This requirement has a picture')
    expect(textOf(draft(requirement({ draft: { state: 'gone', problem: null, changes: [], digest: null } })))).toContain('no longer in its document')
    expect(textOf(draft({ ...changed, withdrawn: { at: AT, by: null, note: null } }))).toContain('shares the requirement again')
  })
  test('words typed a moment ago: what was compared is older than the text on the screen, so nothing is said about it yet', () => {
    const markdown = '### REQ-SEC-003: Session timeout\n\n1. WHEN a session is 14 hours old – 時 – THE system SHALL end it\n'
    const compared = (text: string, over: Partial<SharedRequirement> = {}) => requirement({ draft: { state: 'same', problem: null, changes: [], digest: new Bun.CryptoHasher('sha256').update(text).digest('hex') }, ...over })
    expect(isDraftBehind(compared(markdown), { markdown })).toBe(false)
    expect(isDraftBehind(compared(markdown.replace('14', '12')), { markdown })).toBe(true)
    // publishing a withdrawn one takes the text of the document as it is; one that is gone has nothing to compare
    expect(isDraftBehind(compared('else', { withdrawn: { at: AT, by: null, note: null } }), { markdown })).toBe(false)
    expect(isDraftBehind(requirement({ draft: { state: 'gone', problem: null, changes: [], digest: null } }), { markdown })).toBe(false)
  })

  test('a place of a document is one that is shared, as long as its requirement is there', () => {
    const items = [requirement(), requirement({ id: ID(2), anchor: '4', draft: { state: 'gone', problem: null, changes: [], digest: null } })]
    expect([sharedAt(items, DOCUMENT, 'REQ-SEC-003')?.id, sharedAt(items, DOCUMENT, '4'), sharedAt(items, ID(9), 'REQ-SEC-003')]).toEqual([ID(1), null, null])
  })
})

test('what can be inserted: a group to choose from, with where the document uses it already', () => {
  const item = { id: ID(1), project: { id: ID(2), key: 'SEC', name: 'Security programme' }, requirementId: 'REQ-SEC-003', title: 'Session timeout', version: 2, publishedAt: AT, text: '### REQ-SEC-003: Session timeout\n', usedAt: '4' }
  const markup = render(<AvailableList value={{ enabled: true, items: [item, { ...item, id: ID(3), usedAt: null }], total: 60 }} chosen={ID(3)} name="one" onChoose={noop} />)
  expect(markup.match(/type="radio"/g)!.length).toBe(2)
  expect(markup.match(/checked=""/g)!.length).toBe(1)
  expect(textOf(markup)).toContain('This document uses it already, as 4.')
  expect(textOf(markup)).toContain('2 of 60 are shown.')
})
