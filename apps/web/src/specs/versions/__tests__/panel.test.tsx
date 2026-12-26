/**
 * SPC-06 step 6: the History tab: "Current" on top, versions by day with time, kind, name, people and badges, Compare
 * on each, Name on automatic and named versions; Name current version for Editors and up, the spec restore for Admins
 * and Owners on a spec's document; Named only; empty and loading states; the version open in the document area is marked.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { SpecsRole } from '@nexgile/platform-client'
import { ALLOWED, render, textOf } from '../../__tests__/fixtures'
import type { SpecDocumentContext } from '../../editor/registries'
import { HistoryPanel } from '../HistoryPanel'
import { historyStoreFor, resetVersionStores, setVersionView, type VersionsClient } from '../store'
import { ANA, BEN, DOC, fakeClient, ORG, PROJECT, SPEC, version } from './fixtures'

afterEach(() => resetVersionStores())

function ctx(role: SpecsRole, overrides: Partial<SpecDocumentContext> = {}): SpecDocumentContext {
  return { orgId: ORG, projectId: PROJECT, specId: SPEC, documentId: DOC, kind: 'requirements', name: null, editor: null, selection: null, allowed: ALLOWED[role], mode: 'editing', ...overrides }
}

const auto = version({ createdAt: '2026-12-02T14:05:00.000Z', authors: [{ id: ANA, name: 'Ana Lima' }, { id: BEN, name: 'Ben Okafor' }], sources: ['agent'] })
const named = version({ createdAt: '2026-12-02T10:00:00.000Z', kind: 'named', name: 'Shared with the client', authors: [{ id: ANA, name: 'Ana Lima' }] })
const restored = version({ createdAt: '2026-11-30T09:00:00.000Z', kind: 'restore', createdBy: ANA, createdByName: 'Ana Lima' })

async function shown(role: SpecsRole, items = [auto, named, restored], overrides: Partial<SpecDocumentContext> = {}, nextCursor: string | null = null): Promise<string> {
  const client = fakeClient({ 'specs.versions.list': () => ({ items, nextCursor }) })
  await historyStoreFor(client, ORG, DOC).refresh()
  return render(createElement(HistoryPanel, { ctx: ctx(role, overrides), deps: { client: client as VersionsClient } }))
}

describe('rows', () => {
  test('Current, then the versions by day, newest first, with kind, name, people and source badges', async () => {
    const html = await shown('editor')
    const text = textOf(html)
    expect(html).toContain('data-history-current=""')
    expect(html.match(/data-history-day="/g)).toHaveLength(2)
    expect(html.indexOf(auto.id)).toBeLessThan(html.indexOf(named.id))
    expect(html.indexOf(named.id)).toBeLessThan(html.indexOf(restored.id))
    expect(text).toContain('Automatic version')
    expect(text).toContain('Shared with the client')
    expect(text).toContain('Restored')
    expect(html).toContain('aria-label="Changes by Ana Lima, Ben Okafor"')
    expect(html).toContain('data-source-badge="agent"')
    expect(html).toContain('data-history-kind="restore"')
  })

  test('Compare on every row; Name or Rename only on automatic and named versions', async () => {
    const html = await shown('editor')
    expect(html.match(/data-history-compare=""/g)).toHaveLength(3)
    expect(html.match(/data-history-rename=""/g)).toHaveLength(2)
    const restoredRow = html.slice(html.indexOf(`data-history-row="${restored.id}"`))
    expect(restoredRow).not.toContain('data-history-rename')
  })

  test('a restore says which version it came from, and that is a button that shows it', async () => {
    const came = version({ createdAt: '2026-12-01T09:00:00.000Z', kind: 'restore', createdBy: ANA, createdByName: 'Ana Lima', restoredFromVersionId: named.id })
    const html = await shown('viewer', [auto, named, came])
    const row = html.slice(html.indexOf(`data-history-row="${came.id}"`))
    expect(row).toContain(`data-history-restored-from="${named.id}"`)
    expect(textOf(row)).toContain('From Shared with the client')
    // the other rows have none
    expect(html.match(/data-history-restored-from=/g)).toHaveLength(1)
  })

  test('a restore whose source is not among the rows loaded so far still offers to show it', async () => {
    const came = version({ createdAt: '2026-12-01T09:00:00.000Z', kind: 'restore', createdBy: ANA, createdByName: 'Ana Lima', restoredFromVersionId: named.id })
    const html = await shown('viewer', [auto, came])
    expect(html).toContain(`data-history-restored-from="${named.id}"`)
    expect(textOf(html)).toContain('Show the version it came from')
  })

  test('#1319: Copy link on every row, for whoever may read', async () => {
    const html = await shown('viewer')
    expect(html.match(/data-history-copy-link=""/g)).toHaveLength(3)
    expect(html).toContain('aria-label="Copy link to Shared with the client"')
  })

  test('the version open in the document area is marked; Current when none is', async () => {
    expect(await shown('viewer')).toMatch(/aria-current="true"[^>]*data-history-current=""/)
    setVersionView(DOC, { kind: 'preview', versionId: named.id })
    const html = await shown('viewer')
    expect(html).not.toMatch(/aria-current="true"[^>]*data-history-current=""/)
    expect(html).toMatch(new RegExp(`data-history-row="${named.id}"[^>]*>\\s*<button[^>]*aria-current="true"`))
  })

  test("Compare from the newest version shows its own changes when it holds the current text, else it against the current text", async () => {
    const pairOf = (html: string) => html.match(/data-history-compare=""/g)?.length ?? 0
    const older = version({ createdAt: '2026-12-02T08:00:00.000Z', revision: 3 })
    const newest = version({ createdAt: '2026-12-02T09:00:00.000Z', revision: 4 })
    const client = fakeClient({ 'specs.versions.list': () => ({ items: [newest, older], nextCursor: null }), 'specs.document.get': () => ({ revision: 4 }) })
    await historyStoreFor(client, ORG, DOC).refresh()
    expect(historyStoreFor(client, ORG, DOC).snapshot().currentRevision).toBe(4)
    expect(pairOf(render(createElement(HistoryPanel, { ctx: ctx('viewer'), deps: { client } })))).toBe(2)
    resetVersionStores()
    // alone and holding the current text: nothing to compare
    const alone = fakeClient({ 'specs.versions.list': () => ({ items: [newest], nextCursor: null }), 'specs.document.get': () => ({ revision: 4 }) })
    await historyStoreFor(alone, ORG, DOC).refresh()
    expect(pairOf(render(createElement(HistoryPanel, { ctx: ctx('viewer'), deps: { client: alone } })))).toBe(0)
  })

  test('nothing yet, nothing named, and more to read', async () => {
    expect(textOf(await shown('viewer', []))).toContain('No versions yet.')
    resetVersionStores()
    const client = fakeClient({ 'specs.versions.list': () => ({ items: [], nextCursor: null }) })
    const store = historyStoreFor(client, ORG, DOC)
    store.setNamedOnly(true)
    await store.refresh()
    expect(textOf(render(createElement(HistoryPanel, { ctx: ctx('viewer'), deps: { client } })))).toContain('No named versions yet.')
    resetVersionStores()
    expect(await shown('viewer', [auto], {}, 'next')).toContain('data-history-more=""')
  })

  test('before the first answer: a loading skeleton', () => {
    const html = render(createElement(HistoryPanel, { ctx: ctx('viewer'), deps: { client: fakeClient({}) } }))
    expect(html).toContain('Loading history')
    expect(html).not.toContain('data-history-row')
  })
})

describe('what each role may do', () => {
  test.each([
    ['owner', true, true],
    ['admin', true, true],
    ['editor', true, false],
    ['commenter', false, false],
    ['viewer', false, false],
  ] as const)('%s: name %p, restore a spec %p', async (role, name, restore) => {
    const html = await shown(role)
    expect(html.includes('data-name-current-version=""')).toBe(name)
    expect(html.includes('data-history-rename=""')).toBe(name)
    expect(html.includes('data-spec-restore-open=""')).toBe(restore)
  })

  test("a project document has no spec to restore", async () => {
    expect(await shown('owner', [auto], { specId: null, kind: 'product' })).not.toContain('data-spec-restore-open')
  })
})
