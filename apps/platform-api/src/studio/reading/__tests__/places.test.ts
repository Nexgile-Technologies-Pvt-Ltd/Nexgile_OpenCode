import { describe, expect, test } from 'bun:test'
import { ROUTES, STUDIO_MAP_LIMITS, STUDIO_PACKAGE_WORK, STUDIO_PIPELINE_LIMITS, STUDIO_RULE_SETS_LIMITS, STUDIO_RULE_TRY_LIMITS, STUDIO_RULE_PAPERS_LIMITS, STUDIO_RULES_PERIOD_LIMITS, type AnyRouteDef } from '@nexgile/platform-client'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import { ApiError } from '../../../http/errors.ts'
import { createPackagePlaces, needPlace, READS_PACKAGES, WAIT_MS, withPlaces, type PackagePlaces, type PlaceOf } from '../places.ts'
import { TIMEOUT_MS } from '../pool.ts'

/** Somebody who takes a place, says so, and keeps it until `leave`. */
function visit(places: PackagePlaces, came: string[], name: string, of: Partial<PlaceOf> = {}) {
  const [orgId = 'a', userId = name] = name.split(' ')
  const work = Promise.withResolvers<void>()
  const over = places.hold({ orgId, userId, ...of }, async () => {
    came.push(name)
    await work.promise
    return name
  })
  over.catch(() => {})
  return { over, leave: async () => (work.resolve(), await over) }
}
const moment = () => Bun.sleep(1)

describe('places for requests that read whole packages', () => {
  test('4 of 10 connections: 2 for an organisation, 1 for a person, and none is taken twice', async () => {
    const places = createPackagePlaces({ connections: 10 })
    const came: string[] = []
    const visits = ['a ann', 'a ann', 'a bob', 'a cem', 'b dan', 'b eva', 'c fin'].map((name) => visit(places, came, name))
    await moment()
    expect([came, places.taken, places.waiting]).toEqual([['a ann', 'a bob', 'b dan', 'b eva'], 4, 3])
    // a has a place less than its share now, and c has none at all: c is first, although two of a wait longer
    await visits[0]!.leave()
    await moment()
    expect(came.slice(4)).toEqual(['c fin'])
    await visits[2]!.leave()
    await moment()
    // both of a have none, so it is the one who waits longest
    expect(came.slice(5)).toEqual(['a ann'])
    await visits[4]!.leave()
    await moment()
    expect(came.slice(6)).toEqual(['a cem'])
    await Promise.all(visits.map((one) => one.leave()))
    expect([places.taken, places.waiting]).toEqual([0, 0])
  })

  test('one person who asks a hundred times does not stop a colleague', async () => {
    const places = createPackagePlaces({ connections: 20 })
    const came: string[] = []
    const many = Array.from({ length: 100 }, () => visit(places, came, 'a ann'))
    const colleague = visit(places, came, 'a bob')
    await moment()
    expect(came).toEqual(['a ann', 'a ann', 'a bob'])
    await colleague.leave()
    await Promise.all(many.map((one) => one.leave()))
    expect([came.length, places.taken, places.waiting]).toEqual([101, 0, 0])
  })

  test('jobs and Runtimes count for their organisation only', async () => {
    const places = createPackagePlaces({ connections: 20 })
    const came: string[] = []
    const jobs = Array.from({ length: 5 }, () => visit(places, came, 'a job', { userId: null }))
    await moment()
    expect([came.length, places.waiting]).toEqual([4, 1])
    await Promise.all(jobs.map((one) => one.leave()))
    expect(places.taken).toBe(0)
  })

  test('there is always one place, also with one connection', async () => {
    const places = createPackagePlaces({ connections: 1 })
    expect(await places.hold({ orgId: 'a', userId: 'ann' }, async () => 1)).toBe(1)
  })

  test('who waits too long is told when to ask again, and the place goes to somebody else', async () => {
    const places = createPackagePlaces({ connections: 1, waitMs: 20 })
    const came: string[] = []
    const first = visit(places, came, 'a ann')
    const second = await visit(places, came, 'a bob').over.catch((error: unknown) => error)
    expect(second).toBeInstanceOf(ApiError)
    expect(second).toMatchObject({ code: 'unavailable', details: { reason: 'reading_unavailable', retryAfterSeconds: 5 }, headers: { 'Retry-After': '5' } })
    const patient = visit(places, came, 'a cem', { waitMs: 5_000 })
    await first.leave()
    await patient.leave()
    expect([came, places.taken, places.waiting]).toEqual([['a ann', 'a cem'], 0, 0])
  })

  test('who goes away does not wait any more, and one who has a place keeps it until the work has ended', async () => {
    const places = createPackagePlaces({ connections: 1 })
    const came: string[] = []
    const [here, waits] = [new AbortController(), new AbortController()]
    const first = visit(places, came, 'a ann', { signal: here.signal })
    const second = visit(places, came, 'a bob', { signal: waits.signal })
    waits.abort()
    here.abort()
    expect(await second.over.catch((error: ApiError) => error.code)).toBe('unavailable')
    expect(await visit(places, came, 'a cem', { signal: AbortSignal.abort() }).over.catch((error: ApiError) => error.code)).toBe('unavailable')
    expect([places.taken, places.waiting]).toEqual([1, 0])
    await first.leave()
    expect([came, places.taken]).toEqual([['a ann'], 0])
  })

  test('work that fails gives its place back, and work inside of work needs no second one', async () => {
    const places = createPackagePlaces({ connections: 1, waitMs: 20 })
    const mine = { orgId: 'a', userId: 'ann' }
    expect(await places.hold(mine, () => Promise.reject(new Error('no'))).catch((error: Error) => error.message)).toBe('no')
    expect(await places.hold(mine, () => places.hold(mine, async () => places.taken))).toBe(1)
    expect(places.taken).toBe(0)
  })

  test('a route that reads packages has a place around its transaction, and one that is not named is found', async () => {
    const places = createPackagePlaces({ connections: 1 })
    const route: HandlerDef<any> = { authz: { public: 'a test' }, rateLimit: { exempt: 'a test' }, audit: null, handle: async () => null }
    const handlers = withPlaces<Record<string, HandlerDef<any>>>(places, { 'studio.releases.page': route, 'studio.projects.get': route })
    const call = (id: string) =>
      handlers[id]!.aroundTransaction!({ principal: { kind: 'anonymous' }, signal: new AbortController().signal } as never, { params: { orgId: 'a' } } as never, async () => {
        needPlace()
        return places.taken
      })
    expect(await call('studio.releases.page')).toBe(1)
    expect(await call('studio.projects.get').catch((error: Error) => error.message)).toContain('READS_PACKAGES')
    expect(places.taken).toBe(0)
  })

  test('what a route does around its transaction itself is done too, inside of its place (RDY-1)', async () => {
    const places = createPackagePlaces({ connections: 1 })
    const seen: unknown[] = []
    const route: HandlerDef<any> = {
      authz: { public: 'a test' }, rateLimit: { exempt: 'a test' }, audit: null, handle: async () => null,
      async aroundTransaction(_ctx, input, transaction) {
        seen.push(['before', places.taken, (input as { params: unknown }).params])
        const answer = await transaction()
        seen.push(['after', places.taken])
        return answer
      },
    }
    const handlers = withPlaces<Record<string, HandlerDef<any>>>(places, { 'studio.releases.page': route, 'studio.parts.turn': route })
    for (const id of ['studio.releases.page', 'studio.parts.turn']) {
      expect(await handlers[id]!.aroundTransaction!({ principal: { kind: 'anonymous' }, signal: new AbortController().signal } as never, { params: { orgId: 'a' } } as never, async () => id)).toBe(id as never)
    }
    expect(seen).toEqual([['before', 1, { orgId: 'a' }], ['after', 1], ['before', 0, { orgId: 'a' }], ['after', 0]])
  })

  test('the browser waits for the longest wait and the longest work of each of these routes, and gives up after 15 seconds on every other one (#1673)', () => {
    const studio = Object.entries(ROUTES as Record<string, AnyRouteDef>).filter(([id]) => id.startsWith('studio.'))
    // these wait for a server outside (CNX-12), for the program that reads a file (FIL-1), for tests and people when somebody asks for that (OPN-1), for the checks of a text (SAF-2), or for the server of a pull request (BLD-9), and have limits of their own
    const waitsOutside = {
      'studio.map.serviceFile': STUDIO_MAP_LIMITS.serviceFileSeconds + 5, 'studio.tryFiles.text': 100,
      'studio.pipeline.tests': STUDIO_PIPELINE_LIMITS.waitSeconds + 10, 'studio.pipeline.release': STUDIO_PIPELINE_LIMITS.waitSeconds + 10,
      'studio.contentRules.try': 60, 'studio.contentRules.runExamples': 60, 'studio.contentRules.approve': 100, 'studio.contentRules.tryInRuntime': STUDIO_RULE_TRY_LIMITS.runtimeSeconds + 15,
      'studio.contentRules.measure': STUDIO_RULE_TRY_LIMITS.runtimeSeconds + 15, 'studio.contentRules.compare': STUDIO_RULE_TRY_LIMITS.runtimeSeconds + 15,
      'studio.contentRules.setReport': STUDIO_RULE_SETS_LIMITS.reportSeconds,
      'studio.contentRules.timeReport': STUDIO_RULES_PERIOD_LIMITS.reportSeconds, 'studio.contentRules.timeFile': STUDIO_RULES_PERIOD_LIMITS.reportSeconds,
      'studio.rulePapers.file': 100, 'studio.rulePapers.archive': STUDIO_RULE_PAPERS_LIMITS.archiveSeconds,
      'studio.promotions.request': 60, 'studio.promotions.merge': 60,
    }
    // these take their place themselves, for a transaction of their own after the one of the request
    const inTheirOwn = ['studio.testReports.file', 'studio.tests.saved']
    // these read no package, but wait for the project while an answer to the same set saves a version of it (EVA-6)
    const waitForTheProject = ['studio.tests.ask', 'studio.tests.decline', 'studio.tests.takeBack']
    expect(studio.filter(([, route]) => route.answerSeconds !== undefined).map(([id]) => id).sort()).toEqual([...READS_PACKAGES, ...inTheirOwn, ...waitForTheProject, ...Object.keys(waitsOutside)].sort())
    for (const [id, seconds] of Object.entries(waitsOutside)) expect([id, (ROUTES as Record<string, AnyRouteDef>)[id]?.answerSeconds]).toEqual([id, seconds])
    for (const id of [...READS_PACKAGES, ...inTheirOwn, ...waitForTheProject]) expect([id, (ROUTES as Record<string, AnyRouteDef>)[id]?.answerSeconds]).toEqual([id, STUDIO_PACKAGE_WORK.answerSeconds])
    // the rules of a package are read in a place too, before a text is checked with them
    for (const id of ['studio.contentRules.try', 'studio.contentRules.tryInRuntime'] as const) expect(waitsOutside[id]).toBeGreaterThanOrEqual(STUDIO_PACKAGE_WORK.answerSeconds)
    // what is left is for the save after the work; many proxies close a connection that says nothing for 60 seconds, that of Fly.io too
    expect(STUDIO_PACKAGE_WORK.answerSeconds * 1000).toBeGreaterThan(WAIT_MS + TIMEOUT_MS + 10_000)
    expect(STUDIO_PACKAGE_WORK.answerSeconds).toBeLessThan(60)
  })
})
