/** BRW-10: the devices a browser session can be, and the media it emulates. */
import { describe, expect, it } from 'bun:test'
import {
  BROWSER_DEVICE_INFO,
  browserDeviceUserAgent,
  describeBrowserDevice,
  describeBrowserMediaState,
  isBrowserDevice,
  isMobileBrowserDevice,
  mergeBrowserMediaState,
} from '../browser-devices'

describe('browser devices (BRW-10)', () => {
  it('are the Coding Agent’s (Playwright’s) phone and tablet', () => {
    expect(BROWSER_DEVICE_INFO.phone).toMatchObject({ model: 'Pixel 7', viewport: { width: 412, height: 839 }, screen: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true })
    expect(BROWSER_DEVICE_INFO.tablet).toMatchObject({ model: 'Galaxy Tab S9', viewport: { width: 640, height: 1024 }, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true })
    expect(isBrowserDevice('phone')).toBe(true)
    expect(isBrowserDevice('watch')).toBe(false)
    expect(isMobileBrowserDevice('desktop')).toBe(false)
    expect(isMobileBrowserDevice(null)).toBe(false)
  })

  it('send Playwright’s Android user agents with the engine’s Chrome', () => {
    expect(browserDeviceUserAgent('phone', '153.0.8010.12')).toBe('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.8010.12 Mobile Safari/537.36')
    expect(browserDeviceUserAgent('tablet', '153.0.8010.12')).toBe('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.8010.12 Safari/537.36')
    expect(browserDeviceUserAgent('desktop', '153.0.8010.12')).toBeUndefined()
  })

  it('are described to the agent', () => {
    expect(describeBrowserDevice('phone')).toBe('This session is a phone (Pixel 7, 412×839, touch).')
    expect(describeBrowserDevice('desktop', { width: 900, height: 700 })).toBe('This session is a desktop (900×700, no touch).')
  })

  it('merge media changes; null gives a feature back, reset all', () => {
    const dark = mergeBrowserMediaState({}, { colorScheme: 'dark', media: 'print' })
    expect(dark).toEqual({ colorScheme: 'dark', media: 'print' })
    expect(describeBrowserMediaState(dark)).toBe('prefers-color-scheme: dark, media type: print')
    expect(mergeBrowserMediaState(dark, { media: null, reducedMotion: 'reduce' })).toEqual({ colorScheme: 'dark', reducedMotion: 'reduce' })
    expect(mergeBrowserMediaState(dark, 'reset')).toEqual({})
    expect(describeBrowserMediaState({})).toBe('')
  })
})
