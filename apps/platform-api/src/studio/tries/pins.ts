/**
 * Pinned answers for tries of a draft (FLW-10; docs/agents/try-a-draft.md, "Pinned answers"; migration 0508_studio_try_pins.sql says what each
 * column is). What a step gave in a try, or what a system answered there, is copied from that try, never taken from a request: nobody can
 * type an answer in and let it look like one that came.
 *
 * Whoever starts a try names the pins that it takes. The Runtime has the last word on whether each fits the draft, and does no step that has one.
 */
import type { OrgTx } from '@nexgile/db'
import { mayBePinned, placeOfKey, type TryPins, type TryStep, type TryValue } from '@nexgile/agent-spec/studio-link'
import type { StepKind } from '@nexgile/agent-spec/schema'
import { STUDIO_TRY_PIN_LIMITS as L, type StudioNewTryPin, type StudioPinned, type StudioTryPin, type StudioTryStart } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { findTry, hashOfKey, readStep } from './store.ts'

export const PIN_LABEL = 'studio-try-pin'

export interface PinEnv {
  now(): number
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

/** What is encrypted. */
interface Kept { what: StudioPinned; output: unknown }

const refuse = (reason: string, message: string): never => {
  throw new ApiError('conflict', message, { details: { reason } })
}
const over = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })

interface PinRow {
  id: string
  userId: string | null
  pin: Uint8Array
  fromTry: string | null
  answeredAt: Date
  by: string | null
  byName: string | null
  pinnedAt: Date
}

/** Those of the project, and those of the person. What a colleague pinned for themselves is not told. */
const rowsOf = (tx: OrgTx, projectId: string, userId: string | null) => tx.named('studio.try_pins.list')<PinRow>`
  select p.id, p.user_id as "userId", p.pin_encrypted as pin, p.from_try as "fromTry", p.answered_at as "answeredAt", p.pinned_by as by, u.display_name as "byName", p.pinned_at as "pinnedAt"
  from studio_try_pins p left join users u on u.id = p.pinned_by
  where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and (p.user_id is null or p.user_id = ${userId}::uuid) order by p.pinned_at desc, p.id desc`

const open = async (env: Pick<PinEnv, 'decryptForOrg'>, tx: OrgTx, { id, pin }: Pick<PinRow, 'id' | 'pin'>): Promise<Kept> =>
  JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: PIN_LABEL, id }, unpackEncrypted(new Uint8Array(pin))))) as Kept

export async function pinsOf(env: Pick<PinEnv, 'decryptForOrg'>, tx: OrgTx, projectId: string, userId: string | null): Promise<StudioTryPin[]> {
  return Promise.all((await rowsOf(tx, projectId, userId)).map(async (row) => {
    const { what, output } = await open(env, tx, row)
    return {
      id: row.id, for: row.userId === null ? 'project' : 'me', what, output, from: { tryId: row.fromTry, at: row.answeredAt.toISOString() },
      pinnedBy: person(row.by, row.byName), pinnedAt: row.pinnedAt.toISOString(),
    }
  }))
}

/** `pay>check/2`: steps by their ids, each with its rounds. A helper of an agent has the id of its agent behind the step, and is no step of a workflow. */
const PLACE = /^[a-z0-9][a-z0-9-]*(?:\/\d+)*(?:>[a-z0-9][a-z0-9-]*(?:\/\d+)*)*$/
const OVER: ReadonlySet<TryStep['state']> = new Set<TryStep['state']>(['done', 'taken_over', 'pinned'])

/** What a request means in its try: which step or read, and what it gave. */
function pinnedIn(start: StudioTryStart, step: TryStep, read: string | undefined): Kept & { at: string | null } {
  const whole = (value: TryValue | null): unknown => {
    if (value === null) return refuse('nothing_to_pin', 'It gave no answer that could be pinned.')
    return 'cut' in value ? refuse('pin_too_large', 'This answer is too long to be pinned: the try kept only its beginning.') : value.value
  }
  if (read !== undefined) {
    const tool = step.tools.find(({ key }) => key === read)
    if (!tool) throw new ApiError('not_found', 'This step has no such read.')
    if (tool.kind !== 'read') return refuse('not_pinnable', 'An action has no pin: a try does it, with its approval and its limits.')
    if (tool.state !== 'done') return refuse('nothing_to_pin', 'The system gave no answer that could be pinned.')
    return { what: { kind: 'read', read: tool.id }, output: whole(tool.output), at: step.endedAt ?? step.startedAt }
  }
  const place = placeOfKey(step.key)
  const isGiving = mayBePinned({ kind: step.kind as StepKind, ...(step.kind === 'wait' && step.output !== null && { event: '' }) })
  if (start.kind !== 'workflow' || !PLACE.test(place) || !isGiving) return refuse('not_pinnable', 'Only a step of a workflow that gives an answer and changes nothing can be pinned.')
  if (!OVER.has(step.state)) return refuse('nothing_to_pin', 'This step has no answer yet.')
  return { what: { kind: 'step', workflow: start.id, step: place }, output: whole(step.output), at: step.endedAt }
}

const keyOf = (what: StudioPinned): string => JSON.stringify(what.kind === 'read' ? ['read', what.read] : ['step', what.workflow, what.step])

/** Copies an answer out of a try. For the same step or read, with the same holder, it takes the place of the one before. */
export async function addPin(env: PinEnv, tx: OrgTx, actor: StudioActor, projectId: string, body: StudioNewTryPin): Promise<StudioTryPin> {
  const holder = body.for === 'me' ? actor.userId : null
  if (body.for === 'me' && holder === null) refuse('no_person', 'A program without a person pins for the project.')
  const from = await findTry(tx, projectId, body.tryId)
  if (!from) throw new ApiError('not_found', 'There is no such try any more, so its answer cannot be pinned. Try the draft again.')
  const step = await readStep(env.decryptForOrg, tx, body.tryId, body.step)
  if (!step) throw new ApiError('not_found', 'This try has no such step.')
  const { what, output, at } = pinnedIn({ kind: from.startKind, id: from.startId, step: from.startStep ?? '' } as StudioTryStart, step, body.read)
  const bytes = Buffer.byteLength(JSON.stringify(output))
  if (bytes > L.bytes) throw over('studio_try_pin_bytes', L.bytes, `This answer is too long to be pinned: it can have at most ${L.bytes / 1024} KB.`)

  // two at the same moment are counted one after the other
  await tx.named('studio.try_pins.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-try-pins:${projectId}:${holder ?? ''}`}, 0))`
  const place = hashOfKey(keyOf(what))
  const [there] = await tx.named('studio.try_pins.count')<{ count: number; bytes: number }>`
    select count(*)::int as count, coalesce(sum(bytes), 0)::float8 as bytes from studio_try_pins
    where org_id = ${tx.orgId} and project_id = ${projectId} and user_id is not distinct from ${holder}::uuid and place_hash <> decode(${place}, 'hex')`
  if (there!.count >= L.each) throw over('studio_try_pins', L.each, `There can be at most ${L.each} pinned answers here. Take out those that nobody needs.`)
  if (there!.bytes + bytes > L.allBytes) throw over('studio_try_pins_bytes', L.allBytes, `The pinned answers here can have at most ${L.allBytes / 1024} KB together. Take out those that nobody needs.`)

  // both before the pin that is there: whoever takes the person out, or the try away, holds them first and the pin after them
  if (holder !== null) await tx.named('studio.try_pins.of_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${holder} for key share`
  await tx.named('studio.try_pins.of_try')`select 1 from studio_tries where org_id = ${tx.orgId} and id = ${body.tryId} for key share`
  await tx.named('studio.try_pins.replace')`
    delete from studio_try_pins where org_id = ${tx.orgId} and project_id = ${projectId} and user_id is not distinct from ${holder}::uuid and place_hash = decode(${place}, 'hex')`
  const id = Bun.randomUUIDv7()
  const encrypted = packEncrypted(await env.encryptForOrg(tx, { label: PIN_LABEL, id }, JSON.stringify({ what, output } satisfies Kept)))
  const now = new Date(env.now())
  await tx.named('studio.try_pins.insert')`
    insert into studio_try_pins (org_id, id, project_id, user_id, place_hash, pin_encrypted, bytes, from_try, answered_at, pinned_by, pinned_at, used_at)
    values (${tx.orgId}, ${id}, ${projectId}, ${holder}, decode(${place}, 'hex'), ${encrypted}, ${bytes}, ${body.tryId}, ${at === null ? now : new Date(at)}, ${actor.userId}, ${now}, ${now})`
  return (await pinsOf(env, tx, projectId, actor.userId)).find((pin) => pin.id === id)!
}

/** 404 for what a colleague pinned for themselves: nobody else hears that it is there. */
export async function deletePin(tx: OrgTx, actor: StudioActor, projectId: string, pinId: string): Promise<void> {
  const gone = await tx.named('studio.try_pins.delete')`
    delete from studio_try_pins where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${pinId} and (user_id is null or user_id = ${actor.userId}::uuid) returning 1`
  if (gone.length === 0) throw new ApiError('not_found', 'There is no such pinned answer any more.')
}

/** What the order of a try says of the pins that somebody chose for it. */
export async function pinsForOrder(env: PinEnv, tx: OrgTx, actor: StudioActor, projectId: string, ids: readonly string[] | undefined, start: StudioTryStart): Promise<TryPins | undefined> {
  if (!ids?.length) return undefined
  if (start.kind === 'step') refuse('pin_elsewhere', 'One step alone asks nobody, so it takes no pinned answers.')
  const there = new Map((await pinsOf(env, tx, projectId, actor.userId)).map((pin) => [pin.id, pin]))
  const pins: TryPins = { steps: [], reads: [] }
  const taken = new Set<string>()
  for (const id of ids) {
    const pin = there.get(id)
    if (!pin) return refuse('pin_gone', 'One of the pinned answers is not here any more: somebody took it out. Look at the list again.')
    const { what, output } = pin
    if (taken.has(keyOf(what))) refuse('pin_twice', 'Two of the pinned answers are for the same step or read. Choose one of them.')
    taken.add(keyOf(what))
    if (what.kind === 'read') pins.reads.push({ read: what.read, output: output as TryPins['reads'][number]['output'] })
    else if (start.kind === 'workflow' && start.id === what.workflow) pins.steps.push({ step: what.step, output: output as TryPins['steps'][number]['output'] })
    else refuse('pin_elsewhere', `The pinned answer of the step "${what.step}" is for the workflow "${what.workflow}".`)
  }
  return pins
}

/** They stay for as long as somebody uses them. After the try is written: whoever removes its Runtime holds that first and the pins after it. */
export async function keepPins(env: Pick<PinEnv, 'now'>, tx: OrgTx, ids: readonly string[] | undefined): Promise<void> {
  if (ids?.length) await tx.named('studio.try_pins.used')`update studio_try_pins set used_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[])`
}
