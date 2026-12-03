/**
 * WEB-08: OPS-16's terminal switch. While `cloud.terminal` is off the runner stops the terminals; once it is on again
 * a terminal the page finds stopped starts again by itself, once per turn off, whether or not its panel was open. One
 * found running settles it, so a terminal the person ends afterwards stays ended. Nothing restarts on its own on a page
 * that never saw the switch off (the desktop).
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { noteTerminalSwitchedOff, resetTerminalSwitchForTests, resumeAfterSwitch, settleTerminalSwitch } from '../terminal-switch'

beforeEach(() => resetTerminalSwitchForTests())

describe('the terminal switch', () => {
  test('a page that never saw the switch off restarts nothing (the desktop, an ended shell)', () => {
    expect(resumeAfterSwitch('s1')).toBe(false)
  })

  test('stopped by the switch: started again once per turn off, each terminal on its own', () => {
    noteTerminalSwitchedOff()
    expect(resumeAfterSwitch('s1')).toBe(true)
    expect(resumeAfterSwitch('s1')).toBe(false)
    expect(resumeAfterSwitch('s2')).toBe(true)
    // Off again later: once more
    noteTerminalSwitchedOff()
    expect(resumeAfterSwitch('s1')).toBe(true)
    expect(resumeAfterSwitch('s1')).toBe(false)
  })

  test('found running after the switch: ending it later is the person\'s, and stays ended', () => {
    noteTerminalSwitchedOff()
    settleTerminalSwitch('s1')
    expect(resumeAfterSwitch('s1')).toBe(false)
  })
})
