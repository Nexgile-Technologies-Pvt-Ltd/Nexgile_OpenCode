import { expect, test } from 'bun:test'
import { ADK_COMMAND } from '@nexgile/adk'

test('the command can be typed in every shell', () => {
  expect(ADK_COMMAND).toMatch(/^[a-z][a-z-]*[a-z]$/)
})
