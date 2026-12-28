/** What the platform asks the machine of a trial. Every request shows the key of the door, and over TLS only a machine with a certificate of ours is asked. */
import { z } from 'zod'

export const DOOR_KEY_HEADER = 'x-nexgile-door'
export const PERSON_HEADER = 'x-nexgile-person'
/** Below it is what is no page of the Runtime: `state` and the sign-in of the machine, `models` and `enter` of the platform. */
export const TRIAL_PATHS = '/.nexgile'
const ASK_MS = 5_000

/** How far the machine is. */
export const MachineState = z.object({ database: z.boolean(), answers: z.boolean(), version: z.string().min(1).max(60).nullable() })
export type MachineState = z.infer<typeof MachineState>

export interface Calls {
  /** The certificates of the machines; null: those that everybody trusts. */
  tlsCa(): string | null
  /** For a developer's machine that reaches Fly.io through a relay. */
  proxy: string | null
}

/** The options of `fetch` that Bun knows besides the usual ones. */
export const wayTo = ({ tlsCa, proxy }: Calls, url: string): object => {
  const ca = url.startsWith('https:') ? tlsCa() : null
  return { ...(ca !== null && { tls: { ca, rejectUnauthorized: true } }), ...(proxy !== null && { proxy }) }
}

/** Null: it does not answer, or not as it should. */
export async function askMachine(calls: Calls, url: string, doorKey: string): Promise<MachineState | null> {
  try {
    const res = await fetch(`${url}${TRIAL_PATHS}/state`, { headers: { [DOOR_KEY_HEADER]: doorKey }, redirect: 'manual', signal: AbortSignal.timeout(ASK_MS), ...wayTo(calls, url) } as RequestInit)
    return res.ok ? (MachineState.safeParse(await res.json()).data ?? null) : null
  } catch {
    return null
  }
}
