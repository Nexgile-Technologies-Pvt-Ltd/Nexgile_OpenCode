import { describe, expect, it } from 'bun:test'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { sameSidesKey } from '../same-sides'

describe('sameSidesKey', () => {
  it('tells a file that only moved from an empty one and from one with new permissions', () => {
    expect(sameSidesKey({ status: 'renamed', origPath: 'CODE_STYLE.md' }, '# Style')).toBe('sourceControl.renamedOnly')
    expect(sameSidesKey({ status: 'added' }, '')).toBe('sourceControl.emptyFile')
    expect(sameSidesKey({ status: 'modified' }, '#!/bin/sh')).toBe('sourceControl.sameContent')
  })

  it('names texts that exist', () => {
    for (const key of ['renamedOnly', 'emptyFile', 'sameContent']) expect((en as Record<string, string>)[`sourceControl.${key}`]).toContain('{{file}}')
  })
})
