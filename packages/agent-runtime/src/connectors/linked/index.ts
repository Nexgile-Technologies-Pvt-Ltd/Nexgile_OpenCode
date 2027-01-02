/**
 * Files that stay in the system of a connection, and of which only parts are read (STP-7): SharePoint, Google Drive, Box, and every store that speaks HTTP
 * with ranges, such as Amazon S3. Nothing is changed over there, and nothing is kept here but an address of SharePoint for some seconds.
 */
import type { SystemSession } from '@nexgile/document-systems/session'
import { type LinkedBy, LinkedRefused, type LinkedSystems, type LinkedWhy } from '../../contracts/linked-files.ts'
import { isBusy, type ToolOutcome } from '../../contracts/index.ts'
import type { ConnectionRow } from '../../store/index.ts'
import { SystemProblem } from '../../knowledge-sources/document-system.ts'
import { NO_PERSON_ACCESS, CallFailure, SETTINGS_AWAY, SIGN_IN_NEEDED } from '../failure.ts'
import type { AppConnector } from '../app/connector.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import { type HttpSettings, HttpSettingsSchema } from '../http/settings.ts'
import { boxAdapter } from './box.ts'
import { driveAdapter } from './drive.ts'
import { graphAdapter } from './graph.ts'
import { asksOfApp, asksOfSession } from './asks.ts'
import type { Adapter, Asks } from './way.ts'
import { findOnWeb, lookOnWeb, readOnWeb } from './web.ts'

/** Of a connection that is there: its kind, which system it is of, and whether each person signs in. */
export interface LinkedConnection {
  kind: string
  /** The app of the catalogue, or the document system. */
  system: string | null
  isOfPersons: boolean
  /** Of a connection to SharePoint from which knowledge bases read: only these sites. Null: the settings name none. */
  sites: readonly string[] | null
}
export interface LinkedSystemsOptions extends Pick<HttpWayOptions, 'connectionOf' | 'fetch' | 'gates' | 'paces' | 'days'> {
  now?: () => Date
  /** Null: there is no such connection. */
  about(areaId: string, connection: string): Promise<LinkedConnection | null>
  ofApp: Pick<AppConnector, 'reads'>
  /** A document system from which knowledge bases read. */
  session?(areaId: string, connection: string, signal?: AbortSignal): Promise<SystemSession>
}

/** One question. A part is at most some megabytes, also over a slow line. */
const ASK_MS = 60_000

/** Whether files behind a link can lie there at all, for whoever names a place. */
export const hasLinkedFiles = ({ kind, system }: Pick<LinkedConnection, 'kind' | 'system'>): boolean =>
  kind === 'http' || (kind === 'document_system' ? system === 'sharepoint' || system === 'google_drive' : kind === 'app' && system !== null && Object.hasOwn(APPS, system))
/** The app of the catalogue, or the document system. */
export function linkedSystemOf({ kind, settings: { app, system } }: Pick<ConnectionRow, 'kind' | 'settings'>): string | null {
  const named = kind === 'app' ? app : kind === 'document_system' ? system : null
  return typeof named === 'string' ? named : null
}
/** Which adapter an app of the catalogue has, and the part of it that is asked. */
const APPS: Readonly<Record<string, 'graph' | 'drive' | 'box'>> = { 'microsoft-365': 'graph', 'google-workspace': 'drive', box: 'box' }

export function createLinkedSystems({ about, ofApp, session, now = () => new Date(), ...options }: LinkedSystemsOptions): LinkedSystems {
  const adapters: Readonly<Record<'graph' | 'drive' | 'box', Adapter>> = { graph: graphAdapter(now), drive: driveAdapter, box: boxAdapter as Adapter }
  const web = new HttpWay(HttpSettingsSchema, { ...options, now })

  async function onWeb<T>(by: LinkedBy, work: (system: OpenSystem<HttpSettings>) => Promise<T>, signal?: AbortSignal): Promise<T> {
    let found: { value: T } | null = null
    const outcome = await web.run('read', { ...by, timeoutMs: ASK_MS }, async (system) => {
      found = { value: await work(system).catch(whenBusy) }
      return DONE
    }, signal)
    return valueOf(found, outcome.kind === 'done' ? { ok: true } : { ok: false, code: outcome.code, message: outcome.message }, signal)
  }

  /** The system of the connection, as its adapter asks it. */
  async function through<T>(by: LinkedBy, { kind, system, sites }: LinkedConnection, work: (adapter: Adapter, asks: Asks) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (kind === 'app') {
      const adapter = adapters[APPS[system!]!]
      let found: { value: T } | null = null
      const answer = await ofApp.reads(by, 'read-file', system === 'microsoft-365' ? { library: 'a library' } : {}, async (asks) => void (found = { value: await work(adapter, asksOfApp(asks, system!)).catch(whenBusy) }), signal)
      return valueOf(found, answer, signal)
    }
    try {
      const open = await session!(by.areaId, by.connection, signal)
      return await work(system === 'sharepoint' ? adapters.graph : adapters.drive, asksOfSession(open, sites, signal))
    } catch (error) {
      if (error instanceof SystemProblem) throw refusedBySystem(error)
      throw error
    }
  }

  async function connectionOf(given: LinkedBy): Promise<{ by: LinkedBy; to: LinkedConnection }> {
    const to = await about(given.areaId, given.connection)
    if (!to || !hasLinkedFiles(to) || (to.kind === 'document_system' && !session)) throw new LinkedRefused('wrong_place', `The area has no connection "${given.connection}" to a system of which files can be read in parts.`)
    if (to.isOfPersons && given.forPerson === null) throw new LinkedRefused('no_sign_in', `Each person signs in at the connection "${given.connection}" with an account of their own, and no person stands behind this file.`)
    return { by: to.isOfPersons ? given : { ...given, forPerson: null }, to }
  }

  return {
    async find(given, { below, at }, signal) {
      const { by, to } = await connectionOf(given)
      return to.kind === 'http' ? onWeb(by, (system) => findOnWeb(system, below, at), signal) : through(by, to, (adapter, asks) => adapter.find(asks, below, at), signal)
    },
    async look(given, file, signal) {
      const { by, to } = await connectionOf(given)
      return to.kind === 'http' ? onWeb(by, (system) => lookOnWeb(system, file), signal) : through(by, to, (adapter, asks) => adapter.look(asks, file), signal)
    },
    async read(given, file, from, to_, signal) {
      const { by, to } = await connectionOf(given)
      return to.kind === 'http' ? onWeb(by, (system) => readOnWeb(system, file, from, to_), signal) : through(by, to, (adapter, asks) => adapter.read(asks, file, from, to_), signal)
    },
  }
}

const DONE: ToolOutcome = { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }

/** The outcome of a call says no more that the same can work in a moment, so it is told before. */
function whenBusy(error: unknown): never {
  if (error instanceof CallFailure && (error.mayPass || isBusy(error.code))) throw new LinkedRefused('away', error.message, error.waitMs)
  throw error
}

const WHY: Readonly<Record<string, LinkedWhy>> = {
  not_found: 'not_there', [SIGN_IN_NEEDED]: 'no_sign_in', [NO_PERSON_ACCESS]: 'no_sign_in', no_secret: 'no_sign_in', no_connection: 'wrong_place', bad_connection: 'wrong_place', [SETTINGS_AWAY]: 'away', timeout: 'away', busy: 'away',
}
function valueOf<T>(found: { value: T } | null, answer: { ok: true } | { ok: false; code: string; message: string }, signal: AbortSignal | undefined): T {
  if (answer.ok) return found!.value
  signal?.throwIfAborted()
  throw new LinkedRefused(WHY[answer.code] ?? (isBusy(answer.code) ? 'away' : 'not_allowed'), answer.message)
}

function refusedBySystem(error: SystemProblem): LinkedRefused {
  const why: LinkedWhy =
    error.code === 'unreachable' || error.code === 'too_many_requests' ? 'away'
    : error.code === 'no_secret' || error.code === 'credential_refused' ? 'no_sign_in'
    : error.code === 'places_closed' ? 'wrong_place'
    : 'not_allowed'
  return new LinkedRefused(why, error.message)
}
