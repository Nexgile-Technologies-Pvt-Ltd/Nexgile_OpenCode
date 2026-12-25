import { describe, expect, test } from 'bun:test'
import { TextVersion } from '../useTextVersion'

describe('the version a save of one text names', () => {
  test('is that of the page while the text is not edited', () => {
    const version = new TextVersion()
    expect(version.of({ text: 'a', version: 1 }, false)).toBe(1)
    expect(version.of({ text: 'b', version: 2 }, false)).toBe(2)
  })

  test('stays the one from before somebody else changed the text, so the save is refused', () => {
    const version = new TextVersion()
    version.of({ text: 'a', version: 1 }, false)
    expect(version.of({ text: 'a', version: 1 }, true)).toBe(1)
    expect(version.of({ text: 'b', version: 2 }, true)).toBe(1)
    expect(version.of({ text: 'b', version: 3 }, true)).toBe(1)
    // the editor is closed: the next edit starts from the words that the page shows now
    expect(version.of({ text: 'b', version: 3 }, false)).toBe(3)
    expect(version.of({ text: 'b', version: 3 }, true)).toBe(3)
  })

  test('goes with the page when another field changed, so the save is taken', () => {
    const version = new TextVersion()
    version.of({ text: 'a', version: 1 }, true)
    expect(version.of({ text: 'a', version: 4 }, true)).toBe(4)
    expect(version.of({ text: 'b', version: 5 }, true)).toBe(4)
  })
})
