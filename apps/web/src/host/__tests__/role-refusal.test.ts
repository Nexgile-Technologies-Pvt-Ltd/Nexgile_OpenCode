/** The words of a role's refusal follow the role the call needs, by the gateway's own message (`role-refusal.ts`). */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { CLOUD_RIGHTS } from '@nexgile/shared/protocol/cloud-rights'
import { decideRequest } from '../../../../platform-api/src/modules/gateway/channel-policy'
import { VIEW_ONLY_TOAST_ID } from '../create-web-host'
import { isAboutRight, refusedForRole, roleRefusalKey } from '../role-refusal'
import { FakePage, setupHost } from './fakes'

setupI18n()

const refusedBy = (channel: string, role: 'viewer' | 'editor') => {
  const decision = decideRequest(channel, { role, rights: CLOUD_RIGHTS }, [])
  if (decision.allow) throw new Error(`${channel} is allowed to ${role}`)
  return Object.assign(new Error(decision.message), { code: decision.code })
}

describe('a refusal for the role in the workspace', () => {
  test('an editor reads that only the owner may change it, a viewer that they can only view', () => {
    expect(roleRefusalKey('theme:setWorkspaceColorTheme', refusedBy('theme:setWorkspaceColorTheme', 'editor'))).toBe('cloud.workspace.ownerOnlyRefused')
    expect(roleRefusalKey('sessions:sendMessage', refusedBy('sessions:sendMessage', 'viewer'))).toBe('cloud.workspace.viewOnlyRefused')
    expect(roleRefusalKey('browser-pane:navigate', refusedBy('browser-pane:navigate', 'viewer'))).toBe('cloud.workspace.viewOnlyRefused')
    // The runner's guard, and a refusal without a text
    expect(roleRefusalKey('x', new Error('theme:setWorkspaceColorTheme needs the owner role in this workspace'))).toBe('cloud.workspace.ownerOnlyRefused')
    expect(roleRefusalKey('x', undefined)).toBe('cloud.workspace.viewOnlyRefused')
  })

  test('a right that the person\'s own roles lack has its own words, whoever refuses', () => {
    const rights = CLOUD_RIGHTS.filter((right) => right !== 'cowork.merge' && right !== 'cowork.comment' && right !== 'cowork.threads.start')
    for (const [channel, args] of [['threads:prAction', ['w', 'p', 't', 'merge_it']], ['threads:toggleReaction', []], ['sessions:sendMessage', []]] as const) {
      const decision = decideRequest(channel, { role: 'editor', rights }, args)
      if (decision.allow) throw new Error(`${channel} is allowed`)
      expect(roleRefusalKey(channel, new Error(decision.message))).toBe('cloud.workspace.rightRefused')
      // the page says the same without asking
      expect(refusedForRole(channel, { role: 'editor', rights }, args)).toMatchObject({ message: decision.message, code: 'FORBIDDEN_ROLE' })
    }
    // the runner's guard (apps/cloud-runner/src/channel-guard.ts)
    expect(isAboutRight(new Error('threads:prAction needs a right that this person does not have (cowork.merge)'))).toBe(true)
    for (const other of [undefined, null, 'text', new Error('Eddie Editor has this browser: only they can use it now.'), new Error('Your workspace role cannot use this channel (it needs owner).')]) expect(isAboutRight(other)).toBe(false)
  })

  test('the page refuses what the gateway refuses, and nothing else', () => {
    for (const role of ['viewer', 'editor', 'owner'] as const) {
      for (const rights of [undefined, CLOUD_RIGHTS, ['cowork.threads.start'], []] as const) {
        for (const [channel, entry] of Object.entries(CLOUD_CHANNELS)) {
          if (entry.host !== 'runner' || entry.status !== 'available' || entry.kind !== 'invoke' || entry.callers === 'platform') continue
          const decision = decideRequest(channel, { role, rights: rights ?? CLOUD_RIGHTS }, [])
          const refused = refusedForRole(channel, { role, ...(rights ? { rights } : {}) }, [])
          expect([channel, role, rights, refused === null]).toEqual([channel, role, rights, decision.allow])
          if (!decision.allow) expect(refused!.message).toBe(decision.message)
        }
      }
    }
    // nothing is known of the person: the gateway decides
    expect(refusedForRole('sessions:sendMessage', { rights: [] }, [])).toBeNull()
  })

  test('the browser\'s own refusals have their own text: no notice says that the owner can only view', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    const refuse = (message: string) => { client.invoke = (() => Promise.reject(Object.assign(new Error(message), { code: 'FORBIDDEN_ROLE' }))) as typeof client.invoke }
    refuse('Take over this browser to use it: the agent drives it until then.')
    await expect(api.browserPane.navigate('pane', 'http://localhost:8123')).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    refuse('Eddie Editor has this browser: only they can use it now.')
    await expect(api.browserPane.reload('pane')).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts).toEqual([])
    refuse('Your workspace role cannot use this channel (it needs owner).')
    await expect(api.setWorkspaceColorTheme('ws', null)).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts).toEqual([expect.objectContaining({ id: VIEW_ONLY_TOAST_ID, kind: 'error', message: i18n.t('cloud.workspace.ownerOnlyRefused') })])
  })
})
