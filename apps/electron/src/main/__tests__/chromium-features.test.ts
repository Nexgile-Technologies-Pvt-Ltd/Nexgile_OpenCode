/**
 * The Chromium features the app sets before ready (#555): subframe processes are not kept for reuse
 * on macOS and Windows, added to whatever `--enable-features` already holds, never over a
 * person's own setting for the same feature.
 */
import { describe, expect, it } from 'bun:test'
import { APP_CHROMIUM_FEATURES, applyAppChromiumFeatures, featureNameOf, withAppFeatures } from '../chromium-features'

function fakeCommandLine(switches: Record<string, string> = {}) {
  const appended: Array<[string, string | undefined]> = []
  return {
    appended,
    commandLine: {
      getSwitchValue: (name: string) => switches[name] ?? '',
      appendSwitch: (name: string, value?: string) => {
        appended.push([name, value])
        if (value !== undefined) switches[name] = value
      },
    },
  }
}

describe('Chromium features (#555)', () => {
  it('turns the subframe process shutdown delay to 0 seconds', () => {
    expect(APP_CHROMIUM_FEATURES).toContain('SubframeProcessShutdownDelay:delay_seconds/0')
  })

  it('reads the feature name out of every entry form', () => {
    expect(featureNameOf('SubframeProcessShutdownDelay:delay_seconds/0')).toBe('SubframeProcessShutdownDelay')
    expect(featureNameOf(' *Foo<Study.Group:a/1 ')).toBe('Foo')
    expect(featureNameOf('Bar.Group')).toBe('Bar')
    expect(featureNameOf('Baz')).toBe('Baz')
  })

  it('sets --enable-features when there is none', () => {
    const { commandLine, appended } = fakeCommandLine()
    expect(applyAppChromiumFeatures(commandLine)).toBe('SubframeProcessShutdownDelay:delay_seconds/0')
    expect(appended).toEqual([['enable-features', 'SubframeProcessShutdownDelay:delay_seconds/0']])
  })

  it('keeps the features already enabled and adds its own after them', () => {
    const { commandLine } = fakeCommandLine({ 'enable-features': 'Foo, Bar:x/1' })
    expect(applyAppChromiumFeatures(commandLine)).toBe('Foo,Bar:x/1,SubframeProcessShutdownDelay:delay_seconds/0')
  })

  it('leaves a feature the command line already names, enabled or disabled', () => {
    expect(withAppFeatures('SubframeProcessShutdownDelay:delay_seconds/5', '')).toBe('SubframeProcessShutdownDelay:delay_seconds/5')
    expect(withAppFeatures('Foo', 'SubframeProcessShutdownDelay')).toBe('Foo')
    const { commandLine, appended } = fakeCommandLine({ 'disable-features': 'SubframeProcessShutdownDelay' })
    expect(applyAppChromiumFeatures(commandLine)).toBe('')
    expect(appended).toEqual([])
  })
})
