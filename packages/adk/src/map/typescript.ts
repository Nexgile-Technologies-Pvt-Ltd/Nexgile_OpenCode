/** The business map as TypeScript: types only, so nothing of it is left in the program that runs. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { aboutEntry, aboutField, type MapTypes, type TypedEntry } from './types.ts'

const FORMATS: Record<string, string> = { decimal: 'Decimal', date: 'Day', 'date-time': 'Moment', time: 'TimeOfDay' }
const safe = (text: string): string => text.replaceAll('*/', '*\\/')
const comment = (lines: readonly string[], indent = ''): string => (lines.length === 1 ? `${indent}/** ${safe(lines[0]!)} */\n` : `${indent}/**\n${lines.map((line) => `${indent} * ${safe(line)}`.trimEnd()).join('\n')}\n${indent} */\n`)

function typeOf(shape: DataSchema, indent: string): string {
  const type = shape.type === 'object' ? fields(shape.properties, shape.required ?? [], indent) : shape.type === 'array' ? `Array<${typeOf(shape.items, indent)}>` : simple(shape)
  return shape.nullable ? `${type} | null` : type
}
function simple(shape: Extract<DataSchema, { type: 'string' | 'integer' | 'boolean' }>): string {
  if (shape.type === 'boolean') return 'boolean'
  if (shape.enum) return shape.enum.map((value) => JSON.stringify(value)).join(' | ')
  return shape.type === 'integer' ? 'number' : (FORMATS[shape.format ?? ''] ?? 'string')
}
function fields(properties: Record<string, DataSchema>, required: readonly string[], indent: string, linksOf?: (name: string) => readonly string[] | undefined): string {
  const lines = Object.entries(properties).map(([name, shape]) => {
    const about = aboutField(name, shape, linksOf?.(name))
    return `${about ? comment([about], `${indent}  `) : ''}${indent}  ${name}${required.includes(name) ? '' : '?'}: ${typeOf(shape, `${indent}  `)}\n`
  })
  return lines.length === 0 ? '{ [name: string]: never }' : `{\n${lines.join('')}${indent}}`
}

function declaration(entry: TypedEntry, links: MapTypes['links']): string {
  return entry.parts
    .map(({ name, what, shape }) => {
      const head = comment(aboutEntry(entry, what))
      // a type that wants a word nobody can give it: each use is an error, and the error has this name in it
      if (entry.outdated) {
        const word = `THE_${entry.kind.toUpperCase()}_${entry.id.replaceAll('-', '_')}_IS_OUTDATED`
        return `${head}export interface ${name}<${word}> {\n  outdated: ${word}\n}\n`
      }
      if (shape.type !== 'object' || shape.nullable || Object.keys(shape.properties).length === 0) return `${head}export type ${name} = ${typeOf(shape, '')}\n`
      return `${head}export interface ${name} ${fields(shape.properties, shape.required ?? [], '', entry.kind === 'object' ? (field) => links.get(`${entry.id}.${field}`) : undefined)}\n`
    })
    .join('\n')
}

const LISTS = { object: 'Objects', read: 'Reads', rule: 'Rules', action: 'Actions' } as const

/** `head`: how the file was made. */
export function typescriptOf({ entries, links }: MapTypes, head: readonly string[]): string {
  const list = (kind: TypedEntry['kind']): string => {
    const inUse = entries.filter((entry) => entry.kind === kind && !entry.isDraft && !entry.outdated)
    const line = ({ id, parts }: TypedEntry) => `  ${JSON.stringify(id)}: ${kind === 'object' ? parts[0]!.name : `{ ${parts.map(({ what, name }) => `${what}: ${name}`).join('; ')} }`}\n`
    return `/** Every approved ${kind} by its id. */\nexport interface ${LISTS[kind]} {\n${inUse.map(line).join('')}}\n`
  }
  return [
    `${comment(head)}/* eslint-disable */\n`,
    '/** An exact decimal number as text, such as "5000.00". A number of JavaScript would lose digits. */\nexport type Decimal = string\n/** A day, such as "2027-01-31". */\nexport type Day = string\n/** A day, a time and a time zone, such as "2027-01-31T14:30:00Z". */\nexport type Moment = string\n/** A time of day, such as "14:30". */\nexport type TimeOfDay = string\n',
    ...entries.map((entry) => declaration(entry, links)),
    ...(['object', 'read', 'rule', 'action'] as const).map(list),
  ].join('\n')
}
