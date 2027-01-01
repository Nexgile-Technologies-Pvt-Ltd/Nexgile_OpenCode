import { describe, expect, it } from 'bun:test'
import type { PhonesState, PhoneState } from '@nexgile/shared/protocol'
import { degrees, languageName, phoneNumber, shownPhone, systemName } from '../phone-view'

const phone = (over: Partial<PhoneState> = {}): PhoneState => ({ id: 'phone-1', system: 'android-15', status: 'running', size: { width: 1080, height: 2400 }, isTurned: false, isDark: false, hasNetwork: true, language: 'en-US', ...over })
const phones = (...all: PhoneState[]): PhonesState => ({ status: 'ready', phones: all })

describe('which phone a chat’s panel shows', () => {
  const [one, two] = [phone({ agentSessionId: 's1' }), phone({ id: 'phone-2', agentSessionId: 's2' })]
  it('the one its agent uses, whatever another chat does', () => {
    expect(shownPhone(phones(one, two), undefined, 's2')?.id).toBe('phone-2')
    expect(shownPhone(phones(one, two), undefined, 's1')?.id).toBe('phone-1')
  })
  it('the one that the person chose, until it is gone', () => {
    expect(shownPhone(phones(one, two), 'phone-1', 's2')?.id).toBe('phone-1')
    expect(shownPhone(phones(two), 'phone-1', 's2')?.id).toBe('phone-2')
  })
  it('without one of its own: one that no agent uses, else the first; none where none runs', () => {
    expect(shownPhone(phones(one, phone({ id: 'phone-2' })), undefined, 's3')?.id).toBe('phone-2')
    expect(shownPhone(phones(one, two), undefined, 's3')?.id).toBe('phone-1')
    expect(shownPhone(phones(), undefined, 's1')).toBeUndefined()
  })
})

describe('its words', () => {
  it('system and number', () => {
    expect([systemName(phone()), systemName(phone({ system: 'android-11' }))]).toEqual(['Android 15', 'Android 11'])
    expect([phoneNumber(phone()), phoneNumber(phone({ id: 'phone-2' }))]).toEqual([1, 2])
  })
  it('a language in the language of the page; one that is not offered with its place; a tag that is none as it is', () => {
    expect([languageName('de-DE', true, 'en'), languageName('de-DE', true, 'de'), languageName('de-AT', false, 'en')]).toEqual(['German', 'Deutsch', 'German (Austria)'])
    expect(languageName('not a tag', false, 'en')).toBe('not a tag')
  })
  it('degrees with a point or a comma, inside the limit', () => {
    expect([degrees(' 52.52 ', 90), degrees('13,405', 180), degrees('-33.86', 90), degrees('0', 90), degrees('+90', 90)]).toEqual([52.52, 13.405, -33.86, 0, 90])
    for (const wrong of ['', '91', '-90.1', '1.2.3', '1e1', 'NaN', '52° 31', '.5', '1234']) expect(degrees(wrong, 90)).toBeNull()
  })
})
