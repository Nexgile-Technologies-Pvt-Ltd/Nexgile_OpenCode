/**
 * A release that Studio sends to the trial (HST-2): somebody pressed "Try it hosted", and nobody sets anything up in the Runtime.
 *
 * - **What it needs is there first.** The settings of a trial grow with what is sent to it: the keys of the organisation, a made-up system for each connection, and the roles that the
 *   package names. They are read when the Runtime starts, so it starts once more when something is new. What was sent is on the volume, and each machine after this one has it again.
 * - **Nothing goes around its rules.** The release comes from Studio as in every Runtime and is installed and activated by the same routes, with an access key of an operator that only
 *   this program has. So its signature is checked, the record has both steps, and a release that may not become active does not.
 * - **It can come again.** Each step finds what is there already, so whoever tries again goes on where it ended.
 */
import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { examplesOf, type Rows, TRIAL_BASE, type TrialObstacle, type TrialSystem, trialOf } from '@nexgile/agent-spec/trial'
import { featuresOf, openByDigest } from '@nexgile/agent-runtime/releases'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { addAccessKey, revokeAccessKey, sha256 } from '@nexgile/agent-runtime/store'
import { StudioAway, StudioRefused } from '@nexgile/agent-runtime/studio-link'
import { z } from 'zod'
import { keyStartOf } from '../http/caller.ts'
import type { Program } from '../program.ts'
import { makeBases } from './bases.ts'
import { TRIAL_AREA } from './settings.ts'

/** A connection of a package to a made-up system, and with what that one begins; null: with its own data. */
export interface WantedSystem {
  name: string
  system: Exclude<TrialSystem, typeof TRIAL_BASE>
  begins: Rows[string] | null
}
/** What one package needs, from its newest release that was sent. */
interface Needs {
  package: string
  systems: WantedSystem[]
  leftOut: string[]
  roles: string[]
  models: string[]
  features: string[]
}
export interface Sent {
  keys: Array<{ name: string; publicKey: string }>
  /** The one that was sent last comes first. */
  packages: Needs[]
}
export const NOTHING_SENT: Sent = { keys: [], packages: [] }

/** Of all packages together. Where two have a connection of the same name, the one that was sent last says what is behind it, also that nothing is. */
export function wantedOf({ packages }: Sent): { systems: WantedSystem[] } & Record<'leftOut' | 'roles' | 'models' | 'features', string[]> {
  const all = (of: 'roles' | 'models' | 'features') => [...new Set(packages.flatMap((one) => one[of]))].sort()
  const systems = new Map<string, WantedSystem>([['ledgerly', { name: 'ledgerly', system: 'ledgerly', begins: null }]])
  const leftOut = new Set<string>()
  for (const one of packages.toReversed()) {
    for (const system of one.systems) {
      systems.set(system.name, system)
      leftOut.delete(system.name)
    }
    for (const name of one.leftOut) {
      systems.delete(name)
      leftOut.add(name)
    }
  }
  return { systems: [...systems.values()], leftOut: [...leftOut].sort(), roles: all('roles'), models: all('models'), features: all('features') }
}

export function needsOf(pkg: AgentPackage): { needs: Needs; obstacles: TrialObstacle[] } {
  const { systems, obstacles, models, roles } = trialOf(pkg)
  const { start } = examplesOf(pkg)
  return {
    obstacles,
    needs: {
      package: pkg.manifest.name, roles, models, features: featuresOf(pkg),
      systems: systems.flatMap(({ name, madeUp }) => (madeUp === null || madeUp === TRIAL_BASE ? [] : [{ name, system: madeUp, begins: start[name] ?? null }])),
      leftOut: systems.flatMap(({ name, madeUp }) => (madeUp === null ? [name] : [])),
    },
  }
}

/** Many more than anybody tries in two weeks. */
const MOST_PACKAGES = 100

/** On the volume, so that the next machine of the trial has it too. */
export class SentFile {
  constructor(private readonly folder: string) {}
  private readonly file = (): string => join(this.folder, 'sent.json')

  async read(): Promise<Sent> {
    return existsSync(this.file()) ? (JSON.parse(await readFile(this.file(), 'utf8')) as Sent) : NOTHING_SENT
  }

  async write(sent: Sent): Promise<void> {
    await writeFile(`${this.file()}.new`, JSON.stringify(sent), { mode: 0o600 })
    await rename(`${this.file()}.new`, this.file())
  }
}

/** With one more package, or the newer release of one. */
function withOne({ keys, packages }: Sent, needs: Needs, more: Sent['keys']): Sent {
  const known = new Set(keys.map(({ publicKey }) => publicKey))
  return { keys: [...keys, ...more.filter(({ publicKey }) => !known.has(publicKey))], packages: [needs, ...packages.filter((one) => one.package !== needs.package)].slice(0, MOST_PACKAGES) }
}

/** What Studio sends with it (`sendRelease` of apps/platform-api/src/studio/hosted/call.ts). */
export const SendRelease = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  /** The keys whose releases the organisation trusts. */
  keys: z.array(z.strictObject({ name: z.string().min(1).max(200), publicKey: z.string().min(1).max(500) })).min(1).max(50),
  /** Who pressed, by name: the record of the trial says it. */
  by: z.string().min(1).max(200),
})

/** `ownData`: its made-up system could not hold what the examples bring, so an example may not find what it names. `not_there`: Studio's list does not have it. `cannot`: a trial cannot have it (`obstacles`). `refused`: the Runtime says why, in `message`. `away`: Studio did not answer in time. `failed`: something in the machine did, and its log says what. */
export type SendAnswer =
  | { ok: true; release: string; systems: Array<{ name: string; ok: boolean; ownData: boolean }> }
  | { ok: false; why: 'not_there' | 'taken_back' | 'away' | 'cannot' | 'refused' | 'failed'; message: string; obstacles?: TrialObstacle[] }

/** Studio tells a Runtime of a new release within seconds. */
const LISTED_MS = 20_000
const LOOK_MS = 200
const KEY_NAME = 'Nexgile Studio'
const TEST_MS = 20_000
const no = (why: Extract<SendAnswer, { ok: false }>['why'], message: string, obstacles?: TrialObstacle[]): SendAnswer => ({ ok: false, why, message, ...(obstacles && { obstacles }) })

export interface Desk {
  /** The Runtime as it runs now. */
  program(): Program
  sent(): Sent
  /** The connections whose made-up system did not take the data of the examples. */
  ownData(): ReadonlySet<string>
  /** Keeps it, and starts the Runtime once more with settings that have it. */
  change(sent: Sent): Promise<void>
}

/** Installs and activates a release that Studio has for this trial, with everything that it needs. */
export async function sendRelease(desk: Desk, { digest, keys, by }: z.infer<typeof SendRelease>, signal: AbortSignal): Promise<SendAnswer> {
  const { studio } = desk.program().runtime
  if (!studio) return no('away', 'The trial is not connected with Studio.')
  const listed = async () => (await studio.releases()).find((one) => one.digest === digest)
  let release = await listed()
  for (const until = performance.now() + LISTED_MS; !release && performance.now() < until && !signal.aborted; release = await listed()) await Bun.sleep(LOOK_MS)
  if (!release) return no('not_there', 'Studio has not told the trial of this release yet.')
  if (release.state === 'taken_back') return no('taken_back', `${release.package} ${release.version} was taken back in Studio.`)

  const file = await studio.fileOf(release, signal).catch((err: unknown) => {
    if (err instanceof StudioAway || err instanceof StudioRefused) return err
    throw err
  })
  if (!(file instanceof Uint8Array)) return no('away', `The file did not arrive from Studio (${file.code}).`)
  const opened = await openByDigest(file)
  if (!opened.ok) return no('refused', opened.message)
  const { needs, obstacles } = needsOf(opened.model)
  if (obstacles.length > 0) return no('cannot', 'A trial does not have what this release needs.', obstacles)

  const before = desk.sent()
  const after = withOne(before, needs, keys)
  const [was, is] = [wantedOf(before), wantedOf(after)]
  if (!Bun.deepEquals([was, before.keys], [is, after.keys])) await desk.change(after)

  const program = desk.program()
  // before the release is active: its agents ask the base from the first moment on
  const bases = await makeBases(program.runtime, opened.model)
  const call = await asStudio(program)
  try {
    const installed = await call('POST', `/studio/releases/${digest}/install`)
    if (!installed.ok) return no(installed.status === 503 ? 'away' : 'refused', installed.message)
    const { id } = installed.body.release as { id: string }
    const active = await call('POST', `/releases/${id}/activate`, { reason: `${by} pressed “Try it hosted” in Studio.` })
    if (!active.ok) return no('refused', active.message)
    return { ok: true, release: id, systems: [...bases.map((name) => ({ name, ok: true, ownData: false })), ...(await testSystems(program, needs.systems, signal)).map((one) => ({ ...one, ownData: desk.ownData().has(one.name) }))] }
  } finally {
    await call.end()
  }
}

/** Asks each made-up system of a package once whether it answers. */
async function testSystems({ runtime }: Program, systems: readonly WantedSystem[], signal: AbortSignal): Promise<Array<{ name: string; ok: boolean }>> {
  return Promise.all(
    systems.map(async ({ name }) => {
      const result = await runtime.connectors.test({ areaId: TRIAL_AREA, connection: name, forPerson: null, signal: AbortSignal.any([signal, AbortSignal.timeout(TEST_MS)]) }).catch(() => null)
      return { name, ok: result?.ok === true }
    }),
  )
}

type Called = { ok: true; status: number; body: Record<string, unknown> } | { ok: false; status: number; message: string }

/** The routes of the Runtime for an operator that is no person: the record names the key. It works only until `end`. */
async function asStudio({ runtime: { store, clock }, url }: Program) {
  const key = `${keyStartOf('operator')}${randomBytes(32).toString('base64url')}`
  const id = Bun.randomUUIDv7()
  const actor = { kind: 'system' as const }
  await store.inArea(TRIAL_AREA, async (tx) => {
    const at = clock.now()
    const endsAt = new Date(at.getTime() + 3_600_000)
    await addAccessKey(tx, { id, name: KEY_NAME, hash: sha256(key), start: key.slice(0, keyStartOf('operator').length + 6), role: 'operator', by: 'trial', at, endsAt })
    await addAreaEvent(tx, clock, { type: 'key.created', v: 1, actor, details: { id, name: KEY_NAME, role: 'operator', endsAt: endsAt.toISOString() } })
  }, 'trial.key')
  const call = async (method: string, path: string, body?: object): Promise<Called> => {
    const res = await fetch(`${url}/api/v1/areas/${TRIAL_AREA}${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    const said = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    return res.ok ? { ok: true, status: res.status, body: said as Record<string, unknown> } : { ok: false, status: res.status, message: said.error?.message ?? `HTTP ${res.status}` }
  }
  return Object.assign(call, {
    async end(): Promise<void> {
      await store.inArea(TRIAL_AREA, async (tx) => {
        const ended = await revokeAccessKey(tx, id, { by: 'trial', at: clock.now() })
        if (ended) await addAreaEvent(tx, clock, { type: 'key.revoked', v: 1, actor, details: { id } })
      }, 'trial.key_ends')
    },
  })
}
