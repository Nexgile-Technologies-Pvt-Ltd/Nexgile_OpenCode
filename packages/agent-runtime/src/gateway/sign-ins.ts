/**
 * Operators hear that a business system does not take the sign-in of a connection any more (RTM-8, #1643): its key was changed there, has run out
 * or was taken back. Each run that needs it fails or goes on without the system, and none of them says that the others do too.
 */
import { areaSignInOf } from '../connectors/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addTrouble, getConnection, type Store } from '../store/index.ts'
import type { GatewayLog, RefusedSignIns, Repairs } from './parts.ts'

/** They hear of the same connection once in this time. */
const TELL_AGAIN_MS = 10 * 60_000
/** Calls that were out while somebody repaired the connection are refused for so long, and nobody has to do anything about that. */
const STILL_OUT_MS = 60_000
/** As the connectors say it: a server that takes requests, and a database. */
const CODES: ReadonlySet<string> = new Set(['sign_in_needed', 'no_login'])
export const isSignInRefused = (code: string): boolean => CODES.has(code)

const NEW_KEY = 'It was changed there, has run out or was taken back. Give the connection one that is taken, and then let the failed steps go on.'
const WORDS = {
  key: (name: string) => `The system behind the connection "${name}" does not take its key any more, so steps that need it fail. ${NEW_KEY}`,
  client: (name: string) => `The service that signs people in to "${name}" does not take the client or its secret any more, so steps that need the account of a person fail. Nobody has to connect their account again. ${NEW_KEY}`,
  /** Of the area, to which an administrator agreed. The secret of its client is one cause of two, and the message of the failed step says which. */
  account: (name: string) => `The access of the area to the system behind the connection "${name}" does not work any more, so steps that need it fail. It has ended there or was taken back, or the secret of the connection was changed. An administrator connects the account again. Then let the failed steps go on.`,
}

export class StoredSignIns implements RefusedSignIns {
  private readonly told = new Map<string, number>()
  /** The first call that was refused beside a good test of the connection. */
  private readonly beside = new Map<string, number>()

  constructor(private readonly parts: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; log: GatewayLog; repairs?: Pick<Repairs, 'stands'> }) {}

  async tell(areaId: string, connection: string, refused: 'key' | 'client'): Promise<void> {
    const { store, clock, log, repairs } = this.parts
    const key = JSON.stringify([areaId, connection])
    const standing = refused === 'key' ? ((await repairs?.stands(areaId, connection)) ?? null) : null
    // whoever looks after the repair has told them, and takes it back by itself
    if (standing === 'refused') return
    const at = clock.now()
    if (standing === 'taken') {
      const first = this.beside.get(key)
      if (first === undefined || at.getTime() - first >= TELL_AGAIN_MS) return void this.beside.set(key, at.getTime())
      if (at.getTime() - first < STILL_OUT_MS) return
    }
    const last = this.told.get(key)
    if (last !== undefined && at.getTime() - last < TELL_AGAIN_MS) return
    this.told.set(key, at.getTime())
    try {
      await store.inArea(areaId, async (tx) => {
        const isAccount = refused === 'key' && areaSignInOf((await getConnection(tx, connection))?.settings ?? {}) !== null
        await addTrouble(tx, { code: 'connection.refused', about: { connection }, message: WORDS[isAccount ? 'account' : refused](connection), at })
      }, 'gateway.sign_in_refused')
    } catch (error) {
      this.told.delete(key)
      log.warn('operators_not_told', { code: 'connection.refused', connection, why: error instanceof Error ? error.name : 'unknown error' })
    }
  }
}
