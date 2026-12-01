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

  test("reads the tab's workspace cache; All workspaces is the Agents home; New workspace only for roles that may create", () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const ws = workspace({ name: 'cached' })
    store.upsert(ws)
    for (const role of ['owner', 'admin', 'editor'] as const) {
      const answer = itemsOf(createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', role, currentId: ws.id, store, translate }))
      expect(answer.items.map(i => i.name)).toEqual(['cached'])
      expect(answer.allHref).toBe('/o/acme-dev/agents')
      expect(answer.newHref).toBe('/o/acme-dev/agents/new')
    }
    const viewer = itemsOf(createWorkspaceMenu({ orgId: IDS.acme, orgSlug: 'acme-dev', role: 'viewer', currentId: ws.id, store, translate }))
    expect(viewer.newHref).toBeNull()
  })

  test('Account and Sign out are offered only when the page passes them (WEB-05)', () => {
    const store = new WorkspacesStore({ client: neverCalled, orgId: IDS.acme })
    const ws = workspace({ name: 'cached' })
    store.upsert(ws)
    const base = { orgId: IDS.acme, orgSlug: 'acme-dev', role: 'editor' as const, currentId: ws.id, store, translate }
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
})
