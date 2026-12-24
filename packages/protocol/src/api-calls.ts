/**
 * Who calls an API in the code of one repository (IMP-4): platform-api's `code-index` service asks the runner of the
 * project's agent workspace, and the runner reads the files of the repository's index.
 *
 * - `codebaseIndex:apiCalls` (workspaceId, `ApiCallsRequest`) → `ApiCallsAnswer`.
 *
 * Asked is with what the API's description says: its routes, its addresses and the names of its fields. Answered is with
 * places and names: files, lines, routines, the keys of settings, never source, an address or a value of a setting. The
 * runner checks the request first (`checkApiCallsRequest`). Browser-safe: types and checks only.
 */
import { CodeIndexRequestError, line, record, repositoryOf } from './code-request'

export const API_CALLS_LIMITS = {
  /** Routes of the two descriptions that are compared, together. */
  routes: 4_000,
  routeChars: 1_000,
  servers: 40,
  names: 10,
  nameChars: 300,
  /** Parameters of one path that take only numbers. */
  numbers: 20,
  fields: 5_000,
  fieldChars: 200,
  /** Calls of one answer; `more` counts the others. */
  calls: 500,
  /** Files whose names of fields are given, and those names in all. */
  readers: 400,
  readNames: 10_000,
  /** The runner stops reading after this long, and says that it did. */
  readMs: 45_000,
} as const

export const API_CALL_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'query'] as const

export interface ApiCallsRequest {
  repository: string
  /** What the API is called: the title and the file of its description. */
  names: string[]
  servers: string[]
  routes: Array<{ method: (typeof API_CALL_METHODS)[number]; path: string; operationId: string | null; /** The parameters of its path that take only numbers. */ numbers?: string[] }>
  /** Names of fields and parameters to look for near a call. */
  fields: string[]
}

/** The code names the whole address, a setting completes it, or it calls a method of a generated client. */
export const API_CALL_KINDS = ['address', 'configured', 'generated'] as const
export type ApiCallKind = (typeof API_CALL_KINDS)[number]

export interface ApiCall {
  /** The place of its route in the request. */
  route: number
  file: string
  line: number
  routine: string | null
  how: ApiCallKind
  isSure: boolean
  /** The key of the setting that completes the address, and where the repository sets it. */
  through: { key: string; file: string | null; line: number | null } | null
  isTest: boolean
  /** Places in `readers`. */
  readers: number[]
}

export type ApiCallsAnswer =
  | {
    state: 'answered'
    commit: string
    files: number
    /** The time or the room was not enough for every file. */
    isCut: boolean
    /** A newer commit is on its way. */
    newer: boolean
    calls: ApiCall[]
    more: number
    /** The names of `fields` in the calling file and in the files near it, each where it is first. */
    readers: Array<{ file: string; names: Array<{ name: string; line: number }> }>
  }
  /** The repository's files are not there yet. */
  | { state: 'building' }
  /** The repository's clone failed, so there are no files. The next sync tries again. */
  | { state: 'failed'; code: 'fetch_failed' }

function list(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new CodeIndexRequestError('invalid_argument', `${name} must be a list of at most ${max}.`)
  return value
}

const lines = (value: unknown, name: string, max: number, chars: number): string[] => list(value, name, max).map(v => line(v ?? null, name, chars)!)

/** Checks a `codebaseIndex:apiCalls` request. */
export function checkApiCallsRequest(raw: unknown, repositories: readonly string[]): ApiCallsRequest {
  const input = record(raw)
  return {
    repository: repositoryOf(input.repository, repositories),
    names: lines(input.names, 'names', API_CALLS_LIMITS.names, API_CALLS_LIMITS.nameChars),
    servers: lines(input.servers, 'servers', API_CALLS_LIMITS.servers, API_CALLS_LIMITS.nameChars),
    routes: list(input.routes, 'routes', API_CALLS_LIMITS.routes).map(one => {
      const route = record(one)
      const method = API_CALL_METHODS.find(m => m === route.method)
      const path = line(route.path ?? null, 'path', API_CALLS_LIMITS.routeChars)!
      if (!method || !path.startsWith('/')) throw new CodeIndexRequestError('invalid_argument', 'Each route needs a method and a path that starts with a slash.')
      const operationId = route.operationId === null || route.operationId === undefined ? null : line(route.operationId, 'operationId', API_CALLS_LIMITS.nameChars)!
      return { method, path, operationId, ...(route.numbers === undefined ? {} : { numbers: lines(route.numbers, 'numbers', API_CALLS_LIMITS.numbers, API_CALLS_LIMITS.nameChars) }) }
    }),
    fields: lines(input.fields, 'fields', API_CALLS_LIMITS.fields, API_CALLS_LIMITS.fieldChars),
  }
}
