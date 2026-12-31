/**
 * The hash keys of an area: with one, a step `data` signs a text for a partner, or makes a number out of an address that nobody can find out by
 * trying (FLW-3). The settings of the area say where each lies, and a package names it. docs/agents/reshape-data.md is the page.
 */
import { NotNow } from '@nexgile/agent-runtime/contracts'
import { type HashKeys, madeUpHashKey, StepProblem } from '@nexgile/agent-runtime/interpreter'
import { type AreaSecrets, nameIn, outerPlace, referenceOf, type SecretPlace, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { keyOfSecret, LEAST_SECRET_BYTES } from '@nexgile/agent-runtime/triggers'
import { z } from 'zod'
import type { Log } from './log.ts'
import type { Settings } from './settings.ts'

/** Not a secret of the area (TOL-1), which is made to be renewed: with another key nothing that was hashed before is found again. */
const ownPlace = outerPlace.refine((place) => nameIn(place) === null, 'cannot be a secret of the area: that one is renewed, and with another key nothing is found again that was hashed before')

export const hashKeysSchema = z
  .record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not the name of a hash key: small letters, digits and "-", at most 64'), ownPlace)
  .refine((all) => Object.keys(all).length <= 100, 'has more than 100 keys')
  .nullish()
  .transform((all) => Object.entries(all ?? {}).map(([name, place]): HashKeySetting => ({ name, place })))

export interface HashKeySetting {
  /** The name that packages use. */
  name: string
  place: Exclude<SecretPlace, 'stored'>
}

const EFFECT = 'steps that need it fail'
const tooShort = `It has fewer than ${LEAST_SECRET_BYTES} bytes, and somebody could find it out by trying`

/** Reads each key anew for each step that uses it, so a new one works without a restart. On the machine of a developer, a name without a place gives the made-up key of the tests. */
export function hashKeysOf({ areas, folder, development }: Pick<Settings, 'areas' | 'folder' | 'development'>, secrets: Pick<AreaSecrets, 'readPlace'>): HashKeys {
  const places = new Map(areas.map(({ id, hashKeys }) => [id, new Map(hashKeys.map(({ name, place }) => [name, referenceOf(place, folder)]))]))
  return {
    async read(areaId, name) {
      const place = places.get(areaId)?.get(name)
      if (!place) return development ? madeUpHashKey(name) : null
      let value: string
      try {
        value = await secrets.readPlace(areaId, `hashKeys.${name}`, place, EFFECT)
      } catch (err) {
        if (!(err instanceof SecretUnreadable)) throw err
        if (err.code === 'away') throw new NotNow(`The hash key "${name}" cannot be read now. ${err.message}`)
        // where it lies is for the operators, and they have heard it
        throw new StepProblem('hash_key', `The hash key "${name}" of the area cannot be read. An operator of the area finds the reason there.`)
      }
      const key = keyOfSecret(value)
      if (key === null) throw new StepProblem('hash_key', `The hash key "${name}" of the area cannot be used. ${tooShort}.`)
      return key
    },
  }
}

/** Says at the start which keys are not there. A key service is not asked: it may be slow, and one key stops nothing else. */
export async function lookAtHashKeys({ areas, folder }: Pick<Settings, 'areas' | 'folder'>, secrets: Pick<AreaSecrets, 'readPlace'>, log: Log): Promise<void> {
  for (const { id, hashKeys } of areas) {
    for (const { name, place } of hashKeys) {
      if (!('env' in place) && !('file' in place)) continue
      const field = `areas.${id}.hashKeys.${name}`
      try {
        if (keyOfSecret(await secrets.readPlace(id, `hashKeys.${name}`, referenceOf(place, folder), EFFECT)) === null) log.warn('hash_key_short', { field, why: `${tooShort}, so ${EFFECT}.` })
      } catch (err) {
        if (!(err instanceof SecretUnreadable)) throw err
        log.warn('hash_key_missing', { field, why: err.message })
      }
    }
  }
}
