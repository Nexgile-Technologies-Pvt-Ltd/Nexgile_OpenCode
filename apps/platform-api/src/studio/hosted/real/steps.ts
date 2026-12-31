/**
 * What the service does with a hosted Runtime for real work (RDY-6): it makes its bucket and its machine, tells the machine what it shall be, follows it, changes its size, stops it, and deletes everything of it.
 * docs/agents/hosted-runtime-operators.md says it for the people who run it.
 *
 * - **One step at a time, and each can come again.** What is wanted stands in the row, and what is made has its name from there before it is made. So a program that is stopped anywhere is followed by one that
 *   goes on from what is written down, and nothing is made twice.
 * - **The machine is told, and says what holds** (`generation`). What a person changes counts up, and is told again until the machine works with it, or says why it cannot.
 * - **It goes on while something else is away.** Studio's own database, the customer's key or the place can be away: a machine that works is left alone. Only a key that the customer took away stops it, and an
 *   organisation that is shut or deleted.
 * - **The end is proved.** The Runtime has ended only after the place says of each thing that it is not there any more. Three times in the day after, it is looked at once more.
 *
 * Only this file, in the jobs (jobs.ts), makes or deletes something at the place.
 */
import { randomUUID } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { STUDIO_HOSTED_LIMITS as L, type StudioHostedProblem, type StudioHostedStop } from '@nexgile/platform-client'
import type { AuditSink } from '../../../audit/sink.ts'
import type { NexgileEnv } from '../../../config.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import type { Logger } from '../../../observability/logger.ts'
import { giveCode } from '../../runtimes/service.ts'
import type { Calls } from '../call.ts'
import { type HostedMachine, type HostedMachines, problemOfPlace } from '../machines.ts'
import { AFTER_END_MS, DAY, dropRuntime } from '../steps.ts'
import { organizationOf } from '../store.ts'
import { doorsToTell, hearDoors } from '../watch/help.ts'
import { hearUsed } from '../watch/used.ts'
import { digestOf, listOf, ownAddresses } from './addresses.ts'
import { type Buckets, BucketRefused, exportKeyOf } from './buckets.ts'
import { askState, beginExport, type HostedMachineAt, type HostedState, tell, tellDoors } from './call.ts'
import { type HostedSecrets, listKeyOf, newCopyKey, newDoorKey, openDoorKey, openSecrets, OwnKeyAway, sealDoorKey, sealSecrets, type SecretsEnv } from './keys.ts'
import { stepBeside, removeBeside, tryOne } from './copies/beside.ts'
import { comeBack, hearBack, move, readyToMove, setBack } from './copies/back.ts'
import { dropOld, hearCopies, keepExports, keepWhole, type StepOf } from './copies/keep.ts'
import type { CopiesPlace } from './copies/place.ts'
import { changeUpdate, endRestore, forgetOfCopies, listOpenRestores, openUpdate, readRestore, type RestoreRow, setAllCopiesDeleted, spacesOf, type UpdateRow } from './copies/store.ts'
import { tellOperators } from './copies/tell.ts'
import { announce, isOver, prepare, setBack as setVersionBack, setDone, worksNow } from './copies/updates.ts'
import { addressOfHosted, type HostedConfig, type HostedRegion } from './settings.ts'
import type { AskSignIn } from './sign-in.ts'
import { specOf } from './spec.ts'
import {
  change, claimHosted, countLook, findDomain, type Held, holdHosted, type HostedProof, type HostedRow, keyOf, leaveHosted, linkOf, listAddresses, Moved, readHosted, setEnded, setMachine, setMachineGone, setNext, setProblem, setProof, setState,
  STILL_HERE_MS, strangeMachines,
} from './store.ts'
import { HOSTED_ACTOR, whoHears } from './who.ts'

/** How a region is reached. */
export interface HostedReach {
  region: HostedRegion
  /** Null: files lie on the volume (`made-up` alone). */
  buckets: Buckets | null
  /** The second place. Null: there are no copies (`made-up` alone). */
  copies: CopiesPlace | null
  calls: Calls
}
/** Where the Runtimes of a region are made. */
export interface HostedPlace extends HostedReach {
  machines: HostedMachines
}

export interface HostedEnv extends SecretsEnv {
  db: Db
  config: HostedConfig
  places: ReadonlyMap<string, HostedPlace>
  /** Studio's own address, as the machine reaches it. */
  studioAddress: string
  nexgileEnv: NexgileEnv
  askSignIn: AskSignIn
  audit: AuditSink
  notifier: Notifier
  logger: Logger
  now(): number
}

/** Where the gateways ask for the addresses that are allowed. The front answers it (`list.ts`). Below `/api/`, as whatever stands in front of the platform sends nothing else to it (`infra/cloudflare/worker/site.ts`). */
export const HOSTED_LIST_PATH = '/api/studio-hosted/allowed'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** While something is under way. */
const POLL_MS = 500
/** What works, and what waits for a person, is looked at so often. */
const LOOK_MS = MINUTE
/** From here on the page says that it takes longer than it should. */
const SLOW_MS = 3 * MINUTE
/** A machine that has not answered by then never does. */
const DEAD_MS = 5 * MINUTE
/** The place has no room for its machine: how often it is asked whether there is some now. */
const FULL_MS = 15_000
/** After a failure, by how many there were before. */
const AGAIN_MS = [1_000, 5_000, 15_000, 30_000, MINUTE, 5 * MINUTE]
/** So often it does not answer before a new machine takes its place. */
const SILENT_TRIES = 3
/** In which running work comes to a stop and the database writes what it has. */
const GRACE_SECONDS = 45
/** The doors hear in this time that whoever comes has to wait. */
export const DOORS_KNOW_MS = 2_000
/** The customer's own key is asked whether it still can be used, and how long it may not before the Runtime is stopped: when it was taken away, and when nobody answers. */
const KEY_EVERY_MS = 5 * MINUTE
export const KEY_GONE_MS = 10 * MINUTE
export const KEY_SILENT_MS = HOUR
/** A sign-in service that did not answer is asked again. */
const SIGN_IN_AGAIN_MS = MINUTE
/** A machine that heard of a change and does not work with it hears of it again. */
const TELL_AGAIN_MS = 2 * MINUTE
/** A Runtime that Studio did not hear in this time gets another code. */
const NUDGE_MS = 30_000
/** So long one job stays with one Runtime. */
const STAY_MS = 45_000

const again = (tries: number): number => AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]!

/** Works on the Runtime of this id, or on the one that waits longest, until nothing has to be done in the next seconds. Its id; null when none was due. */
export async function workOnHosted(env: HostedEnv, id: string | null = null, stayMs = STAY_MS): Promise<string | null> {
  const me = randomUUID()
  const taken = await claimHosted(env.db, me, new Date(env.now()), id)
  if (!taken) return null
  const still = setInterval(() => holdHosted(env.db, me, new Date(env.now())).catch((err: unknown) => env.logger.warn('A hosted Runtime could not be held', { event: 'studio_hosted_hold_failed', err })), STILL_HERE_MS)
  const until = performance.now() + stayMs
  try {
    for (;;) {
      const wait = await workOnce(env, me, taken)
      if (wait === null || wait > AGAIN_MS[1]! || performance.now() + wait > until) return taken.id
      await Bun.sleep(wait)
    }
  } finally {
    clearInterval(still)
    await leaveHosted(env.db, me)
  }
}

const problemOf = (err: unknown): StudioHostedProblem => (err instanceof OwnKeyAway ? 'key_away' : err instanceof BucketRefused ? 'bucket' : problemOfPlace(err))

/** The milliseconds until it is looked at again. Null: never, or another program has it. */
async function workOnce(env: HostedEnv, me: string, { id, orgId }: { id: string; orgId: string }): Promise<number | null> {
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, fn, { name: `studio.hosted.${name}` })
  const read = () => inOrg('read', (tx) => readHosted(tx, id, me))
  let row = await read()
  if (!row) return null
  const { edits } = row
  let wait: number | null
  try {
    wait = await new Work(env, me, orgId, inOrg).step(row)
  } catch (err) {
    row = await read()
    if (!row) return null
    // somebody asked for something else in the meantime
    if (err instanceof Moved) return 0
    const problem = problemOf(err)
    env.logger.warn('A step of a hosted Runtime failed', { event: 'studio_hosted_step_failed', hosted_id: id, org_id: orgId, region: row.region, state: row.state, tries: row.tries, reason: problem, err })
    wait = row.state === 'ended' ? 5 * MINUTE : again(row.tries)
    if (row.state !== 'ended') await inOrg('problem', (tx) => setProblem(tx, me, row!, problem, true)).catch(ifMoved)
  }
  row = await read()
  if (!row) return null
  // what somebody changed while this step worked is due at once
  if (row.edits !== edits) return 0
  await inOrg('next', (tx) => setNext(tx, me, row!, edits, wait === null ? null : new Date(env.now() + wait)))
  return wait
}

const ifMoved = (err: unknown): void => {
  if (!(err instanceof Moved)) throw err
}

/** A machine that answers. */
interface Reached {
  row: HostedRow
  at: HostedMachineAt
  said: HostedState
}

class Work {
  constructor(
    private readonly env: HostedEnv,
    private readonly me: string,
    private readonly orgId: string,
    private readonly inOrg: <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>,
  ) {}

  private now = (): Date => new Date(this.env.now())

  private placeOf(row: HostedRow): HostedPlace {
    const place = this.env.places.get(row.region)
    if (!place) throw new Error(`The region ${row.region} of a hosted Runtime is not in the settings any more`)
    return place
  }

  async step(row: HostedRow): Promise<number | null> {
    if (row.state === 'ended') return this.lookOnceMore(row)
    if (row.state === 'ending') return this.end(row)
    const organization = await this.inOrg('organization', organizationOf)
    if (row.state === 'leaving') return this.leave(row)
    // one that is deleted may come back for some days: until then its Runtime stands still, and only the job that deletes the organisation ends it (jobs.ts)
    const stop = organization === 'open' ? await this.keyStop(row) : 'shut'
    if (stop !== row.stopped) {
      const to = stop ? 'stopped' : row.readyAt ? 'changing' : 'making'
      const now = await this.inOrg('stops', (tx) => setState(tx, this.me, row, to, this.now(), stop ? { stopped: stop } : {}))
      this.env.logger.warn(stop ? 'A hosted Runtime is stopped' : 'A hosted Runtime begins again', { event: stop ? 'studio_hosted_stopped' : 'studio_hosted_goes_on', hosted_id: row.id, org_id: this.orgId, reason: stop ?? row.stopped })
      if (stop && organization !== 'gone') await this.tellPeople(now, stop)
      return 0
    }
    if (row.state === 'stopped') return this.rest(row)
    return this.keepUp(row)
  }

  // ── the customer's own key ─────────────────────────────────────────────────

  /** Whether the customer's key is away for so long that the Runtime has to stop. */
  private async keyStop(row: HostedRow): Promise<StudioHostedStop | null> {
    if (row.keyKind === 'ours') return null
    const { keyLookedAt, keyAwayAt } = row
    const now = this.env.now()
    const isDue = !keyLookedAt || now - keyLookedAt.getTime() >= (keyAwayAt ? MINUTE : KEY_EVERY_MS)
    if (!isDue) return row.stopped === 'key_away' ? 'key_away' : null
    let gone: boolean | null = null
    try {
      await this.secrets(row)
    } catch (err) {
      if (!(err instanceof OwnKeyAway)) throw err
      gone = err.isTaken
      this.env.logger.warn("A customer's own key cannot be used", { event: 'studio_hosted_key_away', hosted_id: row.id, org_id: this.orgId, reason: err.code, is_taken: gone })
    }
    const since = gone === null ? null : (keyAwayAt ?? this.now())
    await this.inOrg('key', (tx) => change(tx, this.me, row, 'key_looked', tx.fragment`key_looked_at = ${this.now()}, key_away_at = ${since}, problem = case when ${gone !== null} and state <> 'stopped' then 'key_away' when problem = 'key_away' then null else problem end`))
    if (gone === null) return null
    return row.stopped === 'key_away' || now - since!.getTime() >= (gone ? KEY_GONE_MS : KEY_SILENT_MS) ? 'key_away' : null
  }

  private secrets = (row: HostedRow): Promise<HostedSecrets> => this.inOrg('secrets', (tx) => openSecrets(this.env, tx, row.id, keyOf(row), row.secrets!))

  // ── making it, and keeping it as it is wanted ──────────────────────────────

  private async keepUp(before: HostedRow): Promise<number> {
    if (before.exportId) await this.dropExport(before)
    const { restores, update } = await this.inOrg('under_way', async (tx) => ({ restores: await listOpenRestores(tx, before.id), update: await openUpdate(tx, before.id) }))
    const beside = await this.beside(before, restores)
    const using = restores.find(({ state }) => state === 'using') ?? null
    return Math.min(beside, await this.keepUpMain(before, using, update))
  }

  /** The machines beside it. Whatever goes wrong with one, the Runtime itself goes on. */
  private async beside(row: HostedRow, restores: readonly RestoreRow[]): Promise<number> {
    const waits = [LOOK_MS]
    for (const one of restores) {
      try {
        waits.push((await stepBeside(this.stepOf(row), row, one)) ?? LOOK_MS)
      } catch (err) {
        if (err instanceof Moved) return 0
        this.env.logger.warn('A step beside a hosted Runtime failed', { event: 'studio_hosted_beside_step_failed', hosted_id: row.id, org_id: this.orgId, kind: one.kind, state: one.state, err })
        waits.push(AGAIN_MS[2]!)
      }
    }
    return Math.min(...waits)
  }

  private stepOf(row: Pick<HostedRow, 'region'>): StepOf {
    const { env, orgId, inOrg, me } = this
    return { env, orgId, inOrg, place: this.placeOf(row as HostedRow), secrets: this.secrets, change: (tx, one, name, set) => change(tx, me, one, name, set) }
  }

  private async keepUpMain(before: HostedRow, using: RestoreRow | null, update: UpdateRow | null): Promise<number> {
    // a copy takes its place, or a new version does: whoever comes waits from now on
    if (before.problem === 'lost') return this.comeBack(before, null)
    if (before.state === 'ready' && using?.kind === 'asked') {
      await this.inOrg('gives_way', async (tx) => {
        const row = await setState(tx, this.me, before, 'changing', this.now(), { isAsked: true })
        // it hears that it stops, and is asked what it did
        await change(tx, this.me, row, 'pauses', tx.fragment`generation = generation + 1`)
      })
      return DOORS_KNOW_MS
    }
    if (before.state === 'changing' && using?.kind === 'asked' && before.spaceId !== using.id) return this.moveTo(before, using)
    if (before.state === 'changing' && update?.state === 'changing' && !update.changedAt) return this.changeVersion(before, update)
    const reached = await this.reach(before)
    if (typeof reached === 'number') return this.isGivenUp(before, update) ? this.goBack(before, update!) : reached
    const { at, said } = reached
    if (said.lost || (said.brought?.state === 'failed' && reached.row.begins)) return this.comeBack(reached.row, said)
    let row = await this.hear(reached)
    if (using) await hearBack(this.stepOf(row), using, said)
    const isRefused = said.refused?.generation === row.generation
    if (said.generation < row.generation && !isRefused) return this.tellMachine(row, at)
    if (row.state === 'ready') {
      await this.watch(reached)
      const wait = await this.keepCopies({ row, at, said })
      if (wait !== null) return wait
      // Studio did not hear its Runtime yet: the code of before is used up, or too old
      if (!row.connectedAt && said.answers && this.env.now() - row.stateAt.getTime() > NUDGE_MS) {
        await this.inOrg('nudge', (tx) => change(tx, this.me, row, 'nudge', tx.fragment`generation = generation + 1`))
        return POLL_MS
      }
      return row.connectedAt ? LOOK_MS : NUDGE_MS
    }
    // nothing worked yet that could hold again
    if (isRefused) return LOOK_MS
    if (row.signIn === null && row.state === 'making') return LOOK_MS
    if (!said.answers) return this.isGivenUp(row, update) ? this.goBack(row, update!) : this.waitFor(row)
    // a new version answers nobody before a small run has worked with it
    const isNew = update?.state === 'changing' && row.image === update.toImage
    if (isNew) {
      const works = await worksNow(this.stepOf(row), at, said)
      if (works === false) return this.goBack(row, update)
      if (works === null) return POLL_MS
    }
    // the files of a copy come back before anybody works with it
    if (row.begins && (said.brought?.state !== 'made' || said.brought.files === null)) return POLL_MS
    const since = row.stateAt
    row = await this.inOrg('ready', async (tx) => {
      // somebody changes something at this moment: it is ready when it was told that too
      const [now] = await tx.named('studio.hosted.lock_ready')<{ generation: number }>`select generation from studio_hosted where org_id = ${tx.orgId} and id = ${row.id} for no key update`
      if (now?.generation !== row.generation) throw new Moved()
      const step = this.stepOf(row)
      if (isNew) await setDone(tx, step, row, update, said, since)
      if (using && row.spaceId === using.id) row = await setBack(tx, step, row, using, said)
      return setState(tx, this.me, row, 'ready', this.now())
    })
    this.env.logger.info('A hosted Runtime is ready', { event: 'studio_hosted_ready', hosted_id: row.id, org_id: this.orgId, state: before.state, duration_ms: this.env.now() - before.stateAt.getTime() })
    return 0
  }

  /** Its copies, its exports and its versions, while it works. The time until the next look; null: nothing of them is under way. */
  private async keepCopies({ row: before, at, said }: Reached): Promise<number | null> {
    const step = this.stepOf(before)
    let row = before
    try {
      const update = await announce(step, row)
      // also the one that begins now: its copy is asked for at the next look
      const isUpdating = update !== null && (update.state !== 'announced' || update.beginsAt.getTime() <= this.env.now())
      const isExporting = await keepExports(step, row, at, said)
      if (step.place.copies) {
        row = await hearCopies(step, row, said)
        await keepWhole(step, row, at, said, isUpdating)
        await dropOld(step, row)
        await tryOne(step, row)
      }
      if (update && (await prepare(step, row, update, said)) === 'change') return await this.makeWay(row, update.askedBy !== null)
      return isUpdating || isExporting || said.copies?.base?.state === 'making' ? 2_000 : null
    } catch (err) {
      if (err instanceof Moved) throw err
      this.env.logger.warn('The copies of a hosted Runtime could not be looked after', { event: 'studio_hosted_copies_step_failed', hosted_id: row.id, org_id: this.orgId, err })
      return null
    }
  }

  /** People chose a copy: when the Runtime has stopped, its volume takes the place of the one of now. */
  private async moveTo(before: HostedRow, using: RestoreRow): Promise<number> {
    const step = this.stepOf(before)
    if (before.machineId && before.asked < before.generation) {
      const reached = await this.reach(before)
      if (typeof reached !== 'number') return this.tellMachine(reached.row, reached.at, true)
      if (!(await readyToMove(step, before, using))) return reached
    } else if (!(await readyToMove(step, before, using))) return POLL_MS
    await this.stopMachine(before)
    // its database wrote to the volume that the next machine gets
    if (using.machineId) await step.place.machines.stop(step.place.machines.refOf(using.machineId), GRACE_SECONDS)
    await removeBeside(step, using)
    const row = await this.inOrg('read', (tx) => readHosted(tx, before.id, this.me))
    if (!row) throw new Moved()
    const one = await this.inOrg('restore', (tx) => readRestore(tx, using.id))
    await move(step, row, one!)
    return 0
  }

  /** The machine ends, and the next one has the new version. */
  private async changeVersion(row: HostedRow, update: UpdateRow): Promise<number> {
    await this.stopMachine(row)
    await this.inOrg('version', async (tx) => {
      await changeUpdate(tx, update, 'in_place', tx.fragment`changed_at = ${this.now()}`)
      await change(tx, this.me, row, 'set_image', tx.fragment`image = ${update.toImage}, tries = 0`)
    })
    return 0
  }

  private isGivenUp = (row: HostedRow, update: UpdateRow | null): boolean => row.state === 'changing' && update?.state === 'changing' && row.image === update.toImage && (row.tries >= SILENT_TRIES - 1 || isOver(this.env.now(), update, row.stateAt))

  /** It does not work in its place: the version of before does it again. */
  private async goBack(row: HostedRow, update: UpdateRow): Promise<number> {
    this.env.logger.error('A new version of a hosted Runtime does not work, and the one of before takes its place', { event: 'studio_hosted_update_back', hosted_id: row.id, org_id: this.orgId, version: update.toVersion })
    await this.stopMachine(row)
    await this.inOrg('version_back', async (tx) => {
      const next = await change(tx, this.me, row, 'set_image', tx.fragment`image = ${update.fromImage}, tries = 0, problem = null`)
      await setVersionBack(tx, this.stepOf(next), next, update)
    })
    return 0
  }

  /** The volume is lost. `said`: null when that is known, and it was tried without success. */
  private async comeBack(before: HostedRow, said: HostedState | null): Promise<number> {
    await this.stopMachine(before)
    let row = (await this.inOrg('read', (tx) => readHosted(tx, before.id, this.me))) ?? before
    if (row.state === 'ready') row = await this.inOrg('lost', (tx) => setState(tx, this.me, row, 'changing', this.now()))
    if (await comeBack(this.stepOf(row), row, said)) return 0
    if (row.problem !== 'lost') await this.inOrg('lost_for_good', (tx) => setProblem(tx, this.me, row, 'lost', false))
    return LOOK_MS
  }

  /** It stands still, or ends: nothing beside it goes on either, and no copy is looked at. */
  private async dropBeside(row: HostedRow): Promise<number> {
    const restores = await this.inOrg('beside', (tx) => listOpenRestores(tx, row.id))
    for (const one of restores) if (one.state === 'making' || one.state === 'ready') await this.inOrg('beside_ends', (tx) => endRestore(tx, one, 'thrown', this.now()))
    return restores.length === 0 ? LOOK_MS : this.beside(row, await this.inOrg('beside', (tx) => listOpenRestores(tx, row.id)))
  }

  /** Its machine as it is wanted, with an answer of it; else the time until the next look. */
  private async reach(before: HostedRow): Promise<Reached | number> {
    const { machines, calls, buckets, copies } = this.placeOf(before)
    let row = before
    if (buckets && !row.bucketAt) row = await this.makeBucket(row, buckets)
    if (copies && !row.copiesAt) row = await this.makeCopies(row, copies)
    if (row.machineId && row.machineSize !== row.size) return this.makeWay(row)
    if (!row.machineId) {
      row = await this.inOrg('machine', async (tx) => {
        const machineId = Bun.randomUUIDv7()
        return setMachine(tx, this.me, row, machineId, await sealDoorKey(this.env, tx, machineId, newDoorKey()), this.now())
      })
    }
    const door = await this.inOrg('door', (tx) => openDoorKey(this.env, tx, row.machineId!, row.door!))
    if (!row.machineRef) {
      const machine: HostedMachine = { orgId: this.orgId, spaceId: row.spaceId, machineId: row.machineId!, secret: JSON.stringify({ door }), env: await this.machineEnv(row), image: row.image, size: row.machineSize!, volume: 'large' }
      await machines.makeSpace(machine)
      const ref = await machines.make(machine)
      row = await this.inOrg('place', (tx) => change(tx, this.me, row, 'set_place', tx.fragment`machine_ref = ${ref}`))
      await machines.start(ref)
    }
    const { phase, url, isFull } = await machines.look(row.machineRef!)
    if (phase === 'stopped' || phase === 'gone') return this.startAnew(row)
    if (phase === 'made') await machines.start(row.machineRef!)
    if (isFull) {
      // another one would wait too, at the end of the line
      if (row.problem !== 'no_room') await this.inOrg('full', (tx) => setProblem(tx, this.me, row, 'no_room', false))
      return FULL_MS
    }
    const said = url === null ? null : await askState(calls, { url, door })
    if (!said) {
      // one that worked is asked again before another one takes its place
      if (row.state === 'ready' && row.tries < SILENT_TRIES) {
        await this.inOrg('silent', (tx) => setProblem(tx, this.me, row, 'broken', true))
        return AGAIN_MS[1]!
      }
      return row.state === 'ready' || this.env.now() - row.machineSince!.getTime() > DEAD_MS ? this.startAnew(row) : this.waitFor(row)
    }
    if (url !== row.machineUrl) {
      await machines.forget(row.machineRef!)
      row = await this.inOrg('url', (tx) => change(tx, this.me, row, 'set_url', tx.fragment`machine_url = ${url}, machine_at = coalesce(machine_at, ${this.now()})`))
    }
    return { row, at: { url: url!, door }, said }
  }

  private async makeBucket(row: HostedRow, buckets: Buckets): Promise<HostedRow> {
    const bucket = await buckets.make(row.id)
    return this.inOrg('bucket', async (tx) => {
      // a person can write a secret of theirs at the same moment
      const [now] = await tx.named('studio.hosted.lock_secrets')<{ secrets: Uint8Array }>`select secrets_encrypted as secrets from studio_hosted where org_id = ${tx.orgId} and id = ${row.id} for no key update`
      const secrets = await openSecrets(this.env, tx, row.id, keyOf(row), now!.secrets)
      return change(tx, this.me, row, 'set_bucket', tx.fragment`bucket_at = ${this.now()}, secrets_encrypted = ${await sealSecrets(this.env, tx, row.id, keyOf(row), { ...secrets, bucket })}`)
    })
  }

  /** Its second place, with two keys: one for its machine, and one that only reads for those beside it. One that works already goes on when the place is away. */
  private async makeCopies(row: HostedRow, copies: CopiesPlace): Promise<HostedRow> {
    try {
      const made = { ...(await copies.make(row.id)), filesReader: (await this.placeOf(row).buckets?.reader(row.id)) ?? null }
      return await this.inOrg('copies_at', async (tx) => {
        const [now] = await tx.named('studio.hosted.lock_secrets')<{ secrets: Uint8Array }>`select secrets_encrypted as secrets from studio_hosted where org_id = ${tx.orgId} and id = ${row.id} for no key update`
        const secrets = await openSecrets(this.env, tx, row.id, keyOf(row), now!.secrets)
        const sealed = await sealSecrets(this.env, tx, row.id, keyOf(row), { ...secrets, copies: { keys: secrets.copies?.keys ?? [newCopyKey(this.now())], ...made } })
        return change(tx, this.me, row, 'set_copies_at', tx.fragment`copies_at = ${this.now()}, secrets_encrypted = ${sealed}, generation = generation + case when told > 0 then 1 else 0 end`)
      })
    } catch (err) {
      if (err instanceof Moved || !row.readyAt) throw err
      this.env.logger.error('The second place of a hosted Runtime could not be made', { event: 'studio_hosted_no_second_place', hosted_id: row.id, org_id: this.orgId, region: row.region, err })
      return row
    }
  }

  /** What the program and its gateway read of themselves. No secret, and nothing says whose it is. The key of the list opens that list alone. */
  private async machineEnv(row: HostedRow): Promise<Record<string, string>> {
    const { studioAddress, nexgileEnv } = this.env
    const allowed = await this.inOrg('allowed', (tx) => listAddresses(tx, row.id))
    return {
      NEXGILE_ENV: nexgileEnv,
      NEXGILE_HOSTED_SIZE: row.size,
      NEXGILE_EGRESS_BROWSE_MODE: 'allowlist',
      NEXGILE_EGRESS_ONLY_LISTED: '1',
      NEXGILE_EGRESS_ALLOWED_DOMAINS: listOf(ownAddresses({ studioAddress, region: this.placeOf(row).region, signIn: row.signIn }), allowed.map(({ address }) => address)).join(','),
      NEXGILE_EGRESS_LIST_URL: `${studioAddress}${HOSTED_LIST_PATH}`,
      NEXGILE_EGRESS_LIST_KEY: listKeyOf(await this.secrets(row)),
    }
  }

  /** Once for each change: each time it hears another code for Studio, and the one of before works no more. */
  private async tellMachine(before: HostedRow, at: HostedMachineAt, isPaused = before.state === 'leaving'): Promise<number> {
    if (before.asked === before.generation && this.env.now() - before.askedAt!.getTime() < TELL_AGAIN_MS) return this.waitFor(before)
    const place = this.placeOf(before)
    const secrets = await this.secrets(before)
    const { row, spec } = await this.inOrg('spec', async (tx) => {
      const row = await readHosted(tx, before.id, this.me)
      if (!row) throw new Moved()
      const { connected } = await linkOf(tx, row.runtimeId)
      const code = connected || !row.runtimeId ? null : (await giveCode(this.env, tx, row.runtimeId)).code
      const domain = await findDomain(tx, row.id)
      return { row, spec: specOf(row, secrets, { address: addressOfHosted(place.region, row.label, domain), isPaused, region: place.region, copies: place.copies, studioAddress: this.env.studioAddress, code }) }
    })
    // changed since the secrets were read: the next step tells it
    if (row.edits !== before.edits) return 0
    const told = await tell(place.calls, at, spec)
    if (!told) return AGAIN_MS[0]!
    if (told.problems.length > 0) await this.refused(row, told.problems)
    else await this.inOrg('asked', (tx) => change(tx, this.me, row, 'set_asked', tx.fragment`asked = ${spec.generation}, asked_at = ${this.now()}`))
    this.env.logger.info('A hosted Runtime was told what it shall be', { event: 'studio_hosted_told', hosted_id: row.id, org_id: this.orgId, generation: spec.generation, problems: told.problems.length })
    return POLL_MS
  }

  /** What was wanted cannot begin: what worked last holds again, and what was refused stands beside it with the reasons, so that somebody can repair it. The people hear of it once. */
  private async refused(row: HostedRow, problems: ReadonlyArray<{ field: string; message: string }>): Promise<HostedRow> {
    const refused = JSON.stringify(problems.slice(0, 50).map(({ field, message }) => ({ field: field.slice(0, 300), message: message.slice(0, 1_000) })))
    const now = await this.inOrg('refused', async (tx) => {
      const [locked] = await tx.named('studio.hosted.lock_refused')<{ secrets: Uint8Array; generation: number }>`select secrets_encrypted as secrets, generation from studio_hosted where org_id = ${tx.orgId} and id = ${row.id} for no key update`
      // somebody changed it once more: that is told next
      if (locked!.generation !== row.generation) throw new Moved()
      const secrets = await openSecrets(this.env, tx, row.id, keyOf(row), locked!.secrets)
      const { good } = secrets
      const isGood = good !== null && good.settings === row.settings && good.signIn?.issuer === row.signIn?.issuer && good.signIn?.clientId === row.signIn?.clientId
      if (!good || isGood) return change(tx, this.me, row, 'set_refused', tx.fragment`refused = ${refused}::text::jsonb, problem = 'settings'`)
      const back = { ...secrets, signIn: good.signInSecret, settings: { ...secrets.settings, ...good.secrets } }
      return change(tx, this.me, row, 'set_back', tx.fragment`
        refused = ${refused}::text::jsonb, refused_settings = settings, problem = 'settings', settings = ${good.settings}, sign_in = ${good.signIn && JSON.stringify(good.signIn)}::text::jsonb, generation = generation + 1,
        secrets_encrypted = ${await sealSecrets(this.env, tx, row.id, keyOf(row), back)}, secret_names = ${JSON.stringify(Object.keys(back.settings).sort())}::text::jsonb`)
    })
    await this.tellPeople(now, 'settings')
    return now
  }

  /** Writes down how far it is, and what is wrong now. Nothing when nothing is new. */
  private async hear({ row: before, said }: Reached): Promise<HostedRow> {
    const row = before.signIn && before.signIn.hosts === null ? await this.askSignIn(before) : before
    if (said.refused && said.refused.generation === row.generation) return row.refused.length > 0 ? row : this.refused(row, said.refused.problems)
    const at = this.now()
    const next = await this.inOrg('hear', async (tx) => {
      const { connected, hasRelease, keys } = await linkOf(tx, row.runtimeId)
      const holds = said.generation >= row.generation && said.answers
      const problem: StudioHostedProblem | null = row.refused.length > 0 ? 'settings' : row.keyAwayAt ? 'key_away' : row.signIn && said.signIn === false ? 'sign_in' : null
      // the keys whose releases it takes are those of the organisation until the first release works. After that, two people in the Runtime confirm a new one, as everywhere
      const trusted = JSON.stringify(row.releaseAt ? row.trusted : named(keys))
      const isTrusted = digestOf(trusted) === digestOf(JSON.stringify(row.trusted))
      const steps = {
        database: !row.databaseAt && said.database, keys: !row.keysAt && said.generation > 0, signIn: !row.signInAt && holds && said.signIn === true, connected: !row.connectedAt && connected,
        administrator: !row.administratorAt && said.administratorAt !== null, release: !row.releaseAt && hasRelease,
      }
      // a machine that says something is not yet one that works: what ends again and again while it begins would begin without a pause
      const tries = row.state === 'ready' ? 0 : row.tries
      const isNew = said.version !== row.version || said.generation !== row.told || problem !== row.problem || tries !== row.tries || !isTrusted || Object.values(steps).some(Boolean)
      if (!isNew) return row
      if (problem === null && row.toldProblemAt) await tx.named('studio.hosted.told_well')`update studio_hosted set told_problem_at = null where org_id = ${tx.orgId} and id = ${row.id}`
      if (holds && said.generation !== row.told) await this.keepGood(tx, row)
      return change(tx, this.me, row, 'set_heard', tx.fragment`
        runtime_version = ${said.version}, told = ${said.generation}, problem = ${problem}, tries = ${tries}, trusted = ${trusted}::text::jsonb, generation = generation + ${isTrusted ? 0 : 1},
        database_at = coalesce(database_at, case when ${steps.database} then ${at}::timestamptz end), keys_at = coalesce(keys_at, case when ${steps.keys} then ${at}::timestamptz end),
        sign_in_at = coalesce(sign_in_at, case when ${steps.signIn} then ${at}::timestamptz end), connected_at = coalesce(connected_at, case when ${steps.connected} then ${at}::timestamptz end),
        administrator_at = coalesce(administrator_at, case when ${steps.administrator} then ${at}::timestamptz end), release_at = coalesce(release_at, case when ${steps.release} then ${at}::timestamptz end)`)
    })
    if (next.problem === 'sign_in' && this.env.now() - next.stateAt.getTime() > SIGN_IN_AGAIN_MS) await this.tellPeople(next, 'sign_in')
    return next
  }

  /** What it takes beside its limits, and who of ours may look inside. Neither stops anything else. */
  private async watch({ row, at, said }: Reached): Promise<void> {
    const { notifier, logger, now } = this.env
    try {
      if (said.used) await this.inOrg('used', (tx) => hearUsed(tx, notifier, row.id, said.used!, now()))
      const doors = await this.inOrg('doors_to_tell', (tx) => doorsToTell(tx, row.id))
      const heard = doors.length === 0 ? [] : await tellDoors(this.placeOf(row).calls, at, doors)
      if (heard === null) logger.warn('A hosted Runtime did not hear who may look inside', { event: 'studio_hosted_doors_not_told', hosted_id: row.id, org_id: this.orgId, count: doors.length })
      else if (heard.length > 0) await this.inOrg('doors_said', (tx) => hearDoors(this.env, notifier, tx, row.id, heard))
    } catch (err) {
      logger.warn('What a hosted Runtime takes, and who may look inside, could not be written down', { event: 'studio_hosted_not_watched', hosted_id: row.id, org_id: this.orgId, err })
    }
  }

  /** It works with what it was told: that holds again when something newer cannot begin. */
  private async keepGood(tx: OrgTx, row: HostedRow): Promise<void> {
    const [locked] = await tx.named('studio.hosted.lock_good')<{ secrets: Uint8Array; generation: number }>`select secrets_encrypted as secrets, generation from studio_hosted where org_id = ${tx.orgId} and id = ${row.id} for no key update`
    if (locked!.generation !== row.generation) return
    try {
      const secrets = await openSecrets(this.env, tx, row.id, keyOf(row), locked!.secrets)
      const good = { settings: row.settings, signIn: row.signIn, signInSecret: secrets.signIn, secrets: secrets.settings }
      if (digestOf(JSON.stringify(good)) === digestOf(JSON.stringify(secrets.good))) return
      await tx.named('studio.hosted.set_good')`update studio_hosted set secrets_encrypted = ${await sealSecrets(this.env, tx, row.id, keyOf(row), { ...secrets, good })} where org_id = ${tx.orgId} and id = ${row.id}`
    } catch (err) {
      // the Runtime works without it
      if (!(err instanceof OwnKeyAway)) throw err
    }
  }

  /** What the customer's sign-in service says of itself: the hosts that the Runtime has to reach, and what it can be asked for. Until it answers, its address alone is allowed. */
  private async askSignIn(row: HostedRow): Promise<HostedRow> {
    const signIn = row.signIn!
    if (signIn.askedAt && this.env.now() - Date.parse(signIn.askedAt) < SIGN_IN_AGAIN_MS) return row
    const said = await this.env.askSignIn(signIn.issuer)
    const more = JSON.stringify({ askedAt: this.now().toISOString(), ...said })
    return this.inOrg('sign_in', (tx) => change(tx, this.me, row, 'set_sign_in_hosts', tx.fragment`
      sign_in = case when sign_in ->> 'issuer' = ${signIn.issuer} then sign_in || ${more}::text::jsonb else sign_in end, generation = generation + ${said ? 1 : 0}`))
  }

  private async waitFor(row: HostedRow): Promise<number> {
    if (row.problem === null && this.env.now() - row.stateAt.getTime() > SLOW_MS) await this.inOrg('slow', (tx) => setProblem(tx, this.me, row, 'slow', false))
    return POLL_MS
  }

  /** Another size: whoever comes waits from now on, the machine ends with what it does, and the next one gets its volume. */
  private async makeWay(row: HostedRow, isAsked = true): Promise<number> {
    if (row.state === 'ready') {
      await this.inOrg('changes', (tx) => setState(tx, this.me, row, 'changing', this.now(), { isAsked }))
      return DOORS_KNOW_MS
    }
    await this.stopMachine(row)
    return 0
  }

  private async stopMachine(row: HostedRow): Promise<void> {
    if (row.machineRef) await this.placeOf(row).machines.stop(row.machineRef, GRACE_SECONDS)
    await this.removeMachines(row)
    await this.inOrg('machine_gone', (tx) => setMachineGone(tx, this.me, row))
  }

  /** A machine that ended by itself, or never answered. Its volume stays, and the next one gets it, later each time. The operators hear of the third one that does not get to work. */
  private async startAnew(row: HostedRow): Promise<number> {
    await this.removeMachines(row)
    await this.inOrg('anew', async (tx) => {
      let now = await setMachineGone(tx, this.me, row)
      if (now.state === 'ready') now = await setState(tx, this.me, now, 'changing', this.now())
      const { tries } = await setProblem(tx, this.me, now, 'broken', true)
      if (tries === SILENT_TRIES) await tellOperators(tx, this.env, row, { what: 'falls_over' }, `${row.id}:falls_over:${this.now().toISOString().slice(0, 10)}`)
    })
    this.env.logger.warn('A hosted Runtime gets another machine', { event: 'studio_hosted_anew', hosted_id: row.id, org_id: this.orgId, state: row.state, tries: row.tries })
    return row.state === 'ready' ? 0 : again(row.tries)
  }

  /** Whatever machine there is of it, also one of which only the place knows. How many the place knew. */
  private async removeMachines(row: HostedRow, spaces: readonly string[] = [row.spaceId]): Promise<number> {
    const { machines } = this.placeOf(row)
    const refs = new Set((await machines.list()).filter((one) => spaces.includes(one.spaceId)).map((one) => one.ref))
    const found = refs.size
    // of it, only a part can be left
    if (row.machineId) refs.add(machines.refOf(row.machineId))
    for (const ref of refs) await machines.remove(ref)
    return found
  }

  private async rest(row: HostedRow): Promise<number> {
    if (row.machineId) await this.stopMachine(row)
    return this.dropBeside(row)
  }

  // ── the end ────────────────────────────────────────────────────────────────

  /** Its Runtime works no more. Everything that is the customer's is written into one file, and stays there for a while. */
  private async leave(before: HostedRow): Promise<number> {
    const { buckets, calls } = this.placeOf(before)
    await this.dropBeside(before)
    if (before.exportAt) {
      const left = before.deleteAt!.getTime() - this.env.now()
      if (left <= 0) {
        await this.inOrg('over', (tx) => setState(tx, this.me, before, 'ending', this.now(), { why: 'over' }))
        return 0
      }
      // the file lies in the bucket. Without one it lies on the volume, and only the machine gives it
      if (buckets && before.machineId) await this.stopMachine(before)
      return Math.min(HOUR, left)
    }
    if (before.machineId && before.machineSize !== before.size) await this.inOrg('same_size', (tx) => change(tx, this.me, before, 'same_size', tx.fragment`size = machine_size`))
    const reached = await this.reach((await this.inOrg('read', (tx) => readHosted(tx, before.id, this.me))) ?? before)
    if (typeof reached === 'number') return reached
    const { row, at, said } = reached
    if (said.generation < row.generation) return this.tellMachine(row, at)
    const { exported } = said
    if (exported?.id === row.exportId && exported.state === 'made' && exported.sha256) {
      const done = await this.inOrg('exported', async (tx) => {
        const now = this.now()
        const next = await change(tx, this.me, row, 'set_exported', tx.fragment`
          export_at = ${now}, export_bytes = ${exported.bytes}, export_files = ${exported.files}, export_sha256 = ${exported.sha256}, delete_at = ${new Date(now.getTime() + L.leavingDays * DAY)}, problem = null, tries = 0`)
        await this.env.audit.record({ orgId: this.orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.exported', target: { type: 'studio_hosted', id: row.id }, outcome: 'success', details: { bytes: exported.bytes, files: exported.files } }, tx)
        return next
      })
      await this.inOrg('tell_export', async (tx) => {
        const recipients = await whoHears(tx, row.leaveAskedBy)
        if (recipients.length > 0) await this.env.notifier.notify(tx, { type: 'studio.hosted.export_ready', orgId: this.orgId, recipients, actorId: null, dedupeKey: `studio:hosted:export:${row.exportId}`, payload: { hostedId: row.id, deletesAt: done.deleteAt!.toISOString() } })
      })
      return 0
    }
    if (exported?.id === row.exportId && exported.state === 'making') return 2_000
    if (exported?.id === row.exportId) {
      await this.inOrg('not_exported', (tx) => setProblem(tx, this.me, row, 'export', true))
      await beginExport(calls, at, row.exportId!)
      return again(row.tries)
    }
    await beginExport(calls, at, row.exportId!)
    return POLL_MS
  }

  /** The customer stays after all: nobody has to keep a file with everything that is theirs. */
  private async dropExport(row: HostedRow): Promise<void> {
    await this.placeOf(row).buckets?.removeFile(row.id, exportKeyOf(row.exportId!))
    await this.inOrg('export_gone', (tx) => change(tx, this.me, row, 'drop_export', tx.fragment`export_id = null, export_at = null, export_bytes = null, export_files = null, export_sha256 = null`))
  }

  private async end(before: HostedRow): Promise<number> {
    const { machines, buckets, copies } = this.placeOf(before)
    let row = before
    const done = async (proof: HostedProof) => {
      row = await this.inOrg('proof', (tx) => setProof(tx, this.me, row, { ...row.proof, ...proof }))
    }
    const at = () => this.now().toISOString()
    // each volume that it ever had, and those of the copies beside it
    const spaces = await this.inOrg('spaces', (tx) => spacesOf(tx, row.id))
    const removeAll = async (): Promise<number> => {
      const found = await this.removeMachines(row, spaces)
      for (const space of spaces) await machines.removeSpace(space)
      return found
    }
    await this.removeMachines(row, spaces)
    await done({ machine: at() })
    await removeAll()
    // its database lay on its volume
    await done({ volume: at(), database: at() })
    if (buckets) await buckets.remove(row.id)
    await done({ files: at() })
    await copies?.remove(row.id)
    await done({ copies: at() })
    // one that was still being made while the others were deleted
    if ((await this.removeMachines(row, spaces)) > 0) await removeAll()
    await this.inOrg('ended', async (tx) => {
      const now = this.now()
      if (row.runtimeId) await dropRuntime(tx, row.runtimeId, now)
      await setAllCopiesDeleted(tx, row.id, now)
      await forgetOfCopies(tx, row.id, now)
      const ended = await setEnded(tx, this.me, row, { ...row.proof, keys: at(), names: at(), connection: at() }, now)
      await this.env.audit.record({ orgId: this.orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.ended', target: { type: 'studio_hosted', id: row.id }, outcome: 'success', details: { why: ended.endedWhy!, deleted: Object.keys(ended.proof!).length } }, tx)
    })
    this.env.logger.info('A hosted Runtime ended, and nothing of it is left', { event: 'studio_hosted_ended', hosted_id: row.id, org_id: this.orgId, region: row.region, reason: row.endedWhy })
    return AFTER_END_MS[0]!
  }

  private async lookOnceMore(row: HostedRow): Promise<number | null> {
    if (row.tries >= AFTER_END_MS.length) return null
    const { machines, buckets, copies: second } = this.placeOf(row)
    const spaces = await this.inOrg('spaces', (tx) => spacesOf(tx, row.id))
    const found = await this.removeMachines(row, spaces)
    let copies = 0
    for (const space of spaces) copies += await machines.removeSpace(space)
    const files = ((await buckets?.remove(row.id)) ?? 0) + ((await second?.remove(row.id)) ?? 0)
    if (found + copies + files > 0) this.env.logger.warn('Something of a hosted Runtime was made after its end, and is deleted now', { event: 'studio_hosted_late', hosted_id: row.id, org_id: this.orgId, machines: found, copies, files })
    const { tries } = await this.inOrg('looked', (tx) => countLook(tx, this.me, row))
    return AFTER_END_MS[tries] ?? null
  }

  /** Once for each time that something waits for a person: to the Owners and Admins. */
  private async tellPeople(row: Held & Pick<HostedRow, 'toldProblemAt' | 'orderedBy' | 'edits'>, why: StudioHostedProblem | StudioHostedStop): Promise<void> {
    if (row.toldProblemAt) return
    await this.inOrg('tell', async (tx) => {
      await tx.named('studio.hosted.set_told_problem')`update studio_hosted set told_problem_at = ${this.now()} where org_id = ${tx.orgId} and id = ${row.id}`
      await tellOf(tx, this.env.notifier, { hostedId: row.id, why }, `studio:hosted:needs:${row.id}:${why}:${row.edits}:${this.env.now()}`, row.orderedBy)
    })
  }
}

/** No two of them have the same name in the settings of a Runtime. */
export function named(keys: ReadonlyArray<{ name: string; publicKey: string }>): Array<{ name: string; publicKey: string }> {
  const seen = new Set<string>()
  return keys.map(({ name, publicKey }) => {
    let own = name.slice(0, 180)
    for (let n = 2; seen.has(own); n++) own = `${name.slice(0, 180)} (${n})`
    seen.add(own)
    return { name: own, publicKey }
  })
}

/** The Owners and Admins, and whoever ordered it, hear that something waits for a person. */
export async function tellOf(tx: OrgTx, notifier: Notifier, payload: { hostedId: string; why: StudioHostedProblem | StudioHostedStop | 'certificate' }, dedupeKey: string, orderedBy: string | null = null): Promise<void> {
  const recipients = await whoHears(tx, orderedBy)
  if (recipients.length > 0) await notifier.notify(tx, { type: 'studio.hosted.needs_you', orgId: tx.orgId, recipients, actorId: null, dedupeKey, payload })
}

/** Machines at the places that no Runtime knows: what a program that was stopped left, or a slow place made too late. Their volumes stay. How many it deleted. */
export async function removeHostedStrangers(env: HostedEnv): Promise<number> {
  let removed = 0
  for (const { machines, region } of env.places.values()) {
    try {
      const found = await machines.list()
      const strange = await strangeMachines(env.db, found)
      for (const { ref, machineId, spaceId } of found) {
        if (!strange.has(machineId)) continue
        env.logger.warn('A machine that belongs to no hosted Runtime is deleted', { event: 'studio_hosted_stranger', hosted_id: spaceId, region: region.code })
        await machines.remove(ref)
        removed++
      }
    } catch (err) {
      // one region that is away keeps nobody from looking at the others
      env.logger.warn('A region of the hosted Runtimes does not say which machines it has', { event: 'studio_hosted_region_away', region: region.code, err })
    }
  }
  return removed
}
