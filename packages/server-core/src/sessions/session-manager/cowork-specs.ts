/**
 * CWK-1: the specs of a Cowork workspace's repositories in its chats, with nothing to set up.
 *
 * Before each turn, `connectCoworkSpecs` asks the host (`SessionManager.setCoworkSpecsHost`) what the
 * person the turn works for knows of Specs (`turn-persons.ts`), and gives the chat the Specs MCP server as a server of the
 * app itself (`McpClientPool.addOwnServer`), or takes it away again. It is no source: no folder, no config, no credential of
 * it is on the disk of the workspace, and nobody else's list of sources names it.
 *
 * Every request is signed when it is sent (`signedSpecsFetch`), with the access of the person the turn works for at that
 * moment. Once two people wrote into a turn, it is refused. The access is the host's: here it is in no variable that lives
 * longer than the request, in no log line and in no answer.
 *
 * `takeCoworkSpecsNote` tells the agent about it once, and again after something changed. A source of the same name that
 * somebody added by hand stays as it is and is used instead. Nothing here fails a turn: without an answer the chat works
 * as it did before, and the agent is told that the specs are not there.
 */
import { COWORK_SPECS_SERVER, coworkSpecsMissingNote, coworkSpecsNote, type CoworkSpecsHost, type TurnSpecs } from '@nexgile/shared/specs/cowork-specs'
import { isMcpServersEnabled } from '@nexgile/shared/mcp-config/servers-enabled'
import { invalidateSkillsCache, setSpecsOffered } from '@nexgile/shared/skills'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { headersForPlatform } from './outside-caller'
import { isSourceOnForSession } from './project-tools'
import { sessionLog } from './runtime'
import { turnPersonOf, type TurnPerson } from './turn-persons'

/** A turn waits this long for the server. After that it begins without it, and the next turn has it. */
export const COWORK_SPECS_CONNECT_MS = 8_000

const NOTHING: TurnSpecs = { state: 'none', offBy: null, projects: [] }
const UNREACHABLE: TurnSpecs = { ...NOTHING, state: 'unreachable' }

const REFUSED = {
  several: 'More than one person wrote what you answer now, so it is not clear whose rights count, and nothing is read from Nexgile Specs in this answer. Go on without it.',
  nobody: 'Nobody known asked for this, so nothing is read from Nexgile Specs in it. Go on without it.',
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/**
 * The `fetch` of the chat's Specs server: signs each request for the person of the moment, sends it nowhere but to the
 * address the access is for, and asks for a new access once when the server refused the one it had. `of`: from where the chat calls (`outside-caller.ts`).
 */
export function signedSpecsFetch(host: Pick<CoworkSpecsHost, 'accessOf' | 'refused'>, person: () => TurnPerson, send: Fetch = fetch, of: (url: string) => Promise<Record<string, string>> = async () => ({})): Fetch {
  return async (input, init) => {
    const target = typeof input === 'string' || input instanceof URL ? String(input) : input.url
    const attempt = async (): Promise<{ response: Response; personId: string; token: string }> => {
      const now = person()
      if (now.kind !== 'person') throw new Error(REFUSED[now.kind])
      const access = await host.accessOf(now.id)
      if (new URL(access.url).href !== new URL(target).href) throw new Error('The address of Nexgile Specs changed. Ask again.')
      const headers = new Headers(init?.headers)
      for (const [name, value] of Object.entries(await of(target))) headers.set(name, value)
      headers.set('authorization', `Bearer ${access.token}`)
      return { response: await send(target, { ...init, headers, redirect: 'error' }), personId: now.id, token: access.token }
    }
    const first = await attempt()
    if (first.response.status !== 401) return first.response
    host.refused(first.personId, first.token)
    await first.response.body?.cancel().catch(() => {})
    return (await attempt()).response
  }
}

/** The skill `nexgile-work-item` that the app ships is there while the specs are switched on here. */
export function offerCoworkSpecsSkill(host: CoworkSpecsHost | null): () => void {
  let offered = host?.isOffered() ?? false
  setSpecsOffered(host && (() => host.isOffered()))
  invalidateSkillsCache()
  return host?.onChanged(() => {
    if (host.isOffered() === offered) return
    offered = !offered
    invalidateSkillsCache()
  }) ?? (() => {})
}

const within = <T>(work: Promise<T>, ms: number): Promise<T | 'late'> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([work, new Promise<'late'>(resolve => { timer = setTimeout(() => resolve('late'), ms) })]).finally(() => clearTimeout(timer))
}

export const mayHaveCoworkSpecs = (managed: ManagedSession): boolean => isMcpServersEnabled() && isSourceOnForSession(managed, COWORK_SPECS_SERVER)

async function specsForTurn(manager: SessionManager, managed: ManagedSession): Promise<TurnSpecs> {
  const host = manager.coworkSpecsHost
  if (!host || !mayHaveCoworkSpecs(managed)) return NOTHING
  const person = personOf(host, managed)
  if (person.kind === 'several') return { state: 'several' }
  if (person.kind === 'nobody') return NOTHING
  const specs = await host.specsOf(person.id, { workspaceId: managed.workspace.id, folder: managed.workingDirectory })
  return { ...specs, state: specs.state === 'offer' ? 'none' : specs.state }
}

const personOf = (host: CoworkSpecsHost, managed: ManagedSession): TurnPerson => (host.self ? { kind: 'person', id: host.self } : turnPersonOf(managed))

/** Gives the chat the Specs server for the turn that begins, or takes it away. Never throws. */
export async function connectCoworkSpecs(this: SessionManager, managed: ManagedSession): Promise<void> {
  const host = this.coworkSpecsHost
  const pool = managed.mcpPool
  if (!host || !pool) return
  try {
    const specs = await specsForTurn(this, managed)
    managed.turnSpecs = specs
    if (specs.state !== 'on') return await pool.removeOwnServer(COWORK_SPECS_SERVER)
    if (pool.isConnected(COWORK_SPECS_SERVER)) return
    const person = personOf(host, managed)
    if (person.kind !== 'person') return
    const { url } = await host.accessOf(person.id)
    const connected = await within(pool.addOwnServer(COWORK_SPECS_SERVER, { transport: 'http', url, fetch: signedSpecsFetch(host, () => personOf(host, managed), fetch, url => headersForPlatform(managed, url, id => this.sessions.get(id))) as typeof fetch }), COWORK_SPECS_CONNECT_MS)
    if (connected === 'late') managed.turnSpecs = UNREACHABLE
    sessionLog.info(`[cowork-specs] session ${managed.id}: ${connected === true ? 'connected' : connected === 'late' ? 'did not answer in time' : 'a source of that name is there'}`)
  } catch (error) {
    managed.turnSpecs = UNREACHABLE
    sessionLog.warn(`[cowork-specs] session ${managed.id}: not connected: ${error instanceof Error ? error.name : 'error'}`)
  }
}

/**
 * What is said of Specs with the turn that begins, or null when there is nothing new to say. A conversation that begins anew
 * (no SDK session, or one that a compaction shortened) hears it again; the retry of a turn carries what its first attempt did.
 */
export async function takeCoworkSpecsNote(managed: ManagedSession, authRetry?: boolean): Promise<string | null> {
  if (authRetry) return managed.turnSpecsNote ?? null
  if (!managed.sdkSessionId) managed.specsNote = undefined
  managed.turnSpecsNote = null
  const note = await specsNoteOf(managed)
  if (note === null || note === managed.specsNote) return null
  managed.specsNote = note
  managed.turnSpecsNote = note
  return note
}

async function specsNoteOf(managed: ManagedSession): Promise<string | null> {
  const specs = managed.turnSpecs
  if (!specs) return null
  if (specs.state === 'on') {
    // A source that somebody added by hand has its own introduction; it is theirs, with the access they signed in with
    const pool = managed.mcpPool
    if (!pool?.isOwnServer(COWORK_SPECS_SERVER)) return null
    await pool.whenFeaturesProbed(COWORK_SPECS_SERVER)
    return coworkSpecsNote(specs.projects, pool.getSourceFeatures(COWORK_SPECS_SERVER)?.instructions)
  }
  const why = specs.state === 'off' ? specs.offBy ?? 'operator' : specs.state
  // Nothing is missed where nothing was: only a chat that had them is told that they are gone. A server that does not answer
  // is said always, since nobody knows then what would be there.
  return why !== 'unreachable' && !managed.specsNote ? null : coworkSpecsMissingNote(why)
}
