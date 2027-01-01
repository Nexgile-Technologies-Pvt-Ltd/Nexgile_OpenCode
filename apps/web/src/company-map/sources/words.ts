/** What the page of the sources says of systems, ways and states, and why something was refused (CMP-3, #2435). Its words are those of docs/cloud/company-map-words.md. */
import { DATA_SYSTEM_TITLES, DATA_SYSTEMS, type CompanySource, type CompanySourceFound, type CompanySourceWay, type CompanySourceWayState } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { formatList, formatNumber } from '../../format'
import { dataProblem, type DataProblem, loadWords, type Said, type Tone } from '../../cloud/data/words'
import { apart } from '../../shell/display'
import { detailNumber, detailString, invalidPaths, reasonOf, codeOf, statusOf } from '../../shell/errors'

/** As each of them calls itself. A Runtime can know one that is not here yet: then its short name has to do. */
const TITLES: Readonly<Record<string, string>> = {
  ...DATA_SYSTEM_TITLES, oracle: 'Oracle Database', mysql: 'MySQL', mariadb: 'MariaDB', mongodb: 'MongoDB', salesforce: 'Salesforce', sap: 'SAP', servicenow: 'ServiceNow',
}
export const titleOfSystem = (system: string): string => (Object.hasOwn(TITLES, system) ? TITLES[system]! : system)
/** Whether a database of this kind can be connected in Cowork. Every other one is asked through a Runtime. */
export const isForCowork = (system: string): boolean => (DATA_SYSTEMS as readonly string[]).includes(system)
/** MariaDB and MySQL are called by either name. */
export const familyOf = (system: string): string => (system === 'mariadb' ? 'mysql' : system)

/** The system, and that a question goes through a relay there. */
export const systemWords = ({ system, ways }: Pick<CompanySource, 'system' | 'ways'>, t: TFunction): string => {
  const title = titleOfSystem(system)
  return ways.some(({ overRelay }) => overRelay) ? t('companyMap.sources.overRelay', { system: title }) : title
}

const WAY_TONES: Readonly<Record<CompanySourceWayState, Tone>> = { ready: 'good', checking: 'busy', choose: 'warn', failing: 'bad', paused: 'quiet', off: 'quiet', silent: 'bad', gone: 'bad' }
export const stateOfWay = (state: CompanySourceWayState): Said => ({ key: `companyMap.sources.way.${state}`, tone: WAY_TONES[state] })
/** How a source is, in a few words: what is wrong when all its ways say the same, and else that only a part of it works. */
export function stateOf({ state, ways }: Pick<CompanySource, 'state' | 'ways'>): Said {
  if (state === 'ready') return { key: 'companyMap.sources.state.ready', tone: 'good' }
  if (state === 'partly') return { key: 'companyMap.sources.state.partly', tone: 'warn' }
  const first = ways[0]?.state
  return first !== undefined && ways.every((way) => way.state === first) ? stateOfWay(first) : { key: 'companyMap.sources.state.not_ready', tone: 'bad' }
}

/** A database that was deleted in Cowork does not reach it any more. */
export const isInCowork = ({ ways }: Pick<CompanySource, 'ways'>): boolean => ways.some(({ kind, connectionId }) => kind === 'cowork' && connectionId !== null)
export const isInRuntime = ({ ways }: Pick<CompanySource, 'ways'>): boolean => ways.some(({ kind }) => kind === 'runtime')

export const runtimeWords = (runtime: CompanySourceWay['runtime'], t: TFunction): string => (runtime?.name ? t('companyMap.sources.by.runtime', { name: apart(runtime.name) }) : t('companyMap.sources.by.goneRuntime'))
/** `Cowork`, or `Runtime “Production”`. */
export const placeOfWay = ({ kind, runtime }: Pick<CompanySourceWay, 'kind' | 'runtime'>, t: TFunction): string => (kind === 'cowork' ? t('companyMap.sources.by.cowork') : runtimeWords(runtime, t))

/** ACR-9: what the source gets on this way from everybody together, and how it answers there. */
export function shareWords({ kind, state, share }: Pick<CompanySourceWay, 'kind' | 'state' | 'share'>, t: TFunction): string[] {
  if (share === null || (state !== 'ready' && state !== 'failing')) return []
  const now = loadWords(share, t)
  return [t(`companyMap.sources.ways.share.${kind}`, { count: share.atOnce, number: formatNumber(share.atOnce) }), ...(now === null ? [] : [now])]
}
/** Two that do not know of each other ask it. */
export const isShared = ({ ways }: Pick<CompanySource, 'ways'>): boolean => ways.filter(({ connectionId, kind, state }) => state !== 'gone' && (kind === 'runtime' || connectionId !== null)).length > 1

const SHOWN_PLACES = 3
/** Who reaches it: `Cowork and Runtime “Production”`. */
export function reachedBy(source: Pick<CompanySource, 'ways'>, t: TFunction): string {
  const places = [...new Set(source.ways.filter(({ kind, connectionId }) => kind === 'runtime' || connectionId !== null).map((way) => placeOfWay(way, t)))]
  if (places.length === 0) return t('companyMap.sources.by.nobody')
  if (places.length === 1) return isInCowork(source) ? places[0]! : t('companyMap.sources.by.only', { place: places[0] })
  if (places.length <= SHOWN_PLACES) return formatList(places)
  const count = places.length - SHOWN_PLACES + 1
  return t('companyMap.sources.by.more', { places: places.slice(0, SHOWN_PLACES - 1).join(', '), count, number: formatNumber(count) })
}

/** What waits for a word, as a person calls it: `crm-db of Runtime “Production”`. */
export const foundWords = ({ name, runtime, side }: Pick<CompanySourceFound, 'name' | 'runtime' | 'side'>, t: TFunction): string => {
  const at = apart(name)
  return side.kind === 'source' ? t('companyMap.sources.found.source', { name: at }) : side.kind === 'cowork' ? t('companyMap.sources.found.cowork', { name: at }) : t('companyMap.sources.found.runtime', { name: at, runtime: runtimeWords(runtime, t) })
}
/** To tell one from the other in a list. */
export const sideKey = (side: CompanySourceFound['side']): string => (side.kind === 'source' ? `source ${side.key}` : side.kind === 'cowork' ? `cowork ${side.connectionId}` : `runtime ${side.runtimeId} ${side.area} ${side.connection}`)

/** Refusals that are about a source. What goes for every page (no line, too many requests, no right) has the words of the databases. */
const CONFLICTS: Readonly<Record<string, DataProblem>> = {
  name_taken: { key: 'companyMap.sources.refused.nameTaken', wrong: { name: 'companyMap.sources.refused.nameTaken' } },
  version_conflict: { key: 'companyMap.sources.refused.changed', isOld: true },
  in_a_source: { key: 'companyMap.sources.refused.inASource', isOld: true },
  same_source: { key: 'companyMap.sources.refused.sameSource', isOld: true },
  other_system: { key: 'companyMap.sources.refused.otherSystem' },
  of_cowork: { key: 'companyMap.sources.refused.ofCowork', isOld: true },
  has_entries: { key: 'companyMap.sources.refused.hasEntries', isOld: true },
  only_way: { key: 'companyMap.sources.refused.onlyWay', isOld: true },
}
export function sourceProblem(error: unknown): DataProblem {
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(CONFLICTS, reason)) return CONFLICTS[reason]!
  if (code === 'limit_reached') return { key: detailString(error, 'limit') === 'company_source_ways' ? 'companyMap.sources.refused.tooManyWays' : 'companyMap.sources.refused.tooMany', values: { max: formatNumber(detailNumber(error, 'max') ?? 0) } }
  if (code === 'validation_failed') {
    const paths = invalidPaths(error)
    if (paths.some((path) => /^(?:audience|ownerId)/.test(path))) return { key: 'companyMap.sources.refused.people', isOld: true }
    if (paths.some((path) => path.startsWith('name'))) return { key: 'companyMap.sources.refused.name', wrong: { name: 'companyMap.sources.refused.name' } }
    // what it is about went away while somebody looked at it
    if (paths.some((path) => /^(?:ways|with|one|other|wayId)/.test(path))) return { key: 'companyMap.sources.refused.notThere', isOld: true }
  }
  if (code === 'forbidden' || (status === 403 && code !== 'feature_disabled')) return { key: 'companyMap.sources.refused.notAllowed', notAllowed: true }
  if (code === 'not_found' || status === 404) return { key: 'companyMap.sources.refused.gone', gone: true, isOld: true }
  return dataProblem(error)
}
