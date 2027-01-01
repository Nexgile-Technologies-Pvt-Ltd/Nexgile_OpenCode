/**
 * Places for requests that read whole packages (#1544).
 *
 * The check of a package at its limits takes seconds on a thread, and the request keeps its transaction open meanwhile: what it writes has to
 * fit to what it read. Every transaction holds a connection of the pool that all organisations share. A few dozen looks at one large package
 * were enough, and nobody else got a connection. So such a request waits for a place first, while it holds no connection:
 *
 * - There are fewer places than connections, so these requests alone never empty the pool.
 * - An organisation has at most half of the places, and a person at most half of those. The next free place goes to the organisation that has
 *   the fewest, then to the person who has the fewest, and then to whoever waits longest.
 * - Who gets no place in time is answered 503 with a time to ask again. Who went away does not wait any more.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { memberIdOf } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import { ApiError } from '../../http/errors.ts'

/** Of the connections of the pool, so many can be places. */
const SHARE = 0.4
/** Whoever gets no place hears soon that they have to ask again. The work after it can take longer (`STUDIO_PACKAGE_WORK`). */
export const WAIT_MS = 10_000

export interface PlaceOf {
  orgId: string
  /** Null: a job, or a Runtime of the organisation. */
  userId: string | null
  /** Ends the waiting: whoever asked has gone away. */
  signal?: AbortSignal | undefined
  waitMs?: number
}

export interface PackagePlaces {
  /** Runs `work` with a place. Within `work`, further calls use the same place. */
  hold<T>(of: PlaceOf, work: () => Promise<T>): Promise<T>
  readonly taken: number
  readonly waiting: number
}

interface Waiting {
  orgId: string
  personId: string | null
  enter(): void
}

const HERE = new AsyncLocalStorage<'place' | 'none'>()

const noPlace = () =>
  new ApiError('unavailable', 'Many large packages are being read at the moment. Try again in a few seconds.', { details: { reason: 'reading_unavailable', retryAfterSeconds: 5 }, headers: { 'Retry-After': '5' } })

/** `connections`: how many the pool has (`DATABASE_POOL_MAX`). */
export function createPackagePlaces({ connections, waitMs = WAIT_MS }: { connections: number; waitMs?: number }): PackagePlaces {
  const places = Math.max(1, Math.floor(connections * SHARE))
  const ofOrg = Math.ceil(places / 2)
  const ofPerson = Math.ceil(ofOrg / 2)
  let taken = 0
  /** How many places an organisation has (`id`), and a person in it (`id person`). */
  const held = new Map<string, number>()
  const queue: Waiting[] = []

  const countOf = (key: string): number => held.get(key) ?? 0
  const personKey = ({ orgId, personId }: Pick<Waiting, 'orgId' | 'personId'>): string => `${orgId} ${personId}`
  const add = (key: string, by: 1 | -1) => (countOf(key) + by > 0 ? held.set(key, countOf(key) + by) : held.delete(key))
  const fits = (one: Pick<Waiting, 'orgId' | 'personId'>): boolean =>
    taken < places && countOf(one.orgId) < ofOrg && (one.personId === null || countOf(personKey(one)) < ofPerson)
  const change = (one: Pick<Waiting, 'orgId' | 'personId'>, by: 1 | -1) => {
    taken += by
    add(one.orgId, by)
    if (one.personId !== null) add(personKey(one), by)
  }

  const letIn = () => {
    for (;;) {
      let next: Waiting | null = null
      const rank = (one: Waiting) => countOf(one.orgId) * (places + 1) + countOf(personKey(one))
      for (const one of queue) if (fits(one) && (next === null || rank(one) < rank(next))) next = one
      if (next === null) return
      queue.splice(queue.indexOf(next), 1)
      change(next, 1)
      next.enter()
    }
  }

  function take({ orgId, userId, signal, waitMs: patience = waitMs }: PlaceOf): Promise<void> {
    const mine = { orgId, personId: userId }
    if (fits(mine)) {
      change(mine, 1)
      return Promise.resolve()
    }
    if (signal?.aborted) return Promise.reject(noPlace())
    return new Promise((resolve, reject) => {
      const end = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', leave)
      }
      const waiting: Waiting = { ...mine, enter: () => (end(), resolve()) }
      const leave = () => {
        end()
        queue.splice(queue.indexOf(waiting), 1)
        reject(noPlace())
      }
      const timer = setTimeout(leave, patience)
      signal?.addEventListener('abort', leave, { once: true })
      queue.push(waiting)
    })
  }

  return {
    async hold(of, work) {
      if (HERE.getStore() === 'place') return work()
      await take(of)
      try {
        return await HERE.run('place', work)
      } finally {
        change({ orgId: of.orgId, personId: of.userId }, -1)
        letIn()
      }
    },
    get taken() {
      return taken
    },
    get waiting() {
      return queue.length
    },
  }
}

/** Whether the code that runs has a place: it may let its transaction wait for a thread. */
export const hasPlace = (): boolean => HERE.getStore() === 'place'

/**
 * Asked before each piece of work with whole packages. A route of Studio that comes here without a place is missing in `READS_PACKAGES`: a
 * test fails then, and the request of a customer goes on.
 */
export function needPlace(): void {
  if (HERE.getStore() === 'none' && process.env.NODE_ENV === 'test') throw new Error('This route reads whole packages: name it in READS_PACKAGES (studio/reading/places.ts)')
}

/**
 * The routes of Studio that read whole packages in their transaction, or a part that somebody else changed since the last look. Each of them
 * has `STUDIO_PACKAGE_WORK`, so that the browser waits as long as the work can take.
 */
export const READS_PACKAGES: ReadonlySet<string> = new Set([
  'studio.agents.list',
  'studio.answers.mark', 'studio.examples.list',
  'studio.allRuntimes.csv', 'studio.allRuntimes.get',
  'studio.assistant.accept', 'studio.assistant.draft',
  'studio.branches.make', 'studio.branches.takeIn',
  'studio.caseTests.get', 'studio.caseTests.take',
  'studio.companyMap.effect', 'studio.companyMap.entries', 'studio.companyMap.give', 'studio.companyMap.given', 'studio.companyMap.ofProject', 'studio.companyMap.projects', 'studio.companyMap.take',
  'studio.decisionTables.create', 'studio.decisionTables.effect', 'studio.decisionTables.ofProject', 'studio.decisionTables.take', 'studio.decisionTables.write',
  'studio.findings.agents',
  'studio.improve.get', 'studio.improve.look', 'studio.improve.start', 'studio.improve.take',
  'studio.judges.ofProject', 'studio.judges.use', 'studio.judges.takeAll', 'studio.judges.setSeverity', 'studio.judges.propose', 'studio.judges.try',
  'studio.map.approve', 'studio.map.checks', 'studio.map.compare', 'studio.map.decide', 'studio.map.drafts', 'studio.map.get', 'studio.map.list', 'studio.map.settings', 'studio.map.source',
  'studio.modelChoice.ask', 'studio.modelChoice.get', 'studio.modelChoice.hints', 'studio.modelChoice.take', 'studio.modelChoice.try',
  'studio.pipeline.check', 'studio.pipeline.send',
  'studio.projects.create',
  'studio.promotions.answer', 'studio.promotions.bring', 'studio.promotions.compare', 'studio.promotions.files', 'studio.promotions.get', 'studio.promotions.look', 'studio.promotions.renew', 'studio.promotions.undo',
  'studio.readySkills.newerIn', 'studio.readySkills.readers', 'studio.readySkills.takeInto', 'studio.readySkills.takeNewerIn', 'studio.readySkills.try',
  'studio.registry.agent', 'studio.registry.csv', 'studio.registry.fields', 'studio.registry.list', 'studio.registry.lookValuesFile', 'studio.registry.offerValues', 'studio.registry.takeValuesFile',
  'studio.releases.addReport', 'studio.releases.allow', 'studio.releases.approve', 'studio.releases.ask', 'studio.releases.get', 'studio.releases.page', 'studio.releases.runTests',
  'studio.releases.sign', 'studio.releases.signAgain',
  'studio.store.compare', 'studio.store.putIn', 'studio.store.take', 'studio.store.use',
  'studio.given.compare', 'studio.giving.send',
  'studio.tables.ask', 'studio.tables.asked',
  'studio.testReports.get', 'studio.testReports.list',
  'studio.tests.accept', 'studio.tests.change', 'studio.tests.keepSaved', 'studio.tests.lookSaved',
  'studio.tests.cases', 'studio.tests.createSet', 'studio.tests.decide', 'studio.tests.files', 'studio.tests.get', 'studio.tests.keepPast', 'studio.tests.lookPast', 'studio.tests.make', 'studio.tests.withRelease',
  'studio.rounds.start',
  'studio.texts.take',
  'studio.trial.release', 'studio.trial.send',
  'studio.versions.compare', 'studio.versions.download', 'studio.versions.restore', 'studio.versions.save',
  'studio.ways.addValue', 'studio.ways.putValue', 'studio.ways.settings', 'studio.ways.values',
  'studio.toolTexts.calls', 'studio.toolTexts.estimate', 'studio.toolTexts.get', 'studio.toolTexts.start', 'studio.toolTexts.take', 'studio.toolTexts.work',
])

/** The handlers, of which those in `READS_PACKAGES` wait for a place before their transaction opens. */
export function withPlaces<T extends Record<string, HandlerDef<any>>>(places: PackagePlaces, handlers: T): T {
  const around = ([id, handler]: [string, HandlerDef<any>]): [string, HandlerDef<any>] => [id, {
    ...handler,
    aroundTransaction: (ctx, input, transaction) => {
      const own = handler.aroundTransaction ? () => handler.aroundTransaction!(ctx, input, transaction) : transaction
      return READS_PACKAGES.has(id) ? places.hold({ orgId: (input.params as { orgId: string }).orgId, userId: memberIdOf(ctx.principal), signal: ctx.signal }, own) : HERE.run('none', own)
    },
  }]
  return Object.fromEntries(Object.entries(handlers).map(around)) as T
}
