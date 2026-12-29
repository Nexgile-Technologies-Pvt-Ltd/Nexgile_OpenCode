/**
 * EDT-7 in the web app without a browser: the shared document's address, which panels and actions a shared document
 * shows (only those registered for it; Share never), the activity sentences of a share, the file name shown beside a
 * shared document, the comments read again on a timer where the project's events are not the person's, the Shared
 * with me list's call, and the Specs home with and without it. The dialog and the page are in
 * `e2e/specs/specs-share.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { SpecActivityEntry, SpecCommentThread } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { activityWords, type ActivityLookup } from '../../components/ActivityList'
import { createCommentStore, SHARED_POLL_MS } from '../../comments/store'
import { isShown, type SpecDocumentContext } from '../../editor/registries'
import { SpecsHomeView } from '../../pages/SpecsHomePage'
import { matchSpecsRoute, sharedDocumentPath } from '../../paths'
import { en, ready, render, textOf } from '../../__tests__/fixtures'
import { shareActionShown } from '../index'
import { sharedFileName, showsSharedFile } from '../model'

const DOC = '0190a4f2-7c1e-7d55-a9a3-1f2e3d4c5b6a'

const ctx = (overrides: Partial<SpecDocumentContext> = {}): SpecDocumentContext => ({
  orgId: 'o1',
  projectId: 'p1',
  specId: 's1',
  documentId: DOC,
  kind: 'requirements',
  editor: null,
  selection: null,
  allowed: ['document.read', 'document.comment', 'document.suggest'],
  mode: 'viewing',
  ...overrides,
})

describe('the address', () => {
  test('shared/<documentId> is the shared document; anything else under shared/ is not found', () => {
    expect(matchSpecsRoute(`shared/${DOC}`)).toEqual({ page: 'sharedDocument', documentId: DOC })
    expect(matchSpecsRoute(`shared/${DOC.toUpperCase()}`)).toEqual({ page: 'sharedDocument', documentId: DOC })
    for (const rest of ['shared', 'shared/', 'shared/not-a-uuid', `shared/${DOC}/comments`, `SHARED/${DOC}`]) expect({ rest, route: matchSpecsRoute(rest) }).toEqual({ rest, route: { page: 'notFound' } })
    expect(sharedDocumentPath('acme-dev', DOC)).toBe(`/o/acme-dev/specs/shared/${DOC}`)
    expect(sharedDocumentPath('a b', DOC, 't/1')).toBe(`/o/a%20b/specs/shared/${DOC}?thread=t%2F1`)
    // a project key is upper case, so `shared` is never one
    expect(matchSpecsRoute('SHARED')).toEqual({ page: 'project', key: 'SHARED' })
  })
})

describe('what a shared document shows', () => {
  const item = (shared?: boolean) => ({ id: 'x', visible: () => true, ...(shared === undefined ? {} : { shared }) })
  test('only panels and actions registered with shared: true; on the project page everything as before', () => {
    const report = () => undefined
    expect([isShown(item(), ctx({ shared: true }), report), isShown(item(false), ctx({ shared: true }), report), isShown(item(true), ctx({ shared: true }), report)]).toEqual([false, false, true])
    expect([isShown(item(), ctx(), report), isShown(item(true), ctx(), report)]).toEqual([true, true])
    // a shared item still follows its own visible
    expect(isShown({ id: 'y', shared: true, visible: c => c.allowed.includes('document.edit') }, ctx({ shared: true }), report)).toBe(false)
  })

  test('Share: for those who manage the project, never on a document shared with the person, nor in a personal space', () => {
    expect(shareActionShown(ctx({ allowed: ['members.manage', 'document.read'] }))).toBe(true)
    expect(shareActionShown(ctx({ allowed: ['document.read', 'document.edit'] }))).toBe(false)
    expect(shareActionShown(ctx({ allowed: ['members.manage', 'document.read'], shared: true }))).toBe(false)
    expect(shareActionShown(ctx({ allowed: ['members.manage', 'document.read'], alone: true }))).toBe(false)
  })

  test('the sentences say what a share gives, not what the person cannot see: a project that the whole organisation reads stays open to them', () => {
    const said = ['specs.shares.dialog.description', 'specs.shares.page.notice', 'specs.shares.page.noticeSomeone'].map(key => en(key, { name: 'Ada', role: 'Viewer', project: 'Orders' }))
    for (const sentence of said) expect(sentence).not.toMatch(/can(no|')t (see|open|read)|you can open/i)
    expect(said).toHaveLength(3)
  })

  test('the file beside its title', () => {
    expect(sharedFileName({ kind: 'requirements', name: null })).toBe('requirements.md')
    expect(sharedFileName({ kind: 'tasks', name: null })).toBe('tasks.md')
    expect(sharedFileName({ kind: 'steering', name: 'tech' })).toBe('tech.md')
    expect(sharedFileName({ kind: 'system_design', name: null })).toBe('system_design.md')
  })

  test('QAL-1: on the new screens only the file of an API contract stands there: a title says the rest', () => {
    const shown = (isNew: boolean) => (['requirements', 'tasks', 'steering', 'contract'] as const).filter((kind) => showsSharedFile({ kind }, isNew))
    expect(shown(true)).toEqual(['contract'])
    expect(shown(false)).toEqual(['requirements', 'tasks', 'steering', 'contract'])
  })
})

describe('the activity of a share', () => {
  const ALICE = '00000000-0000-4000-8000-0000000000e1'
  const BOB = '00000000-0000-4000-8000-0000000000e2'
  const lookup: ActivityLookup = { person: id => ({ [ALICE]: 'Alice', [BOB]: 'Bob' } as Record<string, string>)[id] ?? null, spec: () => null }
  const entry = (verb: string, data: Record<string, unknown>): SpecActivityEntry => ({ id: '1', verb, objectType: 'user', objectId: BOB, source: 'person', sourceRef: null, chainDepth: 0, actorUserId: ALICE, data, at: '2026-12-01T10:00:00.000Z' })
  const say = (e: SpecActivityEntry) => {
    const words = activityWords(e, lookup, key => en(key))
    return en(words.key, words.values)
  }
  test('shared, changed and taken back; a role that is not one is a plain change', () => {
    expect(say(entry('specs.document.shared', { project_id: 'p', document_id: DOC, role: 'commenter' }))).toBe('Alice shared a document with Bob as Commenter')
    expect(say(entry('specs.document.share_changed', { project_id: 'p', document_id: DOC, from: 'commenter', to: 'viewer' }))).toBe('Alice made Bob Viewer on a shared document')
    expect(say(entry('specs.document.unshared', { project_id: 'p', document_id: DOC, role: 'viewer' }))).toBe('Alice stopped sharing a document with Bob')
    expect(say(entry('specs.document.shared', { role: 'superuser' }))).toBe('Alice made a change')
    expect(say({ ...entry('specs.document.shared', { role: 'viewer' }), objectId: '00000000-0000-4000-8000-0000000000ff' })).toBe('Alice shared a document with a former member as Viewer')
  })
})

describe('comments of a shared document', () => {
  const realSetInterval = globalThis.setInterval
  const realClearInterval = globalThis.clearInterval
  afterEach(() => {
    globalThis.setInterval = realSetInterval
    globalThis.clearInterval = realClearInterval
  })

  test('without a project the threads are read again every 30 s, never from the project events, and the timer stops with the last watcher', async () => {
    const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
    globalThis.setInterval = ((fn: () => void, ms: number) => {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer
    }) as unknown as typeof setInterval
    globalThis.clearInterval = ((timer: { cleared: boolean }) => {
      timer.cleared = true
    }) as unknown as typeof clearInterval
    const calls: string[] = []
    const subscribed: string[] = []
    const client = {
      call: async (id: string) => {
        calls.push(id)
        return { items: [] as SpecCommentThread[], nextCursor: null }
      },
    }
    const store = createCommentStore({ client: client as never, orgId: 'o1', documentId: DOC, subscribe: ((_o: string, projectId: string) => (subscribed.push(projectId), { close() {} })) as never })
    const stopA = store.watch(null)
    const stopB = store.watch(null)
    expect(subscribed).toEqual([])
    expect(timers.map(t => t.ms)).toEqual([SHARED_POLL_MS])
    expect(SHARED_POLL_MS).toBe(30_000)
    // before the first read the timer reads nothing
    timers[0]!.fn()
    await Promise.resolve()
    expect(calls).toEqual([])
    await store.refresh()
    timers[0]!.fn()
    await new Promise(r => setTimeout(r, 0))
    expect(calls).toEqual(['specs.comments.listThreads', 'specs.comments.listThreads'])
    stopA()
    expect(timers[0]!.cleared).toBe(false)
    stopB()
    expect(timers[0]!.cleared).toBe(true)
    // with a project: its events, as before
    store.watch('p1')()
    expect(subscribed).toEqual(['p1'])
  })
})

describe('Shared with me', () => {
  test('the list is the caller\'s shares, 20 a page', async () => {
    const ORG = IDS.acme
    const { fetch, requests } = fakeFetch(request =>
      request.path === `/api/v1/orgs/${ORG}/shared-documents?limit=20`
        ? { status: 200, body: { items: [], nextCursor: null } }
        : errorAnswer(404, 'not_found'),
    )
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    expect(await client.call('specs.shares.mine', { params: { orgId: ORG }, query: { limit: 20 } })).toEqual({ items: [], nextCursor: null })
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET /api/v1/orgs/${ORG}/shared-documents?limit=20`])
  })

  test('the Specs home shows it under the projects', () => {
    const page = (shared?: boolean) =>
      textOf(render(createElement(SpecsHomeView, { orgSlug: 'acme', orgName: 'Acme', mayCreate: false, snapshot: ready([]), now: Date.now(), onRetry: () => undefined, ...(shared ? { shared: createElement('p', null, 'SHARED LIST') } : {}) })))
    expect(page(true)).toContain('SHARED LIST')
    expect(page(false)).not.toContain('SHARED LIST')
  })
})
