import { describe, expect, it } from 'bun:test'
import { controlHasFocus, shiftTabCyclesPermissionMode } from '../tab-focus'

const element = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable })

describe('whose key Tab is', () => {
  it('the app\'s only while nothing has the focus: from a control it goes to the next control', () => {
    expect(controlHasFocus(null)).toBe(false)
    expect(controlHasFocus(element('BODY'))).toBe(false)
    expect(controlHasFocus(element('html'))).toBe(false)
    for (const tag of ['BUTTON', 'A', 'INPUT', 'DIV']) expect(controlHasFocus(element(tag))).toBe(true)
  })

  it('Shift+Tab changes the permission mode in the message box and with nothing focused, and else goes back', () => {
    expect(shiftTabCyclesPermissionMode(element('DIV', true))).toBe(true)
    expect(shiftTabCyclesPermissionMode(element('BODY'))).toBe(true)
    expect(shiftTabCyclesPermissionMode(null)).toBe(true)
    expect(shiftTabCyclesPermissionMode(element('BUTTON'))).toBe(false)
    expect(shiftTabCyclesPermissionMode(element('INPUT'))).toBe(false)
  })
})
