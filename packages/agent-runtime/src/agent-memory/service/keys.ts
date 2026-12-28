/** The key of a memory service. It lies among the secrets of the area, under a name that no connection can have, or in the key service of the company. */
import type { Clock } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import type { RuntimeKeys } from '../../record/case-keys.ts'
import type { AreaSecrets } from '../../secrets/index.ts'
import { secretOfMemoryService } from '../../secrets/memory-keys.ts'
import { sealSecret } from '../../secrets/stored.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import { type AreaActor, type AreaTx, deleteStoredSecret, getSecret, putSecret } from '../../store/index.ts'
import { ServiceProblem } from './service.ts'
import { type MemoryServiceSettings, outerKeyOf } from './settings.ts'

const EFFECT = 'the memory service gets nothing, and entries wait'

/** For whoever asks the service now. */
export async function readServiceKey(secrets: Pick<AreaSecrets, 'given' | 'readPlace'>, areaId: string, kind: string, settings: MemoryServiceSettings): Promise<string> {
  const [name, outer] = [secretOfMemoryService(kind), outerKeyOf(settings)]
  try {
    if (outer) return await secrets.readPlace(areaId, name, outer, EFFECT)
    const [key] = (await secrets.given(areaId, name, EFFECT)) ?? []
    if (key !== undefined) return key
  } catch (error) {
    if (error instanceof SecretUnreadable) throw new ServiceProblem('key', 'Its key cannot be read.')
    throw error
  }
  throw new ServiceProblem('key', 'Nobody has given its key yet.')
}

export interface ServiceKeyGiven {
  kind: string
  value: string
  actor: AreaActor & { kind: 'person' }
}
export async function putServiceKey(tx: AreaTx, { keys, clock }: { keys: RuntimeKeys; clock: Pick<Clock, 'now'> }, { kind, value, actor }: ServiceKeyGiven): Promise<void> {
  const name = secretOfMemoryService(kind)
  const version = await putSecret(tx, { name, source: 'stored', ...sealSecret(keys, ['secret', tx.area, name], value), by: actor.id, at: clock.now() })
  await addAreaEvent(tx, clock, { type: 'memory.service_key_stored', v: 1, actor, details: { service: kind, version } })
}

/** When was it given? Null: nobody has, or it lies elsewhere. */
export const serviceKeyGivenAt = async (tx: AreaTx, kind: string): Promise<Date | null> => (await getSecret(tx, secretOfMemoryService(kind)))?.changedAt ?? null

export async function dropServiceKey(tx: AreaTx, clock: Pick<Clock, 'now'>, kind: string, actor: AreaActor): Promise<void> {
  if (await deleteStoredSecret(tx, secretOfMemoryService(kind))) await addAreaEvent(tx, clock, { type: 'memory.service_key_removed', v: 1, actor, details: { service: kind } })
}
