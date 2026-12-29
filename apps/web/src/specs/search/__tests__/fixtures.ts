/** SPC-14: search results for the web app's unit tests. */
import type { SpecsSearchNamed, SpecsSearchResult } from '@nexgile/platform-client'
import { IDLE_SEARCH, type SpecsSearchState } from '../useSpecsSearch'

export const DOC_ID = '00000000-0000-4000-8000-0000000000d1'
export const THREAD_ID = '00000000-0000-4000-8000-0000000000c1'

/** A snippet's text with `[[word]]` marking the words, as the server marks them. */
export function marked(text: string): SpecsSearchResult['snippet'] {
  const marks: Array<[number, number]> = []
  let out = ''
  for (const part of text.split(/(\[\[[^\]]*\]\])/)) {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const word = part.slice(2, -2)
      marks.push([out.length, out.length + word.length])
      out += word
    } else out += part
  }
  return { text: out, marks }
}

export function documentResult(overrides: Partial<SpecsSearchResult> = {}): SpecsSearchResult {
  return {
    objectType: 'document',
    objectId: DOC_ID,
    projectId: '00000000-0000-4000-8000-000000000501',
    projectKey: 'NEX',
    documentId: DOC_ID,
    documentKind: 'requirements',
    specSlug: 'sign-in',
    specTitle: 'Sign in',
    title: 'Requirements',
    headingPath: 'Requirement 2 > Acceptance Criteria',
    snippet: marked('1. WHEN five sign-ins fail THEN THE SYSTEM SHALL start a [[lockout]] of 15 minutes.'),
    anchor: { block: 7 },
    url: '/o/acme-dev/specs/NEX/s/sign-in/requirements?block=7',
    updatedAt: '2026-12-04T05:00:00.000Z',
    ...overrides,
  }
}

export function commentResult(overrides: Partial<SpecsSearchResult> = {}): SpecsSearchResult {
  const { headingPath: _section, ...doc } = documentResult()
  return {
    ...doc,
    objectType: 'comment',
    objectId: '00000000-0000-4000-8000-0000000000e1',
    snippet: marked('We [[decided]] on a 15 minute [[lockout]]. > start a lockout of 15 minutes'),
    anchor: { threadId: THREAD_ID, resolved: false },
    url: `/o/acme-dev/specs/NEX/s/sign-in/requirements?thread=${THREAD_ID}`,
    ...overrides,
  }
}

export function itemResult(overrides: Partial<SpecsSearchResult> = {}): SpecsSearchResult {
  return {
    objectType: 'work_item',
    objectId: '00000000-0000-4000-8000-0000000000f1',
    projectId: '00000000-0000-4000-8000-000000000501',
    projectKey: 'NEX',
    title: 'Lock the account after five failures',
    snippet: marked('NEX-12 Lock the account after five failures. Purpose: stop guessing with a [[lockout]].'),
    anchor: { key: 'NEX-12' },
    url: '/o/acme-dev/specs/NEX/items/NEX-12',
    updatedAt: '2026-12-04T05:00:00.000Z',
    ...overrides,
  }
}

/** TST-1: a test case, found by its key or title. */
export function testCaseResult(overrides: Partial<SpecsSearchResult> = {}): SpecsSearchResult {
  return {
    objectType: 'test_case',
    objectId: '00000000-0000-4000-8000-0000000000a1',
    projectId: '00000000-0000-4000-8000-000000000501',
    projectKey: 'NEX',
    title: 'Five failed sign-ins start a lockout',
    snippet: marked('TC-4 Five failed sign-ins start a [[lockout]]'),
    anchor: { key: 'TC-4' },
    url: '/o/acme-dev/specs/NEX/tests/cases/4',
    updatedAt: '2026-12-04T05:00:00.000Z',
    ...overrides,
  }
}

export function searched(items: SpecsSearchResult[], overrides: Partial<SpecsSearchState> = {}): SpecsSearchState {
  return { ...IDLE_SEARCH, query: 'lockout', status: 'done', items, ...overrides }
}

/** A thing found by its name or its key. */
export function namedThing(overrides: Partial<SpecsSearchNamed> = {}): SpecsSearchNamed {
  return {
    kind: 'release',
    objectId: '00000000-0000-4000-8000-0000000000b1',
    projectId: '00000000-0000-4000-8000-000000000501',
    projectKey: 'NEX',
    key: null,
    title: 'Winter release',
    exact: false,
    url: '/o/acme-dev/specs/NEX/releases/00000000-0000-4000-8000-0000000000b1',
    updatedAt: '2026-12-04T05:00:00.000Z',
    ...overrides,
  }
}
