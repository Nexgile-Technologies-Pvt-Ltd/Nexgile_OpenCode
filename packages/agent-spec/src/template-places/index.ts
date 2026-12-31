/**
 * The places of a template, as whoever fills them sees them (FIL-4, docs/agents/written-files.md): what `with` of the step or the agent has to hold,
 * what holds it already, what a model writes, and which value of the run has the name of a place that nobody fills yet.
 *
 * It says nothing about whether the file can be written: that is the check (`../check/written-files.ts`), with a message at the same field.
 */
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { checkValue, type ExprType } from '../expr/index.ts'
import { type Content, freeNames, readContent, readTemplate, starterTemplate, type Starter, type Template, type TemplateProblem, textOfBlocks, type Written } from '../file-templates/index.ts'
import { hereIn } from '../forms/form.ts'
import { referencesFor, type Reference } from '../forms/references.ts'
import { placeFor } from '../hints/references.ts'
import { fieldsAt } from '../hints/here.ts'
import { filePath, kindOfTemplate, partOfPath, type Json, type StepPath, type TemplateKind } from '../schema/index.ts'
import { WrittenBlocksSchema } from '../schema/written-files.ts'
import type { KnownSystems } from '../apps/index.ts'

export { isOfficeKind, TEMPLATE_KINDS, type TemplateKind } from '../schema/written-files.ts'
export { kindOfTemplate }

/** Of a template that nothing fills yet. */
export const NO_DATA: ExprType = { kind: 'object', fields: {} }

/** A name that `with` holds, or has to hold. */
export interface Needed {
  name: string
  /**
   * - `value`: one text, number or day
   * - `group`: several values with names of their own, such as `supplier.name`
   * - `part`: something is there for each entry of it, or only when it is there
   */
  is: 'value' | 'group' | 'part'
  /** The names that the template uses of a group, or of each entry. */
  inside: string[]
  /** Those of them that the value which fills it is known not to have, and that nothing else fills. */
  lacks: string[]
  /** The words around the first place. */
  where: string
  /** `filled`: `with` has it. `written`: a model writes this text. `missing`: nobody fills it. */
  state: 'filled' | 'written' | 'missing'
}

export interface PlacesOfTemplate {
  /** Why no file can be written with this template, whatever is filled in. */
  problems: TemplateProblem[]
  /** In the order in which they stand in the template. */
  needed: Needed[]
}

/** The type of what `with` holds at this place: of a step that writes a file, or of a template that an agent fills. `path`: that of the step or the entry. */
export function dataAt(files: PackageFiles, file: string, path: StepPath, systems?: KnownSystems): ExprType {
  const here = hereIn(files, file, systems)
  const place = here && placeFor(here, [...path, 'with'])
  if (!here || place?.form !== 'value') return NO_DATA
  const { type } = checkValue(fieldsAt(here.file, [...path, 'with']) as Json, place.types)
  return type.kind === 'object' ? type : NO_DATA
}

/** The file of a template of the package, read. Null: it has no such file. */
export function templateIn(files: PackageFiles, name: string): Template | null {
  const [kind, bytes] = [kindOfTemplate(name), files.get(filePath('templates', name))]
  if (!kind || !bytes) return null
  const known = read.get(bytes) ?? readTemplate(kind, bytes)
  read.set(bytes, known)
  return known
}
const read = new WeakMap<Uint8Array, Template>()

/** What the places of a template need from this step or agent. A text in Markdown has places too: `readContent` of it goes in the same way. */
export function placesNeeded({ places, problems }: Pick<Template | Content, 'places' | 'problems'>, data: ExprType, isOfAgent: boolean): PlacesOfTemplate {
  const fields = data.kind === 'object' ? data.fields : {}
  const written = new Set(isOfAgent ? freeNames(places, data) : [])
  const needed = new Map<string, Needed>()
  const need = (name: string, is: Needed['is'], where: string): Needed => {
    const known = needed.get(name)
    // `{{#total}}` before `{{total}}` only asks whether it is there
    if (known && known.is === 'part' && known.inside.length === 0 && is !== 'part') known.is = is
    if (known) return known
    const one: Needed = { name, is, inside: [], lacks: [], where, state: Object.hasOwn(fields, name) ? 'filled' : written.has(name) ? 'written' : 'missing' }
    needed.set(name, one)
    return one
  }
  const add = (list: string[], name: string) => list.includes(name) || list.push(name)
  /** `around`: the parts that this place stands in, from the innermost one, with the names that an entry of each is known to have. */
  const look = (some: Template['places'], around: ReadonlyArray<{ of: Needed; type: ExprType }>): void => {
    for (const place of some) {
      if (place.is === 'count') continue
      const [first, ...rest] = place.way
      if (first === undefined) continue
      const inner = around.find(({ type, of }) => (type.kind === 'object' ? Object.hasOwn(type.fields, first) : type.kind === 'unknown' && !Object.hasOwn(fields, first) && of.name !== first))
      if (inner) {
        add(inner.of.inside, place.way.join('.'))
        if (place.is === 'part') look(place.inside, [{ of: inner.of, type: { kind: 'unknown' } }, ...around])
        continue
      }
      // the entries are known and have no such value, and neither has anything around them
      const entries = Object.hasOwn(fields, first) || written.has(first) ? undefined : around.find(({ type }) => type.kind === 'object')
      if (entries) {
        for (const list of [entries.of.inside, entries.of.lacks]) add(list, place.way.join('.'))
        if (place.is === 'part') look(place.inside, [{ of: entries.of, type: { kind: 'unknown' } }, ...around])
        continue
      }
      const one = need(first, place.is === 'part' && rest.length === 0 ? 'part' : rest.length > 0 ? 'group' : 'value', place.where)
      if (rest.length > 0) {
        add(one.inside, rest.join('.'))
        if (one.state === 'filled' && isWithout(fields[first]!.type, rest)) add(one.lacks, rest.join('.'))
      }
      if (place.is === 'part') look(place.inside, place.isWithout ? around : [{ of: one, type: entryOf(typeAt(data, place.way)) }, ...around])
    }
  }
  look(places, [])
  return { problems, needed: [...needed.values()] }
}

const typeAt = (data: ExprType, way: readonly string[]): ExprType => way.reduce<ExprType>((type, name) => (type.kind === 'object' && Object.hasOwn(type.fields, name) ? type.fields[name]!.type : { kind: 'unknown' }), data)
/** Whether it is known that nothing stands there. */
const isWithout = (type: ExprType, [first, ...rest]: readonly string[]): boolean =>
  first !== undefined && type.kind === 'object' && (Object.hasOwn(type.fields, first) ? isWithout(type.fields[first]!.type, rest) : true)
const entryOf = (type: ExprType): ExprType => (type.kind === 'list' ? type.of : type)

/** The template, the text or the blocks that stand at this place, with what fills their places. Null: there is none, or no file of its name. */
export function placesAt(files: PackageFiles, file: string, path: StepPath, systems?: KnownSystems): PlacesOfTemplate | null {
  const here = hereIn(files, file, systems)
  if (!here) return null
  const { template, content, blocks } = fieldsAt(here.file, path)
  // blocks that somebody has half written say nothing yet, and the check says why
  const whole = blocks === undefined ? undefined : WrittenBlocksSchema.safeParse(blocks).data
  const read = typeof template === 'string' ? templateIn(files, template) : typeof content === 'string' ? readContent(content) : whole ? readContent(textOfBlocks(whole).text) : null
  return read && placesNeeded(read, dataAt(files, file, path, systems), partOfPath(file)?.part === 'agents')
}

/** The values of the run with the name of a place that nobody fills, and with what the template takes of them. */
export function proposalsFor(files: PackageFiles, file: string, path: StepPath, needed: readonly Needed[], systems?: KnownSystems): Map<string, Reference> {
  const found = new Map<string, Reference>()
  for (const one of needed) {
    if (one.state !== 'missing') continue
    // those with the name of the field stand first
    const reference = referencesFor(files, file, [...path, 'with', one.name], systems).find((other) => plain(lastOf(other.name)) === plain(one.name) && hasWhatIsUsed(other.type, one))
    if (reference) found.set(one.name, reference)
  }
  return found
}
const lastOf = (name: string): string => name.split('.').at(-1)!
/** `answer_by`, `answerBy` and `Answer-by` are the same name. */
const plain = (name: string): string => name.replaceAll(/[_-]/g, '').toLowerCase()

function hasWhatIsUsed(type: ExprType, { is, inside }: Needed): boolean {
  if (type.kind === 'unknown') return true
  if (is === 'value') return type.kind !== 'list' && type.kind !== 'object'
  const holder = is === 'part' ? entryOf(type) : type
  if (inside.length === 0) return is === 'part'
  return holder.kind === 'object' && inside.every((way) => typeAt(holder, way.split('.')).kind !== 'unknown' || Object.hasOwn(holder.fields, way.split('.')[0]!))
}

/**
 * A first template for this place: with what `with` holds, or with the values that the workflow or the agent begins with when it holds nothing yet.
 * `with`: what has to stand there for it.
 */
export function starterAt(files: PackageFiles, file: string, path: StepPath, { kind, title }: { kind: TemplateKind; title: string }, systems?: KnownSystems): Written & { with: Record<string, Json> } {
  const here = hereIn(files, file, systems)
  const known = here ? (fieldsAt(here.file, [...path, 'with']) as Record<string, Json>) : {}
  const isOfAgent = partOfPath(file)?.part === 'agents'
  const isEmpty = Object.keys(known).length === 0
  const input = isEmpty ? referencesFor(files, file, [...path, 'with', 'value'], systems).filter(({ name }) => /^input\.[^.]+$/.test(name)) : []
  const data: ExprType = isEmpty ? { kind: 'object', fields: Object.fromEntries(input.map(({ name, type, isOptional }) => [lastOf(name), { type, ...(isOptional && { optional: true as const }) }])) } : dataAt(files, file, path, systems)
  const starter: Starter = { kind, title, data, ...(isOfAgent && kind !== 'xlsx' && { free: ['text'] }) }
  return { ...starterTemplate(starter), with: isEmpty ? Object.fromEntries(input.map(({ name, text }) => [lastOf(name), text])) : known }
}
