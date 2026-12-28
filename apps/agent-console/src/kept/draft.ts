/** A value that is kept, as somebody would have written it into a form. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Draft } from '../starts/input.ts'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Nothing for what does not have the shape: a release before this one can have kept it. */
export function draftOf(schema: DataSchema, value: unknown): Draft | undefined {
  if (value === null || value === undefined) return undefined
  if (schema.type === 'object') return isObject(value) ? Object.fromEntries(Object.entries(schema.properties).map(([name, one]) => [name, Object.hasOwn(value, name) ? draftOf(one, value[name]) : undefined])) : undefined
  if (schema.type === 'array') return Array.isArray(value) ? value.map((one) => draftOf(schema.items, one)) : undefined
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
}

/** The form of a value is one of a single field, which has to be written. */
export const formOf = (schema: DataSchema, title: string): ObjectData => ({ type: 'object', properties: { value: { ...schema, title } }, required: ['value'] }) as ObjectData
