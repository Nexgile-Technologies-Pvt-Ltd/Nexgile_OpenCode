/**
 * One request to a system, as a description writes it. A value comes in with a reference:
 *
 * - `${input.x}` a field of the input. One that is only a reference to something missing is left out.
 * - `${run.key}` the key against repeats, `${run.uuid}` the same as a UUID, `${run.uuid4}` as one that looks drawn by chance, for a system that
 *   takes no other, `${run.attempt}` the number of the attempt, `${run.version}` the version that the record must still have, `${run.since}` and
 *   `${run.until}` the time that a start asks about
 * - `${made.x}` a value that the function in `prepare` has made from the input
 * - `${settings.x}` a field that an administrator filled in, such as the name of the site
 *
 * In a path, `{x}` is the field `x` of the input, and nothing of it can climb out of its part.
 */
import { z } from 'zod'
import { HeaderNameSchema, IdSchema, JsonSchema, PathSchema, text } from '@nexgile/agent-spec/schema'

/** What `${run.…}` can name. */
export const RUN_NAMES = ['key', 'uuid', 'uuid4', 'attempt', 'version', 'since', 'until'] as const
export type RunName = (typeof RUN_NAMES)[number]

const REFERENCE = /\$\{([^{}]*)\}/g
/** The references in a value, each as its parts: `["input", "due", "date"]`. */
export function referencesIn(value: unknown): string[][] {
  if (typeof value === 'string') return [...value.matchAll(REFERENCE)].map((match) => match[1]!.split('.'))
  if (Array.isArray(value)) return value.flatMap(referencesIn)
  return typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([name, item]) => [...referencesIn(name), ...referencesIn(item)]) : []
}

/** How the body is written. `form` writes a list or an object as `name[inner]=…`, `form_with_json` writes it as JSON within its field. */
export const BODY_FORMS = ['json', 'form', 'form_with_json', 'text'] as const
export type BodyForm = (typeof BODY_FORMS)[number]

export const RequestSchema = z
  .strictObject({
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']),
    at: IdSchema.describe('Which of the addresses of the system. Without it, "api".').optional(),
    path: PathSchema,
    query: z.record(text({ max: 200, lines: 'one' }), JsonSchema).describe('What stands behind "?" in the address.').optional(),
    headers: z.record(z.string(), text({ max: 2_000, lines: 'one' })).describe('Headers. Only ${run.…} and ${settings.…} can stand in one, never something of the input.').optional(),
    body: JsonSchema.describe('What is sent.').optional(),
    as: z.enum(BODY_FORMS).describe('How the body is written. Without it, as JSON.').optional(),
  })
  .superRefine(({ method, headers, body, as }, ctx) => {
    // a wrong key of a record is only "Invalid key" to zod, so the names are read here, where their author sees why
    for (const name of Object.keys(headers ?? {})) for (const { message } of HeaderNameSchema.safeParse(name).error?.issues ?? []) ctx.addIssue({ code: 'custom', path: ['headers', name], message })
    if (body !== undefined && (method === 'GET' || method === 'HEAD')) ctx.addIssue({ code: 'custom', path: ['body'], message: `A "${method}" sends no body. Use "query".` })
    if (body === undefined && as !== undefined) ctx.addIssue({ code: 'custom', path: ['as'], message: 'There is no body to write.' })
    if (as?.startsWith('form') && (typeof body !== 'object' || body === null || Array.isArray(body))) ctx.addIssue({ code: 'custom', path: ['body'], message: 'A form has fields: write an object.' })
    if (as === 'text' && typeof body !== 'string') ctx.addIssue({ code: 'custom', path: ['body'], message: 'Write a text.' })
    if (referencesIn(headers).some(([root]) => root === 'input' || root === 'made')) ctx.addIssue({ code: 'custom', path: ['headers'], message: 'What comes from an input or a model cannot stand in a header.' })
  })
export type AppRequest = z.infer<typeof RequestSchema>
