/**
 * The table of `../table.ts` against the schemas of PKG-1. A new field of the format fails here until somebody says how it is compared and
 * whether more of it is riskier.
 */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { ACTION_CALLS, schemasOf, type Schema } from './schemas.ts'
import { ActionInputSchema, ActionSchema, PACKAGE_PARTS, type PartName } from '../../schema/index.ts'
import { CHANGE_KEYS } from '../index.ts'
import { DATA, FILES, STEP, type Field, type Shape } from '../table.ts'

const { shapeOf, optionsOf, open, isOptional, inside, itemOf } = schemasOf

/** What is wrong with the table for this schema, one line for each field. */
function gaps(schema: Schema, shape: Shape, where: string, seen = new Set<string>()): string[] {
  const once = `${where} ${shape.name}`
  if (seen.has(once)) return []
  seen.add(once)
  const known = { ...shape.fields }
  for (let more = shape.and; more; more = more.and) for (const [name, field] of Object.entries(more.fields)) known[name] ??= field
  const forms = shape.forms ?? shape.and?.forms
  const options = optionsOf(schema)
  if (forms && options.length === 1 && !options.some((option) => 'kind' in shapeOf(option) || 'type' in shapeOf(option))) {
    // a rule has one of several fields, and all of them are optional
    for (const form of Object.values(forms.shapes)) for (const [name, field] of Object.entries(form.fields)) known[name] = { ...field, optional: true } as Field
    return compare(shapeOf(schema), known, where, seen)
  }
  if (options.length > 1 || forms) {
    if (!forms) return [`${where}: this has several forms, and the table knows none`]
    const found = new Set<string>()
    const lines = options.flatMap((option) => {
      const form = formName(option, forms, shape)
      found.add(form)
      const own = forms.shapes[form]
      return own ? compare(shapeOf(option), { ...Object.fromEntries(Object.entries(known).filter(([, field]) => (field as { types?: readonly string[] }).types?.includes(form) ?? true)), ...own.fields }, `${where}(${form})`, seen) : [`${where}: the table does not know the form "${form}"`]
    })
    if (options.length > 1) for (const form of Object.keys(forms.shapes)) if (!found.has(form)) lines.push(`${where}: the format has no form "${form}"`)
    return lines
  }
  return compare(shapeOf(schema), known, where, seen)
}

/** The form that a schema describes: the fields that it needs decide it, as they do for a value. */
function formName(option: Schema, forms: NonNullable<Shape['forms']>, shape: Shape): string {
  const fields = Object.entries(shapeOf(option))
  const sample = Object.fromEntries(fields.filter(([, field]) => !isOptional(field)).map(([name, field]) => [name, (schemasOf.literal(field) ?? 'x') as string]))
  return shape.name === 'approval' && sample.when !== 'never' ? 'needed' : forms.of(sample)
}

function compare(fields: Record<string, Schema>, known: Readonly<Record<string, Field>>, where: string, seen: Set<string>): string[] {
  const lines = Object.keys(known).filter((name) => !fields[name] && (known[name] as { inAction?: true }).inAction === undefined).map((name) => `${where}.${name}: the format has no such field`)
  for (const [name, schema] of Object.entries(fields)) {
    const field = known[name]
    const here = `${where}.${name}`
    if (!field) {
      lines.push(`${here}: the table has no line for this field`)
      continue
    }
    if (field.as !== 'id' && field.as !== 'steps') {
      const says = field.optional === true || field.absent !== undefined
      if (isOptional(schema) && !says) lines.push(`${here}: it can be left out, and the table does not say what holds then`)
      // "50 when nothing is written.": the table has to say the same
      const holds = /([^.]+) when nothing is written/.exec(schemasOf.description(schema) ?? '')?.[1]
      const number = /\d+/.exec(holds ?? '')?.[0]
      const told = field.absent && JSON.stringify(field.absent({ deadline: '48h' }))
      if (holds !== undefined && !/^\s*All$/.test(holds) && (told === undefined || (number !== undefined && !told.includes(number)))) lines.push(`${here}: the format says "${holds.trim()} when nothing is written", and the table ${told ?? 'nothing'}`)
      if (!isOptional(schema) && says) lines.push(`${here}: it is always there, and the table says that it can be left out`)
    }
    lines.push(...matches(schema, field, here, seen))
  }
  return lines
}

function matches(schema: Schema, field: Field, here: string, seen: Set<string>): string[] {
  switch (field.as) {
    case 'group': return gaps(schema, field.shape, here, seen)
    case 'things': return gaps(itemOf(schema)!, field.shape, `${here}[]`, seen)
    case 'data': return gaps(open(schema), DATA, 'data', seen)
    case 'steps': return []
    case 'id': return []
    case 'text':
    case 'expression': return inside(schema).length > 0 || itemOf(schema) ? [`${here}: this is more than a text`] : []
    case 'set': return itemOf(schema) && inside(schema).length === 0 ? [] : [`${here}: this is no list of single values`]
    case 'values':
    case 'value':
    case 'items':
    case 'limits': {
      const [has, covers] = [inside(schema), [...(field.covers ?? [])]]
      return [
        ...has.filter((name) => !covers.includes(name)).map((name) => `${here}: the field "${name}" inside it is new. Is it still compared as one value?`),
        ...covers.filter((name) => !has.includes(name)).map((name) => `${here}: there is no "${name}" inside it`),
      ]
    }
  }
}

const allGaps = (parts: Partial<Record<PartName, z.ZodType>> = {}) =>
  (Object.keys(PACKAGE_PARTS) as PartName[]).filter((part) => !['policies', 'python', 'javascript', 'skillFiles', 'templates', 'tables', 'notes'].includes(part)).flatMap((part) => gaps(parts[part] ?? PACKAGE_PARTS[part].schema, FILES[part as keyof typeof FILES].shape as Shape, part))

describe('the table of fields', () => {
  test('has a line for each field of the format, and none for a field that is not there', () => {
    expect(allGaps()).toEqual([])
    expect(gaps(schemasOf.step, STEP, 'step')).toEqual([])
    expect(gaps(schemasOf.data, DATA, 'data')).toEqual([])
    expect(gaps(itemOf(shapeOf(ActionInputSchema as unknown as Schema).properties!)!, DATA, 'data of an action')).toEqual([])
  })

  test('a field that somebody adds to the format is missed here, wherever it stands', () => {
    const shape = shapeOf(ActionSchema as Schema) as Record<string, z.ZodType>
    const withField = (name: string, schema: z.ZodType) => ({ actions: z.strictObject({ ...shape, [name]: schema }) })
    expect(allGaps(withField('note', z.string()))).toEqual(['actions.note: the table has no line for this field'])
    expect(allGaps(withField('undo', z.string().optional()))).toEqual(['actions.undo: it can be left out, and the table does not say what holds then'])
    expect(allGaps(withField('undo', z.string().describe('7 when nothing is written.').optional()))).toContain('actions.undo: the format says "7 when nothing is written", and the table nothing')
    const check = shapeOf(shape.check as Schema) as Record<string, z.ZodType>
    expect(allGaps(withField('check', z.strictObject({ ...check, twice: z.boolean() })))).toEqual(['actions.check.twice: the table has no line for this field'])
    expect(allGaps(withField('source', z.strictObject({ kind: z.string(), page: z.int() })))).toContain('actions.source: the field "page" inside it is new. Is it still compared as one value?')
    const [first, ...others] = ACTION_CALLS
    const more = z.strictObject({ ...(shapeOf(first!) as Record<string, z.ZodType>), retry_after: z.string() })
    expect(allGaps(withField('call', z.union([more, ...(others as z.ZodType[])])))).toEqual(['actions.call(http).retry_after: the table has no line for this field'])
    expect(allGaps(withField('call', z.union([z.strictObject({ email: z.string() }), ...(ACTION_CALLS as z.ZodType[])])))[0]).toContain('actions.call')
  })
})

describe('the keys', () => {
  test('are there once, in order, each with a kind', () => {
    const keys = CHANGE_KEYS.map(({ key }) => key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(CHANGE_KEYS.every(({ kinds }) => kinds.length > 0)).toBe(true)
    expect(keys.filter((key) => !/^[a-z_]+(\.[A-Za-z_]+)*$/.test(key))).toEqual([])
    expect(keys).toContain('action.limit')
    expect(keys).toContain('step.deadline')
  })
})
