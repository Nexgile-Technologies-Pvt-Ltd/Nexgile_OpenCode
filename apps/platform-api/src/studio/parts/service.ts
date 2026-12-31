/**
 * The new parts of Studio in an organisation (RDY-1, docs/agents/new-parts.md#new-parts-of-an-organisation).
 *
 * Nexgile opens a part by the rules of its flag `studio.gaps.<part>` (`bun run admin studio open`); the Owners and Admins turn it on and off. Their
 * choice stands in `org_studio_parts`. Every instance reads it with the rules of the flags, hears of each change at once, and refuses the routes of a
 * part that is off. Nothing is deleted when a part goes off.
 *
 * Each change is asked under a lock of the organisation, and its row in the audit log is written in the same transaction. Whoever asks for what is so
 * already, such as after an answer that got lost, gets it as it is, and nothing is written twice.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_GAPS_GROUPS, type StudioGapsGroup, type StudioPart, type StudioPartAsk, type StudioPartRefusal, type StudioParts, type StudioPartTurn } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { FlagService, FlagStanding } from '../../flags/flags.ts'
import { FLAGS_CHANNEL } from '../../flags/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioActor } from '../projects/service.ts'
import { countRuntimes, holdParts, readParts, writeAsk, writeTurn, type PartRow } from './store.ts'

export interface PartsEnv {
  audit: AuditSink
  flags: Pick<FlagService, 'standing'>
  now: () => number
  /** Whether we run Runtimes for this organisation: trials (`STUDIO_TRIALS_PROVIDER`), or some for real work (`STUDIO_HOSTED_REAL`). Without a place the part `hst` is there for nobody. */
  hasPlace(tx: OrgTx): Promise<boolean>
}
type Actor = StudioActor & { userId: string }

const keyOf = (part: StudioGapsGroup) => `studio.gaps.${part}` as const

function partJson(hasPlace: boolean, part: StudioGapsGroup, standing: FlagStanding, row: PartRow | undefined): StudioPart {
  const lacks = part === 'hst' && !hasPlace ? 'place' : null
  return {
    part, standing, lacks, isOn: standing !== 'closed' && lacks === null && (row?.isOn ?? standing === 'on'),
    turned: row?.turnedAt ? { isOn: row.isOn!, by: row.turnedBy, at: row.turnedAt.toISOString(), reason: row.reason! } : null,
    number: row?.number ?? 0,
    fromStart: row?.fromStart ?? false,
    asked: standing === 'closed' && row?.askedAt ? { by: row.askedBy, at: row.askedAt.toISOString(), for: row.askedFor! } : null,
  }
}

export async function listParts(env: PartsEnv, tx: OrgTx): Promise<StudioParts> {
  const rows = new Map((await readParts(tx)).map((row) => [row.part, row]))
  const hasPlace = await env.hasPlace(tx)
  return { parts: STUDIO_GAPS_GROUPS.map((part) => partJson(hasPlace, part, env.flags.standing(keyOf(part), tx.orgId), rows.get(part))), runtimes: await countRuntimes(tx) }
}

const partNow = async (env: PartsEnv, tx: OrgTx, part: StudioGapsGroup): Promise<StudioPart> => partJson(await env.hasPlace(tx), part, env.flags.standing(keyOf(part), tx.orgId), (await readParts(tx, part))[0])

const refuse = (reason: StudioPartRefusal['reason'], message: string, part: StudioPart): ApiError => new ApiError('conflict', message, { details: { reason, part } satisfies StudioPartRefusal })

export async function turnPart(env: PartsEnv, tx: OrgTx, by: Actor, part: StudioGapsGroup, { isOn, reason, number }: StudioPartTurn): Promise<StudioPart> {
  await holdParts(tx)
  const now = await partNow(env, tx, part)
  if (now.isOn === isOn) return now
  if (now.standing === 'closed') throw refuse('closed', 'Nexgile has not opened this part for your organisation. Ask for it.', now)
  if (now.lacks) throw refuse('no_place', 'This installation has no place where Runtimes of ours run, so this part cannot be turned on.', now)
  if (now.number !== number) throw refuse('turned', `Somebody else turned this part ${now.isOn ? 'on' : 'off'} meanwhile. Look at it again.`, now)
  await writeTurn(tx, part, { isOn, reason, userId: by.userId, at: new Date(env.now()) })
  await env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.part.turned', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...by.meta, details: { part, isOn, reason } }, tx)
  await tx.named('studio.parts.notify')`select pg_notify(${FLAGS_CHANNEL}, ${keyOf(part)})`
  return partNow(env, tx, part)
}

export async function askForPart(env: PartsEnv, tx: OrgTx, by: Actor, part: StudioGapsGroup, ask: StudioPartAsk): Promise<StudioPart> {
  await holdParts(tx)
  const now = await partNow(env, tx, part)
  if (now.standing !== 'closed') throw refuse('open_already', 'This part is open for your organisation already.', now)
  if (now.asked?.for === ask.for) return now
  await writeAsk(tx, part, { for: ask.for, userId: by.userId, at: new Date(env.now()) })
  await env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.part.asked', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...by.meta, details: { part } }, tx)
  return partNow(env, tx, part)
}
