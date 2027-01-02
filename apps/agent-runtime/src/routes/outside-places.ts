/**
 * Where code and browsers of an area run (APP-4, #2149): in the own boxes, and in the places outside with which an administrator has connected an account.
 * That is a setting (`outsidePlaces.<place>`); here stands how it is now, and here somebody tries it before it is used. docs/agents/outside-places.md is
 * the page.
 */
import type { RemoteBoxes } from '@nexgile/agent-runtime/box'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { BOX_TRIAL_KINDS } from '@nexgile/agent-runtime/contracts'
import { BROWSER_REGIONS, OUTSIDE_PLACES, PLACE_NAMES, PLACE_SCHEMAS, PLACE_USES, type PlaceName, type PlaceSettings } from '@nexgile/agent-runtime/outside-places'
import { browserSitesOf, searchOfConnection } from '@nexgile/agent-runtime/connectors/web'
import { countOutsideSessions, lastRefusedSite, listConnections, listSettingProposals } from '@nexgile/agent-runtime/store'
import { WEB_FINDS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { PART_OF_PLACE, whyNotPlace } from '../area-settings/outside-places.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { maySeeValues } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { settingRefusal } from './area-settings.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const PATH = '/api/v1/areas/:area/outside-places'
const FEATURE = ['sealed_box', 'computers'] as const

/** How the own service is. `none`: the settings of the Runtime name none. `silent`: it does not answer. `off`: it answers and makes no such boxes; `why` says for what reason. */
const Own = z.object({ is: z.enum(['works', 'off', 'silent', 'none']), why: z.string().nullable(), atWork: z.int(), most: z.int() })
/** Where the key is: the name of a secret of the area, or a place in a key service. Never the key. */
const KeyLies = z.object({ in: z.enum(['named', 'vault', 'aws', 'azure', 'google']), at: z.string() })
const Place = z.object({
  id: z.enum(PLACE_NAMES),
  title: z.string(),
  runs: z.enum(['code', 'browsers']),
  /** What leaves the network when it is used. */
  leaves: z.enum(['code_and_files', 'pages_and_pictures']),
  address: z.string(),
  keyAt: z.string(),
  pricesAt: z.string(),
  /** The parts of the world in which it can run. Empty: the account says where. */
  regions: z.array(z.string()),
  /** Who forbids it. Null: nobody does. */
  forbiddenBy: z.enum(['organization', 'settings_file']).nullable(),
  whyNot: z.string().nullable(),
  /** How it is connected. Null: it is not. A place that is forbidden since is connected and not used. */
  now: z
    .object({
      address: z.string(),
      key: KeyLies,
      /** `first`: the own boxes take what this place cannot. `steps_in`: the other way round. */
      uses: z.enum(PLACE_USES),
      atOnce: z.int(),
      template: z.string().nullable(),
      project: z.string().nullable(),
      region: z.string().nullable(),
      by: ChangedBy,
      at: Time,
      reason: z.string(),
      /** Machines or browsers of this area that are open there now, of every copy of the Runtime. */
      open: z.int(),
      /** What this copy of the Runtime knows of it. Null: nothing has run there since it began. */
      state: z.object({ works: z.boolean(), why: z.string().nullable(), triedAt: z.string().nullable() }).nullable(),
    })
    .nullable(),
  /** The number of the newest change of its setting, which the next one names. Null: there was none. */
  change: z.int().nullable(),
  /** A change that waits for a second administrator. Null: there is none. */
  waits: z.object({ by: ChangedBy, at: Time }).nullable(),
})
const Answer = z.object({
  /** The own boxes for code. Null: the part `sealed_box` is off in this area. */
  code: Own.nullable(),
  /** The own computers. Null: the part `computers` is off in this area. */
  browsers: Own.nullable(),
  /** Those for what this area has. */
  places: z.array(Place),
  /** So many sites a browser may open here, of all connections to the web together. They hold in every place. Null: the area has no computers or no web. */
  sites: z.int().nullable(),
  /** The last site that the Runtime refused to a browser outside. Null: there was none, or the caller sees no values of cases. */
  refused: z.object({ site: z.string(), /** What people know the place by. */ place: z.string(), at: Time }).nullable(),
  /** The connections of the area that search the web, and with which service. Null: the part `web` is off. */
  searches: z
    .array(
      z.object({
        connection: z.string(),
        service: z.string(),
        /** What people know the service by. */
        name: z.string(),
        finds: z.array(z.enum(WEB_FINDS)),
        /** It answers a question itself, with its sources. */
        answers: z.boolean(),
        /** So many sites it may look at. Null: all of the internet. */
        sites: z.int().nullable(),
        /** For which it searches when nobody says another one. */
        country: z.string().nullable(),
        forTests: z.boolean(),
      }),
    )
    .nullable(),
  /** An area for tests: only there somebody tries a search (`connections.tries.start`). */
  isForTests: z.boolean(),
  /** Whether pages change settings in this area at all (the part `settings`). */
  canChange: z.boolean(),
  timeZone: z.string(),
})

const NO_SERVICE: z.input<typeof Own> = { is: 'none', why: null, atWork: 0, most: 0 }
function ownOf(there: Awaited<ReturnType<RemoteBoxes['look']>> | 'none', kind: 'code' | 'browsers'): z.input<typeof Own> {
  if (there === 'none') return NO_SERVICE
  const { state } = there
  if (state === null) return { ...NO_SERVICE, is: there.why === null ? 'silent' : 'off', why: there.why }
  const of = kind === 'code' ? state : state.computers
  return of === null ? NO_SERVICE : { is: of.way === null ? 'off' : 'works', why: of.why, atWork: of.atWork, most: of.most }
}

const placesFor = (runtime: Runtime, area: string): PlaceName[] => PLACE_NAMES.filter((name) => hasFeature(runtime.settings, area, PART_OF_PLACE[name]))

export const outsidePlaceRoutes = [
  route({
    id: 'outside_places.get',
    method: 'GET',
    path: PATH,
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    feature: FEATURE,
    summary: 'Where the code and the browsers of the area run now: how the own boxes are, which places outside could take over with an account of the company, which ones do and why, and what leaves the network with them.',
    answer: Answer,
    async handle({ runtime, area, caller }) {
      const { areaSettings, boxes, outsideAbove, outsidePlaces, settings, settingsDesk, store } = runtime
      await areaSettings.look()
      const [hasWeb, hasComputers] = [hasFeature(settings, area, 'web'), hasFeature(settings, area, 'computers')]
      const [there, { open, proposals, connections, refused }] = await Promise.all([
        boxes === null ? 'none' as const : boxes.look(),
        store.inArea(area, async (tx) => ({
          open: await countOutsideSessions(tx), proposals: await listSettingProposals(tx), connections: hasWeb ? await listConnections(tx) : [],
          refused: hasComputers && maySeeValues(caller, area) ? await lastRefusedSite(tx) : null,
        }), 'outside_places.get'),
      ])
      const its = settings.areas.find(({ id }) => id === area)!
      const ofWeb = connections.filter(({ kind }) => kind === 'web')
      const names = placesFor(runtime, area)
      const changes = new Map(names.map((name) => [name, settingsDesk.one(area, `outsidePlaces.${name}`).change?.row ?? null]))
      const waiting = (name: PlaceName) => proposals.find((one) => one.name === `outsidePlaces.${name}`)
      const people = await namesIn(runtime, area, [...new Set(names.flatMap((name) => [changes.get(name)?.by, waiting(name)?.by].filter((by) => by !== undefined)))])
      const person = (id: string) => ({ id, name: people.get(id) ?? null })
      return {
        code: hasFeature(settings, area, 'sealed_box') ? ownOf(there, 'code') : null,
        browsers: hasComputers ? ownOf(there, 'browsers') : null,
        places: names.map((name): z.input<typeof Place> => {
          const { title, runs, leaves, address, keyAt, pricesAt } = OUTSIDE_PLACES[name]
          const forbidden = whyNotPlace(its, name, outsideAbove)
          const now = areaSettings.of(area, 'outsidePlaces')[name]
          const change = changes.get(name)
          const waits = waiting(name)
          const known = now ? outsidePlaces.stateOf(area, name) : null
          const [[lies, at]] = Object.entries(now?.key ?? { named: '' }) as [[z.input<typeof KeyLies>['in'], string]]
          return {
            id: name, title, runs, leaves, address, keyAt, pricesAt, regions: name === 'browserbase' ? [...BROWSER_REGIONS] : [],
            forbiddenBy: forbidden?.by ?? null, whyNot: forbidden?.message ?? null,
            now: now && change ? {
              address: now.address ?? address, key: { in: lies, at }, uses: now.uses, atOnce: now.atOnce, template: 'template' in now ? now.template : null, project: 'project' in now ? now.project ?? null : null, region: 'region' in now ? now.region : null,
              by: person(change.by), at: change.at, reason: change.reason, open: open[name] ?? 0,
              state: known && { works: known.works, why: known.why, triedAt: known.triedAt },
            } : null,
            change: change?.number ?? null, waits: waits ? { by: person(waits.by), at: waits.at } : null,
          }
        }),
        sites: hasWeb && hasComputers ? new Set(ofWeb.flatMap((one) => browserSitesOf(one.settings))).size : null,
        refused: refused && { site: refused.site, place: PLACE_NAMES.includes(refused.place as PlaceName) ? OUTSIDE_PLACES[refused.place as PlaceName].title : refused.place, at: refused.at },
        searches: hasWeb ? ofWeb.flatMap(({ name, settings: its, forTests }) => {
          const search = searchOfConnection(its)
          return search ? [{ connection: name, ...search, finds: [...search.finds], forTests }] : []
        }) : null,
        isForTests: its.forTests,
        canChange: hasFeature(settings, area, 'settings'),
        timeZone: its.timeZone,
      }
    },
  }),
  route({
    id: 'outside_places.try',
    method: 'POST',
    path: `${PATH}/:place/try`,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: FEATURE,
    summary: 'Begins one machine or browser in the account of the company, has a program of the Runtime try from the inside what no program and no page may do there, and ends it again. Nothing of the area goes there. It costs what a machine or browser costs for some seconds.',
    body: z.strictObject({
      /** As the setting `outsidePlaces.<place>` has them. Left out: as it is connected. */
      settings: z.record(z.string(), z.unknown()).optional(),
    }),
    errors: ['conflict'],
    answer: z.object({
      works: z.boolean(),
      /** Why nothing would run there. Null: it would. */
      why: z.string().nullable(),
      /** What was tried from the inside. */
      trials: z.array(z.object({ about: z.enum(BOX_TRIAL_KINDS), what: z.string(), refused: z.boolean() })),
      ms: z.int(),
    }),
    async handle({ runtime, area, caller, params, request, body: { settings } }) {
      const { areaSettings, log, outsideAbove, outsidePlaces, settingsDesk } = runtime
      const name = placesFor(runtime, area).find((one) => one === params.place)
      if (!name) throw new HttpError('not_found', 'There is no such place for this area.')
      const forbidden = whyNotPlace(runtime.settings.areas.find(({ id }) => id === area)!, name, outsideAbove)
      if (forbidden) throw new HttpError('conflict', forbidden.message, { reason: `forbidden_by_${forbidden.by}` })
      if (settings) {
        const refused = settingsDesk.problemOf(area, `outsidePlaces.${name}`, settings as Json)
        if (refused) throw settingRefusal(refused)
      }
      const wanted = settings ? PLACE_SCHEMAS[name].parse(settings) : (areaSettings.of(area, 'outsidePlaces')[name] as PlaceSettings[PlaceName] | undefined)
      if (!wanted) throw new HttpError('conflict', 'This place is not connected in this area.', { reason: 'not_connected' })
      const began = performance.now()
      const { works, why, trials } = await outsidePlaces.try(area, name, wanted, request.signal)
      const ms = Math.round(performance.now() - began)
      log.info('outside_place_tried', { area, place: name, by: personOf(caller).id, works, ms })
      return { works, why, trials, ms }
    },
  }),
]
