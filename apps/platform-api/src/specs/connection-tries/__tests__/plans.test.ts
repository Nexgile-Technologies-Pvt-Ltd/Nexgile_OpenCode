/**
 * SWI-2 (#2272): the steps of every connection, as data: most of them check themselves, each has at most one question, and there are words for
 * whatever the page can say of them. A step or a word that somebody adds and forgets there makes this red.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONNECTION_TRY_COSTS, CONNECTION_TRY_WRONGS, KNOWLEDGE_CONNECTION_PROBLEMS, TRY_PLACES } from '@nexgile/platform-client'
import { TRY_PLANS } from '../plans.ts'

const root = join(import.meta.dir, '../../../../../..')
const texts = JSON.parse(readFileSync(join(root, 'packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
/** As the page has them (`apps/web/src/specs/connection-tries/tries-model.ts`). */
const familyOf = (place: string) => (/meet/.test(place) ? 'meetings' : place === 'recordings' || place === 'mail' ? place : place === 'slack' || place === 'teams' ? 'threads' : 'folders')
const knowledge = join(import.meta.dir, '../../../knowledge')
const sources = readdirSync(knowledge, { recursive: true })
  .map(String)
  .filter((f) => /(^|[\\/])try\.ts$/.test(f))
  .map((f) => readFileSync(join(knowledge, f), 'utf8'))

describe('the steps', () => {
  test('one plan for each place, in the order of the page, each with different steps', () => {
    expect(TRY_PLANS.map((p) => p.place)).toEqual([...TRY_PLACES])
    for (const { place, steps, minutes, needs, cost } of TRY_PLANS) {
      expect([place, new Set(steps.map((s) => s.id)).size]).toEqual([place, steps.length])
      expect([place, minutes >= 5 && minutes <= 60, needs.length >= 1 && needs.length <= 8, CONNECTION_TRY_COSTS.includes(cost)]).toEqual([place, true, true, true])
    }
  })
  test('at least 70 of 100 check themselves, and each place asks the person one question', () => {
    const steps = TRY_PLANS.flatMap((p) => p.steps)
    const own = steps.filter((s) => s.check).length
    console.log(`[swi-2] ${own} of ${steps.length} steps check themselves (${Math.round((100 * own) / steps.length)} %)`)
    expect(own / steps.length).toBeGreaterThanOrEqual(0.7)
    for (const { place, steps: its } of TRY_PLANS) expect([place, its.filter((s) => !s.check).length]).toEqual([place, 1])
  })
})

describe('the page has words for', () => {
  const missing = (keys: readonly string[]) => keys.filter((key) => !texts[key] && !texts[`${key}_other`])
  test('each step: what it is, and what to press here', () =>
    expect(missing(TRY_PLANS.flatMap(({ place, steps }) => steps.flatMap(({ id }) => ['title', 'here'].map((part) => `specs.tries.step.${familyOf(place)}.${id}.${part}`))))).toEqual([]))
  // recordings and emails begin on a machine of ours
  test('each system that is connected says first what to do over there', () => expect(missing(TRY_PLANS.filter((p) => p.place !== 'recordings' && p.place !== 'mail').map(({ place, steps }) => `specs.tries.there.${place}.${steps[0]!.id}`))).toEqual([]))
  test('no step that is not there', () => {
    // a system has words of its own for a step that is another thing there (`OWN_STEPS` of the web app)
    const known = new Set(TRY_PLANS.flatMap(({ place, steps }) => steps.flatMap(({ id }) => [...[familyOf(place), place].flatMap((words) => [`specs.tries.step.${words}.${id}.title`, `specs.tries.step.${words}.${id}.here`]), `specs.tries.there.${place}.${id}`])))
    expect(Object.keys(texts).filter((key) => /^specs\.tries\.(step|there)\.\w+\.\w/.test(key) && !known.has(key))).toEqual([])
  })
  test('what is needed, its name and what it costs', () =>
    expect(missing([...TRY_PLANS.flatMap((p) => p.needs.map((need) => `specs.tries.need.${need}`)), ...TRY_PLACES.flatMap((p) => [`specs.tries.place.${p}`, `specs.tries.system.${p}`]), ...CONNECTION_TRY_COSTS.flatMap((c) => [`specs.tries.cost.${c}`, `specs.tries.costs.${c}`])])).toEqual([]))
  test('everything that can go wrong', () => {
    const problems = new Set<string>(KNOWLEDGE_CONNECTION_PROBLEMS)
    expect(missing(CONNECTION_TRY_WRONGS.filter((w) => !problems.has(w) || w === 'place_invalid').map((w) => `specs.tries.wrong.${w}`))).toEqual([])
  })
  test('every number that a step sees', () => {
    const counted = new Set(sources.flatMap((s) => [...s.matchAll(/(?:passed|failed|waiting)\((?:'\w+', )?\{([^}]*)\}/g)].flatMap((m) => [...m[1]!.matchAll(/(\w+)(?=:)/g)].map((k) => k[1]!))))
    expect(counted.size).toBeGreaterThan(10)
    expect(missing([...counted].map((what) => `specs.tries.seen.${what}`))).toEqual([])
  })
})
