/**
 * The keys of connections to models that administrators of an area have given to the Runtime (`stored`, MDL-1). They lie encrypted in the table of
 * the secrets, under a name that no connection to a business system can have, so none of the two is ever used for the other. All parts of one sign-in,
 * such as the certificate of a client and its password, are one value: they hold together or not at all. (docs/agents/models.md)
 */
import type { Clock } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent } from '../record/index.ts'
import { type AreaActor, type AreaTx, deleteStoredSecret, getSecret, listSecrets, putSecret, type Store } from '../store/index.ts'
import type { AreaSecrets } from './area-secrets.ts'
import type { KeptSecret } from './kept.ts'
import { SecretMissing, type SecretSource } from './local.ts'
import { namedOfRow } from './named-keys.ts'
import type { KeptPlace, KeyPlace, NamedPlace } from './places.ts'
import { openSecret, sealSecret } from './stored.ts'
import { SecretUnreadable } from './unreadable.ts'

const FRONT = 'model:'
export const secretOfModels = (connection: string): string => `${FRONT}${connection}`
/** The connection to models whose key has this name among the secrets. Null: it is the secret of something else. */
export const connectionOfModelKey = (name: string): string | null => (name.startsWith(FRONT) ? name.slice(FRONT.length) : null)

type Parts = Readonly<Record<string, string>>
type NamedOne = (place: NamedPlace) => Promise<string>
/** Where the keys come from that are `stored`, and those that are a named secret of the area. */
export interface GivenModelKeys {
  /** Reads what an administrator has given, and everything else where it was read before. */
  beside(own: SecretSource): SecretSource
}
const besideOwn = (own: SecretSource, partsOf: (area: string, connection: string) => Promise<Parts>, namedOf: NamedOne): SecretSource => ({
  async read(place) {
    if ('named' in place) return namedOf(place)
    if (!('kept' in place)) return own.read(place)
    const { area, kept, part } = place
    const parts = await partsOf(area, kept)
    if (!Object.hasOwn(parts, part)) throw new SecretMissing(`Nobody has given the Runtime the key for it yet. An administrator does it on the page "Models", at the connection "${kept}".`)
    return parts[part]!
  },
})
const notSent: NamedOne = async ({ named, by }) => {
  throw new SecretMissing(`The key of the connection "${by}" is the secret "${named}" of the area, and it has no value here.`)
}
/** Those that another program has sent, by their connections and by the names of the area's secrets: for the tests of a package, which have a database of their own. */
export const sentModelKeys = (keys: Readonly<Record<string, Parts>>, named: Parts = {}): GivenModelKeys => ({
  beside: (own) => besideOwn(own, async (_area, connection) => (Object.hasOwn(keys, connection) ? keys[connection]! : {}), async (place) => (Object.hasOwn(named, place.named) ? named[place.named]! : notSent(place))),
})

export class ModelKeys implements GivenModelKeys {
  /**
   * `secrets`: those of the area, for a connection that signs in with a named one. `placeNow`: where the key of a connection lies at this moment, because
   * another copy of the program may have changed that since a call was begun. Rejects with `SecretUnreadable` when the connection leads elsewhere now.
   */
  constructor(private readonly deps: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; keys: RuntimeKeys; secrets?: Pick<AreaSecrets, 'readPlace'>; placeNow?: (place: KeptPlace | NamedPlace) => Promise<KeyPlace> }) {}

  beside = (own: SecretSource): SecretSource => {
    const source = besideOwn(own, this.partsOf, (place) => readNamed(this.deps.secrets, place))
    const { placeNow } = this.deps
    return placeNow ? { read: async (place) => source.read('kept' in place || 'named' in place ? await placeNow(place) : place) } : source
  }

  /** All parts of the key of one connection, by their names. Empty: nobody has given it. Rejects with `SecretUnreadable`. */
  partsOf = async (area: string, connection: string): Promise<Parts> => {
    const name = secretOfModels(connection)
    const row = await this.deps.store.inArea(area, (tx) => getSecret(tx, name), 'model_keys.read')
    return row?.ciphertext && row.keyId !== null ? (JSON.parse(openSecret(this.deps.keys, ['secret', area, name], { ciphertext: row.ciphertext, keyId: row.keyId })) as Parts) : {}
  }

  /** The values of the area's secrets with which these connections sign in, by the names of the secrets. One that nobody can read is not in it. */
  async namedOf(places: readonly NamedPlace[]): Promise<Parts> {
    const values = await Promise.all(places.map(async (place) => [place.named, await readNamed(this.deps.secrets, place).catch((error: unknown) => {
      if (error instanceof SecretUnreadable || error instanceof SecretMissing) return null
      throw error
    })] as const))
    return Object.fromEntries(values.filter((one): one is [string, string] => one[1] !== null))
  }

  /** For which connections of an area there is one, who gave it, and when. */
  async list(areaId: string): Promise<Map<string, Pick<KeptSecret, 'changedBy' | 'changedAt' | 'hasOldKey'>>> {
    const rows = await this.deps.store.inArea(areaId, listSecrets, 'model_keys.list')
    return new Map(rows.flatMap(({ name, source, changedBy, changedAt, keyId }) => (connectionOfModelKey(name) !== null && source === 'stored' ? [[connectionOfModelKey(name)!, { changedBy, changedAt, hasOldKey: keyId !== this.deps.keys.current }] as const] : [])))
  }

  /** Since when each of the area's secrets has the value that it has now, by their names. One that nobody has given is not in it. */
  async namedSince(areaId: string): Promise<Map<string, Date>> {
    const rows = await this.deps.store.inArea(areaId, listSecrets, 'model_keys.named')
    return new Map(rows.flatMap(({ name, changedAt }) => (namedOfRow(name) === null ? [] : [[namedOfRow(name)!, changedAt]])))
  }

  /** Keeps all parts in the place of those before. The next call signs in with them. */
  async putWith(tx: AreaTx, areaId: string, connection: string, parts: Parts, actor: AreaActor & { kind: 'person' }): Promise<void> {
    const { clock, keys } = this.deps
    const name = secretOfModels(connection)
    const version = await putSecret(tx, { name, source: 'stored', ...sealSecret(keys, ['secret', areaId, name], JSON.stringify(parts)), by: actor.id, at: clock.now() })
    await addAreaEvent(tx, clock, { type: 'model_connection.key_stored', v: 1, actor, details: { connection, version } })
  }
}

/** The named secret of a connection to models. A key of several lines keeps them, and one of a single line has none around it. */
export const readNamed = async (secrets: Pick<AreaSecrets, 'readPlace'> | undefined, place: NamedPlace): Promise<string> =>
  secrets ? secrets.readPlace(place.area, secretOfModels(place.by), { source: 'named', reference: place.named }, `the connection "${place.by}" cannot ask its models`) : notSent(place)

/** The Runtime forgets what was given for this connection. */
export async function removeModelKeys(tx: AreaTx, clock: Pick<Clock, 'now'>, connection: string, actor: AreaActor): Promise<void> {
  if (await deleteStoredSecret(tx, secretOfModels(connection))) await addAreaEvent(tx, clock, { type: 'model_connection.key_removed', v: 1, actor, details: { connection } })
}
