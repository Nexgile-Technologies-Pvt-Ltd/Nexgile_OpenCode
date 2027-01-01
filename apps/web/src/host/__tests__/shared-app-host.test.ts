/**
 * The host the shared app is mounted with (WEB-05): the web host's API and capabilities, the web logger and crash
 * reporter, and the workspace page's menu and role, which `useWorkspaceAccess()` reads.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { Workspace } from '@nexgile/platform-client'
import { hostRoleAllows, installAppHost, resetAppHostForTests, useRoleAllows, useSharedWorkspace, useWorkspaceAccess } from '@/host'
import { answerOf } from '@/host/test/hook-answer'
import type { HostCapabilities, HostWorkspaceMenu } from '@/host/types'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { channelMinRole, GOAL_GUIDE, roleChanged, sharedAppHost, standingKey, workspaceAccessOf } from '../shared-app-host'
import { WEB_HOTKEY_DEFAULTS } from '../hotkey-defaults'
import { webCrashReporter, webLogger } from '../shell-host'

const web = { api: { probe: true } as unknown as ElectronAPI, capabilities: { kind: 'web' } as unknown as HostCapabilities }
const menu: HostWorkspaceMenu = { useItems: () => ({ items: [], allHref: '/o/acme/agents', newHref: null }) }

afterEach(() => resetAppHostForTests())

describe('sharedAppHost', () => {
  test('the web host\'s API and capabilities, the web logger and crash reporter, posix files, the web shortcuts', () => {
    const host = sharedAppHost(web)
    expect(host).toEqual({ api: web.api, capabilities: web.capabilities, logger: webLogger, crash: webCrashReporter, filesPlatform: 'posix', hotkeyDefaults: WEB_HOTKEY_DEFAULTS, goalGuide: GOAL_GUIDE })
    expect('workspaceMenu' in host).toBe(false)
    expect('workspaceAccess' in host).toBe(false)
  })

  test('the workspace page\'s menu and the person\'s role reach the shared app', () => {
    const host = sharedAppHost(web, { workspaceMenu: menu, workspaceAccess: 'viewer' })
    expect(host.workspaceMenu).toBe(menu)
    expect(host.workspaceAccess).toBe('viewer')
    installAppHost(host)
    expect(answerOf(useWorkspaceAccess)).toBe('viewer')
  })

  test('the signed-in person\'s user id reaches the shared app as the runner\'s member id (WEB-08); none without one', () => {
    expect(sharedAppHost(web, { workspaceAccess: 'editor', memberId: 'user-1' }).memberId).toBe('user-1')
    expect('memberId' in sharedAppHost(web, { workspaceAccess: 'editor' })).toBe(false)
  })

  test('without a role the shared app reads the owner (the development runner page, as on the desktop)', () => {
    installAppHost(sharedAppHost(web, { workspaceMenu: menu }))
    expect(answerOf(useWorkspaceAccess)).toBe('owner')
    expect(answerOf(useSharedWorkspace)).toBe(false)
    expect(answerOf(() => useRoleAllows('sources:delete'))).toBe(true)
  })
})

describe('the Sources screens\' controls follow RUN-10\'s roles (WEB-16 step 6, D11)', () => {
  const allows = (role: 'owner' | 'editor' | 'viewer', channel: string) => hostRoleAllows(sharedAppHost(web, { workspaceAccess: role }), channel)

  test('each channel\'s lowest role is RUN-10\'s', () => {
    expect(channelMinRole('sources:delete')).toBe('owner')
    expect(channelMinRole('oauth:start')).toBe('editor')
    expect(channelMinRole('sources:get')).toBe('viewer')
    expect(channelMinRole('not-a-channel')).toBeUndefined()
  })

  test('a viewer reads; an editor signs in to a source that exists; only the owner adds, deletes and installs', () => {
    const owner = ['sources:delete', 'sources:setToolPermission', 'catalog:install', 'mcpConfig:install', 'mcpConfig:marketplaceInstall', 'marketplaces:add', 'catalog:addRegistry', 'oauth:revoke', 'settings:setMcpApprovedEnvVars', 'mcpConfig:projectDecide']
    const editor = ['oauth:start', 'oauth:complete', 'oauth:cancel', 'oauth:status', 'sources:saveCredentials', 'mcpConfig:serverStart']
    const viewer = ['sources:get', 'catalog:list', 'cloud-workspace:check-egress']
    for (const channel of owner) expect([allows('owner', channel), allows('editor', channel), allows('viewer', channel)]).toEqual([true, false, false])
    for (const channel of editor) expect([allows('owner', channel), allows('editor', channel), allows('viewer', channel)]).toEqual([true, true, false])
    for (const channel of viewer) expect([allows('owner', channel), allows('editor', channel), allows('viewer', channel)]).toEqual([true, true, true])
    installAppHost(sharedAppHost(web, { workspaceAccess: 'editor' }))
    expect(answerOf(() => useRoleAllows('oauth:start'))).toBe(true)
    expect(answerOf(() => useRoleAllows('sources:delete'))).toBe(false)
    expect(answerOf(useSharedWorkspace)).toBe(true)
  })

  test('without an installed host (a screen\'s own test) every control shows, as on the desktop', () => {
    resetAppHostForTests()
    expect(answerOf(() => useRoleAllows('sources:delete'))).toBe(true)
    expect(answerOf(useSharedWorkspace)).toBe(false)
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
    expect(roleChanged('viewer', '', false)).toBe(false)
  })

  test('the same role is no change; another role, or one the page cannot show (manage, none), is', () => {
    expect(roleChanged('viewer', 'viewer', true)).toBe(false)
    expect(roleChanged('owner', 'owner', true)).toBe(false)
    expect(roleChanged('viewer', 'editor', true)).toBe(true)
    expect(roleChanged('editor', 'viewer', true)).toBe(true)
    expect(roleChanged('owner', '', true)).toBe(true)
  })

  test('the rights of own roles count too: one more or one less loads the page again, another order does not come from the platform', () => {
    const with_ = (myRights?: Workspace['myRights']) => standingKey({ myAccess: 'editor', ...(myRights && { myRights }) })
    expect([standingKey(null), standingKey({ myAccess: 'manage' }), standingKey({ myAccess: 'viewer' }), with_()]).toEqual(['', '', 'viewer', 'editor'])
    expect(roleChanged(with_(['cowork.comment']), with_(['cowork.comment']), true)).toBe(false)
    expect(roleChanged(with_(['cowork.comment', 'cowork.approve']), with_(['cowork.comment']), true)).toBe(true)
    // the last right went, or every right came: neither is the same as a role alone
    expect(roleChanged(with_([]), with_(), true)).toBe(true)
  })
})
