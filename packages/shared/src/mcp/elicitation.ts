/**
 * MCP elicitation (MCP-07, port of the Coding Agent's `elicitRequest.ts`,
 * `elicitationDialog.ts` and `core/hooks/elicitationHooks.ts`): an MCP server
 * asks for input in the middle of a call (`elicitation/create`), and the user,
 * or a hook, answers accept (with the form's values), decline or cancel.
 *
 * The order is Claude Code's. The session's Elicitation hooks run first, and
 * one that answers is sent with no form shown. Otherwise the user is asked (a
 * form in the chat), and the ElicitationResult hooks then see the answer before
 * it is sent, and may replace it. A decline or a cancel from any hook counts,
 * but only a hook in the user's global hooks file may accept: a project's hook
 * may refuse for the user, never answer for them.
 *
 * Everything here is pure: the MCP client (client.ts) receives the request,
 * the session manager runs the hooks and shows the form.
 */

import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import type { HookEventOutcomeWithExtras } from '../hooks/engine.ts'

export type ElicitationMode = 'form' | 'url'
export type ElicitationAction = 'accept' | 'decline' | 'cancel'
export const ELICITATION_ACTIONS: readonly ElicitationAction[] = ['accept', 'decline', 'cancel']

/** What an MCP server asked for. */
export interface ElicitationRequest {
  /** The server's name (the source's display name): the hooks' subject. */
  server: string
  message: string
  mode: ElicitationMode
  /** URL mode: the link the server asks to have opened. */
  url?: string
  elicitationId?: string
  /** Form mode: the fields asked for, as the server's JSON Schema. */
  requestedSchema?: Record<string, unknown>
}

/** An answer to it: the user's, a hook's, or the user's as a hook changed it. */
export interface ElicitationAnswer {
  action: ElicitationAction
  content?: Record<string, unknown>
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The request as the hooks and the form read it. Throws `-32602` for a malformed one. */
export function elicitationRequestOf(server: string, params: Record<string, unknown>): ElicitationRequest {
  const { message, mode = 'form', url, elicitationId, requestedSchema } = params

  if (typeof message !== 'string') {
    throw new McpError(ErrorCode.InvalidParams, 'elicitation/create: message must be a string')
  }
  if (elicitationId !== undefined && typeof elicitationId !== 'string') {
    throw new McpError(ErrorCode.InvalidParams, 'elicitation/create: elicitationId must be a string')
  }
  const id = elicitationId === undefined ? {} : { elicitationId }

  if (mode === 'url') {
    if (typeof url !== 'string' || url === '') {
      throw new McpError(ErrorCode.InvalidParams, 'elicitation/create: a url-mode request needs a url')
    }
    return { server, message, mode, url, ...id }
  }
  if (mode !== 'form') {
    throw new McpError(ErrorCode.InvalidParams, `elicitation/create: unknown mode ${JSON.stringify(mode)}`)
  }
  if (!isPlainObject(requestedSchema) || (requestedSchema.properties !== undefined && !isPlainObject(requestedSchema.properties))) {
    throw new McpError(ErrorCode.InvalidParams, 'elicitation/create: a form-mode request needs a requestedSchema object')
  }
  return { server, message, mode, requestedSchema, ...id }
}

// ============================================================
// The form's fields
// ============================================================

export interface ChoiceOption {
  value: string
  label: string
}

/** One field the server asks for, as the form asks it. */
export type ElicitationField =
  | { kind: 'text'; name: string; title: string; description?: string; required: boolean; default?: string; minLength?: number; maxLength?: number; format?: string }
  | { kind: 'number'; name: string; title: string; description?: string; required: boolean; default?: number; integer: boolean; minimum?: number; maximum?: number }
  | { kind: 'boolean'; name: string; title: string; description?: string; required: boolean; default?: boolean }
  | { kind: 'choice'; name: string; title: string; description?: string; required: boolean; default?: string; options: ChoiceOption[] }
  | { kind: 'choices'; name: string; title: string; description?: string; required: boolean; default?: string[]; options: ChoiceOption[]; minItems?: number; maxItems?: number }

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/**
 * The fields a form-mode request asks for, from its `requestedSchema`: the MCP
 * specification's primitives (a string with a format, limits or a list of
 * values; a number or integer; a boolean) and its single- and multi-select
 * lists, untitled (`enum`, with the older `enumNames`) or titled (`oneOf` /
 * `anyOf` of `const` and `title`). Anything else is asked as text.
 */
export function elicitationFieldsOf(schema: Record<string, unknown> | undefined): ElicitationField[] {
  const properties = isPlainObject(schema?.properties) ? schema.properties : {}
  const required = new Set(Array.isArray(schema?.required) ? schema.required.filter((name): name is string => typeof name === 'string') : [])

  return Object.entries(properties).map(([name, raw]): ElicitationField => {
    const property = isPlainObject(raw) ? raw : {}
    const description = text(property.description)
    const base = { name, title: text(property.title) ?? name, ...(description ? { description } : {}), required: required.has(name) }

    if (property.type === 'array') {
      const items = isPlainObject(property.items) ? property.items : {}
      const defaults = Array.isArray(property.default) ? property.default.filter((value): value is string => typeof value === 'string') : undefined
      return {
        kind: 'choices',
        ...base,
        options: optionsOf(items, 'anyOf'),
        ...(defaults ? { default: defaults } : {}),
        ...(count(property.minItems) !== undefined ? { minItems: count(property.minItems) } : {}),
        ...(count(property.maxItems) !== undefined ? { maxItems: count(property.maxItems) } : {}),
      }
    }

    const options = optionsOf(property, 'oneOf')
    if (options.length > 0) {
      return { kind: 'choice', ...base, options, ...(text(property.default) ? { default: text(property.default) } : {}) }
    }
    if (property.type === 'boolean') {
      return { kind: 'boolean', ...base, ...(typeof property.default === 'boolean' ? { default: property.default } : {}) }
    }
    if (property.type === 'number' || property.type === 'integer') {
      return {
        kind: 'number',
        ...base,
        integer: property.type === 'integer',
        ...(count(property.default) !== undefined ? { default: count(property.default) } : {}),
        ...(count(property.minimum) !== undefined ? { minimum: count(property.minimum) } : {}),
        ...(count(property.maximum) !== undefined ? { maximum: count(property.maximum) } : {}),
      }
    }
    return {
      kind: 'text',
      ...base,
      ...(text(property.default) !== undefined ? { default: text(property.default) } : {}),
      ...(count(property.minLength) !== undefined ? { minLength: count(property.minLength) } : {}),
      ...(count(property.maxLength) !== undefined ? { maxLength: count(property.maxLength) } : {}),
      ...(text(property.format) ? { format: text(property.format) } : {}),
    }
  })
}

/** A list's values: `enum` (named by `enumNames` when given), or the titled form under `titled`. */
function optionsOf(schema: Record<string, unknown>, titled: 'oneOf' | 'anyOf'): ChoiceOption[] {
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : []
    return schema.enum
      .filter((value): value is string => typeof value === 'string')
      .map((value, index) => ({ value, label: text(names[index]) ?? value }))
  }
  const entries = schema[titled]
  if (Array.isArray(entries)) {
    return entries.flatMap(entry =>
      isPlainObject(entry) && typeof entry.const === 'string' ? [{ value: entry.const, label: text(entry.title) ?? entry.const }] : [],
    )
  }
  return []
}

/** What is wrong with a value: an i18n key under `mcp.elicitation.invalid` and its values. */
export interface ElicitationFieldProblem {
  key: 'required' | 'minLength' | 'maxLength' | 'email' | 'uri' | 'date' | 'dateTime' | 'number' | 'integer' | 'minimum' | 'maximum' | 'minItems' | 'maxItems'
  values?: Record<string, number>
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/**
 * What is wrong with `value` for a text or number field, or undefined when it
 * may be sent. An empty value is fine for an optional field, which is then left out.
 */
export function invalidFieldValue(field: ElicitationField, value: string): ElicitationFieldProblem | undefined {
  if (value === '') return field.required ? { key: 'required' } : undefined

  if (field.kind === 'number') {
    const number = Number(value.trim())
    if (value.trim() === '' || !Number.isFinite(number)) return { key: 'number' }
    if (field.integer && !Number.isInteger(number)) return { key: 'integer' }
    if (field.minimum !== undefined && number < field.minimum) return { key: 'minimum', values: { value: field.minimum } }
    if (field.maximum !== undefined && number > field.maximum) return { key: 'maximum', values: { value: field.maximum } }
    return undefined
  }
  if (field.kind !== 'text') return undefined

  // Characters as a person counts them, not UTF-16 units
  const length = [...value].length
  if (field.minLength !== undefined && length < field.minLength) return { key: 'minLength', values: { count: field.minLength } }
  if (field.maxLength !== undefined && length > field.maxLength) return { key: 'maxLength', values: { count: field.maxLength } }

  switch (field.format) {
    case 'email':
      return EMAIL.test(value) ? undefined : { key: 'email' }
    case 'uri':
      return isAbsoluteUrl(value) ? undefined : { key: 'uri' }
    case 'date':
      return isDate(value) ? undefined : { key: 'date' }
    case 'date-time':
      return DATE_TIME.test(value) && !Number.isNaN(Date.parse(value)) ? undefined : { key: 'dateTime' }
    default:
      return undefined
  }
}

/** What is wrong with the picks of a multi-select field. Nothing picked leaves an optional field out. */
export function invalidChoices(field: Extract<ElicitationField, { kind: 'choices' }>, values: readonly string[]): ElicitationFieldProblem | undefined {
  if (values.length === 0 && !field.required) return undefined
  const least = field.minItems ?? (field.required ? 1 : 0)
  if (values.length < least) return least === 1 && field.minItems === undefined ? { key: 'required' } : { key: 'minItems', values: { count: least } }
  if (field.maxItems !== undefined && values.length > field.maxItems) return { key: 'maxItems', values: { count: field.maxItems } }
  return undefined
}

function isAbsoluteUrl(value: string): boolean {
  try {
    return /^[a-z][a-z0-9+.-]*:/i.test(value) && Boolean(new URL(value))
  } catch {
    return false
  }
}

function isDate(value: string): boolean {
  const match = DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** The words that name a secret, as a field's name or title is split into words. */
const SECRET_WORDS = new Set(['pass', 'passwd', 'password', 'passphrase', 'passcode', 'pwd', 'secret', 'secrets', 'token', 'apikey', 'credential', 'credentials'])

/**
 * A text field whose value is better hidden as it is typed: its name or title
 * has a word that names a secret (`password`, `password2`, `api_key`,
 * `clientSecret`, "Access token") but not one that only contains such a word
 * (`passport`, `bypass_cache`, `max_tokens`).
 */
export function isSecretField(field: Pick<ElicitationField, 'name' | 'title'>): boolean {
  return [field.name, field.title].some(label => {
    const words = label
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
    return words.some((word, index) => SECRET_WORDS.has(word.replace(/\d+$/, '')) || (word === 'api' && words[index + 1] === 'key'))
  })
}

/** A form's values as typed: text for a text or number field, a boolean, a pick, or picks. */
export type ElicitationFormValue = string | boolean | string[] | undefined

/** The values a form starts with: each field's default, or empty. */
export function initialFormValues(fields: readonly ElicitationField[]): Record<string, ElicitationFormValue> {
  const values: Record<string, ElicitationFormValue> = {}
  for (const field of fields) {
    if (field.kind === 'choices') values[field.name] = [...(field.default ?? [])]
    else if (field.kind === 'boolean') values[field.name] = field.default
    else values[field.name] = field.default === undefined ? '' : String(field.default)
  }
  return values
}

/** What is wrong with one field's value as the form holds it. */
export function formFieldProblem(field: ElicitationField, value: ElicitationFormValue): ElicitationFieldProblem | undefined {
  if (field.kind === 'choices') return invalidChoices(field, Array.isArray(value) ? value : [])
  if (field.kind === 'boolean') return value === undefined && field.required ? { key: 'required' } : undefined
  return invalidFieldValue(field, typeof value === 'string' ? value : '')
}

/**
 * The `content` an accept sends for the form's values, or the problems that
 * keep it from being sent. An empty optional field is left out.
 */
export function elicitationContentOf(
  fields: readonly ElicitationField[],
  values: Record<string, ElicitationFormValue>,
): { content: Record<string, unknown> } | { problems: Record<string, ElicitationFieldProblem> } {
  const content: Record<string, unknown> = {}
  const problems: Record<string, ElicitationFieldProblem> = {}
  for (const field of fields) {
    const value = values[field.name]
    const problem = formFieldProblem(field, value)
    if (problem) {
      problems[field.name] = problem
      continue
    }
    if (field.kind === 'choices') {
      if (Array.isArray(value) && value.length > 0) content[field.name] = value
    } else if (field.kind === 'boolean') {
      if (typeof value === 'boolean') content[field.name] = value
    } else if (typeof value === 'string' && value !== '') {
      content[field.name] = field.kind === 'number' ? Number(value.trim()) : value
    }
  }
  return Object.keys(problems).length > 0 ? { problems } : { content }
}

// ============================================================
// Hooks and the user
// ============================================================

/** Why a hook's `action` was not acted on: fixed texts for the Output panel, never the hook's words. */
export const ELICITATION_NOTES = Object.freeze({
  acceptWithoutContent: "accept was ignored: a form's values go in hookSpecificOutput.content, as an object",
  acceptOutOfScope: 'accept was ignored: only a hook in your global hooks file may answer for you',
  acceptSuperseded: 'accept was ignored: a hook before it already answered',
})

/** What the hooks answered, if any, and the notes on answers that did not count. */
export interface ElicitationHookAnswer {
  answer?: ElicitationAnswer
  /** The hook whose answer it is. */
  by?: string
  notes: string[]
}

/**
 * Reads the hooks' answer from their outcome. A refusal (exit code 2,
 * `decision: "block"`) declines and wins over any `action`. Otherwise a decline
 * wins over a cancel, and a cancel over an accept, so no hook's answer is more
 * permissive than another's refusal; of the accepts that count, the first. In
 * form mode an accept needs its values as a `content` object.
 */
export function elicitationAnswerFromHooks(
  outcome: Pick<HookEventOutcomeWithExtras, 'blocked' | 'blockedBy' | 'extras'>,
  mode: ElicitationMode,
): ElicitationHookAnswer {
  const notes: string[] = []
  if (outcome.blocked) return { answer: { action: 'decline' }, ...(outcome.blockedBy ? { by: outcome.blockedBy } : {}), notes }

  let declined: string | undefined
  let cancelled: string | undefined
  let accepted: { by: string; content?: Record<string, unknown> } | undefined
  for (const { hook, extra } of outcome.extras) {
    const action = extra.action
    if (action !== 'accept' && action !== 'decline' && action !== 'cancel') continue
    const id = hook.hook.id
    if (action === 'decline') {
      declined ??= id
      continue
    }
    if (action === 'cancel') {
      cancelled ??= id
      continue
    }
    const content = extra.content
    if (hook.scope !== 'global') notes.push(`"${id}" ${ELICITATION_NOTES.acceptOutOfScope}`)
    else if (mode === 'form' && !isPlainObject(content)) notes.push(`"${id}" ${ELICITATION_NOTES.acceptWithoutContent}`)
    else if (accepted) notes.push(`"${id}" ${ELICITATION_NOTES.acceptSuperseded}`)
    else accepted = { by: id, ...(mode === 'form' && isPlainObject(content) ? { content } : {}) }
  }

  if (declined) return { answer: { action: 'decline' }, by: declined, notes }
  if (cancelled) return { answer: { action: 'cancel' }, by: cancelled, notes }
  if (accepted) return { answer: { action: 'accept', ...(accepted.content ? { content: accepted.content } : {}) }, by: accepted.by, notes }
  return { notes }
}

/** The request as the hooks read it under `elicitation`. */
export function elicitationHookPayload(request: ElicitationRequest): Record<string, unknown> {
  return {
    server: request.server,
    message: request.message,
    mode: request.mode,
    ...(request.url !== undefined ? { url: request.url } : {}),
    ...(request.elicitationId !== undefined ? { elicitationId: request.elicitationId } : {}),
    ...(request.requestedSchema !== undefined ? { requestedSchema: request.requestedSchema } : {}),
  }
}

export interface AnswerElicitationOptions {
  signal: AbortSignal
  /** Runs the session's hooks of one event with these payload fields (none: no session hooks). */
  runHooks?: (event: 'Elicitation' | 'ElicitationResult', fields: Record<string, unknown>) => Promise<ElicitationHookAnswer>
  /** Puts the request to the user. Resolves `cancel` when the signal aborts. */
  askPerson?: (request: ElicitationRequest, signal: AbortSignal) => Promise<ElicitationAnswer>
  /** Where a failure is reported (the request is then cancelled). */
  onError?: (message: string) => void
}

/**
 * Answers a request for input: the Elicitation hooks, else the user, whose
 * answer the ElicitationResult hooks may then replace. Never throws. `cancel`
 * when `signal` aborts (the server withdrew the request, or the call it came
 * from was stopped) or when nobody can be asked.
 */
export async function answerElicitation(request: ElicitationRequest, options: AnswerElicitationOptions): Promise<ElicitationAnswer> {
  const { signal, runHooks, askPerson, onError } = options
  if (signal.aborted) return { action: 'cancel' }

  const hooks = async (event: 'Elicitation' | 'ElicitationResult', fields: Record<string, unknown>): Promise<ElicitationAnswer | undefined> => {
    if (!runHooks) return undefined
    try {
      return (await runHooks(event, fields)).answer
    } catch (error) {
      onError?.(`${event} hooks failed: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  const byHook = await hooks('Elicitation', { elicitation: elicitationHookPayload(request) })
  if (byHook) return byHook
  if (!askPerson || signal.aborted) return { action: 'cancel' }

  const answered = await askPerson(request, signal).catch((error: unknown): ElicitationAnswer => {
    onError?.(`The request for input from ${request.server} could not be shown: ${error instanceof Error ? error.message : String(error)}`)
    return { action: 'cancel' }
  })
  if (signal.aborted) return answered

  const replaced = await hooks('ElicitationResult', {
    elicitationResult: {
      server: request.server,
      action: answered.action,
      ...(answered.content ? { content: answered.content } : {}),
      mode: request.mode,
      ...(request.elicitationId !== undefined ? { elicitationId: request.elicitationId } : {}),
    },
  })
  if (!replaced) return answered
  // Claude Code's cancel sends what the user entered along with it; a decline withholds it
  if (replaced.action === 'cancel') return answered.content ? { action: 'cancel', content: answered.content } : { action: 'cancel' }
  return replaced
}
