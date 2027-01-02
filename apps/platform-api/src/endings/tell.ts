/**
 * END-5 (#2215): tells people in time of what ends by itself, and once more when it is over (docs/cloud/what-ends.md).
 *
 * - **30, 7 and 1 day before its last day**, and once it is over, in the inbox and by email. Each is told once to each person: the key of a notice has the
 *   thing, its day and the step. Another day starts anew.
 * - **Whoever looks after it** is told first: who entered it, or whose it is. A day before, and when it is over, everybody who may change it is told too, so
 *   that nothing stops because one person is away. When that person has left, or may no longer change it, all of them are told from the start.
 * - **Nobody is told what they have just entered**: a secret that somebody enters for two weeks is not told of at once as one that ends within the month.
 *
 * What has a notice of its own stays with it: the connections to document systems (`knowledge/connections/care.ts`), tokens of the API, sign-ins at Git servers,
 * SAML certificates, memberships and guests, domains of hosted agents, accepted exceptions.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isActiveRow, memberMay, orgOwners, peopleWho, type Actions } from '../authz/own-roles.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import type { Notifier } from '../notifications/notify.ts'
import { dueEndings, LOOK_BACK_DAYS, readEnding, type DueEnding, type Ending, type EndingKind } from './store.ts'

export const ENDINGS_JOB = 'endings.tell'
const EVERY_SECONDS = 12 * 3600
/** Days before the last day on which it is said. */
export const WARN_DAYS = [30, 7, 1] as const
const DAY_MS = 86_400_000

/** A number of days before the last day, or 0: it is over. */
export type Step = (typeof WARN_DAYS)[number] | 0

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS
const dayOf = (at: Date): string => at.toISOString().slice(0, 10)

/** Which notice is due on this day, if any: the last one that is reached. */
export function stepDue(lastDay: string, today: string, setAt: Date | null): Step | null {
  const left = dayNumber(lastDay) - dayNumber(today)
  if (left < 0) return left >= -LOOK_BACK_DAYS ? 0 : null
  const step = WARN_DAYS.findLast((days) => left <= days)
  if (step === undefined) return null
  // Who entered the day within this step knows it; the next step is told
  return setAt && dayNumber(lastDay) - dayNumber(dayOf(setAt)) <= step ? null : step
}

/** What somebody has to be allowed to change it. Null: it belongs to one person, and nobody else can. */
const MAY_CHANGE: Readonly<Record<Exclude<EndingKind, 'sign_in'>, Actions | null>> = {
  secret: 'secret.org.manage',
  own_secret: null,
  publishing: 'knowledge.connect',
  tracker: 'knowledge.connect',
  outside_agent: 'studio.runtime.manage',
}

async function isStillHere(tx: OrgTx, person: string, actions: Actions | null): Promise<boolean> {
  const may = actions === null ? tx.fragment`true` : memberMay(tx, actions)
  const rows = await tx.named('endings.still_here')<{ one: number }>`select 1 as one from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${person} and ${isActiveRow(tx)} and ${may}`
  return rows.length > 0
}

/** Whom to tell at this step. */
export async function peopleFor(tx: OrgTx, kind: EndingKind, ending: Pick<Ending, 'person' | 'workspaceId'>, step: Step): Promise<string[]> {
  // The sign-in of a company is the Owners' alone
  if (kind === 'sign_in') return orgOwners(tx, tx.orgId)
  const actions = ending.workspaceId ? null : MAY_CHANGE[kind]
  // The owner of an agent elsewhere need not be one who may change the list: the contract is theirs
  const person = ending.person && (await isStillHere(tx, ending.person, kind === 'outside_agent' ? null : actions)) ? ending.person : null
  if (actions === null || (person && step > 1)) return person ? [person] : []
  return [...new Set([...(person ? [person] : []), ...(await peopleWho(tx, actions))])]
}

export interface EndingsDeps {
  notifier: Pick<Notifier, 'notify'>
  /** Whether the organisation has the part of the product that this belongs to. */
  enabled: (kind: EndingKind, orgId: string) => boolean
  now: () => number
  logger: Pick<Logger, 'warn'>
}

/** Tells of one thing, if something is due. Answers how many people were told now. */
export async function tellOfEnding(tx: OrgTx, { kind, id }: Pick<DueEnding, 'kind' | 'id'>, deps: Pick<EndingsDeps, 'notifier' | 'now'>): Promise<number> {
  const ending = await readEnding(tx, kind, id)
  const step = ending && stepDue(ending.lastDay, dayOf(new Date(deps.now())), ending.setAt)
  if (!ending || step === null) return 0
  const recipients = await peopleFor(tx, kind, ending, step)
  if (recipients.length === 0) return 0
  const { created } = await deps.notifier.notify(tx, {
    type: 'ending.near',
    orgId: tx.orgId,
    recipients,
    payload: { kind, id, name: ending.name, lastDay: ending.lastDay, over: step === 0, workspaceId: ending.workspaceId, sends: ending.sends },
    dedupeKey: `ending:${kind}:${id}:${ending.lastDay}:${step}`,
  })
  return created
}

export async function tellOfEndings(db: Db, deps: EndingsDeps): Promise<number> {
  const due = await dueEndings(db, dayOf(new Date(deps.now())))
  let told = 0
  for (const one of due.filter(({ kind, orgId }) => deps.enabled(kind, orgId))) {
    try {
      told += await db.withOrg(one.orgId, (tx) => tellOfEnding(tx, one, deps), { name: 'endings.tell' })
    } catch (err) {
      // One thing never keeps the others from their notice; the next round tries it again
      deps.logger.warn('Nobody could be told that something ends', { event: 'ending_tell_failed', org_id: one.orgId, kind: one.kind, id: one.id, err })
    }
  }
  return told
}

export function registerEndingJobs(registry: JobRegistry, deps: EndingsDeps): void {
  if (registry.has(ENDINGS_JOB)) return
  registry.register(ENDINGS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const told = await tellOfEndings(ctx.db, deps)
      if (told > 0) ctx.log.info('People were told of what ends by itself', { event: 'endings_told', told })
    },
  })
}
