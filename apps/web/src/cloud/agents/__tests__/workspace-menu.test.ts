/**
 * WEB-04 step 6: what the shared app's workspace switchers list on a cloud workspace page (`workspace-menu.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { HostWorkspaceMenu } from '@/host/types'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { createWorkspaceMenu, workspaceMenuItems } from '../workspace-menu'
import { WorkspacesStore, type AgentsClient } from '../workspaces-store'
import { workspace } from './fixtures'

const translate = (key: string) => `[${key}]`

describe('workspaceMenuItems', () => {
  test('Yours then Shared with you, newest activity first, with the state words and the current one checked', () => {
    const mine = workspace({ name: 'mine', state: 'running', lastActiveAt: '2026-11-30T10:00:00.000Z' })
    const newer = workspace({ name: 'newer', state: 'stopped', lastActiveAt: '2026-11-30T11:00:00.000Z' })
    const shared = workspace({ name: 'shared', myAccess: 'editor', state: 'starting', lastActiveAt: '2026-11-30T12:00:00.000Z' })
    const items = workspaceMenuItems([shared, mine, newer], { orgSlug: 'acme-dev', currentId: mine.id, translate })
    expect(items.map(i => i.name)).toEqual(['newer', 'mine', 'shared'])
    expect(items.find(i => i.name === 'mine')).toEqual({
      id: mine.id,
      name: 'mine',
      state: '[cloud.workspace.state.running]',
      current: true,
      href: `/o/acme-dev/agents/w/${mine.id}`,
    })
    expect(items.filter(i => i.current)).toHaveLength(1)
    expect(items.find(i => i.name === 'shared')!.state).toBe('[cloud.workspace.state.starting]')
  })

  test("an admin's Other workspaces (manage, no Open) and workspaces being deleted are not offered", () => {
    const other = workspace({ name: 'other', myAccess: 'manage' })
    const deleting = workspace({ name: 'deleting', state: 'deleting', desiredState: 'deleted' })
    const viewer = workspace({ name: 'viewed', myAccess: 'viewer' })
    const items = workspaceMenuItems([other, deleting, viewer], { orgSlug: 'acme-dev', currentId: 'none', translate })
    expect(items.map(i => i.name)).toEqual(['viewed'])
  })

  test('the workspace the page shows stays listed while it is being deleted', () => {
    const current = workspace({ name: 'current', state: 'deleting', desiredState: 'deleted' })
    expect(workspaceMenuItems([current], { orgSlug: 'acme-dev', currentId: current.id, translate }).map(i => i.current)).toEqual([true])
  })

  test('a name with HTML stays a plain string (React renders it as text)', () => {
    const ws = workspace({ name: '<img src=x onerror=alert(1)>' })
    expect(workspaceMenuItems([ws], { orgSlug: 'acme-dev', currentId: ws.id, translate })[0]!.name).toBe('<img src=x onerror=alert(1)>')
  })
})

describe('createWorkspaceMenu', () => {
  const neverCalled: AgentsClient = {
    call: (() => Promise.reject(new Error('the menu must read the cache, not the platform'))) as AgentsClient['call'],
  }

  function itemsOf(menu: HostWorkspaceMenu): ReturnType<HostWorkspaceMenu['useItems']> {
    let seen: ReturnType<HostWorkspaceMenu['useItems']> | null = null
    function Probe() {
      seen = menu.useItems()
      return null
    }
    renderToString(createElement(Probe))
    return seen!
  }

  test('Cowork starts without a selection and can still open an accessible workspace', () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const menu = createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', who: { role: 'viewer' }, currentId: null, store, translate })
    expect(itemsOf(menu)).toMatchObject({ items: [], rename: null, newHref: null })
    const shared = workspace({ myAccess: 'viewer' })
    store.upsert(shared)
    store.upsert(workspace({ myAccess: 'manage' }))
    const result = itemsOf(menu)
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ id: shared.id, current: false, href: '/o/acme-dev/agents/w/' + shared.id })
    expect(result.rename).toBeNull()
  })

  test('without a running workspace it says why, for the person who looks (#1811)', () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const menuFor = (personal: { cowork: { canRun: boolean }; lastActiveAt: string | null } | null) =>
      createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', who: { role: 'viewer' }, currentId: null, notRunning: { personal }, store, translate })
    expect(menuFor({ cowork: { canRun: true }, lastActiveAt: null }).withoutWorkspace?.()).toBe('[cloud.cowork.firstMessage]')
    expect(menuFor({ cowork: { canRun: false }, lastActiveAt: null }).withoutWorkspace?.()).toBe('[cloud.cowork.noRunnerHere]')
    // Its earlier chats and creations are only out of reach while it is stopped
    expect(menuFor({ cowork: { canRun: true }, lastActiveAt: '2026-12-26T23:00:00.000Z' }).withoutWorkspace?.()).toBe('[cloud.cowork.stopped]')
    // Nobody has shared one yet, and one that an admin only manages does not open
    const none = menuFor(null)
    store.upsert(workspace({ myAccess: 'manage' }))
    expect(none.withoutWorkspace?.()).toBe('[cloud.agents.empty.descriptionNoCreate]')
    // Shared while the page is open
    store.upsert(workspace({ myAccess: 'viewer' }))
    expect(none.withoutWorkspace?.()).toBe('[cloud.cowork.chooseWorkspace]')
    // Whoever may create a workspace is told how, not whom to ask
    const alone = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const saidTo = (role: 'owner' | 'admin' | 'editor' | 'viewer') =>
      createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', who: { role }, currentId: null, notRunning: { personal: null }, store: alone, translate }).withoutWorkspace?.()
    for (const role of ['owner', 'admin', 'editor'] as const) expect(saidTo(role)).toBe('[cloud.cowork.createWorkspace]')
    expect(saidTo('viewer')).toBe('[cloud.agents.empty.descriptionNoCreate]')
    // A workspace that runs has nothing to explain
    expect(createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', who: { role: 'viewer' }, currentId: 'w1', store, translate }).withoutWorkspace).toBeUndefined()
  })

  test("reads the tab's workspace cache; All workspaces is the Agents home; New workspace only for roles that may create", () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const ws = workspace({ name: 'cached' })
    store.upsert(ws)
    for (const role of ['owner', 'admin', 'editor'] as const) {
      const answer = itemsOf(createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', who: { role }, currentId: ws.id, store, translate }))
      expect(answer.items.map(i => i.name)).toEqual(['cached'])
      expect(answer.allHref).toBe('/o/acme-dev/agents')
      expect(answer.newHref).toBe('/o/acme-dev/agents/new')
    }
    const viewer = itemsOf(createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', who: { role: 'viewer' }, currentId: ws.id, store, translate }))
    expect(viewer.newHref).toBeNull()
  })

  test('Account and Sign out are offered only when the page passes them (WEB-05)', () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const ws = workspace({ name: 'cached' })
    store.upsert(ws)
    const base = { orgId: IDS.acme, orgSlug: 'acme-dev', who: { role: 'editor' } as const, currentId: ws.id, store, translate }
    const without = itemsOf(createWorkspaceMenu(base))
    expect(without.accountHref).toBeNull()
    expect(without.signOut).toBeNull()

    let signedOut = 0
    const signOut = () => {
      signedOut += 1
    }
    const withBoth = itemsOf(createWorkspaceMenu({ ...base, accountHref: '/account', signOut }))
    expect(withBoth.accountHref).toBe('/account')
    withBoth.signOut?.()
    expect(signedOut).toBe(1)
  })

  test("Settings > Workspace renames the platform's workspace, for who may change its settings; a refusal is in words", async () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const ws = workspace({ name: 'Rail tickets' })
    store.upsert(ws)
    const calls: unknown[] = []
    let answer: () => Promise<unknown> = () => Promise.resolve({ workspace: { ...ws, name: 'Rail tickets & delays' } })
    const client = { call: ((route: string, args: unknown) => { calls.push([route, args]); return answer() }) as AgentsClient['call'] }
    const base = { orgId: IDS.acme, orgSlug: 'acme-dev', who: { role: 'editor' } as const, currentId: ws.id, store, client, translate }

    await itemsOf(createWorkspaceMenu(base)).rename!('  Rail tickets & delays ')
    expect(calls).toEqual([['workspaces.update', { params: { orgId: IDS.acme, workspaceId: ws.id }, body: { name: 'Rail tickets & delays' } }]])
    expect(itemsOf(createWorkspaceMenu(base)).items.map(i => i.name)).toEqual(['Rail tickets & delays'])

    calls.length = 0
    await expect(itemsOf(createWorkspaceMenu(base)).rename!('x'.repeat(81))).rejects.toThrow('[cloud.newWorkspace.name.tooLong]')
    expect(calls).toEqual([])
    answer = () => Promise.reject(Object.assign(new Error('raw'), { status: 404, code: 'not_found' }))
    await expect(itemsOf(createWorkspaceMenu(base)).rename!('Other')).rejects.toThrow('[cloud.workspace.gone]')

    const shared = workspace({ name: 'shared', myAccess: 'editor' })
    store.upsert(shared)
    expect(itemsOf(createWorkspaceMenu({ ...base, currentId: shared.id })).rename).toBeNull()
  })
})
