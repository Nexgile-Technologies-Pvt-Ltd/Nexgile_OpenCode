/** What the platform asks the machine of a trial. Every request shows the key of the door, and over TLS only a machine with a certificate of ours is asked. */
import { z } from 'zod'

export const DOOR_KEY_HEADER = 'x-nexgile-door'
export const PERSON_HEADER = 'x-nexgile-person'
/** Below it is what is no page of the Runtime: `state` and `sign-in` of the machine, and `enter` of the platform. */
export const TRIAL_PATHS = '/.nexgile'
const ASK_MS = 5_000
/** In this time the machine hears of the release from Studio, starts its Runtime once more, installs and activates. */
const SEND_MS = 90_000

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

const Why = z.enum(['not_there', 'taken_back', 'away', 'cannot', 'refused', 'failed'])
/** What the machine says about a release that it was sent (`SendAnswer` of apps/agent-runtime/src/trial/releases.ts). */
export const SendAnswer = z.union([
  z.object({ ok: z.literal(true), systems: z.array(z.object({ name: z.string().max(200), ok: z.boolean(), ownData: z.boolean().default(false) })).max(1_000) }),
  z.object({ ok: z.literal(false), why: Why, message: z.string() }),
])
export type SendAnswer = z.infer<typeof SendAnswer>

/** Lets the machine install a release that Studio has for it, with everything that it needs, and activate it. Null: it does not answer, or not as it should. */
export async function sendToMachine(calls: Calls, url: string, doorKey: string, release: { digest: string; keys: Array<{ name: string; publicKey: string }>; by: string }): Promise<SendAnswer | null> {
  try {
    const res = await fetch(`${url}${TRIAL_PATHS}/releases`, {
      method: 'POST', headers: { [DOOR_KEY_HEADER]: doorKey, 'content-type': 'application/json' }, body: JSON.stringify(release), redirect: 'manual', signal: AbortSignal.timeout(SEND_MS), ...wayTo(calls, url),
    } as RequestInit)
    return res.ok ? (SendAnswer.safeParse(await res.json()).data ?? null) : null
  } catch {
    return null
  }
}
