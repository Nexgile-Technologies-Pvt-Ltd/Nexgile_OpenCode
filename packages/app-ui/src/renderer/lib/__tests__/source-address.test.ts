import { expect, test } from 'bun:test'
import { sourceAddressLabelKey } from '../source-address'

test('a folder source has a location, the others a URL (#1233)', () => {
  expect(sourceAddressLabelKey('local')).toBe('common.location')
  expect(sourceAddressLabelKey('mcp')).toBe('common.url')
  expect(sourceAddressLabelKey('api')).toBe('common.url')
})
