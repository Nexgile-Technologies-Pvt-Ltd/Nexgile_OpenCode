/** The order in which a schema names its fields, for what the writer adds to a file. */
import type { z } from 'zod'

export type Schema = z.core.$ZodType
type Def = { type: string; shape?: Record<string, Schema>; element?: Schema; items?: Schema[]; valueType?: Schema; options?: Schema[]; getter?: () => Schema; innerType?: Schema }

/** The schema behind "may be missing", "may be null" and "is described further down". */
function open(schema: Schema): Def {
  const def = schema._zod.def as unknown as Def
  if (def.type === 'lazy') return open(def.getter!())
  return def.innerType ? open(def.innerType) : def
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Of several shapes the one that this value has: the one it fits, or else the one that shares the most fields with it. */
function formOf(schema: Schema, value: unknown): Def {
  const def = open(schema)
  if (def.type !== 'union') return def
  const forms = def.options!.map((option) => ({ option, form: formOf(option, value) }))
  if (isGroup(value)) {
    const shaped = forms.filter(({ form }) => form.shape)
    const names = Object.keys(value)
    const fits = shaped.find(({ option }) => (option as z.ZodType).safeParse(value).success)
    if (fits) return fits.form
    const shared = shaped.map(({ form }) => ({ form, count: names.filter((name) => Object.hasOwn(form.shape!, name)).length })).sort((a, b) => b.count - a.count)[0]
    return shared?.form ?? forms.find(({ form }) => form.type === 'record')?.form ?? def
  }
  return (Array.isArray(value) ? forms.find(({ form }) => form.type === 'array') : undefined)?.form ?? def
}

/** The names of the fields of a value in the order of its schema. Names that are free, such as those of an input, keep their own order. */
export function namesInOrder(schema: Schema | undefined, value: Record<string, unknown>): string[] {
  const names = Object.keys(value).filter((name) => value[name] !== undefined)
  const shape = schema && formOf(schema, value).shape
  if (!shape) return names
  return [...Object.keys(shape).filter((name) => names.includes(name)), ...names.filter((name) => !Object.hasOwn(shape, name))]
}

/** Whether a person chooses the names of the fields, as those of an input, the connections and the models. */
export const hasFreeNames = (schema: Schema | undefined, value: unknown): boolean => schema !== undefined && formOf(schema, value).type === 'record'

/** The schema of a field or an item of a value. */
export function schemaInside(schema: Schema | undefined, value: unknown, name: string | number): Schema | undefined {
  if (!schema) return undefined
  const form = formOf(schema, value)
  if (typeof name === 'number') return form.element ?? form.items?.[name]
  return form.shape && Object.hasOwn(form.shape, name) ? form.shape[name] : form.valueType
}
