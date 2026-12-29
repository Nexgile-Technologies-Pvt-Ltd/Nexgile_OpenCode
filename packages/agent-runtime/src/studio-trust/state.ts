/** What holds after all changes: which keys two people have trusted, which requests wait, and what was taken back. */
import type { KeyAskedRow, TrustRow } from '../store/index.ts'

/** A request that nobody answers for so long is over: whoever still wants it asks again, and looks at the key again. */
export const ASK_DAYS = 7
const DAY_MS = 86_400_000

export interface TrustRequest {
  /** The number of the change, which names the request. */
  request: number
  name: string
  signingKey: string
  publicKey: string
  by: string
  at: Date
  reason: string
}
/** A step that somebody took. */
interface Step {
  by: string
  at: Date
  reason: string
}
export interface PageKey {
  signingKey: string
  name: string
  publicKey: string
  asked: Step
  agreed: Step
  /** Null: its signature counts. */
  ended: Step | null
}
export interface TrustState {
  /** By the id of the key, those that counted once and those that count now. */
  keys: Map<string, PageKey>
  /** Not answered yet, the oldest first, also those that are too old by now. */
  requests: TrustRequest[]
}

const stepOf = ({ by, at, reason }: TrustRow): Step => ({ by, at, reason })
export const isTooOld = ({ at }: Pick<TrustRequest, 'at'>, now: Date): boolean => now.getTime() - at.getTime() > ASK_DAYS * DAY_MS

/** Goes through the changes from the first one on. What two people have to do counts only when there were two, whoever wrote the line. */
export function stateOf(rows: readonly TrustRow[]): TrustState {
  const keys = new Map<string, PageKey>()
  const requests = new Map<number, KeyAskedRow>()
  for (const row of rows) {
    if (row.kind === 'key_asked') requests.set(row.change, row)
    else if (row.kind === 'key_refused') requests.delete(row.answers)
    else if (row.kind === 'key_trusted') {
      const asked = requests.get(row.answers)
      if (!asked || asked.signingKey !== row.signingKey || asked.by === row.by) continue
      // every other request for this key is answered with it
      for (const [change, { signingKey }] of requests) if (signingKey === row.signingKey) requests.delete(change)
      keys.set(row.signingKey, { signingKey: row.signingKey, name: asked.name, publicKey: asked.publicKey, asked: stepOf(asked), agreed: stepOf(row), ended: null })
    } else if (row.kind === 'key_ended') {
      const key = keys.get(row.signingKey)
      if (key && key.ended === null) keys.set(row.signingKey, { ...key, ended: stepOf(row) })
    }
  }
  return { keys, requests: [...requests.values()].map(({ change, name, signingKey, publicKey, by, at, reason }) => ({ request: change, name, signingKey, publicKey, by, at, reason })) }
}
