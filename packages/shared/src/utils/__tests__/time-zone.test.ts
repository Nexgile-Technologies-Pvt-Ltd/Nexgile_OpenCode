/**
 * WEB-12 step 10: zone names as a person reads them. Chromium, WebKit and Electron answer `Asia/Calcutta` in Kolkata;
 * the schedule dialogs and the web's time zone notice store and show `Asia/Kolkata`.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { currentZoneName, localTimeZone } from '../time-zone.ts'

describe('currentZoneName', () => {
  it('gives the current name of a renamed zone and leaves every other name as it is', () => {
    expect(currentZoneName('Asia/Calcutta')).toBe('Asia/Kolkata')
    expect(currentZoneName('Europe/Kiev')).toBe('Europe/Kyiv')
    // the one that only Chromium still has, so a list of zones had two names for one place, by the browser it was opened in (#2528)
    expect(currentZoneName('America/Coral_Harbour')).toBe('America/Atikokan')
    expect(currentZoneName('Asia/Kolkata')).toBe('Asia/Kolkata')
    expect(currentZoneName('UTC')).toBe('UTC')
    expect(currentZoneName('Not/AZone')).toBe('Not/AZone')
  })

  it('each current name is a zone Intl accepts, at the old name\'s offset', () => {
    const at = Date.UTC(2026, 0, 15, 12)
    const offset = (zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).format(at)
    for (const old of ['Asia/Calcutta', 'Asia/Katmandu', 'Europe/Kiev', 'America/Godthab', 'America/Coral_Harbour', 'Pacific/Enderbury']) {
      expect(offset(currentZoneName(old)), old).toBe(offset(old))
    }
  })
})

describe('localTimeZone', () => {
  const real = Intl.DateTimeFormat
  afterEach(() => {
    ;(Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = real
  })
  const answering = (timeZone: string | undefined) => {
    const fake = function () { return { resolvedOptions: () => ({ timeZone }) } } as unknown as typeof Intl.DateTimeFormat
    ;(Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = fake
  }

  it('the zone Intl answers, by its current name', () => {
    answering('Asia/Calcutta')
    expect(localTimeZone()).toBe('Asia/Kolkata')
    answering('Europe/Berlin')
    expect(localTimeZone()).toBe('Europe/Berlin')
  })

  it('null when Intl names no zone or throws', () => {
    answering(undefined)
    expect(localTimeZone()).toBeNull()
    ;(Intl as { DateTimeFormat: unknown }).DateTimeFormat = () => { throw new RangeError('no ICU') }
    expect(localTimeZone()).toBeNull()
  })
})
