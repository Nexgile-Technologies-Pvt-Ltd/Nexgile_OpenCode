/**
 * The addresses for events as settings `eventAddresses.<name>` (FLW-2, #2063). A page changes them as freely as the settings file: whoever comes with the
 * right secret begins a run that goes through the same gateway, limits and approvals as every other one, as with an access key that an administrator
 * makes. The secret itself is never a part of a setting. The door looks into the row of the start, so a change is written there too.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { ADDRESS_KEY, addressSchema, type EventAddress, type EventAddresses, isOwnAddress, MOST_ADDRESSES, placeOfAddress, problemsOfAddress } from '@nexgile/agent-runtime/event-addresses'
import { followAreaAddress } from '@nexgile/agent-runtime/triggers'
import { readValue, type Settings } from '../settings.ts'

export interface AroundAddresses {
  /** Whether the active release has the workflow, and whether what the run gets fits it. */
  look?(areaId: string, name: string, value: EventAddress): Promise<SettingProblem[]>
}

const byCertificate = ({ sign }: EventAddress): boolean => sign.form === 'certificate' || (sign.form === 'salesforce' && sign.certificate !== undefined)

export function eventAddressesKind({ areas, clientCertificateHeader }: Pick<Settings, 'areas' | 'clientCertificateHeader'>, { look }: AroundAddresses = {}): KeyedKind<EventAddress> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const NONE: EventAddresses = {}
  return keyedKind<EventAddress>({
    key: ADDRESS_KEY,
    isThere: (id) => byId.get(id)?.features.includes('event_addresses') ?? false,
    console: { how: 'free' },
    second: 'never',
    forRuns: 'at_once',
    ofFile: (id) => byId.get(id)?.eventAddresses ?? NONE,
    read(_id, value, key) {
      const reading = readValue<EventAddress>(addressSchema, value)
      const problems = reading.ok ? problemsOfAddress(isOwnAddress(key!), reading.value) : []
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (value) => value as unknown as Json,
    needs: (_id, would, _now, key) => [
      ...(Object.keys(would).filter(isOwnAddress).length > MOST_ADDRESSES ? [{ path: [], message: `would be more than ${MOST_ADDRESSES} addresses that this area has made` }] : []),
      ...(Object.hasOwn(would, key) && byCertificate(would[key]!) && clientCertificateHeader === null ? [{ path: ['sign'], message: 'needs "clientCertificateHeader" in the settings file of the Runtime: the header in which the proxy hands on the certificate of the sender' }] : []),
    ],
    look: async (id, value, key) => (await look?.(id, key!, value)) ?? [],
    async apply(tx, { key, after, at }) {
      await followAreaAddress(tx, placeOfAddress(key), after ?? null, at)
    },
  })
}
