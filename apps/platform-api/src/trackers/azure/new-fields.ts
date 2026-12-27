/**
 * What Azure DevOps wants of a new work item of one type, and how each value is written there: the fields that are always
 * required and have no default, and where in the project it belongs, its area and its iteration. The boards of a team show
 * only what is in the team's areas, so a work item at the top of a project with several teams is on none of them.
 *
 * - **What the system fills in itself** (`System.*`: the state, the ids, who made it) is not asked for.
 * - **Two answers make one field**: a type says what is required and which values are allowed, the project's fields say of
 *   what kind each is.
 *
 * Sources (read on 27 December 2026): https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-types-field/list,
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/fields/list,
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/classification-nodes/get-root-nodes.
 */
import { isObject, lineOf, listOf, type Json } from '../jira/fields.ts'
import type { WantedField } from '../new-fields.ts'
import { DESCRIPTION, STEPS } from './fields.ts'
import { textThere } from './texts.ts'

export const AREA = 'System.AreaPath'
export const ITERATION = 'System.IterationPath'
/** How far below the project areas and iterations are read. */
export const LEVELS = 10

/** The text is Nexgile's, and the places come from their own answer (`placesOf`). */
const GIVEN: ReadonlySet<string> = new Set([STEPS, DESCRIPTION, AREA, ITERATION])
type Option = WantedField['options'][number]

/** A day as it is kept there, a moment: at ten in the morning in UTC it is the same day nearly everywhere. */
export const momentOfDay = (day: string): string => `${day}T10:00:00Z`

/** The kinds of the project's fields, by their reference names. */
export type FieldKinds = ReadonlyMap<string, { type: string; person: boolean }>
export const kindsOf = (answer: unknown): FieldKinds =>
  new Map(listOf(isObject(answer) ? answer.value : null).flatMap((f) => (lineOf(f.referenceName) ? [[lineOf(f.referenceName)!, { type: (lineOf(f.type) ?? '').toLowerCase(), person: f.isIdentity === true || lineOf(f.type) === 'identity' }] as const] : [])))

/** What a person has to be asked for. `also`: fields that a work item of the type was refused for before. */
export function requiredOf(answer: unknown, also: readonly string[] = []): Json[] {
  return listOf(isObject(answer) ? answer.value : null).filter((f) => {
    const id = lineOf(f.referenceName)
    if (!id || GIVEN.has(id)) return false
    if (also.includes(id)) return true
    return f.alwaysRequired === true && !id.startsWith('System.') && (f.defaultValue === undefined || f.defaultValue === null || f.defaultValue === '')
  })
}

export function wantedField(field: Json, kinds: FieldKinds): WantedField {
  const id = lineOf(field.referenceName)!
  const { type, person } = kinds.get(id) ?? { type: 'string', person: false }
  const of = (kind: WantedField['kind'], put: WantedField['put'], options: readonly Option[] = []): WantedField => ({ id, name: lineOf(field.name) ?? id, kind, required: true, options, put })
  if (person) return of('person', ([account]) => ({ id: account }))
  const number = (text: string) => (Number.isFinite(Number(text)) ? Number(text) : undefined)
  const numeric = type === 'integer' || type === 'double' || type === 'picklistinteger' || type === 'picklistdouble'
  const allowed = (Array.isArray(field.allowedValues) ? field.allowedValues : []).flatMap((v): Option[] => (lineOf(String(v)) ? [{ id: lineOf(String(v))!, name: lineOf(String(v))! }] : []))
  if (allowed.length > 0) return of('choice', ([one]) => (numeric ? number(one!) : one), allowed)
  if (type === 'boolean') return of('choice', ([one]) => one === 'true', [{ id: 'true', name: 'True' }, { id: 'false', name: 'False' }])
  if (numeric) return of('number', ([text]) => number(text!))
  if (type === 'datetime') return of('date', ([day]) => (/^\d{4}-\d{2}-\d{2}$/.test(day!) ? momentOfDay(day!) : undefined))
  if (type === 'html' || type === 'plaintext') return of('text', ([text]) => (type === 'html' ? textThere(text!, 'html') : text))
  if (type === 'string' || type === '') return of('text', ([text]) => text)
  return of('other', () => undefined)
}

/** `Fabrikam\Checkout\Web`, for each node of a tree: the names from the project down, as the field has them. */
function pathsOf(node: Json, above = ''): string[] {
  const name = lineOf(node.name)
  if (!name) return []
  const path = above === '' ? name : `${above}\\${name}`
  return [path, ...listOf(node.children).flatMap((child) => pathsOf(child, path))]
}

/** The areas and the iterations of a project, each only where there is something to choose. */
export function placesOf(answer: unknown): WantedField[] {
  return listOf(isObject(answer) ? answer.value : null).flatMap((root): WantedField[] => {
    const id = root.structureType === 'area' ? AREA : root.structureType === 'iteration' ? ITERATION : null
    const paths = pathsOf(root)
    if (!id || paths.length < 2) return []
    return [{ id, name: id === AREA ? 'Area' : 'Iteration', kind: 'choice', required: false, options: paths.map((path) => ({ id: path, name: path })), put: ([one]) => one }]
  })
}
