/**
 * WEB-15 step 5: alerts. Only fresh items, only in the leader tab: a toast when the tab is visible, one browser
 * notification when it is hidden and allowed (never for the batched types), its body the subject as text, and
 * breadcrumbs with the kind and type only.
 */
import { describe, expect, test } from 'bun:test'
import { alertKindFor, alertOf, alertSubject, isSaidOn, showBrowserNotification, showsProjectOf, TOAST_ONLY_TYPES, type Alert, type AlertDeps, type NotificationConstructor } from '../alerts'
import type { CenterEvent } from '../stream'
import { item } from './fixtures'

const XSS = '<img src=x onerror=alert(1)>'

function deps(overrides: Partial<AlertDeps> = {}) {
  const toasts: Alert[] = []
  const shown: Alert[] = []
  const crumbs: Array<Record<string, string | number>> = []
  const read: string[] = []
  const d: AlertDeps = {
    isLeader: () => true,
    isPaused: () => false,
    isVisible: () => true,
    browserNotificationsAllowed: () => true,
    shownInApp: type => type !== 'invitation.received',
    describe: i => ({ title: 'A thread needs you', subject: (i.payload as { title?: string }).title ?? null, link: '/inbox' }),
    toast: alert => toasts.push(alert),
    isOnScreen: () => false,
    markRead: i => read.push(i.id),
    browserNotification: alert => {
      shown.push(alert)
      return true
    },
    breadcrumb: (message, data) => crumbs.push({ message, ...data }),
    ...overrides,
  }
  return { d, toasts, shown, crumbs, read }
}

const fresh = (n = 1, overrides = {}): CenterEvent => ({ kind: 'notification', item: item(n, overrides), fresh: true })

describe('alertKindFor', () => {
  test('visible: a toast; hidden and allowed: a browser notification; hidden and not allowed: a toast', () => {
    expect(alertKindFor(fresh(), deps().d)).toBe('toast')
    expect(alertKindFor(fresh(), deps({ isVisible: () => false }).d)).toBe('browser')
    expect(alertKindFor(fresh(), deps({ isVisible: () => false, browserNotificationsAllowed: () => false }).d)).toBe('toast')
  })

  test('hidden where a message of the platform tells of it on this browser: nothing of its own; in front it stays a toast (EVR-1)', () => {
    const toldByPush = (i: { type: string }) => i.type === 'thread.failed'
    const failed = fresh(1, { type: 'thread.failed' })
    expect(alertKindFor(failed, deps({ isVisible: () => false, toldByPush }).d)).toBeNull()
    expect(alertKindFor(failed, deps({ toldByPush }).d)).toBe('toast')
    expect(alertKindFor(fresh(1, { type: 'thread.finished' }), deps({ isVisible: () => false, toldByPush }).d)).toBe('toast')
  })

  test('nothing for a follower tab, an item seen before, a read item, an email-only type or another event', () => {
    expect(alertKindFor(fresh(), deps({ isLeader: () => false }).d)).toBeNull()
    expect(alertKindFor({ kind: 'notification', item: item(1), fresh: false }, deps().d)).toBeNull()
    expect(alertKindFor(fresh(1, { readAt: '2026-12-01T12:00:00.000Z' }), deps().d)).toBeNull()
    expect(alertKindFor(fresh(1, { type: 'invitation.received' }), deps().d)).toBeNull()
    expect(alertKindFor({ kind: 'unread', count: 3 }, deps().d)).toBeNull()
  })

  test("PLT-12's batched types are a toast only, even with the tab hidden", () => {
    expect([...TOAST_ONLY_TYPES].sort()).toEqual(['member.joined', 'thread.finished', 'thread.turn_finished'])
    for (const type of TOAST_ONLY_TYPES) expect(alertKindFor(fresh(1, { type }), deps({ isVisible: () => false }).d)).toBe('toast')
  })
})

describe('alertSubject', () => {
  const globex = { slug: 'globex-dev', name: 'Globex Dev' }

  test('names the space of an item when another one is in front of the person', () => {
    expect(alertSubject('POL', globex, '/o/acme-dev/specs/SHOP', 'globex-dev')).toBe('POL · Globex Dev')
    expect(alertSubject('POL', globex, '/account', 'acme-dev')).toBe('POL · Globex Dev')
    expect(alertSubject('', globex, '/o/acme-dev', null)).toBe('Globex Dev')
  })

  test('says nothing more for the space in front, or for one that the person has left', () => {
    expect(alertSubject('POL', globex, '/o/globex-dev/specs/POL', 'acme-dev')).toBe('POL')
    expect(alertSubject('POL', globex, '/w/01a2', 'globex-dev')).toBe('POL')
    expect(alertSubject('POL', null, '/o/acme-dev', 'acme-dev')).toBe('POL')
    expect(alertSubject('', null, '/o/acme-dev', 'acme-dev')).toBeNull()
  })

  test('a space whose address begins with the same letters is another one', () => {
    expect(alertSubject('POL', globex, '/o/globex-dev-2/specs/POL', null)).toBe('POL · Globex Dev')
  })
})

describe('alertOf', () => {
  test('shows one alert and leaves a breadcrumb with the kind and type only (no title)', () => {
    const visible = deps()
    expect(alertOf(fresh(1, { payload: { title: 'Secret plan' } }), visible.d)).toBe('toast')
    expect(visible.toasts).toHaveLength(1)
    expect(visible.toasts[0]!.subject).toBe('Secret plan')
    expect(visible.crumbs).toEqual([{ message: 'notifications_alert_shown', kind: 'toast', type: 'thread.needs_you' }])
    expect(JSON.stringify(visible.crumbs)).not.toContain('Secret')

    const hidden = deps({ isVisible: () => false })
    expect(alertOf(fresh(), hidden.d)).toBe('browser')
    expect([hidden.shown.length, hidden.toasts.length]).toEqual([1, 0])
  })

  test('while they are paused nothing pops up, with the tab in front or hidden, and the item stays unread', () => {
    for (const isVisible of [true, false]) {
      const at = deps({ isPaused: () => true, isVisible: () => isVisible })
      expect(alertOf(fresh(), at.d)).toBeNull()
      expect([at.toasts, at.shown, at.crumbs, at.read]).toEqual([[], [], [], []])
    }
    // what stands on the screen is read all the same
    const seen = deps({ isPaused: () => true, isOnScreen: () => true })
    alertOf(fresh(), seen.d)
    expect(seen.read).toHaveLength(1)
  })

  test("what a project says while it is on the screen alerts nobody and is read, in any tab; another project's still alerts", () => {
    const at = { pathname: '/o/acme/agents/w/ws-1', search: '?route=projects%2Fproject%2Fshop&ws=cloud' }
    const link = (slug: string) => `/o/acme/agents/w/ws-1?route=${encodeURIComponent(`projects/project/${slug}`)}`
    const watching = (slug: string, overrides: Partial<AlertDeps> = {}) =>
      deps({ describe: () => ({ title: 'The coordinator posted', subject: slug, link: link(slug) }), isOnScreen: (i, l) => isSaidOn(i.type, l, at), ...overrides })

    for (const isLeader of [() => true, () => false]) {
      const shop = watching('shop', { isLeader })
      const event = fresh(1, { type: 'thread.coordinator_posted' })
      expect(alertOf(event, shop.d)).toBeNull()
      expect([shop.toasts.length, shop.shown.length, shop.read]).toEqual([0, 0, [event.kind === 'notification' ? event.item.id : '']])
    }
    const other = watching('bench')
    expect(alertOf(fresh(1, { type: 'thread.coordinator_posted' }), other.d)).toBe('toast')
    expect(other.read).toEqual([])
    // Another area's item is never taken for one of the project
    expect(alertOf(fresh(1, { type: 'member.joined' }), watching('shop').d)).toBe('toast')

    expect(showsProjectOf(link('shop'), { ...at, pathname: '/o/acme/agents/w/ws-2' })).toBe(false)
    expect(showsProjectOf('/o/acme/agents/w/ws-1', { pathname: at.pathname, search: '' })).toBe(false)
    expect(showsProjectOf(null, at)).toBe(false)
  })

  test('a feedback theme that is live or came back alerts nobody whose page of it is open, and is read; every other page and type alerts', () => {
    const link = '/o/acme/specs/SHOP/feedback/themes/THM-4'
    const on = (pathname: string) => deps({ describe: () => ({ title: 'Live', subject: 'SHOP · THM-4', link }), isOnScreen: (i, l) => isSaidOn(i.type, l, { pathname, search: '?tab=1' }) })
    for (const type of ['specs.theme_live.ready', 'specs.theme_live.back']) {
      const open = on(link)
      const event = fresh(4, { type })
      expect(alertOf(event, open.d)).toBeNull()
      expect([open.toasts.length, open.shown.length, open.read]).toEqual([0, 0, [event.kind === 'notification' ? event.item.id : '']])
      for (const elsewhere of ['/o/acme/specs/SHOP/feedback', '/o/acme/specs/SHOP/feedback/themes/THM-40', '/o/acme/specs/OTHER/feedback/themes/THM-4', '/']) {
        const other = on(elsewhere)
        expect(alertOf(event, other.d)).toBe('toast')
        expect(other.read).toEqual([])
      }
    }
    // a comment is not said by the page itself: its panel may be closed
    const comment = on(link)
    expect(alertOf(fresh(4, { type: 'specs.comment.mention' }), comment.d)).toBe('toast')
    expect(comment.read).toEqual([])
    expect(isSaidOn('specs.theme_live.ready', `${link}#case`, { pathname: link, search: '' })).toBe(true)
    expect(isSaidOn('specs.theme_live.ready', null, { pathname: link, search: '' })).toBe(false)
  })

  test('a browser notification the browser refuses falls back to a toast', () => {
    const refused = deps({ isVisible: () => false, browserNotification: () => false })
    expect(alertOf(fresh(), refused.d)).toBe('toast')
    expect(refused.toasts).toHaveLength(1)
  })
})

describe('showBrowserNotification', () => {
  function fakeNotification(permission = 'granted') {
    const made: Array<{ title: string; options: { body: string; tag: string }; closed: boolean; onclick: (() => void) | null }> = []
    const api = class {
      static permission = permission
      onclick: (() => void) | null = null
      closed = false
      constructor(title: string, options: { body: string; tag: string }) {
        made.push(this as never)
        Object.assign(this, { title, options })
      }
      close() {
        this.closed = true
      }
    }
    return { api: api as unknown as NotificationConstructor, made }
  }

  test('one notification tagged by id, the subject as its body (text, never markup); a click closes it and opens the item', () => {
    const { api, made } = fakeNotification()
    let clicked = 0
    const alert: Alert = { item: item(7), title: 'A thread needs you', subject: XSS, link: null }
    expect(showBrowserNotification(api, alert, () => clicked++)).toBe(true)
    expect(made).toHaveLength(1)
    expect(made[0]!.title).toBe('A thread needs you')
    expect(made[0]!.options).toEqual({ body: XSS, tag: `nexgile-notification-${item(7).id}` })
    made[0]!.onclick!()
    expect(made[0]!.closed).toBe(true)
    expect(clicked).toBe(1)
  })

  test('no API, permission not granted, or a constructor that throws: false', () => {
    const alert: Alert = { item: item(1), title: 't', subject: null, link: null }
    expect(showBrowserNotification(undefined, alert, () => undefined)).toBe(false)
    expect(showBrowserNotification(fakeNotification('default').api, alert, () => undefined)).toBe(false)
    const throwing = Object.assign(
      function () {
        throw new TypeError('Illegal constructor')
      },
      { permission: 'granted' },
    ) as unknown as NotificationConstructor
    expect(showBrowserNotification(throwing, alert, () => undefined)).toBe(false)
  })
})
