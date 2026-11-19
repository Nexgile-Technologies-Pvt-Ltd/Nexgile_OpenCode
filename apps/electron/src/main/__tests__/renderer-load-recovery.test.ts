import { describe, expect, it } from 'bun:test'
import { ERR_ABORTED, shouldRecoverRendererLoad } from '../renderer-load-recovery'

describe('shouldRecoverRendererLoad', () => {
  it('recovers when the window\'s own document fails to load', () => {
    expect(shouldRecoverRendererLoad(-6, true)).toBe(true) // ERR_FILE_NOT_FOUND
    expect(shouldRecoverRendererLoad(-102, true)).toBe(true) // ERR_CONNECTION_REFUSED (dev server not up)
  })

  it('leaves a frame inside the window alone (an artifact frame whose srcdoc was replaced)', () => {
    expect(shouldRecoverRendererLoad(ERR_ABORTED, false)).toBe(false)
    expect(shouldRecoverRendererLoad(-6, false)).toBe(false)
  })

  it('leaves an aborted load of the window alone: another navigation took over', () => {
    expect(shouldRecoverRendererLoad(ERR_ABORTED, true)).toBe(false)
  })
})
