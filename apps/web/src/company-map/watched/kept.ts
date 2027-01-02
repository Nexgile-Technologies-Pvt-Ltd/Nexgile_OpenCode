/** What was chosen for a watch and is not saved yet stays in the tab (`studio/unsent.ts`): after a reload, another page and a new sign-in it is there again. */
import { isGroup, keepUnsent, unsentOf } from '../../studio/unsent'
import { draftOf, type Draft } from './draft'

/** `id`: of the watch. `version`: that of the watch when somebody began, 0 of a new one. */
export interface KeptWatch { id: string; version: number; draft: Draft }

const EMPTY = draftOf(null, { noDays: false })
/** Each part is of its kind, so that what an older version of the page kept is not taken for a form of now. */
const isKept = (kept: unknown): kept is KeptWatch => {
  if (!isGroup(kept) || typeof kept.id !== 'string' || typeof kept.version !== 'number' || !isGroup(kept.draft)) return false
  const { draft } = kept
  return Object.entries(EMPTY).every(([name, value]) => (name === 'days' ? draft.days === null || typeof draft.days === 'number' : Array.isArray(value) ? Array.isArray(draft[name]) : typeof draft[name] === typeof value))
}
/** `of`: the watch that is changed, or the number of a new one. */
const placeOf = (orgId: string, of: string): string => `map.watch.${orgId}.${of}`
export const keptWatch = (orgId: string, of: string, version: number): KeptWatch | null => { const kept = unsentOf(placeOf(orgId, of), isKept); return kept?.version === version ? kept : null }
export const keepWatch = (orgId: string, of: string, kept: KeptWatch | null): void => keepUnsent(placeOf(orgId, of), kept)
