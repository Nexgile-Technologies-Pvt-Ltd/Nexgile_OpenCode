import { expect, test } from 'bun:test'
import { agentSays } from '../says.ts'

const title = (value: string) => agentSays({ id: 'a', title: value })?.title

test('a title with 200 characters stands there whole, also with emoji, and a longer one is cut after a whole character', () => {
  const longest = `🚚 مرحبا <b>${'ä'.repeat(188)}!`
  expect([...longest].length).toBe(200)
  expect(title(longest)).toBe(longest)
  expect(title('🚚'.repeat(200))).toBe('🚚'.repeat(200))
  expect(title(`a${'🚚'.repeat(300)}`)).toBe(`a${'🚚'.repeat(199)}`)
})
