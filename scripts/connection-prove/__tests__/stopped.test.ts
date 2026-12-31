/** A check that comes to an end at any request, against the copy of every system (RDY-3): nothing of it is left there, or it is named. */
import { afterAll, describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import type { LeftBehind, Made } from '@nexgile/agent-connectors/proof'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'
import { copyWorld } from './copies-world.ts'
import { placesIn } from '../../../infra/dev/connection-copies/marks.ts'

const world = await copyWorld()
afterAll(() => world.stop())

/**
 * At so many requests of a system, evenly over the whole check. `MOST=1000` tries every one: do that after a change of a round. The systems with the longest
 * rounds need more time for that than one test has: `PART=2/4` takes every fourth of them, from the second on.
 */
const MOST = Number(process.env.MOST ?? 4)
const [PART, OF] = (process.env.PART ?? '1/1').split('/').map(Number) as [number, number]

const plain = (text: string) => text.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
/** Some things have no name but the mark, and every other text begins with it. */
const isNamed = (text: string, name: string): boolean => (/\d$/.test(name) ? new RegExp(`${name}(?! \\w)`).test(text) : text.includes(name))
type AsUsual = ReadonlySet<string>
/** What lies in something that is gone went with it. */
const IN_GONE = /\([^)]*\b(?:is_|in_)?(?:deleted|trashed|trash)=(?:true|set)\b|\([^)]*status=trashed\b/
/** What nobody can delete there, such as a pull request, is closed by a whole check: what a check has written in it stays in it. */
const inClosed = (place: string, usual: AsUsual): boolean => {
  const closed = /^.*?\([^)]*(?:state=closed|closed=yes)[^)]*\)/.exec(place)?.[0]
  return closed !== undefined && [...usual].some((one) => one.startsWith(closed))
}
/** What lies there otherwise than after a whole check, and nobody has said so. */
const unsaid = (name: string, left: readonly LeftBehind[], usual: AsUsual): string[] =>
  placesIn(world.apps, name).filter(({ place, text, around }) => !usual.has(place) && !IN_GONE.test(place) && !inClosed(place, usual) && !left.some((said) => [text, ...around].some((one) => isNamed(plain(one), said.name)))).map(({ place, text }) => `${place}: ${text.slice(0, 200)}`)

async function whole(name: string): Promise<{ requests: number; usual: AsUsual }> {
  world.reset()
  let requests = 0
  const { run } = await world.check(name, { around: (go) => (requests++, go()) })
  // whose account it is was asked before anything is made
  requests = 0
  const { report } = await run()
  // what nobody can take away has to be named each time
  return { requests, usual: new Set(placesIn(world.apps, name).filter(({ text, around }) => !report.left.some((said) => [text, ...around].some((one) => isNamed(plain(one), said.name)))).map(({ place }) => place)) }
}

/** The program is gone at this request: the copy has it or not, and nobody hears the answer. Then somebody starts it again. */
async function killed(name: string, at: number, moment: 'before' | 'after', usual: AsUsual): Promise<string[]> {
  world.reset()
  let count = -1_000
  let isDead = false
  let made: readonly Made[] = []
  const died = Promise.withResolvers<void>()
  const { run } = await world.check(name, {
    around: async (go) => {
      if (isDead) return new Promise<never>(() => {})
      if (++count !== at) return go()
      isDead = true
      if (moment === 'after') await go()
      died.resolve()
      return new Promise<never>(() => {})
    },
    journal: { write: async (all) => { if (!isDead) made = structuredClone(all) } },
  })
  count = 0
  await Promise.race([run(), died.promise])
  world.later(120_000)
  const { check } = await world.check(name)
  const { left } = await check.takenAway(made)
  return unsaid(name, left, usual)
}
/** Somebody presses Ctrl+C at this request. */
async function stopped(name: string, at: number, usual: AsUsual): Promise<string[]> {
  world.reset()
  let count = -1_000
  const stop = new AbortController()
  const { run } = await world.check(name, { signal: stop.signal, around: (go) => { if (++count === at) stop.abort(); return go() } })
  count = 0
  const { report } = await run()
  return unsaid(name, report.left, usual)
}

/** What a round makes and no program can look for, such as a post in the name of a person at LinkedIn. After a failure nobody can say whether it is there, and the report names it. */
const UNSEEN: Readonly<Record<string, string>> = { linkedin: 'write-post' }
/** The system does what this request asks for, and answers with a failure of its own. It goes on, and nothing of that is said to be a difference. */
async function broke(name: string, at: number, usual: AsUsual): Promise<string[]> {
  world.reset()
  let count = -1_000
  const { run } = await world.check(name, {
    around: async (go) => {
      const isIt = ++count === at
      const answer = await go()
      return isIt ? new Response('{"error":"Interner Fehler"}', { status: 500, headers: { 'content-type': 'application/json' } }) : answer
    },
  })
  count = 0
  const { report } = await run()
  // nobody can say whether these are done, so nobody asks for them again. An action that only the check has says it by saying nothing
  const system = COPIES[name]!.system ?? name
  const { tidies = {} } = await ROUNDS[system]!()
  // and what costs something is not asked for a second time either, and says so
  const costs = (action: string) => APPS[system]!.actions[action]?.asks_first?.some(({ because }) => because === 'costs') === true
  const isOnce = (action: string) => UNSEEN[system] === action || costs(action) || (APPS[system]!.actions[action] ?? { repeat: tidies[action]?.repeat ?? 'never' }).repeat === 'never'
  return [...unsaid(name, report.left, usual), ...report.results.filter((one) => one.state === 'differs' && !isOnce(one.name)).map((one) => `${one.name}: ${JSON.stringify(one.differences)}`)]
}

describe.each(Object.keys(COPIES))('%s', (name) => {
  test('ended at any request, nothing is there that nobody names', async () => {
    const { requests, usual } = await whole(name)
    const step = Math.max(1, Math.ceil(requests / MOST))
    const found: Record<string, string[]> = {}
    for (let at = 1 + (PART - 1) * step; at <= requests; at += step * OF) {
      for (const [how, does] of [['killed before', () => killed(name, at, 'before', usual)], ['killed after', () => killed(name, at, 'after', usual)], ['stopped', () => stopped(name, at, usual)], ['broke', () => broke(name, at, usual)]] as const) {
        if (process.env.SAYS) console.log(name, how, at)
        const there = await does()
        if (there.length > 0) found[`${how} request ${at} of ${requests}`] = there
      }
    }
    expect(found).toEqual({})
  }, MOST > 100 ? 7_200_000 : 900_000)
})
