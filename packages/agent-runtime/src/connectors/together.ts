/**
 * A connection with its secret, both of the same settings. Several copies of the program read them at each call, and an administrator may change the
 * connection between the two: a secret that was given for another address never goes to the one of before, and no call is without a secret for a moment.
 */
import type { SecretsToTry } from '../secrets/index.ts'
import { type ConnectionRow, getConnection, readAsSet, type Store } from '../store/index.ts'
import { CallFailure, SETTINGS_AWAY } from './failure.ts'
import { mayGoOn } from './secret-look.ts'

class ChangedMeanwhile extends CallFailure {
  constructor(connection: string) {
    super('not_sent', SETTINGS_AWAY, `Somebody has changed the connection "${connection}" at this moment.`, true)
  }
}
const MOST_READS = 3

/** Reads once more when somebody has changed the connection in the middle. */
export const together = <Asked extends unknown[], Got>(read: (...asked: Asked) => Promise<Got>) => async (...asked: Asked): Promise<Got> => {
  for (let time = 1; ; time++) {
    try {
      return await read(...asked)
    } catch (error) {
      if (!(error instanceof ChangedMeanwhile) || time === MOST_READS) throw error
    }
  }
}

type SecretOf = (areaId: string, name: string) => Promise<SecretsToTry>
export const rowNow = async (store: Pick<Store, 'inArea'>, areaId: string, name: string): Promise<ConnectionRow | null> => (await readAsSet(store, areaId, (tx) => getConnection(tx, name), 'connectors.connection')).read

/** One of the secrets of a connection that was read just now, for `together`. `again` reads that connection. The one before may have been for another way to sign in, which the settings do not say any more. */
export async function secretFor(row: ConnectionRow, { secretOf, again }: { secretOf: SecretOf; again: () => Promise<ConnectionRow | null> }, areaId: string, name: string): Promise<Pick<SecretsToTry, 'value' | 'old'>> {
  const { value, old, isNewer } = await secretOf(areaId, name)
  if (isNewer) {
    const now = await again()
    if (!now || !Bun.deepEquals([now.kind, now.settings, now.secret], [row.kind, row.settings, row.secret])) throw new ChangedMeanwhile(row.name)
  }
  return { value, old: old && mayGoOn(row) ? old : null }
}

/** The connection of this kind with its secret. Null: there is none. */
export const connectionWithSecret = ({ store, secretOf, kind }: { store: Pick<Store, 'inArea'>; secretOf: SecretOf; kind: string }) =>
  together(async (areaId: string, name: string): Promise<{ settings: ConnectionRow['settings']; secret: string | null; old: SecretsToTry['old'] } | null> => {
    const again = (): Promise<ConnectionRow | null> => rowNow(store, areaId, name)
    const row = await again()
    if (row?.kind !== kind) return null
    if (row.secret === null) return { settings: row.settings, secret: null, old: null }
    const { value, old } = await secretFor(row, { secretOf, again }, areaId, row.secret)
    return { settings: row.settings, secret: value, old }
  })
