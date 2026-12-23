/** RPL-8: the text of a feature that is taken, under the name that it has in the target. */
import { describe, expect, test } from 'bun:test'
import { copyOf } from '../make.ts'

describe('copyOf', () => {
  test('the first heading gets the new name, and nothing else changes', () => {
    expect(copyOf('# Till\n\nText.\n\n# Till\n', 'Checkout')).toBe('# Checkout\n\nText.\n\n# Till\n')
    expect(copyOf('\ufeff\n  \n#\tTill  \r\nText.\r\n', 'Checkout')).toBe('\ufeff\n  \n# Checkout\r\nText.\r\n')
    expect(copyOf('---\nowner: x\n---\n\n# Till\n', 'Checkout')).toBe('---\nowner: x\n---\n\n# Checkout\n')
  })
  test('a text that does not begin with one gets it', () => {
    expect(copyOf('## Overview\n\n# Till\n', 'Checkout')).toBe('# Checkout\n\n## Overview\n\n# Till\n')
    expect(copyOf('', 'Checkout')).toBe('# Checkout\n\n')
    expect(copyOf('#Till\n', 'Checkout')).toBe('# Checkout\n\n#Till\n')
  })
  test('a name with what a replacement reads as a pattern, or over two lines', () => {
    expect(copyOf('# Till\n', "$& $1 $' costs")).toBe("# $& $1 $' costs\n")
    expect(copyOf('# Till\n', ' Check\nout ')).toBe('# Check out\n')
  })
})
