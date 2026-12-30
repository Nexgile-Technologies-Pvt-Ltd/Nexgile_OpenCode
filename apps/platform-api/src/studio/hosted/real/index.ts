/** The hosted Runtimes for real work of an installation (RDY-6), made from its settings: docs/agents/hosted-runtime-operators.md. */
import { createJobQueue } from '@nexgile/db'
import type { PlatformConfig } from '../../../config.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { providerFor } from '../../../modules/runners/index.ts'
import { caFileReader } from '../../../modules/runners/tls-ca-file.ts'
import { providerFetch } from '../../../modules/sso/outbound.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { Calls } from '../call.ts'
import { MADE_UP_HOSTED, MadeUpMachines } from '../made-up.ts'
import { type HostedMachines, machinesOf } from '../machines.ts'
import { bucketsOf } from './buckets.ts'
import { HostedDoor, type HostedMeta } from './door.ts'
import { answerToChallenge, type DomainsEnv, type LeadsTo, leadsToWith } from './domains.ts'
import { ownKeysOf } from './keys.ts'
import { HostedLists } from './list.ts'
import { HOSTED_STEP_JOB } from './service.ts'
import type { HostedConfig, HostedRegion } from './settings.ts'
import { askSignInWith } from './sign-in.ts'
import { type HostedEnv, type HostedPlace, type HostedReach, tellOf } from './steps.ts'
import { HostedTable, type Shown } from './table.ts'
import { OwnNames } from './tls.ts'
import { hurryMessages, type WatchJobsEnv } from '../watch/jobs.ts'
import { HostedPlaces } from '../watch/places.ts'

export const hostedCalls = ({ code, runners }: Pick<HostedRegion, 'code' | 'runners'>): Calls => ({
  tlsCa: caFileReader(runners?.tlsCaFile ?? null, () => new Error(`STUDIO_HOSTED_${code.toUpperCase()}_RUNNER_TLS_CA_FILE cannot be read`)),
  proxy: runners?.dialProxy ?? null,
})

/** How each region is reached. Made once for each settings. */
const reached = new WeakMap<HostedConfig, ReadonlyMap<string, HostedReach>>()
export function reachOf(hosted: HostedConfig, now: () => number): ReadonlyMap<string, HostedReach> {
  let all = reached.get(hosted)
  if (!all) {
    all = new Map(hosted.regions.map((region) => [region.code, { region, buckets: region.buckets && bucketsOf(region.buckets, now), calls: hostedCalls(region) }]))
    reached.set(hosted, all)
  }
  return all
}

/** The place where the machines of a region run. */
function machinesIn(config: PlatformConfig, hosted: HostedConfig, { provider, runners, database, reaches }: HostedRegion, logger: Logger): HostedMachines {
  if (provider === 'made-up' || !runners) return new MadeUpMachines({ database: database!, logger, kind: MADE_UP_HOSTED, reaches })
  // the copies of a Runtime are in its bucket, where its end deletes them
  const fly = runners.fly && { ...runners.fly, withoutCopies: true as const }
  return machinesOf(providerFor({ ...config, runners: { ...runners, fly } }, logger)!, hosted.image)
}

export const hostedPlaces = (config: PlatformConfig, hosted: HostedConfig, logger: Logger, now: () => number): ReadonlyMap<string, HostedPlace> =>
  new Map([...reachOf(hosted, now)].map(([code, reach]) => [code, { ...reach, machines: machinesIn(config, hosted, reach.region, logger) }]))

type Deps = Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'keys' | 'logger' | 'notifier' | 'now'>

const keysOf = ({ keys }: Pick<AppDeps, 'keys'>): Pick<HostedEnv, 'encryptForOrg' | 'decryptForOrg'> => ({
  encryptForOrg: (tx, ctx, plain) => keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => keys.decryptForOrg(tx, ctx, value),
})

export function hostedEnv(deps: Deps, hosted: HostedConfig, places: ReadonlyMap<string, HostedPlace>): HostedEnv {
  const { config, db, auditSink: audit, notifier, logger, now } = deps
  return { db, config: hosted, places, studioAddress: config.publicOrigin, nexgileEnv: config.env, askSignIn: askSignInWith(config.env), audit, notifier, logger, now, ownKeys: ownKeysOf(hosted.ownKeys), ...keysOf(deps) }
}

/** Null: customers have no own names here. */
export function domainsEnv(deps: Deps, hosted: HostedConfig, leadsTo: LeadsTo = leadsToWith()): DomainsEnv | null {
  if (!hosted.certificates) return null
  const { db, logger, notifier, now } = deps
  return { db, config: hosted, leadsTo, logger, now, ...keysOf(deps), tell: (tx, hostedId, _name, validUntil) => tellOf(tx, notifier, { hostedId, why: 'certificate' }, `studio:hosted:certificate:${hostedId}:${validUntil.getTime()}`) }
}

/** For the jobs of what is measured, and of who may look inside (RDY-8). */
export function hostedWatchEnv(deps: Deps, hosted: HostedConfig): WatchJobsEnv {
  const { db, auditSink: audit, notifier, logger, now, config } = deps
  const queue = createJobQueue(db)
  return {
    db, config: hosted, audit, notifier, logger, now, queue, fetch: providerFetch({ env: config.env }), ...keysOf(deps), hurryMessages: hurryMessages(queue),
    hurryMachine: (tx, hostedId) => queue.enqueue({ kind: HOSTED_STEP_JOB, orgId: tx.orgId, payload: { hosted_id: hostedId } }, tx),
  }
}

export interface HostedFront {
  /** What the public listener answers before its own routes. Null: the request is for somebody else. */
  answer(request: Request, meta: HostedMeta): Promise<Response> | null
  /** The listener for the own names of customers. Null: there are none. */
  ownNames: OwnNames | null
}

/** The addresses of the hosted Runtimes, the lists for their gateways, and the way in for the programs that measure them. It needs no program that makes them (`worker`). Null: this installation has none. */
export function hostedFront(deps: Pick<AppDeps, 'config' | 'db' | 'keys' | 'logger' | 'notifier' | 'now' | 'rateLimitStore'>, hosted = deps.config.hosted): HostedFront | null {
  if (!hosted) return null
  const { db, logger, notifier, now, rateLimitStore: limits, config } = deps
  const table = new HostedTable({ db, keys: keysOf(deps), logger, regions: hosted.doors })
  const lists = new HostedLists({ db, config: hosted, studioAddress: config.publicOrigin, limits })
  const reach = reachOf(hosted, now)
  const queue = createJobQueue(db)
  const places = new HostedPlaces({ db, config: hosted, notifier, limits, logger, now, hurryMessages: hurryMessages(queue) })
  const door = new HostedDoor({
    config: hosted, table, logger, limits, now, callsOf: ({ code }) => reach.get(code)!.calls, challenge: (name, token) => answerToChallenge(db, name, token, new Date(now())),
    wake: ({ id, orgId }: Shown) =>
      db.withOrg(orgId, async (tx) => {
        await tx.named('studio.hosted.wake')`update studio_hosted set next_at = least(next_at, ${new Date(now())}) where org_id = ${tx.orgId} and id = ${id} and state <> 'ended'`
        await queue.enqueue({ kind: HOSTED_STEP_JOB, orgId, payload: { hosted_id: id } }, tx)
      }, { name: 'studio.hosted.wake' }),
  })
  const { certificates } = hosted
  const ownNames =
    certificates &&
    new OwnNames({
      port: certificates.port, host: certificates.host, isTold: certificates.isTold, logger,
      async digest() {
        const all = await table.named()
        return { text: all.map((one) => `${one.domain} ${one.certificateFrom!.toISOString()}\n`).sort().join(''), open: () => table.certificates(all) }
      },
      async answer(request, server, clientIp) {
        return (await door.answer(request, { requestId: Bun.randomUUIDv7(), clientIp, isOwnTls: true, allowSilence: (seconds) => server.timeout(request, seconds) })) ?? new Response('Not found', { status: 404 })
      },
    })
  return { answer: (request, meta) => door.answer(request, meta) ?? lists.answer(request, meta.clientIp) ?? places.answer(request, meta.clientIp), ownNames }
}
