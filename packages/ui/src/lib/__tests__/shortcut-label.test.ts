import { describe, expect, it } from 'bun:test'
import { isApplePlatform, modShortcut } from '../shortcut-label'

describe('shortcut labels follow the computer', () => {
  it('names ⌘ on a Mac and Ctrl on Windows and Linux', () => {
    expect(modShortcut('+', 'MacIntel')).toBe('⌘+')
    expect(modShortcut('0', 'Win32')).toBe('Ctrl+0')
    expect(modShortcut('−', 'Linux x86_64')).toBe('Ctrl+−')
    expect(isApplePlatform('iPad')).toBe(true)
    expect(isApplePlatform('Win32')).toBe(false)
  })
})
