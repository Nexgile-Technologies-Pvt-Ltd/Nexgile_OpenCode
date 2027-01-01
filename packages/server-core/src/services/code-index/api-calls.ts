/**
 * Who calls an API in the files of one repository's index (IMP-4, `@nexgile/protocol`'s api-calls.ts): the same files,
 * character sets and folder choices as the index has, read by rules (`@nexgile/shared/codebase-index/api-calls`). Files
 * that a tool wrote are read for the names of a generated client's methods only.
 */
import { join } from 'node:path'
import { walkIndexableFiles } from '@nexgile/shared/codebase-index'
import { findApiCalls, type ApiCalls } from '@nexgile/shared/codebase-index/api-calls'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import { NO_CODE_RULES, type CodeRules } from '@nexgile/shared/codebase-index/repository-rules'
import { API_CALLS_LIMITS, type ApiCallsRequest } from '@nexgile/shared/protocol'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

/** More files than this are no client of an API. */
const MAX_GENERATED = 2_000

export interface ApiCallsOptions {
  /** Only the tests that call one of the first so many routes. */
  testsOf?: number
  /** Reading stops after this long, and the answer says that it did. */
  readMs?: number
}

export async function apiCallsIn(
  { path, codeRules = NO_CODE_RULES, areas = [] }: { path: string; codeRules?: CodeRules; areas?: readonly string[] },
  request: Omit<ApiCallsRequest, 'repository'>,
  now: () => number,
  { testsOf, readMs = API_CALLS_LIMITS.readMs }: ApiCallsOptions = {},
): Promise<ApiCalls> {
  const until = now() + readMs
  const { paths, generated, truncated, rules } = await walkIndexableFiles(path, null, {}, codeRules, areas)
  const read = async (rel: string): Promise<string | null> => {
    try {
      const bytes = await readProjectFile(join(path, rel))
      if (bytes.length > rules.maxBytesOf(rel)) return null
      return codeRules.plainFiles ? bytes.toString('utf8') : (decodeSource(bytes, codeRules.codePage)?.text ?? null)
    } catch {
      // gone meanwhile
      return null
    }
  }
  const got = await findApiCalls({ files: paths, generated: generated.slice(0, MAX_GENERATED), read, isLate: () => now() >= until, testsOf }, { names: request.names, servers: request.servers, routes: request.routes }, request.fields)
  return { ...got, isCut: got.isCut || truncated }
}
