/**
 * Operators hear that a business system does not take the sign-in of a connection any more (RTM-8, #1643): its key was changed there, has run out
 * or was taken back. Each run that needs it fails or goes on without the system, and none of them says that the others do too.
 */
import type { Clock } from '../contracts/index.ts'
import { addTrouble, type Store } from '../store/index.ts'
import type { GatewayLog, RefusedSignIns } from './parts.ts'

/** They hear of the same connection once in this time. */
const TELL_AGAIN_MS = 10 * 60_000
/** As the connectors say it: a server that takes requests, and a database. */
const CODES: ReadonlySet<string> = new Set(['sign_in_needed', 'no_login'])
export const isSignInRefused = (code: string): boolean => CODES.has(code)

const WORDS = {
  key: (name: string) => `The system behind the connection "${name}" does not take its key any more, so steps that need it fail.`,
  client: (name: string) => `The service that signs people in to "${name}" does not take the client or its secret any more, so steps that need the account of a person fail. Nobody has to connect their account again.`,
}

export class StoredSignIns implements RefusedSignIns {
  private readonly told = new Map<string, number>()

  constructor(private readonly parts: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; log: GatewayLog }) {}

  async tell(areaId: string, connection: string, refused: 'key' | 'client'): Promise<void> {
    const { store, clock, log } = this.parts
    const at = clock.now()
    const key = JSON.stringify([areaId, connection])
    const last = this.told.get(key)
    if (last !== undefined && at.getTime() - last < TELL_AGAIN_MS) return
    this.told.set(key, at.getTime())
    const message = `${WORDS[refused](connection)} It was changed there, has run out or was taken back. Give the connection one that is taken, and then let the failed steps go on.`
    try {
      await store.inArea(areaId, (tx) => addTrouble(tx, { code: 'connection.refused', about: { connection }, message, at }), 'gateway.sign_in_refused')
    } catch (error) {
      this.told.delete(key)
      log.warn('operators_not_told', { code: 'connection.refused', connection, why: error instanceof Error ? error.name : 'unknown error' })
    }
  }
}
