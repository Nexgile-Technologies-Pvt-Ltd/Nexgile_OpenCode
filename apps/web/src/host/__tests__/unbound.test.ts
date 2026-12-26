/** The host of Cowork before a workspace runs (`unbound.ts`): what it offers, and what it says when asked for more. */
import { describe, expect, test } from 'bun:test'
import { availableSettings } from '@/host/settings-pages'
import { SETTINGS_PAGES } from '@nexgile/app-ui/shared/settings-registry'
import { setupI18n } from '@nexgile/shared/i18n'
import { createUnboundWebHost } from '../unbound'

setupI18n()

describe('createUnboundWebHost', () => {
  test('offers only the settings that need no workspace (#1811)', () => {
    const { capabilities } = createUnboundWebHost()
    expect(availableSettings(SETTINGS_PAGES, capabilities).map(page => page.id)).toEqual(['app', 'appearance', 'input', 'shortcuts'])
    // Everything else stays the web host's
    expect(capabilities.kind).toBe('web')
    expect(capabilities.isMethodAvailable('getSessions')).toBe(false)
  })

  test("refuses a workspace's data with the reason for the person", async () => {
    const { client } = createUnboundWebHost(() => 'Your workspace starts with your first message.')
    expect(await client.invoke('sessions:get')).toEqual([])
    await expect(client.invoke('artifacts:list')).rejects.toMatchObject({ code: 'NO_WORKSPACE', message: 'Your workspace starts with your first message.' })
  })
})
