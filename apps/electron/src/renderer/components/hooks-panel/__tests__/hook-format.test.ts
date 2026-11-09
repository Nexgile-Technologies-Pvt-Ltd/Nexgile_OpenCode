import { describe, expect, it } from 'bun:test'
import { confirmOptionValue, confirmOptionsText, parseConfirmOptionsField } from '../hook-format'

describe('confirm options field (E7-5)', () => {
  it('parses labels, Label=value pairs and drops duplicates', () => {
    expect(parseConfirmOptionsField('')).toEqual([])
    expect(parseConfirmOptionsField('Unit tests=unit, All tests ,  , Lint=lint, Again=unit')).toEqual([
      { label: 'Unit tests', value: 'unit' },
      { label: 'All tests', value: 'all-tests' },
      { label: 'Lint', value: 'lint' },
    ])
    expect(parseConfirmOptionsField('Deploy=env=prod')).toEqual([{ label: 'Deploy', value: 'env=prod' }])
  })

  it('round-trips through the one-line text', () => {
    const options = [{ label: 'Unit tests', value: 'unit' }, { label: 'All tests', value: 'all-tests' }]
    expect(confirmOptionsText(options)).toBe('Unit tests=unit, All tests')
    expect(parseConfirmOptionsField(confirmOptionsText(options))).toEqual(options)
    expect(confirmOptionValue('  Ship it! ')).toBe('ship-it')
  })
})
