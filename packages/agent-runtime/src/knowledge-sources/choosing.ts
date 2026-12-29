/**
 * What an administrator chooses from in a document system (KBS-8, docs/agents/document-systems.md): its sites, drives and spaces with what is in them, as the account of the
 * connection sees them. So these names are for administrators only, and nothing of the texts is read.
 */
import { ConnectorError } from '@nexgile/document-systems/connector'
import type { ChosenPlace, FolderPlaces } from '@nexgile/document-systems/places'
import { ConnectionProblem } from '@nexgile/document-systems/problems'
import { aboutSystem, type OpensSystems, type OpenSystem, type SystemName } from './document-system.ts'
import type { JsonObject } from '../contracts/index.ts'
import { BaseRefused } from '../knowledge-bases/allowed.ts'
import { cleanName, type RightsOfSource, type SystemSource } from './there.ts'

export interface GivenSystem {
  /** A connection of the area of the kind `document_system`. */
  connection: string
  /** The `id` of a place, as `places` names it. */
  place: string
  /** Left out: as in the system, where it says who may read a document. */
  rights?: RightsOfSource
  /** Left out: what the place is called. */
  title?: string
  /** Five fields of a schedule in the time zone of the area, no more often than once in an hour. Null: only when somebody asks for it. */
  repeats?: string | null
}

export interface PlacesThere extends FolderPlaces {
  system: SystemName
  /** It says who may read each document. */
  hasRights: boolean
  /** It finds a place by a part of its name. */
  isSearched: boolean
}

const WITHIN_MS = 30_000
const LONGEST_PLACE = 2_000
const DEEPEST = 100

/** Every hour, where the system says what has changed. Every night at two, where all of it is listed. */
export const usualRepeat = (kind: SystemName): string => (aboutSystem(kind).saysWhatChanged ? '0 * * * *' : '0 2 * * *')

export class Choosing {
  constructor(private readonly systems: OpensSystems) {}

  private async asked<T>(areaId: string, connection: string, outer: AbortSignal | undefined, work: (system: OpenSystem, signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = AbortSignal.any([AbortSignal.timeout(WITHIN_MS), ...(outer ? [outer] : [])])
    let system: OpenSystem | null = null
    try {
      system = await this.systems.open(areaId, connection, { signal })
      return await work(system, signal)
    } catch (error) {
      outer?.throwIfAborted()
      throw refusedBy(error, system)
    }
  }

  /** What is in one place, or what there is at the top. `next` of an answer is `page` of the next question. */
  places(areaId: string, { connection, within = null, page = null, words, signal: outer }: { connection: string; within?: string | null; page?: string | null; words?: string | undefined; signal?: AbortSignal | undefined }): Promise<PlacesThere> {
    return this.asked(areaId, connection, outer, async ({ system, places }, signal) => {
      const { hasRights, isSearched } = aboutSystem(system)
      const found = await places.places(within, page, { signal }, isSearched ? words : undefined)
      return { ...found, places: found.places.filter(({ id }) => id.length <= LONGEST_PLACE).map((place) => ({ ...place, name: cleanName(place.name) || '-' })), system, hasRights, isSearched }
    })
  }

  /** The place that somebody has chosen, asked for once more: its id came through a browser. */
  choose(areaId: string, { connection, place, rights }: Pick<GivenSystem, 'connection' | 'place' | 'rights'>, outer?: AbortSignal): Promise<{ kind: SystemName; source: SystemSource }> {
    return this.asked(areaId, connection, outer, async ({ system, places, kindOf }, signal) => {
      const { hasRights, title } = aboutSystem(system)
      if (rights === 'there' && !hasRights) throw new BaseRefused('bad_source', `${title} does not say who may read a page. So everybody who searches in this knowledge base would read all of them: say so with "base".`)
      const chosen: ChosenPlace = await places.choose(place, { signal })
      const settings = chosen.settings as JsonObject
      const names = chosen.names.slice(0, DEEPEST).map((name) => cleanName(name) || '-')
      return { kind: system, source: { connection, place, placeKind: kindOf(place, settings), settings, topFolder: chosen.topFolder, names, url: chosen.url, rights: rights ?? (hasRights ? 'there' : 'base') } }
    })
  }
}

/** They pass by themselves. */
export const PASSING: ReadonlySet<string> = new Set(['unreachable', 'address_unknown', 'too_many_requests', 'held'])

function refusedBy(error: unknown, system: OpenSystem | null): unknown {
  if (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name)) return new BaseRefused('system_away', `${system ? aboutSystem(system.system).title : 'The document system'} did not answer within ${WITHIN_MS / 1000} seconds. Try it again.`)
  if (error instanceof ConnectionProblem) return new BaseRefused(PASSING.has(error.code) ? 'system_away' : 'system_wrong', error.message)
  if (!(error instanceof ConnectorError)) return error
  const title = system ? aboutSystem(system.system).title : 'The document system'
  switch (error.code) {
    case 'throttled': case 'unavailable': return new BaseRefused('system_away', system?.problem()?.message ?? `${title} gives no good answer now. Try it again in a few minutes.`)
    case 'unauthorized': return new BaseRefused('system_wrong', system?.problem()?.message ?? `${title} does not show this to the account of the connection.`)
    default: return new BaseRefused('place_gone', `This place is not there any more, or the account of the connection may not read it. Look for it once more.`)
  }
}

/** Names a place for people when nobody has: its site or drive, and the last folder. */
export function titleOfPlace({ names }: Pick<SystemSource, 'names'>, most: number): string {
  const title = names.length > 1 ? `${names[0]} / ${names.at(-1)}` : (names[0] ?? '-')
  return cleanName(title, most)
}
