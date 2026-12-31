/** EVR-1: what the page of the notifications says of messages on phones and computers, in every state of it. */
import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import type { PushDevice, PushState } from '@nexgile/platform-client'
import { NOTIFICATION_TYPES_PUBLIC } from '@nexgile/platform-client'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import type { DeviceIs } from '../../../push/device'
import type { PushSnapshot } from '../../../push/store'
import { DevicesCard } from '../DevicesCard'
import { InstallCard } from '../InstallCard'
import { KindsCard } from '../KindsCard'
import { QuietCard, ShowsCard } from '../QuietCard'

const noop = () => undefined
const NOW = new Date(2027, 0, 5, 12, 0).getTime()
const at = (hour: number, minute = 0, day = 5) => new Date(2027, 0, day, hour, minute).toISOString()
const text = (element: ReactElement) => textOf(render(element)).replace(/\u202f/g, ' ')
const computer: DeviceIs = { kind: 'computer', system: 'linux', browser: 'chrome' }
const phone: DeviceIs = { kind: 'phone', system: 'android', browser: 'chrome' }
const iphone: DeviceIs = { kind: 'phone', system: 'ios', browser: 'app' }
const device = (over: Partial<PushDevice> = {}): PushDevice => ({ id: 'd1', ...computer, isThis: true, allowedAt: at(8), lastSentAt: null, lastArrivedAt: null, pausedUntil: null, ended: null, ...over })
const settings: NonNullable<PushState['settings']> = { quiet: true, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'Europe/Berlin', shows: 'waits' }
const snap = (devices: PushDevice[], over: Partial<PushSnapshot> = {}): PushSnapshot => ({ status: 'ready', state: { isOn: true, publicKey: 'B', devices, settings, orgs: [] }, here: devices.some((d) => d.isThis && !d.ended) ? 'on' : 'off', allowing: false, problem: null, tries: {}, ending: [], savedRound: 0, ...over })
const devices = (s: PushSnapshot, is: DeviceIs = computer) => h(DevicesCard, { snap: s, device: is, now: NOW, onAllow: noop, onTry: noop, onEnd: noop })

describe('Your devices', () => {
  test('each says what it is and what it did last', () => {
    const list = text(devices(snap([
      device(),
      device({ id: 'd2', isThis: false, ...phone, lastSentAt: at(9, 41), lastArrivedAt: at(9, 41) }),
      device({ id: 'd3', isThis: false, ...iphone, lastSentAt: at(9, 41), lastArrivedAt: at(9, 40) }),
      device({ id: 'd4', isThis: false, kind: 'tablet', system: 'other', browser: 'other', allowedAt: at(8, 0, 1), lastArrivedAt: at(8, 0, 3), ended: { why: 'unanswered', at: at(3) } }),
      device({ id: 'd5', isThis: false, system: 'windows', browser: 'edge', pausedUntil: at(14) }),
      device({ id: 'd6', isThis: false, system: 'macos', browser: 'safari', allowedAt: at(8, 0, 2) }),
    ])))
    expect(list).toContain('This computer, Chrome Allowed today')
    expect(list).toMatch(/Phone, Android Last message 9:41 AM, arrived/)
    expect(list).toMatch(/Phone, iOS Last message 9:41 AM, not arrived yet/)
    expect(list).toMatch(/Tablet Has not answered since [^T]*3[^T]*Taken off/)
    expect(list).toMatch(/Computer, Edge, Windows Paused until 2:00 PM/)
    expect(list).toMatch(/Computer, Safari, macOS Allowed on [^T]*2/)
  })

  test('two buttons for each device that is on, named for it; none for one that was taken off', () => {
    const markup = render(devices(snap([device(), device({ id: 'd2', isThis: false, ...phone, ended: { why: 'signed_out', at: at(9) } })])))
    expect(markup).toContain('aria-label="Try: This computer, Chrome"')
    expect(markup).toContain('aria-label="End: This computer, Chrome"')
    expect(markup.match(/data-push-end=/g)).toHaveLength(1)
    expect(markup.match(/data-push-try=/g)).toHaveLength(1)
  })

  test.each([
    ['sending', 'A message is on its way'],
    ['arrived', 'The message arrived.'],
    ['sent', 'It may be off.'],
    ['gone', 'was taken off'],
    ['later', 'Try again later.'],
    ['failed', 'could not be sent'],
  ] as const)('"Try": %s', (state, says) => {
    expect(text(devices(snap([device()], { tries: { d1: state } })))).toContain(says)
  })

  test('this one is to be allowed: a button in the words of the device', () => {
    expect(text(devices(snap([])))).toContain('Allow on this computer')
    expect(text(devices(snap([])))).toContain('No device gets messages yet.')
    expect(text(devices(snap([]), phone))).toContain('Allow on this phone')
    expect(render(devices(snap([], { allowing: true })))).toMatch(/<button[^>]*disabled=""[^>]*>Allowing…/)
    // one that is allowed has no such button
    expect(render(devices(snap([device()])))).not.toContain('data-push-allow')
  })

  test.each([
    ['blocked', 'This browser blocks messages'],
    ['install_first', 'only to an app on the Home Screen'],
    ['unsupported', 'has no messages for pages that are closed'],
  ] as const)('where it cannot be allowed the page says why, without a button: %s', (here, says) => {
    const markup = render(devices(snap([], { here }), iphone))
    expect(textOf(markup)).toContain(says)
    expect(markup).not.toContain('data-push-allow-button')
  })

  test.each([
    ['closed', 'You closed the question'],
    ['no_service', 'did not get an address'],
    ['unknown_service', 'a service that Nexgile does not know'],
    ['failed', 'could not be allowed'],
  ] as const)('what went wrong is said beside the button: %s', (problem, says) => {
    expect(render(devices(snap([], { problem })))).toMatch(new RegExp(`role="alert"[^>]*>[^<]*${says}`))
  })
})

describe('What reaches you', () => {
  const card = (rows: Parameters<typeof KindsCard>[0]['rows'] = [], own: string | null = null) => h(KindsCard, { id: 'k', rows, types: NOTIFICATION_TYPES_PUBLIC, own, onChange: noop })
  test('a table of the four kinds and the three places, each switch with a name', () => {
    const markup = render(card())
    expect(markup.match(/role="checkbox"/g)).toHaveLength(12)
    expect(markup).toContain('aria-label="Phone and computer: A question or a step waits"')
    expect(textOf(markup)).not.toContain('Settings of its own')
  })
  test('one that stands between says so, with the line that explains it', () => {
    const type = NOTIFICATION_TYPES_PUBLIC.find((info) => info.push === 'waits')!.type
    const markup = render(card([{ orgId: null, type, channel: 'push', enabled: false }], 'Acme Dev'))
    expect(markup).toMatch(/aria-checked="mixed"[^>]*aria-describedby="k-some"/)
    expect(markup).toContain('id="k-some"')
    expect(textOf(markup)).toContain('Settings of its own, further down: Acme Dev')
  })
})

describe('Quiet hours, and what a message shows', () => {
  test('on: the times, the weekend and the time zone; the zone of this browser is offered when it is another', () => {
    const markup = render(h(QuietCard, { settings, onSave: noop, mine: 'Asia/Tokyo' }))
    expect(markup).toContain('value="19:00"')
    expect(markup).toContain('value="07:30"')
    expect(textOf(markup)).toContain('Use Asia/Tokyo')
    expect(text(h(QuietCard, { settings, onSave: noop, mine: 'Europe/Berlin' }))).not.toContain('Use ')
  })
  test('off: only the switch', () => {
    const markup = render(h(QuietCard, { settings: { ...settings, quiet: false }, onSave: noop, mine: null }))
    expect(markup).not.toContain('type="time"')
    expect(textOf(markup)).toContain('Off: messages come at any time.')
  })
  const shows = (limits: Array<'waits' | 'line'>, limited = '') => render(h(ShowsCard, { shows: 'line', limits, limited, wording: {}, onSave: noop }))
  test('the organisation allows both: the person’s choice stands', () => {
    expect(shows(['line'])).toContain('data-push-shows="line"')
    expect(textOf(shows(['line']))).toContain('Your organisation allows both')
  })
  test('only one of their organisations allows less: it is named, and the choice counts for the others', () => {
    expect(shows(['line', 'waits'], 'Globex Dev')).toContain('data-push-shows="line"')
    expect(textOf(shows(['line', 'waits'], 'Globex Dev'))).toContain('Always only that something waits: Globex Dev')
  })
  test('all of them allow less: the first is chosen, and the other cannot be', () => {
    const markup = shows(['waits'], 'Acme Dev')
    expect(markup).toContain('data-push-shows="waits"')
    expect(markup).toMatch(/<input[^>]*disabled=""[^>]*value="line"|<input[^>]*value="line"[^>]*disabled=""/)
    expect(textOf(markup)).toContain('Your organisation allows only that something waits')
  })
})

describe('Put the app on your phone', () => {
  const card = (state: Parameters<typeof InstallCard>[0]['state'], is: DeviceIs) => render(h(InstallCard, { state, device: is, onInstall: noop }))
  test('on a computer: how on both phones, and this computer by a button or by hand', () => {
    const can = textOf(card('can', computer))
    expect(can).toContain('Install app')
    expect(can).toContain('Add to Home Screen')
    expect(can).toContain('Install on this computer')
    expect(textOf(card('by_hand', computer))).toContain('at the end of the address bar')
    expect(textOf(card('by_hand', { ...computer, system: 'macos', browser: 'safari' }))).toContain('Add to Dock')
    expect(textOf(card('by_hand', { ...computer, browser: 'firefox' }))).toContain('Firefox puts no apps on a computer')
    expect(card('by_hand', computer)).not.toContain('data-push-install-button')
  })
  test('on a phone only what counts there', () => {
    expect(textOf(card('by_hand', iphone))).not.toContain('Install app')
    expect(textOf(card('by_hand', phone))).not.toContain('Home Screen')
    expect(textOf(card('can', phone))).toContain('Install on this phone')
    expect(textOf(card('app', phone))).toContain('The app is on this phone.')
    expect(card('app', phone)).not.toContain('data-push-install-button')
  })
})
