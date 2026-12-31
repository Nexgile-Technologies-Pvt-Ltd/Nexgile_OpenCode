/** EAS-5: results of each kind, for the unit tests of the search with tabs. */
import type { SearchEverywhereItem, SearchEverywherePage, SearchTab } from '@nexgile/platform-client'
import { documentResult, itemResult, marked, namedThing } from '../../__tests__/fixtures'
import type { EverywhereState } from '../useEverywhere'

type Of<K extends SearchEverywhereItem['kind']> = Extract<SearchEverywhereItem, { kind: K }>

export const PROJECT_ID = '00000000-0000-4000-8000-000000000501'

export const requirement = (over: Partial<Of<'passage'>> = {}): Of<'passage'> => ({
  kind: 'passage', tab: 'requirements', criterion: '2.1',
  hit: documentResult({ url: '/o/acme-dev/specs/NEX/s/sign-in/requirements?place=2.1' }),
  around: marked('1. WHEN five sign-ins fail THEN THE SYSTEM SHALL start a [[lockout]] of 15 minutes.\n2. The next line.'),
  ...over,
})
export const workItem = (): Of<'passage'> => ({ kind: 'passage', tab: 'work', hit: itemResult() })
export const inFile = (over: Partial<Of<'knowledge'>['hit']> = {}, more: Partial<Of<'knowledge'>> = {}): Of<'knowledge'> => ({
  kind: 'knowledge', tab: 'knowledge', projectKey: 'NEX',
  hit: { fileId: '00000000-0000-4000-8000-0000000000f1', name: 'handbook.pdf', version: 1, projectId: PROJECT_ID, folderPath: ['Policies'], headingPath: ['Security', 'Page 6', 'Sign in'], passage: '41', ...over },
  snippet: marked('A [[lockout]] ends after 15 minutes.'), around: marked('Before it.\n\nA [[lockout]] ends after 15 minutes.\n\nAfter it.'),
  url: '/o/acme-dev/specs/NEX/knowledge/00000000-0000-4000-8000-0000000000f1?passage=41', changedAt: '2026-12-04T05:00:00.000Z', passages: 1,
  ...more,
})
export const message = (over: Partial<Of<'feedback'>> = {}): Of<'feedback'> => ({
  kind: 'feedback', tab: 'feedback', id: '00000000-0000-4000-8000-0000000000b1', projectId: PROJECT_ID, projectKey: 'NEX', key: 'FB-7', title: 'Locked out for a day', source: 'application', status: 'new',
  snippet: marked('The [[lockout]] did not end.'), url: '/o/acme-dev/specs/NEX/feedback/FB-7', sentAt: '2026-08-04T05:00:00.000Z', ...over,
})
export const named = (): Of<'named'> => ({ kind: 'named', tab: 'work', hit: namedThing({}) })

export function answered(items: SearchEverywhereItem[], over: Partial<EverywhereState> = {}, page: Partial<SearchEverywherePage> = {}): EverywhereState {
  const kinds: SearchTab[] = ['requirements', 'designs', 'knowledge', 'feedback', 'work', 'tests', 'comments', 'skills']
  return {
    q: 'lockout', tab: 'all', since: null, status: 'done', items, nextCursor: null, problem: null, loadingMore: false,
    page: { total: items.length, tabs: kinds.map((tab) => ({ tab, count: items.filter((i) => i.tab === tab).length })), ...page },
    ...over,
  }
}
