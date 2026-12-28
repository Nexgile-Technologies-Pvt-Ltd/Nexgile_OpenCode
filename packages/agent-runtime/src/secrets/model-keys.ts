/**
 * The keys of connections to models that administrators of an area have given to the Runtime (`stored`, MDL-1). They lie encrypted in the table of
 * the secrets, under a name that no connection to a business system can have, so none of the two is ever used for the other. All parts of one sign-in,
 * such as the certificate of a client and its password, are one value: they hold together or not at all. (docs/agents/models.md)
 */
import type { Clock } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent } from '../record/index.ts'
import { type AreaActor, type AreaTx, deleteStoredSecret, getSecret, listSecrets, putSecret, type Store } from '../store/index.ts'
import type { KeptSecret } from './kept.ts'
import { SecretMissing, type SecretSource } from './local.ts'
import { openSecret, sealSecret } from './stored.ts'

const FRONT = 'model:'
export const secretOfModels = (connection: string): string => `${FRONT}${connection}`
/** The connection to models whose key has this name among the secrets. Null: it is the secret of something else. */
export const connectionOfModelKey = (name: string): string | null => (name.startsWith(FRONT) ? name.slice(FRONT.length) : null)

type Parts = Readonly<Record<string, string>>
/** Where the keys come from that are `stored`. */
export interface GivenModelKeys {
  /** Reads what an administrator has given, and everything else where it was read before. */
  beside(own: SecretSource): SecretSource
}
const besideOwn = (own: SecretSource, partsOf: (area: string, connection: string) => Promise<Parts>): SecretSource => ({
  async read(place) {
    if (!('kept' in place)) return own.read(place)
    const { area, kept, part } = place
    const parts = await partsOf(area, kept)
    if (!Object.hasOwn(parts, part)) throw new SecretMissing(`Nobody has given the Runtime the key for it yet. An administrator does it on the page "Models", at the connection "${kept}".`)
    return parts[part]!
  },
})
/** Those that another program has sent, by their connections: for the tests of a package, which have a database of their own. */
export const sentModelKeys = (keys: Readonly<Record<string, Parts>>): GivenModelKeys => ({ beside: (own) => besideOwn(own, async (_area, connection) => (Object.hasOwn(keys, connection) ? keys[connection]! : {})) })

export class ModelKeys implements GivenModelKeys {
  constructor(private readonly deps: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; keys: RuntimeKeys }) {}

  beside = (own: SecretSource): SecretSource => besideOwn(own, this.partsOf)

  /** All parts of the key of one connection, by their names. Empty: nobody has given it. Rejects with `SecretUnreadable`. */
  partsOf = async (area: string, connection: string): Promise<Parts> => {
    const name = secretOfModels(connection)
    const row = await this.deps.store.inArea(area, (tx) => getSecret(tx, name), 'model_keys.read')
    return row?.ciphertext && row.keyId !== null ? (JSON.parse(openSecret(this.deps.keys, ['secret', area, name], { ciphertext: row.ciphertext, keyId: row.keyId })) as Parts) : {}
  }

  /** For which connections of an area there is one, who gave it, and when. */
  async list(areaId: string): Promise<Map<string, Pick<KeptSecret, 'changedBy' | 'changedAt' | 'hasOldKey'>>> {
    const rows = await this.deps.store.inArea(areaId, listSecrets, 'model_keys.list')
    return new Map(rows.flatMap(({ name, source, changedBy, changedAt, keyId }) => (connectionOfModelKey(name) !== null && source === 'stored' ? [[connectionOfModelKey(name)!, { changedBy, changedAt, hasOldKey: keyId !== this.deps.keys.current }] as const] : [])))
  }

  /** Keeps all parts in the place of those before. The next call signs in with them. */
  async putWith(tx: AreaTx, areaId: string, connection: string, parts: Parts, actor: AreaActor & { kind: 'person' }): Promise<void> {
    const { clock, keys } = this.deps
    const name = secretOfModels(connection)
    const version = await putSecret(tx, { name, source: 'stored', ...sealSecret(keys, ['secret', areaId, name], JSON.stringify(parts)), by: actor.id, at: clock.now() })
    await addAreaEvent(tx, clock, { type: 'model_connection.key_stored', v: 1, actor, details: { connection, version } })
  }
}

/** The Runtime forgets what was given for this connection. */
export async function removeModelKeys(tx: AreaTx, clock: Pick<Clock, 'now'>, connection: string, actor: AreaActor): Promise<void> {
  if (await deleteStoredSecret(tx, secretOfModels(connection))) await addAreaEvent(tx, clock, { type: 'model_connection.key_removed', v: 1, actor, details: { connection } })
}
