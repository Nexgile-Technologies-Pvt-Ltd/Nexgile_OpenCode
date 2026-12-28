/** Keeps when agents and workflows worked with a connection the last time (CNX-3, #2011), so that whoever looks after it sees whether anybody needs it. */
import type { Clock } from '../contracts/index.ts'
import { noteConnectionUse, type Store } from '../store/index.ts'
import type { ConnectionUses, GatewayLog } from './parts.ts'

/** Each program writes the same connection once in this time, however many calls it makes. */
const AGAIN_MS = 60_000

export class StoredUses implements ConnectionUses {
  private readonly noted = new Map<string, number>()

  constructor(private readonly parts: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; log: GatewayLog }) {}

  note(areaId: string, connection: string): void {
    const { store, clock, log } = this.parts
    const at = clock.now()
    const key = JSON.stringify([areaId, connection])
    if (at.getTime() - (this.noted.get(key) ?? 0) < AGAIN_MS) return
    this.noted.set(key, at.getTime())
    store.inArea(areaId, (tx) => noteConnectionUse(tx, connection, at), 'gateway.connection_used').catch((error: unknown) => {
      this.noted.delete(key)
      log.warn('connection_use_not_noted', { connection, why: error instanceof Error ? error.name : 'unknown error' })
    })
  }
}
