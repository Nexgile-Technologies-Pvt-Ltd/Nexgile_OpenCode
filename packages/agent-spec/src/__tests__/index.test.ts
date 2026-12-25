import { expect, test } from 'bun:test'
import { PACKAGE_FORMAT } from '@nexgile/agent-spec'

test('the format has a name and a version', () => {
  expect(PACKAGE_FORMAT).toMatch(/^nexgile\.agents\/v[1-9]\d*$/)
})
