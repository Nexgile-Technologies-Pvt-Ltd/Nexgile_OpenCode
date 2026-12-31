/** Whether a made-up example could be a value of its field. An example that the service would refuse teaches an agent something wrong. */
const FORMS: Record<string, RegExp> = {
  date: /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, 'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  uuid: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, decimal: /^-?\d+(?:\.\d+)?$/, uri: /^https?:\/\/\S+$/, url: /^https?:\/\/\S+$/, time: /^\d{2}:\d{2}(?::\d{2})?$/,
}

export function fieldValueProblem(schema: Record<string, unknown>, value: string): 'kind' | 'form' | 'choices' | 'length' | null {
  const { type, format, enum: choices, minLength, maxLength, minimum, maximum } = schema as { type?: string; format?: string; enum?: unknown[]; minLength?: number; maxLength?: number; minimum?: number; maximum?: number }
  if (Array.isArray(choices)) return choices.some((one) => String(one) === value) ? null : 'choices'
  if (type === 'array' || type === 'object') return 'kind'
  if (type === 'boolean') return value === 'true' || value === 'false' ? null : 'kind'
  if (type === 'integer' || type === 'number') {
    if (!(type === 'integer' ? /^-?\d{1,15}$/ : /^-?\d{1,15}(?:\.\d+)?$/).test(value)) return 'kind'
    return (minimum !== undefined && Number(value) < minimum) || (maximum !== undefined && Number(value) > maximum) ? 'form' : null
  }
  if ((minLength ?? 0) > value.length || value.length > (maxLength ?? Infinity)) return 'length'
  return format !== undefined && FORMS[format] && !FORMS[format]!.test(value) ? 'form' : null
}
