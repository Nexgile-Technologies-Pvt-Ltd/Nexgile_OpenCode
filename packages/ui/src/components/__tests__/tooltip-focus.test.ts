import { describe, expect, it } from 'bun:test'
import { focusShowsTooltip } from '../tooltip'

describe('focusShowsTooltip', () => {
  it('follows the browser: a focus that shows its ring (the keyboard) shows the tooltip, one after a click does not', () => {
    const asked: string[] = []
    const button = (visible: boolean) => ({ matches: (selector: string) => { asked.push(selector); return visible } })
    expect(focusShowsTooltip(button(true))).toBe(true)
    expect(focusShowsTooltip(button(false))).toBe(false)
    expect(asked).toEqual([':focus-visible', ':focus-visible'])
  })

  it('shows it where the browser does not know the selector', () => {
    expect(focusShowsTooltip({ matches: () => { throw new SyntaxError('unknown pseudo-class') } })).toBe(true)
  })
})
