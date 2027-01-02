/**
 * Holds what our tests ask the made-up Git hosts, and what these answer, against the descriptions that the real hosts publish (#2305).
 *
 *   NEXGILE_WRITE_EXCHANGES=/tmp/exchanges bun test ./apps/platform-api/...      write the exchanges of some tests down (infra/dev/exchanges.ts)
 *   bun scripts/real-apis.ts /tmp/exchanges [--host github] [--only asks|reads] [--known] [--descriptions <folder>]
 *
 * The descriptions are fetched once into the folder (`infra/.data/real-apis` without the option): GitHub's from npm (`@octokit/openapi`), GitLab's, Bitbucket's
 * and Jira's from their documentation, Azure DevOps' from the types of its own package (scripts/real-azure.ts). Nothing is asked of a real account.
 *
 * `asks`: an address, a field or a value that the real host does not know. `reads`: a field that only the made-up host has, or one of another kind.
 * It ends with 1 when a difference is left that is not among the known ones below; `--known` prints those too, with the reason.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Exchange } from '../infra/dev/exchanges.ts'
import { describeAzure } from './real-azure.ts'

export interface Schema {
  $ref?: string
  type?: string | string[]
  format?: string
  nullable?: boolean
  enum?: unknown[]
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
  items?: Schema
  allOf?: Schema[]
  oneOf?: Schema[]
  anyOf?: Schema[]
}
interface Parameter {
  $ref?: string
  name: string
  in: string
  required?: boolean
  schema?: Schema
}
type Media = Record<string, { schema?: Schema }>
interface Operation {
  parameters?: Parameter[]
  requestBody?: { $ref?: string; required?: boolean; content?: Media }
  responses?: Record<string, { $ref?: string; content?: Media }>
}
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'] as const
type Method = (typeof METHODS)[number]
export interface Description {
  paths: Record<string, Partial<Record<Method, Operation>> & { parameters?: Parameter[] }>
  components?: unknown
  /** What the host sends by itself. */
  'x-webhooks'?: Record<string, { post?: Operation }>
}

export interface Host {
  name: string
  source: string
  /** The path of an exchange as the description writes it; null for what is no part of its interface (pages, Git, sign-in). */
  pathOf(path: string): string | null
  /** It says nowhere which values may be empty, or says it of a few only. */
  leavesOutEmpty?: true
  /** Differences that are right as they are, and why: held against a whole line as it is printed. */
  known: readonly (readonly [RegExp, string])[]
}

const json = async (url: string): Promise<string> => {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`)
  return answer.text()
}
const below = (prefix: RegExp) => (path: string): string | null => (prefix.test(path) ? path.replace(prefix, '') || '/' : null)

/**
 * Differences that were looked at and are right as they are, with the reason. A new one belongs here only when somebody held it against the host's guide:
 * otherwise the made-up host, or what we ask, is wrong.
 */
const KNOWN = {
  github: [
    [/^asks {2}POST \/graphql /, 'GraphQL has a description of its own (scripts/real-graphql.ts)'],
    [/branches\/\{branch\} {2}\?per_page: /, 'asked with each list and each single thing; the host does not read it here'],
    [/^asks .*\/issues.* body\.status: |^reads .*\/issues.* answer\.status: |^sends .*issue.*\.status: /, 'statuses of issues are a preview: in the guide (docs.github.com/en/rest/issues/issues), not in the description'],
    [/contents\/\{path\} {2}answer: object instead of array/, 'a file is an object and a folder a list; the description names the folder first'],
    [/comments.* answer(?:\[\])?\.(?:original_)?line: is empty/, 'a comment whose line is gone, or on a whole file, has none'],
    [/access_tokens {2}answer\.permissions\.repository_creation: /, 'a permission of October 2026, newer than the description'],
    [/issue-field-values {2}answer\.errors\[\]: string instead of object/, 'the host gives both kinds with a 422 (validation_failed and validation_failed_simple)'],
  ],
  gitlab: [
    [/repository\/branches {2}\?(?:branch|ref): /, 'the guide writes them into the address (docs.gitlab.com/api/branches)'],
    [/answer\[\]\.deployable\.pipeline\.name: /, 'since pipelines have names; the product does not read it'],
    [/members\/all\/\{user_id\} {2}answer\.access_level: integer/, 'the guide\'s examples give a number'],
    [/execution_time: number instead of integer/, 'the guide\'s example gives parts of seconds'],
    [/^reads {2}POST .*\/(?:commits|statuses\/\{sha\}) {2}answers 201, /, 'a POST that makes something answers 201 (docs.gitlab.com/api/rest)'],
  ],
  bitbucketCloud: [
    [/ {2}\?(?:fields|pagelen|page|q|sort): /, 'the guide explains it once for all addresses'],
    [/\.type: is (?:not in|asked for)/, 'every object has its type, which the description names in one place only'],
    [/\/commits {2}\?(?:include|path): /, 'in the words of the same description, not among its parameters'],
    [/\/(?:diff|diffstat|patch)\/.*%0D/, 'the host\'s own redirect from the diff of a pull request leads there'],
    [/answer\.error\.detail: object/, 'what a token lacks comes as an object (required and granted scopes)'],
  ],
  bitbucketServer: [
    [/ {2}\?(?:start|limit): |answer\.(?:size|limit|start|isLastPage|values|nextPageStart): is not in/, 'the guide explains pages once for all addresses'],
    [/\/latest\/users {2}\?permission\.1/, 'numbered filters: in the words of the description ("permission.N")'],
    [/\/branchmodel {2}the address is not/, 'of the add-on for branch models, which the description leaves out'],
    [/body\.(?:fromRef|toRef)\.(?:displayId|latestCommit): is asked for|reviewers\[\]\.user\.(?:displayName|slug|type): is asked for/, 'the description uses the shape of the answer for the question; its examples send only the id, or the name'],
    [/anchor\.(?:path|srcPath): string instead of object/, 'the guide\'s examples give the path as words'],
    [/\.(?:isDefault|properties|canMerge|dateAdded|conflicted|vetoes): is not in/, 'in the examples of the guide, not in the shape'],
    [/\/activities {2}answer\.values\[\]\.(?:comment|commentAction|commentAnchor|fromHash|previousFromHash|previousToHash|toHash): /, 'each kind of activity has fields of its own; the description gives only what all have'],
    [/description: object instead of string/, 'a text that a test made up to be no text'],
  ],
  jira: [
    [/changelog\.histories\[\]\.items\[\]\.(?:from|fromString|to|toString): is empty/, 'a field that was or becomes empty'],
    [/answer\.(?:code|message): /, 'the words of the gateway in front of Jira'],
  ],
  azureDevops: [
    [/ {2}\?/, 'what stands behind the question mark is not in the types that we read'],
    [/^asks .* the body: the description names none/, 'the types of the package give these bodies no address'],
    [/changeType: "[a-z]+(?:, [A-Za-z]+)+" is none of/, 'flags: several at once, with a comma'],
    [/connectiondata {2}answer\.authenticatedUser\.descriptor: string/, 'an object in the program, words on the wire'],
    [/\.treeId: |multilineFieldsFormat: /, 'in the examples of the guide, newer than the types'],
  ],
} satisfies Record<string, readonly (readonly [RegExp, string])[]>

export const HOSTS: readonly Host[] = [
  // github.com has its interface at its own host, and an own server below /api/v3
  {
    name: 'github', source: 'npm:@octokit/openapi', known: KNOWN.github,
    pathOf: (path) => (/^\/(?:login|apps\/[^/]+\/installations\/|_|.*\.git(?:\/|$))/.test(path) ? null : path.replace(/^[\w.:-]+(?=\/)/, '').replace(/^\/api(?:\/v3)?(?=\/)/, '')),
  },
  { name: 'gitlab', source: 'https://docs.gitlab.com/api/openapi/openapi_v3.yaml', leavesOutEmpty: true, known: KNOWN.gitlab, pathOf: (path) => /\/api\/v4\/.*$/.exec(path)?.[0] ?? null },
  { name: 'bitbucket-cloud', source: 'https://dac-static.atlassian.com/cloud/bitbucket/swagger.v3.json', leavesOutEmpty: true, known: KNOWN.bitbucketCloud, pathOf: below(/^api\.bitbucket\.org\/2\.0/) },
  {
    name: 'bitbucket-server', source: 'https://dac-static.atlassian.com/server/bitbucket/10.0.swagger.v3.json', leavesOutEmpty: true, known: KNOWN.bitbucketServer,
    pathOf: (path) => /\/rest(\/.*)$/.exec(path)?.[1]?.replace(/^\/([\w-]+)\/1\.0\//, '/$1/latest/') ?? null,
  },
  { name: 'jira', source: 'https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json', known: KNOWN.jira, pathOf: (path) => /\/rest\/api\/3\/.*$/.exec(path)?.[0] ?? null },
  { name: 'azure-devops', source: 'npm:azure-devops-node-api', leavesOutEmpty: true, known: KNOWN.azureDevops, pathOf: (path) => /\/_apis\/.*$/.exec(path)?.[0].toLowerCase() ?? null },
]

export async function descriptionOf({ name, source }: Host, folder: string): Promise<Description> {
  const file = join(folder, `${name}.json`)
  if (!existsSync(file)) {
    mkdirSync(folder, { recursive: true })
    if (source.startsWith('npm:')) {
      // each in a folder of its own, and nothing of it is run
      const place = join(folder, name)
      mkdirSync(place, { recursive: true })
      const done = Bun.spawnSync(['sh', '-c', `tar -xzf "$(npm pack --silent --ignore-scripts ${source.slice(4)})"`], { cwd: place })
      if (!done.success) throw new Error(`npm could not fetch ${source}: ${done.stderr.toString().slice(0, 300)}`)
      writeFileSync(file, name === 'azure-devops' ? JSON.stringify(describeAzure(join(place, 'package'))) : readFileSync(join(place, 'package/generated/api.github.com.json')))
    } else {
      const text = await json(source)
      writeFileSync(file, source.endsWith('.yaml') ? JSON.stringify(Bun.YAML.parse(text)) : text)
    }
  }
  return JSON.parse(readFileSync(file, 'utf8')) as Description
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** One host's description, asked about exchanges. */
export class Real {
  private readonly routes: { path: string; parts: RegExp; literal: number; isLong: boolean }[]

  constructor(private readonly description: Description) {
    this.routes = Object.keys(description.paths).map((path) => {
      // A path or a name of a branch at the end goes on over its slashes
      const isLong = /\{(?:path|ref|basehead|branch|filename|file_path|filepath|path\+?|commit)\}$/.test(path)
      const text = path.split(/(\{[^}]+\})/).map((part, i, all) => (part.startsWith('{') ? (isLong && i >= all.length - 2 ? '(.+)' : '([^/]+)') : part.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))).join('')
      return { path, parts: new RegExp(`^${text}/?$`), literal: path.replace(/\{[^}]+\}/g, '').length, isLong }
    }).sort((a, b) => Number(a.isLong) - Number(b.isLong) || b.literal - a.literal)
  }

  private at<T extends { $ref?: string }>(value: T): T {
    let found: T = value
    for (let depth = 0; found.$ref && depth < 20; depth++) {
      found = found.$ref.slice(2).split('/').reduce<unknown>((here, key) => (here as Record<string, unknown>)?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], this.description) as T
      if (!found) return {} as T
    }
    return found
  }

  /** The operation that an address is, or why it is none. */
  find(method: string, path: string): { path: string; operation: Operation; parameters: Parameter[] } | string {
    const fits = this.routes.filter(({ parts }) => parts.test(path))
    if (fits.length === 0) return 'the address is not in the description'
    const verb = (method.toLowerCase() === 'head' ? 'get' : method.toLowerCase()) as Method
    for (const { path: known } of fits) {
      const item = this.description.paths[known]!
      const operation = item[verb]
      if (operation) return { path: known, operation, parameters: [...(item.parameters ?? []), ...(operation.parameters ?? [])].map((one) => this.at(one)) }
    }
    return `${fits[0]!.path} takes no ${method}, only ${METHODS.filter((one) => this.description.paths[fits[0]!.path]![one]).join(', ')}`
  }

  /** What does not fit, as `where: what`. `isOurs`: what we send, where a field that is asked for may be missing. */
  compare(schema: Schema, value: unknown, where: string, isOurs: boolean, depth = 0): string[] {
    const one = this.at(schema)
    if (depth > 12 || value === undefined) return []
    const ways = one.oneOf ?? one.anyOf
    if (ways?.length) {
      const own = one.properties ? { ...one, oneOf: undefined, anyOf: undefined } : null
      const found = ways.map((way) => this.compare(own ? { allOf: [own, way] } : way, value, where, isOurs, depth + 1))
      if (value === null && one.nullable) return []
      return found.sort((a, b) => a.length - b.length)[0]!
    }
    if (one.allOf?.length) return this.compare(this.together([...one.allOf, { ...one, allOf: undefined }]), value, where, isOurs, depth + 1)
    const types = [one.type ?? []].flat()
    if (value === null) return one.nullable || types.includes('null') || types.length === 0 || one.enum?.includes(null) ? [] : [`${where}: is empty, and the description gives ${types.join(' or ')}`]
    const is = Array.isArray(value) ? 'array' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value
    if (types.length > 0 && !types.includes(is) && !(is === 'integer' && types.includes('number'))) return [`${where}: ${is} instead of ${types.join(' or ')}`]
    if (one.enum && is !== 'array' && !one.enum.some((allowed) => String(allowed).toLowerCase() === String(value).toLowerCase())) return [`${where}: "${String(value).slice(0, 40)}" is none of ${one.enum.slice(0, 12).join(', ')}`]
    if (Array.isArray(value)) return one.items ? value.slice(0, 20).flatMap((entry) => this.compare(one.items!, entry, `${where}[]`, isOurs, depth + 1)) : []
    if (!isObject(value)) return []
    const known = one.properties ?? {}
    const found = isOurs ? (one.required ?? []).filter((key) => value[key] === undefined).map((key) => `${where}.${key}: is asked for and not sent`) : []
    for (const [key, entry] of Object.entries(value)) {
      const field = known[key]
      if (field) found.push(...this.compare(field, entry, `${where}.${key}`, isOurs, depth + 1))
      else if (isObject(one.additionalProperties)) found.push(...this.compare(one.additionalProperties, entry, `${where}.*`, isOurs, depth + 1))
      else if (one.additionalProperties !== true && Object.keys(known).length > 0 && entry !== undefined) found.push(`${where}.${key}: is not in the description`)
    }
    return found
  }

  private together(parts: Schema[]): Schema {
    const all = parts.map((part) => {
      const one = this.at(part)
      return one.allOf?.length ? this.together([...one.allOf, { ...one, allOf: undefined }]) : one
    })
    const ways = all.find((one) => one.oneOf ?? one.anyOf)
    return {
      ...(all.find((one) => one.type) ? { type: all.find((one) => one.type)!.type! } : {}),
      ...(all.some((one) => one.nullable) ? { nullable: true } : {}),
      ...(all.some((one) => one.additionalProperties !== undefined) ? { additionalProperties: all.find((one) => one.additionalProperties !== undefined)!.additionalProperties! } : {}),
      ...(ways ? { oneOf: ways.oneOf ?? ways.anyOf! } : {}),
      properties: Object.assign({}, ...all.map((one) => one.properties ?? {})) as Record<string, Schema>,
      required: all.flatMap((one) => one.required ?? []),
    }
  }

  /** What a host sends by itself (a webhook of GitHub), held against its description. */
  hears(event: string, said: unknown): { at: string; reads: string[] } {
    const action = isObject(said) && typeof said.action === 'string' ? said.action : null
    const hooks = this.description['x-webhooks'] ?? {}
    const names = [...(action ? [`${event}-${action}`] : []), event].map((name) => name.replaceAll('_', '-'))
    const name = names.find((one) => hooks[one])
    if (!name) return { at: `sends ${names[0]}`, reads: ['the description knows no such webhook'] }
    const body = this.at(hooks[name]!.post?.requestBody ?? {})
    const schema = Object.values(body.content ?? {})[0]?.schema
    return { at: `sends ${name}`, reads: schema ? [...new Set(this.compare(schema, said, 'body', false))] : [] }
  }

  look(path: string, { method, url, asked, status, answered }: Pick<Exchange, 'method' | 'url' | 'asked' | 'status' | 'answered'>): { at: string; asks: string[]; reads: string[] } {
    const found = this.find(method, path)
    if (typeof found === 'string') return { at: `${method} ${path}`, asks: [found], reads: [] }
    const { operation, parameters } = found
    const at = `${method} ${found.path}`
    const asks: string[] = []
    const named = new Map(parameters.filter((one) => one.in === 'query').map((one) => [one.name.replace(/\[\]$/, ''), one]))
    for (const [name, value] of new URLSearchParams(url.split('?')[1] ?? '')) {
      const parameter = named.get(name.replace(/\[[^\]]*\]$/, ''))
      if (!parameter) { asks.push(`?${name}: is not in the description`); continue }
      const schema = parameter.schema ? this.at(parameter.schema) : undefined
      const each = schema?.items ? this.at(schema.items) : schema
      if (each?.enum && !value.split(',').every((part) => each.enum!.map(String).includes(part))) asks.push(`?${name}: "${value.slice(0, 40)}" is none of ${each.enum.slice(0, 12).join(', ')}`)
      if (each?.type === 'integer' && !/^-?\d+$/.test(value)) asks.push(`?${name}: "${value.slice(0, 40)}" is no whole number`)
    }
    const body = operation.requestBody ? this.at(operation.requestBody) : undefined
    const wanted = Object.entries(body?.content ?? {}).find(([type]) => /json/.test(type))?.[1].schema ?? Object.values(body?.content ?? {})[0]?.schema
    if (asked !== undefined && !wanted && isObject(asked) && Object.keys(asked).length > 0) {
      // GitLab describes the fields of a body as parameters in some places
      const unknown = Object.keys(asked).filter((key) => !parameters.some((one) => one.name === key))
      if (unknown.length > 0) asks.push(`the body: the description names none (${unknown.slice(0, 6).join(', ')})`)
    } else if (wanted && asked !== undefined) asks.push(...this.compare(wanted, asked, 'body', true))
    const answer = operation.responses?.[String(status)] ?? operation.responses?.[`${String(status)[0]}XX`] ?? (status < 300 ? undefined : operation.responses?.default)
    const given = answer && Object.entries(this.at(answer).content ?? {}).find(([type]) => /json/.test(type))?.[1].schema
    const reads = given && answered !== undefined ? this.compare(given, answered, 'answer', false) : !answer && status < 300 ? [`answers ${status}, the description knows ${Object.keys(operation.responses ?? {}).filter((one) => one < '300').join(', ')}`] : []
    return { at, asks: [...new Set(asks)], reads: [...new Set(reads)] }
  }
}

export interface Difference {
  /** `asks` or `reads`, the address and what does not fit. */
  line: string
  times: number
  /** Why it is right as it is, where it is a known one. */
  why?: string
}

/** What does not fit in the exchanges of one host, and how many of its operations they use. */
export function differencesOf(host: Host, real: Real, exchanges: readonly Exchange[]): { operations: number; found: Difference[] } {
  const times = new Map<string, number>()
  const operations = new Set<string>()
  for (const exchange of exchanges) {
    const isSent = exchange.method === 'SENDS'
    const path = isSent ? exchange.url : host.pathOf(exchange.url.split('?')[0]!)
    if (path === null) continue
    const { at, asks, reads } = isSent ? { asks: [], ...real.hears(path, exchange.answered) } : real.look(path, exchange)
    operations.add(at)
    // What is refused may be asked wrongly on purpose
    const lines = [...(exchange.status >= 400 ? [] : asks.map((problem) => `asks  ${at}  ${problem}`)), ...reads.filter((problem) => !host.leavesOutEmpty || !problem.includes(': is empty, ')).map((problem) => `reads  ${at}  ${problem}`)]
    for (const line of lines) times.set(line, (times.get(line) ?? 0) + 1)
  }
  const found = [...times].map(([line, count]) => {
    const why = host.known.find(([is]) => is.test(line))?.[1]
    return { line, times: count, ...(why === undefined ? {} : { why }) }
  })
  return { operations: operations.size, found: found.sort((a, b) => a.line.localeCompare(b.line)) }
}

if (import.meta.main) {
  const options = process.argv.slice(2)
  const option = (name: string) => (options.includes(name) ? options.splice(options.indexOf(name), 2)[1] : undefined)
  const descriptions = resolve(option('--descriptions') ?? join(import.meta.dir, '..', 'infra/.data/real-apis'))
  const [onlyHost, only, showsKnown] = [option('--host'), option('--only'), options.includes('--known')]
  const folder = options.find((one) => !one.startsWith('--'))
  if (!folder) throw new Error('Name the folder with the exchanges')
  for (const host of HOSTS.filter(({ name }) => !onlyHost || name === onlyHost)) {
    const files = readdirSync(folder).filter((name) => new RegExp(`^${host.name}-\\d+\\.jsonl$`).test(name))
    const own = files.flatMap((name) => readFileSync(join(folder, name), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Exchange))
    if (own.length === 0) continue
    const { operations, found } = differencesOf(host, new Real(await descriptionOf(host, descriptions)), own)
    const wanted = found.filter(({ line }) => !only || line.startsWith(`${only} `))
    const unknown = wanted.filter(({ why }) => why === undefined)
    if (unknown.length > 0) process.exitCode = 1
    console.log(`\n# ${host.name}: ${own.length} exchanges, ${operations} operations, ${unknown.length} differences and ${wanted.length - unknown.length} known ones`)
    for (const { line, times, why } of showsKnown ? wanted : unknown) console.log(`${line}  (${times})${why ? `: ${why}` : ''}`)
  }
}
