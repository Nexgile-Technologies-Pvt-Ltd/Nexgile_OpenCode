/** Preference lookup (PLT-12 steps 3 and 11): organisation row, then the global row, then the default; mandatory email. */
import { describe, expect, test } from 'bun:test'
import { checkPreferenceItems, decodeListCursor, encodeListCursor } from '../inbox.ts'
import { channelEnabled, uuidArray, type PreferenceRow } from '../preferences.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-00000000000a'
const OTHER = '0195d8a4-6c1e-7a00-8000-00000000000b'
const U = '0195d8a4-6c1e-7a00-8000-0000000000aa'
const row = (o: Partial<PreferenceRow>): PreferenceRow => ({ userId: U, orgId: null, type: 'thread.finished', channel: 'email', enabled: true, ...o })

describe('channelEnabled', () => {
  test('the catalogue default when the person set nothing', () => {
    expect(channelEnabled('thread.finished', 'email', ORG, [])).toBe(false)
    expect(channelEnabled('thread.finished', 'in_app', ORG, [])).toBe(true)
    expect(channelEnabled('thread.needs_you', 'email', ORG, [])).toBe(true)
  })

  test('the global row wins over the default; the organisation’s row wins over both; other organisations do not count', () => {
    expect(channelEnabled('thread.finished', 'email', ORG, [row({ enabled: true })])).toBe(true)
    expect(channelEnabled('thread.finished', 'email', ORG, [row({ enabled: true }), row({ orgId: ORG, enabled: false })])).toBe(false)
    expect(channelEnabled('thread.finished', 'email', ORG, [row({ orgId: ORG, enabled: true }), row({ enabled: false })])).toBe(true)
    expect(channelEnabled('thread.finished', 'email', ORG, [row({ orgId: OTHER, enabled: true })])).toBe(false)
    // another type's or channel's row does not count either
    expect(channelEnabled('thread.finished', 'email', ORG, [row({ type: 'thread.failed', enabled: true }), row({ channel: 'in_app', enabled: true })])).toBe(false)
  })

  test('a mandatory type always sends its email; its in-app channel follows the switches', () => {
    expect(channelEnabled('invitation.received', 'email', ORG, [row({ type: 'invitation.received', enabled: false }), row({ type: 'invitation.received', orgId: ORG, enabled: false })])).toBe(true)
    expect(channelEnabled('invitation.received', 'in_app', ORG, [])).toBe(false)
  })
})

describe('checkPreferenceItems', () => {
  test('unknown types and email off for a mandatory type are refused, naming the item', () => {
    expect(checkPreferenceItems([{ type: 'thread.finished', channel: 'email', enabled: true }])).toEqual([])
    expect(checkPreferenceItems([{ type: 'invitation.received', channel: 'email', enabled: true }])).toEqual([])
    expect(checkPreferenceItems([{ type: 'invitation.received', channel: 'in_app', enabled: false }])).toEqual([])
    expect(checkPreferenceItems([
      { type: 'thread.finished', channel: 'email', enabled: true },
      { type: 'invitation.received', channel: 'email', enabled: false },
      { type: 'no.such_type', channel: 'in_app', enabled: true },
    ])).toEqual([
      { path: 'body.items.1.enabled', message: 'Email for invitation.received cannot be turned off.' },
      { path: 'body.items.2.type', message: 'Unknown notification type "no.such_type".' },
    ])
  })
})

describe('helpers', () => {
  test('list cursors round-trip; anything else is refused', () => {
    const c = { createdAt: new Date('2026-11-30T10:00:00.000Z'), id: '0195d8a4-6c1e-7a00-8000-000000000001' }
    expect(decodeListCursor(encodeListCursor(c))).toEqual(c)
    expect(decodeListCursor(undefined)).toBeNull()
    for (const bad of ['x', Buffer.from('nope|x').toString('base64url'), Buffer.from('2026-11-30T10:00:00Z|not-an-id').toString('base64url')]) expect(decodeListCursor(bad)).toBeNull()
  })

  test('uuidArray: a Postgres array literal of ids only', () => {
    expect(uuidArray([ORG, OTHER])).toBe(`{${ORG},${OTHER}}`)
    expect(uuidArray([])).toBe('{}')
    expect(() => uuidArray(["x'}"])).toThrow('not an id')
  })
})
