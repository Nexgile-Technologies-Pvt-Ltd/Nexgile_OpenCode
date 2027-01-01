/** What nobody has saved yet stays while the person looks at another page, and a model that they choose in the catalogue comes to its role this way. */
import { type Draft, isChanged, type Role } from './draft.ts'

/** `base`: the number of the change on which it was made. Null: there was none. */
export interface Edit {
  draft: Draft
  base: number | null
}
const kept = new Map<string, Edit>()
const placeOf = (area: string, role: string): string => `${area}/${role}`

export const keptOf = (area: string, role: string): Edit | null => kept.get(placeOf(area, role)) ?? null
export function keep(area: string, role: string, edit: Edit | null): void {
  if (edit) kept.set(placeOf(area, role), edit)
  else kept.delete(placeOf(area, role))
}

/** A provider that somebody has just added on another page, with the model that they want to test it with. Empty: none. */
export interface Added {
  name: string
  model: string
}
const added = new Map<string, Added>()
export const bringProvider = (area: string, one: Added): void => void added.set(area, one)
/** The page of the models takes it once. */
export function broughtProvider(area: string): Added | null {
  const one = added.get(area) ?? null
  added.delete(area)
  return one
}

/** The role to which somebody has just brought a model: its card gets the focus once. */
let comesTo: string | null = null
export function takeTo(area: string, { role, setting }: Pick<Role, 'role' | 'setting'>, draft: Draft): void {
  keep(area, role, isChanged(draft, setting?.value ?? null) ? { draft, base: keptOf(area, role)?.base ?? setting?.change?.number ?? null } : null)
  comesTo = placeOf(area, role)
}
export function hasCome(area: string, role: string): boolean {
  if (comesTo !== placeOf(area, role)) return false
  comesTo = null
  return true
}
