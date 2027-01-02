/**
 * The connector for systems with an HTTP service (GTW-5). A package names the method, the path and what stands behind "?" or is sent. The
 * settings of the area name the address, and no other host is ever called.
 *
 * Every end is one of four: done, refused, not sent, or not known. A read that may work in a moment is repeated; a write never is, because
 * only the ledger may decide that. (docs/agents/http.md)
 */
import { checkExpression, evaluateCondition, fillFromInput, typeOfData } from '@nexgile/agent-spec/expr'
import { fitAnswer, type DataSchema } from '@nexgile/agent-spec/schema'
import { Turns } from '../../clock/index.ts'
import type { Json, JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { textOf } from '../json.ts'
import { numbersFor } from '../numbers.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { answerIn, saidBy, type Answer } from './answer.ts'
import { isPlain, plainCall } from './plain.ts'
import { filesOfCall, type HttpRequest, isSameAddress, type Operation, operationOf, requestOf } from './request.ts'
import { HttpSettingsSchema } from './settings.ts'
import { testHttp } from './test.ts'
import { HttpWay, type HttpWayOptions } from './way.ts'

/** The description of a large service has 10 MB and more. */
const MOST_DESCRIPTION_BYTES = 50_000_000
const DESCRIPTION_MS = 60_000

export type ServiceDescription = { ok: true; /** OpenAPI as JSON or YAML, as the system gave it. */ text: string; /** The path of the address in front of each call. */ path: string } | { ok: false; code: string; message: string }

export interface HttpConnector extends ToolConnector {
  test: ToolConnector['test'] & {}
  /** For the watch: what the system says about itself, from the place that the settings of the connection name. */
  description(areaId: string, connection: string, signal?: AbortSignal): Promise<ServiceDescription>
}

export type HttpConnectorOptions = HttpWayOptions

export function createHttpConnector(options: HttpConnectorOptions): HttpConnector {
  const way = new HttpWay(HttpSettingsSchema, options)

  async function run(kind: 'read' | 'write', call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    if (isPlain(call.operation)) return plainCall(kind, call, options.now ?? (() => new Date()), (work) => way.run(kind, call, work, signal))
    const operation = operationOf(kind, call.operation)
    const schema = outputSchemaOf(call.outputSchema)
    const isError = operation.is_error === undefined ? null : errorTest(operation.is_error, schema)
    return way.run(kind, call, (system) => {
      const request = requestOf(kind, operation, call, system.settings.url)
      return system.ask(request, async (response, at, secrets) => {
        const turns = new Turns()
        const read = await answerIn(response, operation, schema, system.name, secrets, { name: calledIn(operation, call, request.url), ...(call.takeFile && { takeFile: call.takeFile }), ...(call.mostOfAFile !== undefined && { mostOfAFile: call.mostOfAFile }) })
        await turns.rest()
        const answer = withNumbers(schema, read)
        await turns.rest()
        if (answer.value !== undefined && isError?.(answer.value, system.name)) throw new CallFailure('refused', 'error_in_answer', `${system.name} answered with an error in place of a result.${saidBy(read.value, secrets)}`)
        return { ...done(kind, call, schema, answer, response, at, system.name), ...(answer.files && { files: answer.files }) }
      }, { hasKey: call.key !== null })
    }, signal)
  }

  async function description(areaId: string, connection: string, signal?: AbortSignal): Promise<ServiceDescription> {
    let path = ''
    const outcome = await way.run('read', { areaId, connection, forPerson: null, timeoutMs: DESCRIPTION_MS }, async ({ settings: { url, openapi }, name, send }) => {
      if (openapi === undefined) throw new CallFailure('refused', 'no_description', `The settings of the connection "${connection}" do not say where the system describes itself ("openapi").`)
      path = new URL(url).pathname
      const isOwn = openapi.startsWith('/')
      const request: HttpRequest = { method: 'GET', url: isOwn ? url.replace(/\/+$/, '') + openapi : openapi, headers: new Headers({ accept: 'application/json, application/yaml, */*;q=0.5' }), body: null }
      const text = await send(request, async ({ body }) => {
        let all = ''
        for await (const part of textOf(body, { maxBytes: MOST_DESCRIPTION_BYTES, system: name })) all += part
        return all
      }, { withoutSignIn: !isOwn })
      return { kind: 'done', output: text, at: '', version: null, more: false, notes: [] }
    }, signal)
    return outcome.kind === 'done' ? { ok: true, text: outcome.output as string, path } : { ok: false, code: outcome.code, message: outcome.message }
  }

  return {
    kind: 'http',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),
    // no read of a package belongs to it, so nobody can look afterwards what it did
    leavesNoTrace: isPlain,
    isSameRecord: (read, write) => !isPlain(read.operation) && !isPlain(write.operation) && isSameAddress(read, write),
    opens: (call, kind) => (isPlain(call.operation) ? [] : filesOfCall(kind, call).opened),
    linksTo: (call, kind) => (isPlain(call.operation) ? [] : filesOfCall(kind, call).linked),
    tellsOf: (call, kind) => (isPlain(call.operation) ? [] : filesOfCall(kind, call).named),
    description,
    test: (asked) => testHttp(options, asked),
  }
}

/** What a file is called when its system does not say it: as the package writes, or the end of the address. */
function calledIn({ answer }: Operation, { input, person }: Pick<ToolCall, 'input' | 'person'>, url: string): string | null {
  if (answer?.kind !== 'file') return null
  if (answer.name !== undefined) {
    const filled = fillFromInput(answer.name, input, { person })
    if (filled.ok && filled.value !== null) return String(filled.value)
  }
  const [last = ''] = new URL(url).pathname.split('/').filter((part) => part !== '').slice(-1)
  try {
    return decodeURIComponent(last) || null
  } catch {
    return last
  }
}

function withNumbers(schema: DataSchema | null, answer: Answer): Answer {
  if (answer.value === undefined) return answer
  const { value, notes } = numbersFor(schema, answer.value)
  return { ...answer, value, notes: [...answer.notes, ...notes] }
}

/** What a good status means when the answer itself does not say no. */
function done(way: 'read' | 'write', call: ToolCall, schema: DataSchema | null, { value, notes, more = false }: Answer, { status, headers }: Response, at: Date, system: string): ToolOutcome {
  const said = { kind: 'done', at: at.toISOString(), version: headers.get('etag'), more: more || /;\s*rel="?next"?/i.test(headers.get('link') ?? '') } as const
  if (way === 'write' && (value === undefined || status === 202)) {
    const fits = schema === null || value === undefined ? null : fitAnswer(schema, value)
    const later = status === 202 ? ['The system has taken the order and does the work later.'] : []
    return { ...said, output: fits?.ok ? fits.value : null, notes: [...later, ...notes] }
  }
  // nothing at all fits a schema that needs nothing
  const besides: string[] = []
  return { ...said, output: fitted(schema, value ?? (schema?.type === 'object' ? {} : null), system, besides), notes: [...notes, ...besides] }
}

type ErrorTest = (value: Json, system: string) => boolean

/** The expression of the package that finds an error behind a good status. */
function errorTest(text: string, schema: DataSchema | null): ErrorTest {
  const { expression, errors } = checkExpression(text, schema ? { output: typeOfData(schema) } : {}, { result: 'boolean' })
  if (!expression) throw new TypeError(`"is_error" cannot be used: ${errors[0]!.message}`)
  return (value, system) => {
    // an answer that says no often leaves out what a good one has
    const asNamed = schema?.type === 'object' ? fitAnswer({ ...schema, required: [] }, value) : null
    const result = evaluateCondition(expression, { output: asNamed?.ok ? asNamed.value : value })
    if (!result.ok) throw new CallFailure('unusable', 'bad_answer', `Whether the answer of ${system} is an error cannot be decided: ${result.problem.message}`)
    return result.value
  }
}
