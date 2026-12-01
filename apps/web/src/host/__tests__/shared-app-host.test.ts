/**
 * The host the shared app is mounted with (WEB-05): the web host's API and capabilities, the web logger and crash
 * reporter, and the workspace page's menu and role, which `useWorkspaceAccess()` reads.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { Workspace } from '@nexgile/platform-client'
import { installAppHost, resetAppHostForTests, useWorkspaceAccess } from '@/host'
import type { HostCapabilities, HostWorkspaceMenu } from '@/host/types'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { roleChanged, sharedAppHost, workspaceAccessOf } from '../shared-app-host'
import { webCrashReporter, webLogger } from '../shell-host'

const web = { api: { probe: true } as unknown as ElectronAPI, capabilities: { kind: 'web' } as unknown as HostCapabilities }
const menu: HostWorkspaceMenu = { useItems: () => ({ items: [], allHref: '/o/acme/agents', newHref: null }) }

afterEach(() => resetAppHostForTests())

describe('sharedAppHost', () => {
  test('the web host\'s API and capabilities, the web logger and crash reporter, posix files', () => {
    const host = sharedAppHost(web)
    expect(host).toEqual({ api: web.api, capabilities: web.capabilities, logger: webLogger, crash: webCrashReporter, filesPlatform: 'posix' })
    expect('workspaceMenu' in host).toBe(false)
    expect('workspaceAccess' in host).toBe(false)
  })

  test('the workspace page\'s menu and the person\'s role reach the shared app', () => {
    const host = sharedAppHost(web, { workspaceMenu: menu, workspaceAccess: 'viewer' })
    expect(host.workspaceMenu).toBe(menu)
    expect(host.workspaceAccess).toBe('viewer')
    installAppHost(host)
    expect(useWorkspaceAccess()).toBe('viewer')
  })

  test('without a role the shared app reads the owner (the development runner page, as on the desktop)', () => {
    installAppHost(sharedAppHost(web, { workspaceMenu: menu }))
    expect(useWorkspaceAccess()).toBe('owner')
  })
})

describe('workspaceAccessOf', () => {
  test('owner, editor and viewer pass as they are; manage, a missing or an unknown value give none', () => {
    expect((['owner', 'editor', 'viewer'] as const).map(a => workspaceAccessOf(a))).toEqual(['owner', 'editor', 'viewer'])
    expect(workspaceAccessOf('manage')).toBeUndefined()
    expect(workspaceAccessOf(undefined)).toBeUndefined()
    expect(workspaceAccessOf('admin' as unknown as Workspace['myAccess'])).toBeUndefined()
  })
})

describe('roleChanged (step 5: the role read again after a reconnect)', () => {
  test('before the shared app ran, or with no answer yet, nothing has changed', () => {
    expect(roleChanged(null, 'viewer', true)).toBe(false)
    expect(roleChanged('viewer', undefined, false)).toBe(false)
  })

  test('the same role is no change; another role, or one the page cannot show (manage, none), is', () => {
    expect(roleChanged('viewer', 'viewer', true)).toBe(false)
    expect(roleChanged('owner', 'owner', true)).toBe(false)
    expect(roleChanged('viewer', 'editor', true)).toBe(true)
    expect(roleChanged('editor', 'viewer', true)).toBe(true)
    expect(roleChanged('owner', undefined, true)).toBe(true)
  })
})
