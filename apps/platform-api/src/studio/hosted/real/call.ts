/** What the platform asks the machine of a hosted Runtime (RDY-6; `apps/agent-runtime/src/hosted/gate.ts` answers). Every request shows the key of the door, and over TLS only a machine with a certificate of ours is asked. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { STUDIO_HOSTED_WATCH, type StudioHostedDoorEnd } from '@nexgile/platform-client'
import { z } from 'zod'
import { HostedUsed } from '../watch/used.ts'
import { type Calls, DOOR_KEY_HEADER, wayTo } from '../call.ts'
import type { HostedSpec } from './spec.ts'

/** Below it is what is no page of the Runtime. The door lets nobody there. */
export const HOSTED_PATHS = '/.nexgile'
/** The machine asks the customer's sign-in service meanwhile. */
const ASK_MS = 15_000
/** The small run gets as long as `ANSWER_MS` of apps/agent-runtime/src/hosted/check.ts gives it. */
const CHECK_MS = 30_000

const Problem = z.object({ field: z.string(), message: z.string() })
const Told = z.object({ generation: z.number().int(), problems: z.array(Problem).max(100) })
export type Told = z.infer<typeof Told>

const Count = z.number().min(0)
const Moment = z.iso.datetime()
const TryStep = z.enum(['copy', 'counts', 'tables', 'record', 'start', 'run'])
const Check = z.enum(['passed', 'failed', 'none'])
/** The name of a piece of the log of PostgreSQL. */
const LogFile = z.string().regex(/^[0-9A-F]{24}$/)

/** How far the machine is. */
export const HostedState = z.object({
  version: z.string().min(1).max(60),
  /** Of the spec that holds now. 0: it was told nothing yet. */
  generation: z.number().int().min(0),
  database: z.boolean(),
  answers: z.boolean(),
  signIn: z.boolean().nullable(),
  connected: z.boolean(),
  administratorAt: z.iso.datetime().nullable(),
  refused: Told.nullable(),
  exported: z.object({ id: z.string(), state: z.enum(['making', 'made', 'failed']), bytes: z.number().min(0), files: z.number().int().min(0), sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable() }).nullable(),
  /** What it takes, beside the limits of its size. Null: it does not run now. A machine of before says nothing about it. */
  used: HostedUsed.nullish(),
  /** Nothing can begin with what lies on its volume. */
  lost: z.enum(['gone', 'broken']).nullish(),
  /** Of a machine that began with a copy (RDY-7). `at`: the moment that its database has now. */
  brought: z.object({
    id: z.string(), state: z.enum(['making', 'made', 'failed']), phase: z.enum(['copy', 'log']), done: Count, all: Count, at: Moment.nullable(), files: Count.nullable(),
  }).nullish(),
  /** What came of trying a copy. `different`: names of tables of ours. */
  tried: z.object({
    state: z.enum(['working', 'done']), step: TryStep, failed: TryStep.nullable(), rows: z.object({ tables: Count, rows: Count, different: z.array(z.string().max(200)).max(1_000) }).nullable(),
    record: z.object({ areas: Count, runs: Count, events: Count, lists: Count, openRuns: Count, problems: Count, notInEngine: Count, keysMissing: Count }).nullable(), files: z.object({ named: Count, lost: Count }).nullable(),
    tablesMs: Count.nullable(), startMs: Count.nullable(), check: Check.nullable(),
  }).nullish(),
  copies: z.object({
    chain: z.uuid(), until: Moment.nullable(), problem: z.enum(['away', 'full']).nullable(),
    base: z.discriminatedUnion('state', [
      z.object({ id: z.uuid(), state: z.enum(['making', 'failed']), bytes: Count }),
      z.object({ id: z.uuid(), state: z.literal('made'), chain: z.uuid(), from: LogFile, to: LogFile, point: z.string().max(200), at: Moment, bytes: Count, rows: Count.nullable() }),
    ]).nullable(),
  }).nullish(),
  /** Whether the work that was open went over from the machine of before. */
  takenOver: z.object({ from: z.string().max(60), runs: Count, conversations: Count, lost: Count }).nullish(),
})
export type HostedState = z.infer<typeof HostedState>

export interface HostedMachineAt {
  url: string
  door: string
}

async function ask(calls: Calls, { url, door }: HostedMachineAt, path: string, init: { method?: string; body?: string } = {}, ms = ASK_MS): Promise<Response | null> {
  try {
    return await fetch(`${url}${HOSTED_PATHS}${path}`, { ...init, headers: { [DOOR_KEY_HEADER]: door, ...(init.body && { 'content-type': 'application/json' }) }, redirect: 'manual', signal: AbortSignal.timeout(ms), ...wayTo(calls, url) } as RequestInit)
  } catch {
    return null
  }
}

const read = async <T>(answer: Response | null, statuses: readonly number[], shape: z.ZodType<T>): Promise<T | null> => {
  if (!answer || !statuses.includes(answer.status)) {
    await answer?.body?.cancel().catch(() => {})
    return null
  }
  return shape.safeParse(await answer.json().catch(() => null)).data ?? null
}

/** Null: it does not answer, or not as it should. */
export const askState = async (calls: Calls, at: HostedMachineAt): Promise<HostedState | null> => read(await ask(calls, at, '/state'), [200], HostedState)

/** `isOnlyChecked`: what is wrong with it is said, and nothing changes. */
export const tell = async (calls: Calls, at: HostedMachineAt, spec: HostedSpec, isOnlyChecked = false): Promise<Told | null> =>
  read(await ask(calls, at, `/spec${isOnlyChecked ? '?check=1' : ''}`, { method: 'PUT', body: JSON.stringify(spec) }), [200, 422], Told)

/** The same id twice makes one export. False: it does not begin now. */
export async function beginExport(calls: Calls, at: HostedMachineAt, id: string): Promise<boolean> {
  const answer = await ask(calls, at, `/exports/${id}`, { method: 'POST' })
  await answer?.body?.cancel().catch(() => {})
  return answer?.status === 202
}

// ── its copies, and a change of its version (RDY-7) ─────────────────────────

/** The same id twice makes one whole copy. False: it does not begin now. */
export async function beginCopy(calls: Calls, at: HostedMachineAt, id: string): Promise<boolean> {
  const answer = await ask(calls, at, `/copies/${id}`, { method: 'POST' })
  await answer?.body?.cancel().catch(() => {})
  return answer?.status === 202
}

/** Its Runtime has stopped, and writes down what it did outside after this moment, for the one that takes its place. How much that is. Null: not now. */
export const writeDone = async (calls: Calls, at: HostedMachineAt, id: string, after: Date): Promise<number | null> =>
  (await read(await ask(calls, at, `/since/${id}?after=${encodeURIComponent(after.toISOString())}`, { method: 'POST' }), [200], z.object({ count: Count })))?.count ?? null

/** One small run through the Runtime. Null: it does not answer. */
export const askCheck = async (calls: Calls, at: HostedMachineAt): Promise<z.infer<typeof Check> | null> => (await read(await ask(calls, at, '/check', {}, CHECK_MS), [200], z.object({ check: Check })))?.check ?? null

// ── who of Nexgile may look inside ───────────────────────────────────────────

export interface DoorToTell {
  id: string
  /** The name of the person. */
  person: string
  reason: string
  withTexts: boolean
  areas: string[]
  hours: number
  /** The name of the Owner who asked for it. */
  askedBy: string | null
  askedAt: string
  /** Why it is over, as we know it. Null: it is not. */
  ended: StudioHostedDoorEnd | null
}
/** Who said yes in the Runtime is not said here: it stands in the record there. */
const DoorSaid = z.object({ id: z.uuid(), state: z.enum(['asked', 'open', 'ended']), openedAt: Moment.nullable(), until: Moment.nullable(), endedWhy: z.enum(['administrator', 'refused', 'time']).nullable() })
export type HostedDoorSaid = z.infer<typeof DoorSaid>

/** All of them at once: one that is not in the list is over. Null: it does not answer, or it is a machine of before, which knows no such doors. */
export const tellDoors = async (calls: Calls, at: HostedMachineAt, doors: readonly DoorToTell[]): Promise<HostedDoorSaid[] | null> =>
  (await read(await ask(calls, at, '/help', { method: 'PUT', body: JSON.stringify({ doors }) }), [200], z.object({ doors: z.array(DoorSaid).max(200) })))?.doors ?? null

const Seen = z.union([z.object({ text: z.string().max(STUDIO_HOSTED_WATCH.look), next: z.string().max(200).nullable() }), z.object({ refused: z.enum(['closed', 'no_texts', 'no_area', 'not_found']) })])
/** One look through a door. The Runtime writes it into its record before it answers. */
export async function lookThrough(calls: Calls, at: HostedMachineAt, doorId: string, { what, ...rest }: { what: string; area?: string | undefined; id?: string | undefined; after?: string | undefined }): Promise<z.infer<typeof Seen> | null> {
  const query = new URLSearchParams({ what })
  for (const [name, value] of Object.entries(rest)) if (value !== undefined) query.set(name, value)
  return read(await ask(calls, at, `/help/${doorId}?${query}`), [200, 403, 404], Seen)
}

// ── the export of a place without buckets ────────────────────────────────────

/** The door gives the file to whoever has an address that this program made, for a few minutes. */
export const exportPathOf = (id: string): string => `${HOSTED_PATHS}/exports/${id}`
export const proofOf = (door: string, id: string, until: number): string => createHmac('sha256', door).update(`export ${id} ${until}`).digest('base64url')
export function isProof(door: string, id: string, until: number, proof: string, now: number): boolean {
  const [mine, theirs] = [Buffer.from(proofOf(door, id, until)), Buffer.from(proof)]
  return until * 1000 > now && mine.length === theirs.length && timingSafeEqual(mine, theirs)
}
