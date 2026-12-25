import { bytesOf, sha256 } from '../release/bytes.ts'
import type { Json } from '../schema/values.ts'
import { schemaProblem, type HeaderParameter } from './schemas.ts'

export type { HeaderParameter } from './schemas.ts'

type JsonObject = { [key: string]: Json }

/** A tool as its server describes it. Only the first four fields are pinned: they say what the tool is and how it is called. */
export interface ToolDefinition {
  name: string
  /** Null when the server gives none. */
  description: string | null
  inputSchema: Json
  /** Null when the server gives none. */
  outputSchema: Json
  /** A name for people. */
  title: string | null
  /** What the server says about the tool, such as "read only". It is shown to a person and never believed. */
  hints: JsonObject
}
export type PinnedTool = Pick<ToolDefinition, 'name' | 'description' | 'inputSchema' | 'outputSchema'>

export interface ReadTool {
  definition: ToolDefinition
  /** `sha256:…`, as `call.digest` of a package holds it. Null for a definition that is too large or too deep to be looked at. */
  digest: string | null
  /** Why this tool cannot be used, for a person; null when it can be. */
  problem: string | null
  /** Fields of the input that the newer version of the protocol wants in headers too. */
  headers: HeaderParameter[]
}

/** More than any tool that a person can read before they approve it. */
export const MAX_TOOL_BYTES = 256 * 1024
/** No schema that a person can read is deeper. */
const MOST_LEVELS = 60

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** One text for one value: the fields of an object in the order of their names, compared as JavaScript compares texts, and no spaces. */
const canonical = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (!isObject(value)) return JSON.stringify(value)
  return `{${Object.keys(value)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${canonical(value[name]!)}`)
    .join(',')}}`
}

const isDeeper = (value: Json, levels: number): boolean => typeof value === 'object' && value !== null && (levels === 0 || Object.values(value).some((item) => isDeeper(item, levels - 1)))

/** The digest of a name, a description and both schemas. A description or an output schema that is not there counts as null, which is not the same as an empty one. */
export async function toolDigest({ name, description, inputSchema, outputSchema }: PinnedTool): Promise<string> {
  return `sha256:${await sha256(bytesOf(canonical({ name, description, inputSchema, outputSchema })))}`
}

/** One item of a server's `tools/list`, or null when it has no name to call it by. */
export async function readTool(item: unknown): Promise<ReadTool | null> {
  if (!isObject(item) || typeof item.name !== 'string' || item.name === '') return null
  const definition: ToolDefinition = {
    name: item.name,
    description: typeof item.description === 'string' ? item.description : null,
    inputSchema: item.inputSchema ?? null,
    outputSchema: item.outputSchema ?? null,
    title: typeof item.title === 'string' ? item.title : null,
    hints: isObject(item.annotations) ? item.annotations : {},
  }
  const unusable = (problem: string, digest: string | null = null): ReadTool => ({ definition, digest, problem, headers: [] })
  if (isDeeper(definition.inputSchema, MOST_LEVELS) || isDeeper(definition.outputSchema, MOST_LEVELS)) return unusable(`Its schema has more than ${MOST_LEVELS} levels.`)
  if (bytesOf(canonical({ ...definition })).length > MAX_TOOL_BYTES) return unusable(`Its definition has more than ${MAX_TOOL_BYTES / 1024} KB.`)
  const digest = await toolDigest(definition)
  const { problem, headers } = schemaProblem(definition)
  return problem === null ? { definition, digest, problem, headers } : unusable(problem, digest)
}
