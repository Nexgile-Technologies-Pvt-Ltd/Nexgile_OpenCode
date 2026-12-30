/** What the platform asks the machine of a hosted Runtime (RDY-6; `apps/agent-runtime/src/hosted/gate.ts` answers). Every request shows the key of the door, and over TLS only a machine with a certificate of ours is asked. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { type Calls, DOOR_KEY_HEADER, wayTo } from '../call.ts'
import type { HostedSpec } from './spec.ts'

/** Below it is what is no page of the Runtime. The door lets nobody there. */
export const HOSTED_PATHS = '/.nexgile'
/** The machine asks the customer's sign-in service meanwhile. */
const ASK_MS = 15_000

const Problem = z.object({ field: z.string(), message: z.string() })
const Told = z.object({ generation: z.number().int(), problems: z.array(Problem).max(100) })
export type Told = z.infer<typeof Told>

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
})
export type HostedState = z.infer<typeof HostedState>

export interface HostedMachineAt {
  url: string
  door: string
}

async function ask(calls: Calls, { url, door }: HostedMachineAt, path: string, init: { method?: string; body?: string } = {}): Promise<Response | null> {
  try {
    return await fetch(`${url}${HOSTED_PATHS}${path}`, { ...init, headers: { [DOOR_KEY_HEADER]: door, ...(init.body && { 'content-type': 'application/json' }) }, redirect: 'manual', signal: AbortSignal.timeout(ASK_MS), ...wayTo(calls, url) } as RequestInit)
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

// ── the export of a place without buckets ────────────────────────────────────

/** The door gives the file to whoever has an address that this program made, for a few minutes. */
export const exportPathOf = (id: string): string => `${HOSTED_PATHS}/exports/${id}`
export const proofOf = (door: string, id: string, until: number): string => createHmac('sha256', door).update(`export ${id} ${until}`).digest('base64url')
export function isProof(door: string, id: string, until: number, proof: string, now: number): boolean {
  const [mine, theirs] = [Buffer.from(proofOf(door, id, until)), Buffer.from(proof)]
  return until * 1000 > now && mine.length === theirs.length && timingSafeEqual(mine, theirs)
}
