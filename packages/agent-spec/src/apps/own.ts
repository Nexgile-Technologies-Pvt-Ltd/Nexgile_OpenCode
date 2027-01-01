/**
 * The fields that a company has in one of its systems, as a package writes them: a connected Runtime says which there are (the order `fields`),
 * and whoever builds an agent chooses. What a list can hold stands in what goes in, so that nobody sends a choice that is not there. Of what
 * comes back only the kind stands there: a choice that somebody adds over there tomorrow must not stop the read.
 */
import { startOf } from '../cut/index.ts'
import { fieldNameProblem, PACKAGE_LIMITS, type DataSchema, type ObjectData } from '../schema/index.ts'
import type { CompanyField } from '../studio-link/fields.ts'
import type { OwnFieldsFacts } from './index.ts'

export type OwnField = Pick<CompanyField, 'name' | 'title' | 'type'> & Partial<CompanyField>
export type OwnWay = 'input' | 'output'

/**
 * Why a package cannot have this field, or null. `name`: no field of a package can be called so. `kind`: it holds something that no package can.
 * `fixed`: the account may not write it. `filled`: another field of the action fills it already.
 */
export function whyNotOwn({ name, type, isFixed }: OwnField, way: OwnWay, { filled = {} }: Pick<OwnFieldsFacts, 'filled'> = {}): 'name' | 'kind' | 'fixed' | 'filled' | null {
  if (fieldNameProblem(name) !== null) return 'name'
  if (type === 'other') return 'kind'
  if (way === 'output') return null
  return isFixed ? 'fixed' : Object.values(filled).includes(name) ? 'filled' : null
}

/** Those that a new record needs and that the action does not fill by itself, by their names. */
export const neededOwn = (fields: readonly OwnField[], own: OwnFieldsFacts): string[] => (own.isNew ? fields.filter((one) => one.isNeeded && whyNotOwn(one, 'input', own) === null).map(({ name }) => name) : [])

/** The fields of the action that a company needs, because they fill what a new record has to have over there. One that two fields can fill is not named: it is a choice. */
export function neededInput(fields: readonly OwnField[], { isNew, filled = {} }: OwnFieldsFacts): string[] {
  const needed = isNew ? fields.filter((one) => one.isNeeded && !one.isFixed).map(({ name }) => name) : []
  return needed.flatMap((name) => { const by = Object.keys(filled).filter((one) => filled[one] === name); return by.length === 1 ? by : [] })
}

const oneLine = (text: string, most: number): string => {
  const line = text.replaceAll(/\s+/gu, ' ').trim()
  return line.length <= most ? line : `${startOf(line, most - 1).trimEnd()}…`
}
/** Titles of choices in a sentence for a model. A longer one says more than what it is called. */
const CHOICE_TITLE = 100

/** What the choices mean, where the value does not say it: `"100000001" is Gold`. */
function meanings(choices: NonNullable<OwnField['choices']>): string | undefined {
  let text = ''
  for (const { value, title } of choices) {
    if (title === value) continue
    const next = `${text === '' ? '' : `${text}, `}"${value}" is ${oneLine(title, CHOICE_TITLE)}`
    if (next.length >= PACKAGE_LIMITS.description) break
    text = next
  }
  return text === '' ? undefined : `${text}.`
}

/** The shape of the field in a package. Only for one with which nothing is wrong (`whyNotOwn`). */
export function dataOfOwn({ name, title, type, choices = [], hasMoreChoices, to = [], most }: OwnField, way: OwnWay): DataSchema {
  const [isInput, head] = [way === 'input', { title: oneLine(title, PACKAGE_LIMITS.title) || name }]
  const empty = !isInput && { nullable: true }
  // a list that is not whole would refuse what is right
  const isWhole = !hasMoreChoices && choices.length > 0 && choices.length <= PACKAGE_LIMITS.choices && choices.every(({ value }) => value.length <= PACKAGE_LIMITS.value)
  const only = isInput && isWhole && { enum: [...new Set(choices.map(({ value }) => value))] }
  const about = isInput && isWhole ? meanings(choices) : undefined
  const said = about !== undefined && { description: about }
  switch (type) {
    case 'integer': return { type: 'integer', ...head, ...empty }
    case 'boolean': return { type: 'boolean', ...head, ...empty }
    // an amount goes in as the text that it is; what comes back is a number over there
    case 'decimal': return { type: 'string', ...head, format: 'decimal', ...(!isInput && { sent_as: 'number' as const }), ...empty }
    case 'date':
    case 'date-time': return { type: 'string', ...head, format: type, ...empty }
    case 'choice': return { type: 'string', ...head, ...said, ...only, ...empty }
    case 'choices': return { type: 'array', ...head, ...said, items: { type: 'string', ...only }, ...empty }
    case 'record': return { type: 'string', ...head, ...(to.length > 0 && { description: oneLine(`The number of a record of this kind: ${to.join(', ')}`, PACKAGE_LIMITS.description) }), ...empty }
    default: return { type: 'string', ...head, ...(isInput && most !== undefined && most > 0 && { maxLength: most }), ...empty }
  }
}

/** The group for the company's fields with these in it. None: the group goes, unless the action cannot be without it. */
export function putOwn(shape: ObjectData, name: string, group: ObjectData, fields: readonly OwnField[], way: OwnWay, needed: readonly string[] = []): ObjectData {
  const isNeeded = shape.required?.includes(name) === true
  if (fields.length === 0) {
    if (isNeeded || !Object.hasOwn(shape.properties, name)) return shape
    const { [name]: _group, ...properties } = shape.properties
    return { ...shape, properties }
  }
  const there = fields.filter(({ name: one }) => needed.includes(one)).map(({ name: one }) => one)
  const filled: ObjectData = { ...group, properties: Object.fromEntries(fields.map((field) => [field.name, dataOfOwn(field, way)])), ...(there.length > 0 && { required: there }) }
  return { ...shape, properties: { ...shape.properties, [name]: filled }, ...(there.length > 0 && !isNeeded && { required: [...(shape.required ?? []), name] }) }
}
