/** What a lock says, and what can be locked, without React (ORG-4, docs/agents/project-locks.md). */
import type { TFunction } from 'i18next'
import { STUDIO_LOCK_LIMITS as L, type StudioLock, type StudioOpenLock } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { invalidFields } from '../../shell/errors'
import { nameOr } from '../release/words'
import { studioProblem, type StudioProblem } from '../studio-errors'

/** "The whole project", or the path of a file or a folder. */
export const partWords = (t: TFunction, { path }: Pick<StudioLock, 'path'>): string => (path === '' ? t('studio.locks.part.project') : path)

/** "Locked by Olivia Owner" */
export const lockedBy = (t: TFunction, { by }: Pick<StudioLock, 'by'>): string => t('studio.locks.by', { name: nameOr(t, by) })

/** When it ends by itself. Empty: it holds until somebody unlocks. */
export const untilWords = (t: TFunction, { until }: Pick<StudioLock, 'until'>): string => (until === null ? '' : t('studio.locks.until', { time: formatDateTime(until) }))

/** "Olivia Owner unlocked it on 28 December 2026, 14:05." */
export function endWords(t: TFunction, { ended }: Pick<StudioLock, 'ended'>): string {
  if (!ended) return ''
  const time = formatDateTime(ended.at)
  return ended.byItself ? t('studio.locks.ended.byItself', { time }) : t('studio.locks.ended.by', { name: nameOr(t, ended.by), time })
}

/** What the person asked for themselves. */
export const ownAsk = ({ asks }: Pick<StudioOpenLock, 'asks'>, userId: string | null) => asks.find(({ by }) => by.id === userId) ?? null

// --- What can be locked ------------------------------------------------------------------------------------------------------------------

export interface Part {
  /** A folder ends with a slash. */
  path: string
  /** The files of a folder. Null for a file. */
  files: number | null
}

/** The folders and files of a package, each folder before what is in it. */
export function partsOf(paths: Iterable<string>): Part[] {
  const folders = new Map<string, number>()
  const all = [...paths]
  for (const path of all) {
    for (let at = path.indexOf('/'); at !== -1; at = path.indexOf('/', at + 1)) {
      const folder = path.slice(0, at + 1)
      folders.set(folder, (folders.get(folder) ?? 0) + 1)
    }
  }
  return [...[...folders].map(([path, files]) => ({ path, files })), ...all.map((path) => ({ path, files: null }))].sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** "folder, 12 files" */
export const folderWords = (t: TFunction, files: number): string => t('studio.locks.part.folder', { count: files, number: formatNumber(files) })

// --- The form ----------------------------------------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000

/** What is wrong with a time from a field (`2027-01-08T18:00`, in the time zone of the browser). Null: nothing, also when it is empty. */
export function untilFault(typed: string, now: number): 'past' | 'far' | null {
  if (typed === '') return null
  const at = new Date(typed).getTime()
  return !(at > now) ? 'past' : at > now + L.days * DAY_MS ? 'far' : null
}

/** What a refused lock says. The service knows the newest files, and the time. */
export function lockProblem(error: unknown): StudioProblem {
  const wrong = invalidFields(error)
  if (wrong.includes('path')) return { key: 'studio.locks.refused.noPart' }
  return wrong.includes('until') ? { key: 'studio.locks.new.past' } : studioProblem(error)
}
