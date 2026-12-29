/**
 * What somebody began on the page where a spec begins and did not send (QAL-1). The page itself leads away in the middle: to the settings, for
 * the AI provider, the Git account or another system, and from there to GitHub. Whoever comes back finds their sentence, their choices and
 * their files as they left them.
 *
 * The words and choices wait in `sessionStorage`, with this tab, for this person and organisation; a sign-out takes them away
 * (`KEPT_TYPING_PREFIX`). A file cannot be written there, so files wait in the memory of the page. After a reload, and after the trip to
 * GitHub, their names are known: the page asks for them again and does not start without them unnoticed.
 */
import type { ChatRepository } from '../../cloud/agents/repository-search'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import type { Already } from './AlreadyThere'

export interface BegunStart {
  text: string
  already: readonly Already[]
  /** undefined: nobody said it yet; null: without code for now. */
  repository: ChatRepository | null | undefined
  /** The project's id, or '' for a new one; null: nobody said it yet. */
  chosen: string | null
  /** The name of the new project, once somebody wrote one. */
  name: string | null
  places: ReadonlyArray<{ id: string; name: string; projectId: string }>
  /** Other systems that the agent may ask, by the ids of their connections. */
  asked: readonly string[]
  files: readonly File[]
}
export interface KeptStart extends BegunStart {
  /** The names of files that the browser did not keep. */
  lost: readonly string[]
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const safeStorage = (): Store | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
const keyOf = (userId: string, orgId: string): string => `${KEPT_TYPING_PREFIX}${userId}.start.${orgId}`

/** The files of the page that is left, as long as nobody reloads: `key` says whose they are. */
let held: { key: string; files: readonly File[] } | null = null

/** Only what a person gave: the name of a project that the page made up is nothing. */
const isEmpty = (begun: BegunStart, lost: readonly string[]): boolean =>
  begun.text.trim() === '' && begun.name === null && begun.files.length === 0 && lost.length === 0 && begun.already.length === 0 && begun.places.length === 0 && begun.asked.length === 0

export function keepStart(userId: string, orgId: string, begun: BegunStart, lost: readonly string[] = [], storage: Store | null = safeStorage()): void {
  if (userId === '') return
  const key = keyOf(userId, orgId)
  if (isEmpty(begun, lost)) return forgetStart(userId, orgId, storage)
  const { files, repository, ...words } = begun
  held = files.length > 0 ? { key, files } : null
  try {
    storage?.setItem(key, JSON.stringify({ ...words, ...(repository !== undefined ? { repository } : {}), fileNames: [...files.map((file) => file.name), ...lost] }))
  } catch {
    // no room, or not allowed: the page is as it was before
  }
}

export function forgetStart(userId: string, orgId: string, storage: Store | null = safeStorage()): void {
  const key = keyOf(userId, orgId)
  if (held?.key === key) held = null
  try {
    storage?.removeItem(key)
  } catch {
    // nothing was kept either
  }
}

const isRow = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

function repositoryOf(value: unknown): ChatRepository | null | undefined {
  if (value === null) return null
  return isRow(value) && typeof value.id === 'string' && typeof value.fullName === 'string' && typeof value.provider === 'string'
    ? { id: value.id, fullName: value.fullName, provider: value.provider as ChatRepository['provider'] }
    : undefined
}

export function readStart(userId: string, orgId: string, storage: Store | null = safeStorage()): KeptStart | null {
  const key = keyOf(userId, orgId)
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
    if (!isRow(value) || typeof value.text !== 'string') return null
    const files = held?.key === key ? held.files : []
    return {
      text: value.text,
      already: strings(value.already).filter((one): one is Already => one === 'code' || one === 'documents'),
      repository: repositoryOf(value.repository),
      chosen: typeof value.chosen === 'string' ? value.chosen : null,
      name: typeof value.name === 'string' ? value.name : null,
      places: (Array.isArray(value.places) ? value.places : []).flatMap((one: unknown) =>
        isRow(one) && typeof one.id === 'string' && typeof one.name === 'string' && typeof one.projectId === 'string' ? [{ id: one.id, name: one.name, projectId: one.projectId }] : []),
      asked: strings(value.asked),
      files,
      lost: strings(value.fileNames).filter((name) => !files.some((file) => file.name === name)),
    }
  } catch {
    return null
  }
}
