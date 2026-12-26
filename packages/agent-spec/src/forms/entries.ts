/** What a new entry of a list says before a person has filled it in: only what it cannot be without, and never a value that looks like a decision. */
import { freeId } from '../edit/steps.ts'
import { freshBlock } from '../files/fresh.ts'
import type { PackageFiles } from '../files/read.ts'
import { readYaml } from '../files/yaml.ts'
import { at } from '../hints/here.ts'
import { isFields } from '../hints/json-schema.ts'
import { FIELD_NAME_PATTERN } from '../schema/text.ts'
import type { Json } from '../schema/values.ts'
import type { StepPath } from '../schema/workflows.ts'
import { hereIn } from './form.ts'
import { formsOf, waysOf } from './ways.ts'

/** What one entry is called when nothing else says it. */
const ONE_OF: Readonly<Record<string, string>> = { triggers: 'start', branches: 'branch', form: 'field', rows: 'row' }

/** The forms that a new entry of this list can have: `schedule` for a start by the clock. Empty when there is one. */
export function waysOfEntry(files: PackageFiles, file: string, list: StepPath): string[] {
  const here = hereIn(files, file)
  return here ? waysOf(formsOf(here.part, here.file, [...list, lengthOf(at(here.file, list))])).map(({ id }) => id) : []
}
const lengthOf = (value: unknown) => (Array.isArray(value) ? value.length : 0)

/** A new entry for the end of a list. One with an id gets a free one, from the form that it has: `schedule`, `schedule-2`. */
export function newEntry(files: PackageFiles, file: string, list: StepPath, wayId?: string): Json {
  const here = hereIn(files, file)
  if (!here) return null
  const there = at(here.file, list)
  const schemas = formsOf(here.part, here.file, [...list, lengthOf(there)])
  const ways = waysOf(schemas)
  const way = ways.find(({ id }) => id === wayId)
  const schema = way?.schema ?? schemas[0]
  if (ways.length === 0 && schema?.type !== 'object') return schema?.type === 'array' ? [] : ''
  const blank = isFields(way?.blank) ? (way.blank as { [name: string]: Json }) : {}
  const id = schema?.properties?.id
  if (!id) return blank
  const taken = new Set((Array.isArray(there) ? there : []).flatMap((one) => (isFields(one) && typeof one.id === 'string' ? [one.id] : [])))
  // The kind of a question ("text", "choice") says nothing about what is asked
  const wish = (list.at(-1) === 'form' ? undefined : wayId) ?? ONE_OF[String(list.at(-1))] ?? 'entry'
  if (id.pattern !== FIELD_NAME_PATTERN.source) return { id: freeId(wish, taken), ...blank }
  let name = wish
  for (let number = 2; taken.has(name); number++) name = `${wish}${number}`
  // Branches have steps inside, which the picture shows
  return { id: name, ...blank }
}

/** A list, a group or a single value as the text that stands in the file, for a field that takes any of them. */
export function textOfValue(value: unknown): string {
  const text = typeof value === 'object' && value !== null && Object.keys(value).length > 0 ? freshBlock(value, undefined, 0) : freshBlock([value], undefined, 0).replace(/^- /, '')
  // empty lines at the end of the last text count, and the line end that a file has behind them is one of them
  return text.endsWith('\n') ? `${text}\n` : text
}

/** What such a text says, or the sentence that says why nobody can read it. */
export function valueOfText(text: string): { ok: true; value: Json } | { ok: false; message: string; line?: number } {
  // For a whole file, nothing is a mistake
  if (/^\s*(?:null|~)\s*$/.test(text)) return { ok: true, value: null }
  const { value, problems, unreadable } = readYaml(text)
  const [problem] = problems
  if (problem || unreadable) return { ok: false, message: problem?.message ?? 'This cannot be read.', ...(problem && { line: text.slice(0, problem.offset).split('\n').length }) }
  return { ok: true, value: value as Json }
}
