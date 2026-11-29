/**
 * Notifications in a browser (WEB-02 step 7, `../methods/notifications.ts`): permission states,
 * hidden tab only, `tag`, click navigation, the per-browser switches, storage errors ignored, and
 * the browsers where the constructor is missing or throws.
 */
import { describe, expect, test } from 'bun:test'
import { createWebNotifications, NOTIFICATIONS_KEY } from '../methods/notifications'
import type { WebHostMethodContext } from '../methods/types'
import { fakeNotificationApi, FakePage } from './fakes'

function setup(permission: NotificationPermission | null = 'granted', behaviour: { throws?: boolean; askAnswer?: NotificationPermission } = {}) {
  const page = new FakePage()
  const fake = permission ? fakeNotificationApi(permission, behaviour) : null
  page.notification = fake?.api
  page.hidden = true
  const logged: string[] = []
  const notifications = createWebNotifications(page, message => logged.push(message))
  const api = notifications.methods({} as WebHostMethodContext) as Required<ReturnType<typeof notifications.methods>>
  return { page, fake, logged, notifications, api }
}

describe('showNotification', () => {
  test('granted, switch on, tab hidden: one notification with the body and the session as its tag', async () => {
    const { api, fake } = setup()
    await api.showNotification('Session finished', 'The reply is ready', 'w1', 's1')
    expect(fake!.shown).toHaveLength(1)
    expect(fake!.shown[0]!.title).toBe('Session finished')
    expect(fake!.shown[0]!.options).toEqual({ body: 'The reply is ready', tag: 's1' })
  })

  test('a click focuses the tab, closes the notification and tells the navigate listeners', async () => {
    const { api, fake, page } = setup()
    const seen: unknown[] = []
    const off = api.onNotificationNavigate(data => seen.push(data))
    await api.showNotification('Done', 'body', 'w1', 's1')
    fake!.shown[0]!.onclick!(new Event('click'))
    expect(page.focused).toBe(1)
    expect(fake!.shown[0]!.closed).toBe(true)
    expect(seen).toEqual([{ workspaceId: 'w1', sessionId: 's1' }])
    off()
    await api.showNotification('Again', 'body', 'w1', 's2')
    fake!.shown[1]!.onclick!(new Event('click'))
    expect(seen).toHaveLength(1)
  })

  test('nothing while the tab is visible', async () => {
    const { api, fake, page } = setup()
    page.hidden = false
    await api.showNotification('Done', 'body', 'w1', 's1')
    expect(fake!.shown).toEqual([])
  })

  test('nothing without permission (denied or not asked yet), and showing never asks', async () => {
    for (const permission of ['denied', 'default'] as const) {
      const { api, fake } = setup(permission)
      await api.showNotification('Done', 'body', 'w1', 's1')
      expect(fake!.shown).toEqual([])
      expect(fake!.asked).toEqual([])
    }
  })

  test('the master switch and the type switch, as the desktop checks them', async () => {
    const { api, fake } = setup()
    await api.setNotificationTypeEnabled('success', false)
    await api.showNotification('Done', 'body', 'w1', 's1', 'success')
    expect(fake!.shown).toHaveLength(0)
    // A call that names no type only follows the master switch
    await api.showNotification('Done', 'body', 'w1', 's1')
    expect(fake!.shown).toHaveLength(1)
    await api.setNotificationsEnabled(false)
    await api.showNotification('Done', 'body', 'w1', 's1')
    expect(fake!.shown).toHaveLength(1)
  })

  test('no Notification in this browser: nothing shown, nothing thrown, state unsupported', async () => {
    const { api, notifications } = setup(null)
    await expect(api.showNotification('Done', 'body', 'w1', 's1')).resolves.toBeUndefined()
    expect(notifications.state()).toBe('unsupported')
    await expect(api.setNotificationsEnabled(true)).resolves.toBeUndefined()
  })

  test('a constructor that throws (Chrome on Android): nothing thrown, logged once, state unsupported after', async () => {
    const { api, notifications, logged } = setup('granted', { throws: true })
    expect(notifications.state()).toBe('granted')
    await expect(api.showNotification('Done', 'body', 'w1', 's1')).resolves.toBeUndefined()
    await expect(api.showNotification('Done', 'body', 'w1', 's2')).resolves.toBeUndefined()
    expect(notifications.state()).toBe('unsupported')
    expect(logged).toHaveLength(1)
  })

  test('a page whose Notification getter throws counts as unsupported', async () => {
    const page = new FakePage()
    page.notificationApi = () => { throw new Error('SecurityError') }
    const notifications = createWebNotifications(page, () => {})
    expect(notifications.state()).toBe('unsupported')
    const api = notifications.methods({} as WebHostMethodContext)
    await expect(api.showNotification!('t', 'b', 'w', 's')).resolves.toBeUndefined()
  })
})

describe('the switches (nexgile.web.notifications.v1)', () => {
  test('default as the desktop: everything on', async () => {
    const { api } = setup()
    expect(await api.getNotificationsEnabled()).toBe(true)
    const types = await api.getNotificationTypes()
    expect(Object.values(types).every(Boolean)).toBe(true)
  })

  test('kept in this browser and read back by another page of it', async () => {
    const { api, page } = setup()
    await api.setNotificationsEnabled(false)
    await api.setNotificationTypeEnabled('success', false)
    expect(JSON.parse(page.storageArea!.data.get(NOTIFICATIONS_KEY)!)).toMatchObject({ enabled: false, types: { success: false } })
    const again = createWebNotifications(page, () => {}).methods({} as WebHostMethodContext)
    expect(await again.getNotificationsEnabled!()).toBe(false)
    expect((await again.getNotificationTypes!())['success']).toBe(false)
  })

  test('an unknown type is refused', async () => {
    const { api } = setup()
    await expect(api.setNotificationTypeEnabled('nope' as never, true)).rejects.toThrow('Unknown notification type')
  })

  test('a broken stored value reads as the defaults', async () => {
    const { page } = setup()
    page.storageArea!.data.set(NOTIFICATIONS_KEY, '{not json')
    const api = createWebNotifications(page, () => {}).methods({} as WebHostMethodContext)
    expect(await api.getNotificationsEnabled!()).toBe(true)
  })

  test('storage refused: the switches hold for this page and nothing throws', async () => {
    const { api, page } = setup()
    page.storageArea!.refuse = true
    await expect(api.setNotificationsEnabled(false)).resolves.toBeUndefined()
    expect(await api.getNotificationsEnabled()).toBe(false)
    await api.setNotificationTypeEnabled('success', false)
    expect((await api.getNotificationTypes())['success']).toBe(false)
  })

  test('no storage at all (a private window that refuses it) works the same', async () => {
    const { api, page } = setup()
    page.storageArea = null
    await api.setNotificationsEnabled(false)
    expect(await api.getNotificationsEnabled()).toBe(false)
  })
})

describe('permission', () => {
  test('turning the switch on asks the browser once, from that call, before anything is awaited', async () => {
    const { api, fake, notifications } = setup('default')
    const asking = api.setNotificationsEnabled(true)
    // Asked synchronously, inside the click's call stack
    expect(fake!.asked).toHaveLength(1)
    await asking
    expect(notifications.state()).toBe('granted')
    await api.setNotificationsEnabled(true)
    expect(fake!.asked).toHaveLength(1)
  })

  test('turning it off, or on with permission already decided, never asks', async () => {
    for (const permission of ['granted', 'denied'] as const) {
      const { api, fake } = setup(permission)
      await api.setNotificationsEnabled(false)
      await api.setNotificationsEnabled(true)
      expect(fake!.asked).toEqual([])
    }
  })

  test('a "no" to the question: the switch stays on and the state says blocked', async () => {
    const { api, notifications } = setup('default', { askAnswer: 'denied' })
    await api.setNotificationsEnabled(true)
    expect(await api.getNotificationsEnabled()).toBe(true)
    expect(notifications.state()).toBe('denied')
  })

  test('the state for Settings > App', () => {
    expect(setup('granted').notifications.state()).toBe('granted')
    expect(setup('denied').notifications.state()).toBe('denied')
    expect(setup('default').notifications.state()).toBe('default')
    expect(setup(null).notifications.state()).toBe('unsupported')
  })

  test('nothing asks on load: making the host and reading the switches never asks', async () => {
    const { api, fake } = setup('default')
    await api.getNotificationsEnabled()
    await api.getNotificationTypes()
    await api.showNotification('t', 'b', 'w', 's')
    expect(fake!.asked).toEqual([])
  })
})
