/**
 * The secrets of an area with a name of their own, as settings `secrets.<name>` (TOL-1, docs/agents/named-secrets.md): what one is for, which role looks after it,
 * where it lies and until when it should be renewed. Never its value: that one lies encrypted beside the other secrets, or where the setting says.
 *
 * - A name of the settings file stays with the file, and a page shows it as fixed.
 * - A page lets one lie in a key service, a variable or a file only where the file has opened it to the area (`secretPlaces`).
 * - One that something uses is not deleted, and it does not move to a place that has another value.
 * - One with `purposes` is a key for steps that encrypt and sign (STP-1), or a password with which files open. No connection can name it, and it stays what it is.
 */
import { actorOfChange, type KeyedKind, keyedKind } from '@nexgile/agent-runtime/area-settings'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { forgetNamedSecret, MOST_SECRETS, opensFiles, type PlaceOfNamed, rowOfNamed, SECRET_NAME, type SecretPurpose, secretSetting, type SecretSetting, type SecretSettings, writeSecret } from '@nexgile/agent-runtime/secrets'
import { listNewestSettings } from '@nexgile/agent-runtime/store'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { keysOfPackage } from '@nexgile/agent-spec/schema'
import { keepPlace } from '../connectors-part.ts'
import { isOpenPlace, outsideOf, PLACES_OUTSIDE } from '../secrets/places.ts'
import { readValue, type Settings } from '../settings.ts'
import type { ActiveReleases } from './model-users.ts'
import { inWords, listed, type SecretUses } from './secret-uses.ts'

export interface AroundSecrets {
  /** Why the Runtime cannot read what lies there, or why a secret that is used cannot move there. Null: it can. */
  look?(areaId: string, name: string, place: Exclude<PlaceOfNamed, 'stored'>): Promise<string | null>
  /** Why the value that it has cannot do this, such as one that is no key. Null: it can, or it has none yet. */
  isKey?(areaId: string, name: string, purposes: readonly SecretPurpose[]): Promise<string | null>
  /** Whose steps may name one as a key. */
  activeReleases?: ActiveReleases
}

const isSame = (one: PlaceOfNamed, other: PlaceOfNamed): boolean => Bun.deepEquals(one, other)

export function secretsKind({ areas, folder }: Pick<Settings, 'areas' | 'folder'>, clock: Pick<Clock, 'now'>, uses: SecretUses, { look, isKey, activeReleases }: AroundSecrets = {}): KeyedKind<SecretSetting> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const NONE: SecretSettings = {}
  return keyedKind<SecretSetting>({
    key: SECRET_NAME,
    console: { how: 'beside' },
    second: 'never',
    forRuns: 'at_once',
    ofFile: (id) => byId.get(id)?.secrets ?? NONE,
    read(id, value) {
      const reading = readValue<SecretSetting>(secretSetting, value)
      if (!reading.ok) return reading
      const { secretPlaces = {} } = byId.get(id) ?? {}
      const { place } = reading.value
      if (isOpenPlace(secretPlaces, place, folder)) return reading
      const { service, reference } = outsideOf(place as Exclude<PlaceOfNamed, 'stored'>)
      const open = PLACES_OUTSIDE.filter((one) => secretPlaces[one])
      return { ok: false, problems: [{ path: ['place'], message: `names "${reference}", which the settings file has not opened to this area. Whoever runs the Runtime does that there, with "secretPlaces.${service}"${open.length > 0 ? ` (open are places in ${open.join(', ')})` : ''}. Or let the Runtime keep it: "stored"` }] }
    },
    write: writeSecret,
    // the words that people write about a secret: a value in them is found by its shape
    isNoSecret: (path) => path[0] === 'place',
    needs: (id, would) => [
      // whatever a secret is used for, the page and this setting come with the part
      ...(byId.get(id)?.features.includes('connections') ? [] : [{ path: [], message: `needs the part "connections", which is off in this area. ${howToTurnOn(['connections'])}` }]),
      ...(Object.keys(would).length > MOST_SECRETS ? [{ path: [], message: `would be more than ${MOST_SECRETS} secrets in this area` }] : []),
    ],
    async look(id, { place, purposes }, key) {
      const problem = place === 'stored' ? null : ((await look?.(id, key!, place)) ?? null)
      if (problem !== null) return [{ path: ['place'], message: problem }]
      const wrong = purposes === undefined ? null : ((await isKey?.(id, key!, purposes)) ?? null)
      return wrong === null ? [] : [{ path: ['purposes'], message: `does not fit to its value. ${wrong}` }]
    },
    users: async (id) => {
      const releases = (await activeReleases?.(id)) ?? []
      return {
        // a release that is activated in this moment stands on the page a moment later, and says there that it has no key
        hold: async () => {},
        async problems(tx, { key, before, after }) {
          if (before?.purposes && after && opensFiles(before) !== opensFiles(after)) return [{ path: ['purposes'], message: opensFiles(before) ? 'A password of files stays one, because as another secret it could leave the Runtime. Make another secret in its place.' : 'A key does not become a password of files. Make another secret for the password.' }]
          if (before?.purposes && after && !after.purposes) return [{ path: ['purposes'], message: 'A key stays one, because as another secret it could leave the Runtime. Make another secret in its place.' }]
          const goes = before?.purposes?.filter((purpose) => !after?.purposes?.includes(purpose)) ?? []
          const steps = goes.length === 0 ? [] : releases.flatMap(({ pkg }) => keysOfPackage(pkg).filter((one) => one.key === key && goes.includes(one.purpose)).map(({ workflowTitle, stepTitle }) => `the step "${stepTitle}" of "${workflowTitle}"`))
          if (steps.length > 0) return [{ path: after === undefined ? [] : ['purposes'], message: `The key is used by ${listed([...new Set(steps)])}. Give ${steps.length === 1 ? 'it' : 'them'} another one first.` }]
          if (after?.purposes) {
            const using = uses.of(id, await listNewestSettings(tx)).filter(({ secret }) => secret === key)
            if (using.length > 0) return [{ path: ['purposes'], message: `It cannot become a ${opensFiles(after) ? 'password of files' : 'key'}: it is used by ${inWords(using)}, and a ${opensFiles(after) ? 'password of files' : 'key'} never leaves the Runtime. Make a secret of its own for it.` }]
          }
          if (before === undefined || (after !== undefined && (isSame(before.place, after.place) || after.place !== 'stored'))) return []
          const using = uses.of(id, await listNewestSettings(tx)).filter(({ secret }) => secret === key)
          if (using.length === 0) return []
          const by = inWords(using)
          return [{ path: [], message: after === undefined ? `The secret is used by ${by}. Give ${using.length === 1 ? 'it' : 'them'} another one first.` : `The secret is used by ${by}, and the Runtime would have no value for ${using.length === 1 ? 'it' : 'them'}. Make a new secret that the Runtime keeps, and let ${using.length === 1 ? 'it' : 'them'} use that one.` }]
        },
      }
    },
    async apply(tx, { key: name, before, after, by, at }) {
      if (after === undefined) {
        await forgetNamedSecret(tx, name)
        if (before !== undefined) await addAreaEvent(tx, clock, { type: 'secret.deleted', v: 1, actor: actorOfChange(by), details: { named: name } })
        return
      }
      if (before !== undefined && isSame(before.place, after.place)) return
      // what somebody left behind under this name does not come back, and a value that moves is not kept in two places
      await forgetNamedSecret(tx, name)
      if (after.place !== 'stored') await keepPlace(tx, rowOfNamed(name), after.place, folder, at)
    },
  })
}
