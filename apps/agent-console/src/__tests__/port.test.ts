/** `bun run agents:dev` serves the sources of the Console one by one, and leaves some addresses to the Runtime. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { API_ROUTES } from '../api/routes.ts'
import { OF_THE_RUNTIME } from '../port.ts'

/** A page always has a question behind its address, such as `/connect?area=…`. */
const isOfTheRuntime = (address: string) => OF_THE_RUNTIME.some((start) => `${address}?`.startsWith(start))

test('the development server gives every source itself, and leaves every route to the Runtime', () => {
  const sources = [...new Bun.Glob('**/*.{ts,tsx,css,json}').scanSync(join(import.meta.dir, '..'))].map((file) => `/${file.replaceAll('\\', '/')}`)
  expect(sources).toContain('/api/client.ts')
  expect(sources.filter(isOfTheRuntime)).toEqual([])
  // where agents of other platforms ask is no route of the Console, and its address names this server all the same
  expect(isOfTheRuntime('/a2a/finance/refund/.well-known/agent-card.json')).toBe(true)
  // the page of people without an account is a built one of the Runtime, with its script and its colours beside it
  expect(['/talk/finance/help', '/assets/talk-CBm6XZ21.js'].map(isOfTheRuntime)).toEqual([true, true])
  expect(Object.values(API_ROUTES).filter(({ path }) => !isOfTheRuntime(path))).toEqual([])
})
