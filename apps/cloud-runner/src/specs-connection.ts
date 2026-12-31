/**
 * CWK-1, the runner's half: the specs of the workspace's repositories in its chats, with nothing to set up. Server-core
 * connects them for each turn (`sessions/session-manager/cowork-specs.ts`); from here it has what one person knows of Specs
 * in this workspace, and an access for the calls of that person's chats.
 *
 * Both come from platform-api (`POST /internal/v1/runner/specs-access`) with the runner's session token.
 *
 * - **What a person knows** is asked at most every 30 seconds for each of them (`SPECS_STATUS_MS`; every 5 seconds while they
 *   know nothing, so that a project that was connected just now is there for the next message), and again at once after the
 *   server refused an access. The rights are not here: platform-api checks them at every call.
 * - **The access** (at most 15 minutes) is asked for when a call needs one, and again when less than a minute of it is left. So it
 *   is renewed only while a chat uses it: nothing here renews by itself. It is in this process's memory only: in no file, in no
 *   environment, in no log line, and no program that the agent runs is given it. A person who is gone, a switch, or a refusal
 *   drops it.
 * - **The platform does not answer:** one retry, seven seconds at most; then the turn begins without the specs, and for 30
 *   seconds nobody waits again.
 * - **Off:** the operator's switch `specs.cowork_connected` (the heartbeat names it), the organisation's setting (platform-api
 *   says it) and the workspace's own (`cowork-specs.json` in the config folder, set by its owner).
 *
 * `turnPersonsStore` keeps for whom each chat works over a restart, in the config folder too, which every command's sandbox
 * hides and the agent's own file tools refuse.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { RunnerSpecsAccess, SPECS_ACCESS_ROUTE } from '@nexgile/platform-client/internal'
import { NO_COWORK_SPECS, type CoworkSpecs, type CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import { atomicWriteJson } from './atomic-json.ts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

/** OPS-16's switch of the whole of CWK-1. */
export const COWORK_SPECS_FEATURE = 'specs.cowork_connected'
/** An answer about a person is used this long. */
export const SPECS_STATUS_MS = 30_000
/** One that names no project is used only this long: a project may have been connected to the repository in this moment. */
export const SPECS_NONE_MS = 5_000
/** After an answer that did not come, nobody waits for another one this long. */
export const SPECS_UNREACHABLE_MS = 30_000
/** An access with less left than this is not used for another call. */
export const SPECS_ACCESS_LEFT_MS = 60_000

const UNREACHABLE: CoworkSpecs = { state: 'unreachable', offBy: null, projects: [] }
const offFor = (offBy: 'operator' | 'workspace'): CoworkSpecs => ({ state: 'off', offBy, projects: [] })

export interface SpecsConnectionOptions {
  /** Its own one, with a short timeout (`createPlatformApi`): a turn waits for it. */
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  configDir: string
  now?: () => number
}

export interface SpecsConnection extends CoworkSpecsHost {
  stop(): void
}

type Known = { at: number; specs: CoworkSpecs }
type Access = { url: string; token: string; until: number }

export function createSpecsConnection(options: SpecsConnectionOptions): SpecsConnection {
  const now = options.now ?? Date.now
  const file = join(options.configDir, 'cowork-specs.json')
  const known = new Map<string, Known>()
  const accesses = new Map<string, Access>()
  const asking = new Map<string, Promise<Known & { access: Access | null }>>()
  const listeners = new Set<() => void>()
  let on = readSwitch(file)
  let silentUntil = 0

  const tell = (): void => { for (const listener of listeners) listener() }
  const changed = (): void => {
    known.clear()
    accesses.clear()
    tell()
  }
  let operatorOff = isFeatureDisabled(COWORK_SPECS_FEATURE)
  const stopListening = onDisabledFeaturesChanged(() => {
    if (operatorOff === isFeatureDisabled(COWORK_SPECS_FEATURE)) return
    operatorOff = !operatorOff
    changed()
  })
  const switchedOff = (): CoworkSpecs | null => (operatorOff ? offFor('operator') : on ? null : offFor('workspace'))

  /** One question at a time for a person: two chats that begin together share the answer. */
  function ask(personId: string, call: boolean): Promise<Known & { access: Access | null }> {
    const key = `${call ? 'call' : 'list'} ${personId}`
    const running = asking.get(key)
    if (running) return running
    const work = (async () => {
      const answer = await options.api.call({ method: 'POST', route: SPECS_ACCESS_ROUTE, token: options.token(), body: { userId: personId, call }, schema: RunnerSpecsAccess })
      const at = now()
      const specs: CoworkSpecs = { state: answer.state, offBy: answer.offBy, projects: answer.projects.map(({ id, key, name, path, repositories }) => ({ id, key, name, path, repositories })) }
      const access = answer.access && { url: answer.access.url, token: answer.access.token, until: Date.parse(answer.access.expiresAt) }
      // Switched off while the platform was asked: this answer is of before
      if (!switchedOff()) {
        const before = known.get(personId)?.specs
        known.set(personId, { at, specs })
        if (before && JSON.stringify(before) !== JSON.stringify(specs)) tell()
        if (access) accesses.set(personId, access)
        if (answer.state !== 'on') accesses.delete(personId)
      }
      return { at, specs, access }
    })()
    asking.set(key, work)
    return work.finally(() => asking.delete(key))
  }

  return {
    async specsOf(personId) {
      const off = switchedOff()
      if (off) return off
      const have = known.get(personId)
      if (have && now() - have.at < (have.specs.state === 'on' ? SPECS_STATUS_MS : SPECS_NONE_MS)) return have.specs
      if (now() < silentUntil) return UNREACHABLE
      try {
        const { specs } = await ask(personId, false)
        return switchedOff() ?? specs
      } catch (error) {
        // createPlatformApi logged the attempt. One that says no to this question says nothing about the others.
        if (error instanceof PlatformApiError && error.status === 400) return NO_COWORK_SPECS
        silentUntil = now() + SPECS_UNREACHABLE_MS
        return UNREACHABLE
      }
    },

    async accessOf(personId) {
      if (switchedOff()) throw new Error('The specs are switched off here, so nothing is read from Nexgile Specs. Go on without it.')
      const have = accesses.get(personId)
      if (have && have.until - now() > SPECS_ACCESS_LEFT_MS) return { url: have.url, token: have.token }
      accesses.delete(personId)
      let access: Access | null
      try {
        access = (await ask(personId, true)).access
      } catch {
        throw new Error('Nexgile Specs does not answer just now. Try again in a minute, or go on without it.')
      }
      if (!access || switchedOff()) throw new Error('Nexgile Specs is not available for this work. Go on without it.')
      return { url: access.url, token: access.token }
    },

    refused(personId, token) {
      known.delete(personId)
      if (accesses.get(personId)?.token === token) accesses.delete(personId)
      logEvent('cowork.specs_access', { result: 'refused', effect: 'a new access is asked for once' }, 'warn')
    },

    isOffered: () => switchedOff() === null,
    setOn(_workspaceId, next) {
      if (next === on) return
      atomicWriteJson(file, { on: next })
      on = next
      logEvent('cowork.specs_switch', { on: next })
      changed()
    },
    onChanged(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    stop() {
      stopListening()
      known.clear()
      accesses.clear()
    },
  }
}

/** On unless the file says otherwise. One that cannot be read counts as off: somebody may have switched it off. */
function readSwitch(file: string): boolean {
  if (!existsSync(file)) return true
  try {
    return z.object({ on: z.boolean() }).parse(JSON.parse(readFileSync(file, 'utf8'))).on
  } catch {
    logEvent('cowork.specs_switch', { result: 'unreadable', effect: 'the specs stay off until the owner of the workspace switches them on' }, 'error')
    return false
  }
}

const Work = z.object({
  kind: z.enum(['chat', 'thread', 'automation', 'cloud_run', 'review', 'scan', 'specs', 'studio']),
  askedBy: z.string().max(200).optional(),
  goesOnBy: z.enum(['thread', 'sender']).optional(),
  from: z.array(z.string().max(200)).max(200).optional(),
})
const Kept = z.record(z.string(), z.object({ turn: z.array(z.string().nullable()), worksFor: z.string().nullable(), work: Work.optional().catch(undefined) }))
type Kept = z.infer<typeof Kept>
/** The chats whose person is kept; the ones that worked longest ago go first. */
export const TURN_PERSONS_KEPT = 2_000

/** For whom each chat works (server-core `turn-persons.ts`), in the config folder. */
export function turnPersonsStore(configDir: string): { read(sessionId: string): Kept[string] | undefined; write(sessionId: string, kept: Kept[string] | null): void } {
  const file = join(configDir, 'turn-persons.json')
  const kept = new Map<string, Kept[string]>()
  if (existsSync(file)) {
    try {
      for (const [id, one] of Object.entries(Kept.parse(JSON.parse(readFileSync(file, 'utf8'))))) kept.set(id, one)
    } catch {
      logEvent('cowork.turn_persons', { result: 'unreadable', effect: 'each chat works for nobody known until a person writes in it' }, 'warn')
    }
  }
  return {
    read: id => kept.get(id),
    write(id, next) {
      const before = kept.get(id)
      if (next ? JSON.stringify(before) === JSON.stringify(next) : !before) return
      kept.delete(id)
      if (next) kept.set(id, next)
      for (const oldest of kept.keys()) {
        if (kept.size <= TURN_PERSONS_KEPT) break
        kept.delete(oldest)
      }
      try {
        atomicWriteJson(file, Object.fromEntries(kept))
      } catch (error) {
        logEvent('cowork.turn_persons', { result: 'not_written', error: error instanceof Error ? error.name : 'error' }, 'warn')
      }
    },
  }
}
