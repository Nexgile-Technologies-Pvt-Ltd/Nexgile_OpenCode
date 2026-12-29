/** The secrets with which other systems sign their events (RTM-7). The settings of an area say where each lies; docs/agents/starts.md is the page. */
import { type AreaSecrets, OUTER_PLACES, outerPlace, referenceOf, SECRET_PLACES, secretPlace, type SecretPlace, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { keyOfSecret, LEAST_SECRET_BYTES } from '@nexgile/agent-runtime/triggers'
import { z } from 'zod'
import type { ConnectionsNow } from './connectors-part.ts'
import type { Log } from './log.ts'
import type { Settings } from './settings.ts'

/** The package, the workflow and the name of its start: `refunds.refund.order-returned`. */
const TRIGGER = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*){2}$/

export const eventsSchema = z
  .record(z.string().regex(TRIGGER, 'is not the name of a start: write the package, the workflow and the id of the start with dots between them, such as refunds.refund.order-returned'), z.strictObject({
    secret: outerPlace,
    /** While the sender changes to a new secret, the one before holds too. */
    oldSecret: outerPlace.optional(),
  }, { error: `needs "secret": ${OUTER_PLACES}` }))
  .nullish()
  .transform((all) => Object.entries(all ?? {}).map(([trigger, { secret, oldSecret }]): EventSecrets => ({ trigger, places: [secret, ...(oldSecret ? [oldSecret] : [])] })))

/** Of a ready connection whose system signs its events with a secret of their own (CNX-3). */
export const connectionEventsSchema = z.strictObject({
  /** `stored`: an administrator gives it on the page of the connection. That holds without the field too. */
  secret: secretPlace,
  /** While the system changes to a new secret, the one before holds too. */
  oldSecret: outerPlace.optional(),
}, { error: `needs "secret": ${SECRET_PLACES}` }).superRefine(({ secret, oldSecret }, ctx) => {
  if (secret === 'stored' && oldSecret) ctx.addIssue({ code: 'custom', path: ['oldSecret'], message: 'stands beside "secret: stored": whoever gives a new one on the page says there how long the one before goes on' })
}).transform(({ secret, oldSecret }) => ({ places: [secret, ...(oldSecret ? [oldSecret] : [])] }))
export type ConnectionEvents = z.output<typeof connectionEventsSchema>

export interface EventSecrets {
  trigger: string
  /** The one that holds, and the one before while it is changed. */
  places: Array<Exclude<SecretPlace, 'stored'>>
}

type Readers = Map<string, ReadonlyArray<() => Promise<string>>>

/** Gives the secrets of a trigger, read anew for each event. An event whose secret cannot be read is refused, and the operators of the area hear why. */
export function eventSecrets({ areas, folder }: Pick<Settings, 'areas' | 'folder'>, secrets: Pick<AreaSecrets, 'readPlace'>): (areaId: string, trigger: string) => ReadonlyArray<() => Promise<string>> {
  const all = new Map<string, Readers>()
  for (const { id, events } of areas) {
    all.set(id, new Map(events.map(({ trigger, places }) => [
      trigger,
      places.map((one, at) => {
        const where = referenceOf(one, folder)
        return () => secrets.readPlace(id, `events.${trigger}.${at === 0 ? 'secret' : 'oldSecret'}`, where, 'its events are refused')
      }),
    ])))
  }
  return (areaId, trigger) => all.get(areaId)?.get(trigger) ?? []
}

const EFFECT = 'its events are refused'
/**
 * The same for the ready connections of an area, those of a page included: the secrets that are only for their events. Many have none, because the
 * system signs with the one of the program.
 */
export function connectionEventSecrets(now: Pick<ConnectionsNow, 'of'>, { folder }: Pick<Settings, 'folder'>, secrets: Pick<AreaSecrets, 'readPlace' | 'given'>): (areaId: string, connection: string, kept?: ReadonlySet<string>) => ReadonlyArray<() => Promise<string[]>> {
  return (areaId, connection, kept) => {
    const { events, moreSecrets = [] } = now.of(areaId).all.find(({ name, kind }) => name === connection && kind === 'app') ?? {}
    const own = moreSecrets[0]
    if (!own) return []
    if (own.place === 'stored') return kept && !kept.has(own.name) ? [] : [async () => (await secrets.given(areaId, own.name, EFFECT)) ?? []]
    return (events?.places ?? []).flatMap((place, at) => {
      if (place === 'stored') return []
      const where = referenceOf(place, folder)
      return [async () => [await secrets.readPlace(areaId, `connections.${connection}.events.${at === 0 ? 'secret' : 'oldSecret'}`, where, EFFECT)]]
    })
  }
}

/** Where a system sends the events of one ready connection. */
export const addressOfEvents = ({ address: { origin, path } }: Pick<Settings, 'address'>, areaId: string, connection: string): string => `${origin}${path}/api/v1/connection-events/${areaId}.${connection}`

/** What the Runtime tells a system that wants to know from a program where its events go: that address, and the secret that holds now. Null: nobody has given one. */
export function eventsToTell(settings: Pick<Settings, 'address'>, secretsOf: ReturnType<typeof connectionEventSecrets>): (areaId: string, connection: string) => Promise<{ address: string; secret: string } | null> {
  return async (areaId, connection) => {
    // the first is the new one, while it is changed
    const secret = (await secretsOf(areaId, connection)[0]?.())?.[0]
    return secret === undefined ? null : { address: addressOfEvents(settings, areaId, connection), secret }
  }
}

/** Says at the start which secrets are not there. A key service is not asked: it may be slow, and one secret stops no other event. */
export async function lookAtEventSecrets({ areas }: Pick<Settings, 'areas'>, secretsOf: ReturnType<typeof eventSecrets>, secretsOfConnection: ReturnType<typeof connectionEventSecrets>, log: Log): Promise<void> {
  for (const { id, events, connections } of areas) {
    const all = [
      ...events.map(({ trigger, places }) => ({ of: `events.${trigger}`, places, readers: secretsOf(id, trigger) })),
      ...connections.flatMap(({ name, events }) => (events && !events.places.includes('stored') ? [{ of: `connections.${name}.events`, places: events.places, readers: secretsOfConnection(id, name) }] : [])),
    ]
    for (const { of, places, readers } of all) {
      for (const [at, read] of readers.entries()) {
        const place = places[at]
        if (typeof place !== 'object' || (!('env' in place) && !('file' in place))) continue
        const field = `areas.${id}.${of}.${at === 0 ? 'secret' : 'oldSecret'}`
        try {
          if ([await read()].flat().every((value) => keyOfSecret(value) === null)) log.warn('event_secret_short', { field, why: `It has fewer than ${LEAST_SECRET_BYTES} bytes, so its events are refused.` })
        } catch (err) {
          if (!(err instanceof SecretUnreadable)) throw err
          log.warn('event_secret_missing', { field, why: err.message })
        }
      }
    }
  }
}
