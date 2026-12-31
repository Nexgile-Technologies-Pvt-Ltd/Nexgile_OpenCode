/** EVR-1: the service worker asks the platform without its client (it runs without a page): every address that it writes by itself is one of a route. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PushPayload, ROUTES } from '@nexgile/platform-client'

const ID = '00000000-0000-4000-8000-0000000000a1'
const DIR = join(import.meta.dir, '..')
const routes = Object.values(ROUTES) as Array<{ id: string; method: string; path: string }>

test('the addresses in its files are routes of the platform', () => {
  const found = readdirSync(DIR).filter((name) => name.endsWith('.ts')).flatMap((name) => readFileSync(join(DIR, name), 'utf8').match(/'\/api\/v1[^']*'/g) ?? []).map((path) => path.slice(1, -1))
  // the start of an address that a message brought is checked by its own words, below
  expect([...new Set(found)].filter((path) => !routes.some((r) => r.path === path))).toEqual(['/api/v1/orgs/'])
  expect(routes.filter((r) => found.includes(r.path)).map((r) => r.id)).toEqual(expect.arrayContaining(['me.get', 'me.push.get', 'me.push.devices.add', 'push.arrived']))
})

test('an answer goes to the address that the message brought, and that is the one of the route', () => {
  const route = routes.find((r) => r.id === 'orgs.pushMessages.answer')!
  const answers = (to: string) => ({ to, texts: ['Yes', 'No'], said: ['Yes', 'No'], before: 'b', late: 'l', failed: 'f' })
  const message = (to: string) => ({ v: 1, do: 'show', tag: 't', title: 'x', body: 'y', path: '/inbox', again: true, notes: [], over: [], user: ID, at: 1, arrived: 'token', answers: answers(to) })
  expect(PushPayload.safeParse(message(route.path.replace(/:\w+/g, ID))).success).toBe(true)
  expect(PushPayload.safeParse(message(`https://elsewhere.example/api/v1/orgs/${ID}`)).success).toBe(false)
})
