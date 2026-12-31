/** What a step `protect` gives, from the type of what it works on. */
import { hiddenType, typeOfData, type ExprField, type ExprType } from '../expr/index.ts'
import { SIGNATURE_FIELD } from '../schema/protect-step.ts'
import type { ProtectStep } from '../schema/workflows.ts'
import { SIGNATURE_PROBLEMS } from './index.ts'

const TEXT: ExprType = { kind: 'text' }
const FILE: ExprType = { kind: 'text', isFile: true }
const surely = (type: ExprType): ExprField => ({ type })
const maybe = (type: ExprType): ExprField => ({ type, optional: true })
const listOf = (of: ExprType): ExprType => ({ kind: 'list', of })

export const isFileType = (type: ExprType): boolean => type.kind === 'text' && type.isFile === true

/** The fields at these paths, wherever a list stands on the way. A path that is not there has no entry. */
export function typesAt(type: ExprType, path: string): ExprField[] {
  let found: ExprField[] = [{ type }]
  for (const name of path.split('.')) found = found.flatMap(({ type: one, optional }) => {
    const inside = itemOf(one)
    const field = inside.kind === 'object' && Object.hasOwn(inside.fields, name) ? inside.fields[name]! : null
    return field ? [{ type: field.type, ...((optional || field.optional) && { optional: true }) }] : []
  })
  return found
}
export const itemOf = (type: ExprType): ExprType => (type.kind === 'list' ? itemOf(type.of) : type)

/** Each field inside, by its path, and those around others too: `account` and `account.iban`. */
export function namesIn(type: ExprType, before = '', depth = 0): string[] {
  const inside = itemOf(type)
  if (inside.kind !== 'object' || depth > 7) return []
  return Object.entries(inside.fields).flatMap(([name, field]) => [`${before}${name}`, ...namesIn(field.type, `${before}${name}.`, depth + 1)])
}

function withFields(type: ExprType, paths: readonly string[], change: (type: ExprType, path: string) => ExprType, before = ''): ExprType {
  if (type.kind === 'list') return { ...type, of: withFields(type.of, paths, change, before) }
  if (type.kind !== 'object') return type
  return {
    kind: 'object',
    fields: Object.fromEntries(Object.entries(type.fields).map(([name, field]): [string, ExprField] => {
      const path = `${before}${name}`
      if (paths.includes(path)) return [name, { ...field, type: change(field.type, path) }]
      return [name, paths.some((one) => one.startsWith(`${path}.`)) ? { ...field, type: withFields(field.type, paths, change, `${path}.`) } : field]
    })),
  }
}

/** What an opened value is to agents: `agents_may_read` names it, or a field around it. */
export const howHidden = ({ agents_may_read: may }: Pick<ProtectStep, 'agents_may_read'>) => (path: readonly string[]): 'opened' | 'readable' =>
  may === true || (may ?? []).some((one) => path.join('.') === one || path.join('.').startsWith(`${one}.`)) ? 'readable' : 'opened'

/** The same for a column of the rows of an opened file. `heading`: what stands above it. */
export const howColumn = ({ isHidden = 'opened', readable = [] }: { isHidden?: 'opened' | 'readable'; readable?: readonly string[] }, heading: string): 'opened' | 'readable' =>
  readable.some((one) => one.trim().toLowerCase() === heading.trim().toLowerCase()) ? 'readable' : isHidden

export function outputOfProtect(step: ProtectStep, value: ExprType): ExprType {
  const { do: does, fields } = step
  const isFile = isFileType(value)
  const object = (all: Record<string, ExprField>): ExprType => ({ kind: 'object', fields: all })
  const key = surely(TEXT)
  switch (does) {
    case 'encrypt':
      if (isFile) return object({ file: surely(FILE), name: surely(TEXT), key })
      return object({ value: surely(fields ? withFields(value, fields, () => TEXT) : TEXT), key })
    case 'decrypt': {
      const signed = step.signed_by !== undefined && { signedBy: surely(listOf(TEXT)) }
      if (isFile) return object({ file: surely({ kind: 'text', isFile: true, isHidden: step.agents_may_read === true ? 'readable' : 'opened', ...(Array.isArray(step.agents_may_read) && { readable: step.agents_may_read }) }), name: surely(TEXT), key, ...signed })
      const how = howHidden(step)
      const opened = fields ? withFields(value, fields, (_type, path) => ({ kind: 'text', isHidden: how(path.split('.')) })) : hiddenType(step.output ? typeOfData(step.output) : TEXT, how)
      return object({ value: surely(opened), key, ...signed })
    }
    case 'sign':
      if (fields && value.kind === 'list') return object({ value: surely(signedItems(value)), key })
      return object({ signature: surely(TEXT), key })
    case 'check': {
      const said = { valid: surely({ kind: 'boolean' }), problem: maybe({ kind: 'text', oneOf: SIGNATURE_PROBLEMS }), signedBy: surely(listOf(TEXT)) }
      if (fields) return object({ ...said, ...(value.kind === 'list' && { wrong: surely(listOf({ kind: 'whole' })) }) })
      // the text that stands inside of a signed message is given only when the signature is right
      if (step.signature === undefined) return object({ ...said, ...(isFile ? { file: maybe(FILE), name: maybe(TEXT) } : { value: maybe(TEXT) }) })
      return object(said)
    }
  }
}

function signedItems(list: Extract<ExprType, { kind: 'list' }>): ExprType {
  if (list.of.kind !== 'object') return list
  return { ...list, of: { kind: 'object', fields: { ...list.of.fields, [SIGNATURE_FIELD]: surely(TEXT) } } }
}
