/**
 * The jobs of the home of the map (USE-9): `company_map.home_due`, once a minute, looks for homes whose turn it is, of which somebody asked for a look, or whose map says something else by now.
 * `company_map.home` looks at one (run.ts). A program that stops in the middle is followed by another one after two minutes, which goes on where it was.
 */
import type { OrgTx } from '@nexgile/db'
import { unlessHalted } from '../../../authz/halted.ts'
import type { JobRegistry } from '../../../jobs/registry.ts'
import type { HomeEnv } from './env.ts'
import { lookAtHome } from './run.ts'
import { askForLook, homesDue } from './store.ts'

export const HOME_DUE_JOB = 'company_map.home_due'
export const HOME_JOB = 'company_map.home'
const EVERY_SECONDS = 60
const IN_A_LOOK = 500
/** Somebody who approves ten entries in a row makes one commit, not ten. */
const MAP_SETTLES_MS = 2 * 60_000

/** Somebody wants it looked at now. False: the map has no home, or not there. */
export async function lookSoon({ queue, now }: Pick<HomeEnv, 'queue' | 'now'>, tx: OrgTx, place?: Parameters<typeof askForLook>[2]): Promise<boolean> {
  const at = new Date(now())
  if (!(await askForLook(tx, at, place))) return false
  await queue.enqueue({ kind: HOME_JOB, orgId: tx.orgId, payload: {}, dedupeKey: `${HOME_JOB}:${tx.orgId}:${at.getTime()}` }, tx)
  return true
}

export async function orderLooks(env: HomeEnv, most = IN_A_LOOK): Promise<number> {
  const at = new Date(env.now())
  const due = await env.db.system('company_map.home_due', (tx) => homesDue(tx, { at, mapSince: new Date(at.getTime() - MAP_SETTLES_MS) }), { name: HOME_DUE_JOB })
  // first who has the map, then how many: a home whose organisation has the map switched off stays due, and would stand before the others for good
  const on = due.filter(env.isOn).slice(0, most)
  for (const orgId of on) await env.db.withOrg(orgId, (tx) => env.queue.enqueue({ kind: HOME_JOB, orgId, payload: {}, dedupeKey: `${HOME_JOB}:${orgId}:due:${Math.floor(at.getTime() / 1000 / EVERY_SECONDS)}` }, tx), { name: 'company_map_home.order' })
  return on.length
}

export function registerHomeJobs(registry: JobRegistry, envOf: () => HomeEnv): void {
  if (registry.has(HOME_JOB)) return
  registry.register(HOME_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const ordered = await orderLooks(envOf())
      if (ordered > 0) ctx.log.info('Homes of company maps are looked at', { event: HOME_DUE_JOB, ordered })
    },
  })
  registry.register(HOME_JOB, {
    samplePayload: {},
    maxAttempts: 3,
    handler: unlessHalted(async (_payload, ctx) => {
      if (!ctx.orgId) throw new Error(`${HOME_JOB} needs the job's organisation`)
      const outcome = await lookAtHome(envOf(), ctx.orgId)
      if (outcome !== 'nobody') ctx.log.info('The home of a company map was looked at', { event: HOME_JOB, outcome })
    }),
  })
}
