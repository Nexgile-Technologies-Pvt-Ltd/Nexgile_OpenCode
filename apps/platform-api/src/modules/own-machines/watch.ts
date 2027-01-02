/**
 * MCH-10 (#2335): tells whoever looks after an organisation's machines what they do not see while nobody has the page open, every minute (`machines.watch`):
 * nothing was heard of a machine for ten minutes, more than 85 % of its disk is in use, or its program is older than what the platform works with.
 *
 * Each is told once: of an absence once for each, and at most once an hour, for one that comes and goes; of a disk again after it was under 80 %; of a program
 * again after a newer one ran there. What several machines of an organisation have at the same time is one notice. A paused machine is expected to be away, and
 * one that was emptied is being repaired.
 *
 * MCH-11 (#2336): `machines.empty_due` stops what runs on a machine once the time is over that its administrator gave people to push.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { peopleWho } from '../../authz/own-roles.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { MACHINES_EMPTY_JOB, type OwnMachines } from './service.ts'
import { AWAY_MS } from './store.ts'
import { PROTOCOLS } from './wire/messages.ts'

export const MACHINES_WATCH_JOB = 'machines.watch'
const EVERY_SECONDS = 60
const MINUTE = 60_000
/** So long nothing is heard of a machine before somebody is told. */
export const TELL_AWAY_MS = 10 * MINUTE
/** One that comes and goes is told of once in this time. */
export const AWAY_AGAIN_MS = 60 * MINUTE
/** Percent of the disk. Under the second one the next time counts anew. */
export const DISK_WARN = 85
const DISK_CALM = 80
const ORGANISATIONS = 1_000
/** People are told a time, so it is looked at more often than the rest. */
const EMPTY_EVERY_SECONDS = 15

export interface MachinesWatchDeps {
  notifier: Pick<Notifier, 'notify'>
  logger: Logger
  now(): number
  enabled(orgId: string): boolean
}

const WARNINGS = ['machine.away', 'machine.disk_full', 'machine.outdated'] as const
type Warning = (typeof WARNINGS)[number]

type Tx = Pick<OrgTx, 'fragment'>
/** What is wrong with a machine and was not told of yet. */
const isDue = (tx: Tx, what: Warning, now: number) => {
  const heardOf = tx.fragment`greatest(m.last_seen_at, m.line_seen_at, m.paired_at)`
  switch (what) {
    case 'machine.away':
      return tx.fragment`(m.paused_at is null and ${heardOf} < ${new Date(now - TELL_AWAY_MS)} and (m.told_away_at is null or m.told_away_at < least(${heardOf}, ${new Date(now - AWAY_AGAIN_MS)})))`
    case 'machine.disk_full':
      return tx.fragment`(m.emptied_at is null and m.told_disk_at is null and m.line_seen_at > ${new Date(now - AWAY_MS)} and (m.load->>'disk')::numeric > ${DISK_WARN})`
    case 'machine.outdated':
      return tx.fragment`(m.told_outdated_at is null and m.protocol < ${PROTOCOLS.min})`
  }
}

/** Where it is written that it was told. */
const told = (tx: Tx, what: Warning, at: Date) => {
  switch (what) {
    case 'machine.away':
      return tx.fragment`told_away_at = ${at}`
    case 'machine.disk_full':
      return tx.fragment`told_disk_at = ${at}`
    case 'machine.outdated':
      return tx.fragment`told_outdated_at = ${at}`
  }
}

export async function watchMachines(deps: MachinesWatchDeps, db: Db): Promise<{ told: number }> {
  const now = deps.now()
  const orgIds = await db.system(
    'own_machines',
    async (tx) => {
      await tx.named('machines.told_over')`
        update own_machines set told_disk_at = case when line_seen_at > ${new Date(now - AWAY_MS)} and (load->>'disk')::numeric < ${DISK_CALM} then null else told_disk_at end,
          told_outdated_at = case when protocol >= ${PROTOCOLS.min} then null else told_outdated_at end
        where removed_at is null and ((told_disk_at is not null and line_seen_at > ${new Date(now - AWAY_MS)} and (load->>'disk')::numeric < ${DISK_CALM}) or (told_outdated_at is not null and protocol >= ${PROTOCOLS.min}))`
      const rows = await tx.named('machines.to_tell')<{ orgId: string }>`
        select distinct m.org_id as "orgId" from own_machines m join organizations o on o.id = m.org_id
        where m.removed_at is null and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and (${isDue(tx, 'machine.away', now)} or ${isDue(tx, 'machine.disk_full', now)} or ${isDue(tx, 'machine.outdated', now)})
        limit ${ORGANISATIONS}`
      return rows.map((r) => r.orgId)
    },
    { name: MACHINES_WATCH_JOB },
  )
  let created = 0
  for (const orgId of orgIds) {
    if (!deps.enabled(orgId)) continue
    try {
      created += await db.withOrg(orgId, (tx) => tell(deps, tx, now), { name: 'machines.tell' })
    } catch (err) {
      // one organisation never keeps the others from their notice; the next run tries it again
      deps.logger.warn('Nobody could be told what is wrong with a machine', { event: 'machines.tell_failed', org_id: orgId, err })
    }
  }
  return { told: created }
}

async function tell(deps: MachinesWatchDeps, tx: OrgTx, now: number): Promise<number> {
  let created = 0
  for (const type of WARNINGS) {
    // it may have come back since, or another copy of this service told of it: whoever writes the time tells
    const machines = await tx.named('machines.told')<{ id: string; name: string; since: Date; version: string; disk: number | null }>`
      with due as (select m.id, greatest(m.last_seen_at, m.line_seen_at, m.paired_at) as since from own_machines m where m.org_id = ${tx.orgId} and m.removed_at is null and ${isDue(tx, type, now)} for update)
      update own_machines u set ${told(tx, type, new Date(now))} from due where u.org_id = ${tx.orgId} and u.id = due.id returning u.id, u.name, due.since, u.version, (u.load->>'disk')::float8 as disk`
    if (machines.length === 0) continue
    machines.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    const first = machines[0]!
    const which = { machineId: first.id, name: first.name, ...(machines.length > 1 ? { more: machines.length - 1 } : {}) }
    const to = { orgId: tx.orgId, recipients: await peopleWho(tx, 'machine.manage'), dedupeKey: `${type}:${first.id}:${now}` }
    const sent = await (type === 'machine.away'
      ? deps.notifier.notify(tx, { ...to, type, payload: { ...which, since: first.since.toISOString() } })
      : type === 'machine.disk_full'
        ? deps.notifier.notify(tx, { ...to, type, payload: { ...which, percent: Math.round(first.disk ?? DISK_WARN) } })
        : deps.notifier.notify(tx, { ...to, type, payload: { ...which, version: first.version } }))
    created += sent.created
  }
  return created
}

export function registerMachinesWatch(registry: JobRegistry, deps: MachinesWatchDeps): void {
  if (registry.has(MACHINES_WATCH_JOB)) return
  registry.register(MACHINES_WATCH_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const done = await watchMachines(deps, ctx.db)
      if (done.told > 0) ctx.log.info('People were told what is wrong with a machine', { event: 'machines.told', told: done.told })
    },
  })
}

/** Every machine whose time is over, each in a transaction of its own: one that cannot be emptied now keeps no other from it, and the next run tries it again. */
export async function emptyDue(deps: { service: Pick<OwnMachines, 'emptyDue'>; logger: Logger; now(): number }, db: Db): Promise<{ machines: number; stopped: number }> {
  const due = await db.system(
    'own_machines',
    (tx) => tx.named('machines.empties_due')<{ orgId: string; id: string }>`
      select m.org_id as "orgId", m.id from own_machines m join organizations o on o.id = m.org_id
      where m.empties_at <= ${new Date(deps.now())} and m.paused_at is not null and m.emptied_at is null and m.removed_at is null and o.deleted_at is null and o.key_locked_at is null
      order by m.empties_at limit ${ORGANISATIONS}`,
    { name: MACHINES_EMPTY_JOB },
  )
  const done = { machines: 0, stopped: 0 }
  for (const { orgId, id } of due) {
    try {
      const stopped = await db.withOrg(orgId, (tx) => deps.service.emptyDue(tx, id), { name: 'machines.empty' })
      if (stopped === null) continue
      done.machines += 1
      done.stopped += stopped
    } catch (err) {
      deps.logger.warn('A machine could not be emptied at its time', { event: 'machines.empty_failed', org_id: orgId, machine_id: id, err })
    }
  }
  return done
}

export function registerMachinesEmpty(registry: JobRegistry, deps: Parameters<typeof emptyDue>[0]): void {
  if (registry.has(MACHINES_EMPTY_JOB)) return
  registry.register(MACHINES_EMPTY_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EMPTY_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const done = await emptyDue(deps, ctx.db)
      if (done.machines > 0) ctx.log.info('Machines were emptied at the time that their administrators gave', { event: 'machines.emptied', ...done })
    },
  })
}
