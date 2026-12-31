/** What the page of a step `protect` needs beside the fields of its form (STP-1): what agents could read of it, and which other fields a change takes along. */
import type { KnownSystems } from '../apps/index.ts'
import { checkExpression, typeOfData } from '../expr/index.ts'
import type { PackageFiles } from '../files/read.ts'
import { at } from '../hints/here.ts'
import { isFields } from '../hints/json-schema.ts'
import { placeFor } from '../hints/references.ts'
import { PROTECT_DOES, PROTECT_WAYS, type ProtectDoes, type ProtectWay, waysFor } from '../protect/index.ts'
import { isFileType, namesIn } from '../protect/output.ts'
import { type DataSchema, DataSchemaSchema } from '../schema/data.ts'
import type { StepPath } from '../schema/workflows.ts'
import { hereIn, idleInProtect } from './form.ts'

export interface FieldToRead {
  /** As `agents_may_read` names it: `contract.number`. */
  path: string
  title: string | null
  mayRead: boolean
}
export interface ProtectHere {
  do: ProtectDoes | null
  way: ProtectWay | null
  /** It works on a file. Null: nobody can say it yet, because `value` is missing or wrong. */
  isFile: boolean | null
  /** Of "decrypt": whether agents may read all of it. */
  mayReadAll: boolean
  /** Of "decrypt": the fields that are known, each once. Of a file they are the columns that somebody has named. Empty: it is one text. */
  fields: FieldToRead[]
}

/** Null: there is no step of this kind at the path. */
export function protectAt(files: PackageFiles, file: string, path: StepPath, systems?: KnownSystems): ProtectHere | null {
  const here = hereIn(files, file, systems)
  const step = here && at(here.file, path)
  if (!here || !isFields(step) || step.kind !== 'protect') return null
  const place = typeof step.value === 'string' ? placeFor(here, [...path, 'value']) : undefined
  const type = place?.form === 'expression' ? checkExpression(place.text, place.types).type : null
  const isFile = type ? isFileType(type) : null
  const may = step.agents_may_read
  const named = Array.isArray(may) ? may.filter((one) => typeof one === 'string') : []
  const mayRead = (one: string): boolean => may === true || named.some((name) => one === name || one.startsWith(`${name}.`))
  const schema = DataSchemaSchema.safeParse(step.output).data
  const own = Array.isArray(step.fields) ? step.fields.filter((one) => typeof one === 'string') : schema && !isFile ? leavesIn(namesIn(typeOfData(schema))) : []
  // a name that is nowhere stays to be seen, and the check says that it is wrong
  const all = [...own, ...named.filter((one) => !own.some((known) => known === one || known.startsWith(`${one}.`)))]
  return {
    do: PROTECT_DOES.find((one) => one === step.do) ?? null, way: PROTECT_WAYS.find((one) => one === step.way) ?? null, isFile, mayReadAll: may === true,
    fields: step.do === 'decrypt' ? [...new Set(all)].map((one) => ({ path: one, title: schema ? titleIn(schema, one.split('.')) : null, mayRead: mayRead(one) })) : [],
  }
}
const leavesIn = (names: readonly string[]): string[] => names.filter((one) => !names.some((other) => other.startsWith(`${one}.`)))

function titleIn(schema: DataSchema, [name, ...rest]: readonly string[]): string | null {
  const inside = schema.type === 'array' ? null : schema.type === 'object' && name !== undefined && Object.hasOwn(schema.properties, name) ? schema.properties[name]! : null
  if (schema.type === 'array') return titleIn(schema.items, name === undefined ? [] : [name, ...rest])
  return inside && (rest.length === 0 ? (inside.title ?? null) : titleIn(inside, rest))
}

/** `agents_may_read` after somebody has pressed one of the fields, or "everything" (null). Undefined: agents read nothing, and nothing is written. */
export function readAgain({ fields, mayReadAll }: Pick<ProtectHere, 'fields' | 'mayReadAll'>, pressed: string | null): true | string[] | undefined {
  if (pressed === null) return mayReadAll ? undefined : true
  // of everything, all the others are left
  const now = fields.filter(({ path, mayRead }) => (path === pressed ? !mayRead : mayRead)).map(({ path }) => path)
  return now.length === 0 ? undefined : now
}

/** The fields that change when the step does something else, or in another way: what belonged to the choice of before goes with it. Undefined: it is taken out. */
export function changeProtect(step: Readonly<Record<string, unknown>>, change: { do: ProtectDoes } | { way: ProtectWay }): Record<string, string | undefined> {
  const now: Record<string, unknown> = { ...step, ...change }
  const fitting = PROTECT_DOES.some((one) => one === now.do) ? waysFor(now.do as ProtectDoes) : PROTECT_WAYS
  if (now.way !== undefined && !fitting.some((one) => one === now.way)) now.way = fitting[0]
  const idle = idleInProtect(now).filter((name) => now[name] !== undefined)
  // a layout of a text that is encrypted has parts, and one of a signature has none
  const isOther = now.do !== step.do && step.layout !== undefined && !idle.includes('layout') && ['encrypt', 'decrypt'].includes(String(now.do)) !== ['encrypt', 'decrypt'].includes(String(step.do))
  const isOrdered = now.way !== 'aes-256-gcm' && isFields(step.layout) && step.layout.order !== undefined
  if ((isOther || isOrdered) && !idle.includes('layout')) idle.push('layout')
  return {
    ...(now.do !== step.do && { do: String(now.do) }), ...(now.way !== step.way && { way: now.way === undefined ? undefined : String(now.way) }), ...Object.fromEntries(idle.map((name) => [name, undefined])),
  }
}
