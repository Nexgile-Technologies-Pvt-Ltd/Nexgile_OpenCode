/**
 * BIG-1: what went into a second project and is not deleted in the first one yet (`DivideProjectDialog`). Most people open the new project
 * and look before they delete anything: whoever comes back, or loads the page again in the middle, finds **Delete them here** as they left it.
 *
 * It waits in `sessionStorage`, with this tab, until everything is deleted or the dialog is closed; signing out takes it away
 * (`clear-browser-data.ts`). Ids, the key of the new project and what the copy said of itself: no text.
 */
import { ProjectCopy } from '@nexgile/platform-client'
import { steadyStorage, type WordStorage } from '../../shell/steady-storage'
import type { RoomOf } from './RoomNotice'

export interface Division {
  /** The key of the new project. */
  key: string
  copy: ProjectCopy
  /** What went into it and is still to be deleted here, those furthest below first. */
  ids: readonly string[]
  withDesigns: boolean
  /** The notice that it began at: the others do not open it. */
  of: RoomOf
}

const keyOf = (projectId: string): string => `nexgile.specs.divided.${projectId}`

export function keepDivision(projectId: string, division: Division, storage: WordStorage = steadyStorage('session')): void {
  storage.setItem(keyOf(projectId), JSON.stringify(division))
}

export function forgetDivision(projectId: string, storage: WordStorage = steadyStorage('session')): void {
  storage.removeItem(keyOf(projectId))
}

export function keptDivision(projectId: string, of: RoomOf, storage: WordStorage = steadyStorage('session')): Division | null {
  try {
    const kept = JSON.parse(storage.getItem(keyOf(projectId)) ?? 'null') as Partial<Record<keyof Division, unknown>> | null
    const copy = ProjectCopy.safeParse(kept?.copy)
    if (!kept || !copy.success || copy.data.sourceProjectId !== projectId || kept.of !== of || typeof kept.key !== 'string') return null
    if (!Array.isArray(kept.ids) || kept.ids.length === 0 || !kept.ids.every((id) => typeof id === 'string')) return null
    return { key: kept.key, copy: copy.data, ids: kept.ids as string[], withDesigns: kept.withDesigns === true, of }
  } catch {
    // written by hand, or by another version: nothing is open
    return null
  }
}
