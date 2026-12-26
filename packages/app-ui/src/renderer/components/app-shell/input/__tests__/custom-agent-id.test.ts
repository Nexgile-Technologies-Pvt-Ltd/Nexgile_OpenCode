/** The command that Settings, Agents, New agent offers for a name. */
import { expect, test } from 'bun:test'
import { customAgentIdFromName, isValidCustomAgentId } from '../NewCustomAgentDialog'

test('a new agent keeps the letters of its name in its command', () => {
  expect(customAgentIdFromName('Code reviewer')).toBe('code-reviewer')
  expect(customAgentIdFromName('Preis-Prüfer 🎁 <b>')).toBe('preis-prufer-b')
  expect(customAgentIdFromName('望')).toBe('')
  const long = customAgentIdFromName(`${'x'.repeat(63)} yy`)
  expect(long).toBe('x'.repeat(63))
  expect(isValidCustomAgentId(long)).toBe(true)
})
