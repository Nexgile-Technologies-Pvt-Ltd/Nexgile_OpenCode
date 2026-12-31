/**
 * Writes what the gRPC interface is made of (BLD-11), out of the table of calls (`src/grpc/calls.ts`) and the schemas of the routes:
 *
 *   sdks/proto/nexgile/runtime/v1/runtime.proto   the file for programs
 *   sdks/proto/numbers.json                       the number and the type of each field, which stay for good
 *   apps/agent-runtime/src/grpc/runtime.proto     the same file, for the Runtime to hand on
 *   apps/agent-runtime/src/grpc/table.json        with what the Runtime reads and writes the messages
 *
 *   cd apps/agent-runtime && bun run openapi              after a change of a route: this is a part of it
 *   cd apps/agent-runtime && bun scripts/proto.ts --since                says what would break programs that were made with an older state (in CI)
 *   cd apps/agent-runtime && bun scripts/proto.ts --since origin/main    the same for one state
 *
 * Commit them with the change; a test fails when they are old.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { CALLS, type Call, PACKAGE, PROTO_FILE, SERVICES } from '../src/grpc/calls.ts'
import type { Table } from '../src/grpc/codec.ts'
import { type ApiDocument, breaksOf, type Field, type Kept, type Messages, numbered, shapesOf } from '../src/grpc/shapes.ts'
import { camel } from '../src/grpc/names.ts'
import { isStream } from '../src/grpc/reflection.ts'

const ROOT = resolve(import.meta.dir, '../../..')
const NUMBERS = 'sdks/proto/numbers.json'
export const PROTO = `sdks/proto/${PROTO_FILE}`
const HANDED_ON = 'apps/agent-runtime/src/grpc/runtime.proto'
const TABLE = 'apps/agent-runtime/src/grpc/table.json'

const WELL_KNOWN = { Struct: 'google.protobuf.Struct', Value: 'google.protobuf.Value' } as const

function wrapped(text: string, indent: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    if (line !== '' && indent.length + 3 + line.length + 1 + word.length > 120) {
      lines.push(line)
      line = ''
    }
    line += line === '' ? word : ` ${word}`
  }
  return [...lines, line].map((one) => `${indent}// ${one}`)
}

/** How a message is called from inside of another one. */
function nameFrom(message: string, target: string, messages: Messages): string {
  const inside = message.split('.')
  const parts = target.split('.')
  for (let depth = parts.length - 1; depth >= 0; depth--) {
    const text = parts.slice(depth).join('.')
    // the innermost message with this first name counts, as in the language of these files
    for (let up = inside.length; up >= 0; up--) {
      const found = [...inside.slice(0, up), parts[depth]!].join('.')
      if (!messages.has(found)) continue
      if ([found, ...parts.slice(depth + 1)].join('.') === target) return text
      break
    }
  }
  return `.${PACKAGE}.${target}`
}

function messageText(name: string, messages: Messages, kept: Kept, indent: string): string[] {
  const fields = [...messages.get(name)!].map(([field, of]) => ({ field, of, number: kept.messages[name]![field]![0] })).sort((a, b) => a.number - b.number)
  const gone = Object.entries(kept.messages[name]!).filter(([, [, , because]]) => because !== undefined)
  const lines = [`${indent}message ${name.split('.').at(-1)} {`]
  const inner = `${indent}  `
  if (gone.length > 0) lines.push(`${inner}reserved ${gone.map(([, [number]]) => number).join(', ')};`, `${inner}reserved ${gone.map(([field]) => `"${field}"`).join(', ')};`)
  for (const { field, of, number } of fields) {
    if (of.says) lines.push(...wrapped(of.says, inner))
    const type = of.type.startsWith('.') ? nameFrom(name, of.type.slice(1), messages) : of.type === 'Struct' || of.type === 'Value' ? WELL_KNOWN[of.type] : of.type
    const way = of.many === 'list' ? `repeated ${type}` : of.many === 'map' ? `map<string, ${type}>` : `${of.isOptional && !of.type.startsWith('.') && of.type !== 'Struct' && of.type !== 'Value' ? 'optional ' : ''}${type}`
    lines.push(`${inner}${way} ${field} = ${number}${camel(field) === of.name ? '' : ` [json_name = "${of.name}"]`};`)
  }
  const inside = [...messages.keys()].filter((one) => one.startsWith(`${name}.`) && !one.slice(name.length + 1).includes('.'))
  for (const one of inside) lines.push('', ...messageText(one, messages, kept, inner))
  return [...lines, `${indent}}`]
}

export function protoText(messages: Messages, requests: ReadonlyMap<Call, string>, kept: Kept, ways: ReadonlyMap<string, string>): string {
  const services = Object.entries(SERVICES).flatMap(([service, says]) => [
    ...wrapped(says, ''),
    `service ${service} {`,
    ...CALLS.filter((call) => call.service === service).flatMap((call, index) => {
      const { asks, answers } = isStream(call)
      return [...(index === 0 ? [] : ['']), ...wrapped(`${call.says} In REST: ${ways.get(call.route)}`, '  '), `  rpc ${call.name}(${asks ? 'stream ' : ''}${requests.get(call)}) returns (${answers ? 'stream ' : ''}${call.answer});`]
    }),
    '}',
    '',
  ])
  return `${[
    '// The gRPC interface of the Nexgile Runtime: what programs do with runs, decisions, conversations and knowledge.',
    '// docs/agents/grpc.md says how to use it. apps/agent-runtime/scripts/proto.ts writes this file: change nothing here by hand.',
    '//',
    '// The fields are those of the REST interface (docs/agents/runtime-openapi.json): `caseKey` there is `case_key` here. What is null',
    '// there is not set here, and a list that is left out there is empty here. A time is text such as "2027-01-02T09:00:00.000Z".',
    '// "One of" can get new words: treat one that you do not know as you would treat "something else". A few names are other ones here,',
    '// because a language keeps the word for itself: `for` is `for_what`, `from` is `from_where`, `is` is `is_what`.',
    '',
    'syntax = "proto3";',
    '',
    `package ${PACKAGE};`,
    '',
    'import "google/protobuf/struct.proto";',
    '',
    'option csharp_namespace = "Nexgile.Runtime.V1";',
    'option go_package = "nexgile.com/runtime/v1;runtimev1";',
    'option java_multiple_files = true;',
    'option java_outer_classname = "RuntimeProto";',
    'option java_package = "com.nexgile.runtime.v1";',
    '',
    ...services,
    ...[...messages.keys()].filter((name) => !name.includes('.')).flatMap((name) => [...messageText(name, messages, kept, ''), '']),
  ].join('\n').trimEnd()}\n`
}

/** Each field as the program reads it: `[number, name in JSON, type, flags]`. */
export function tableOf(messages: Messages, requests: ReadonlyMap<Call, string>, kept: Kept): Table {
  const flags = ({ many, isOptional, isNullable, isNeeded, isWrapped }: Field): string => `${many === 'list' ? 'l' : many === 'map' ? 'm' : ''}${isOptional ? 'o' : ''}${isNullable ? 'n' : ''}${isNeeded ? 'r' : ''}${isWrapped ? 'w' : ''}`
  return {
    messages: Object.fromEntries([...messages].map(([name, fields]) => [name, [...fields].map(([field, of]) => [kept.messages[name]![field]![0], of.name, of.type, flags(of)] as [number, string, string, string]).sort(([a], [b]) => a - b)])),
    calls: Object.fromEntries(CALLS.map((call) => [`${call.service}.${call.name}`, [requests.get(call)!, call.answer]])),
  }
}

const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8')
export const keptNow = (): Kept => (existsSync(resolve(ROOT, NUMBERS)) ? (JSON.parse(read(NUMBERS)) as Kept) : { messages: {}, calls: {} })

/** The three files as they should be. */
export function grpcFiles(api: ApiDocument, kept: Kept): Record<string, string> {
  const { messages, requests } = shapesOf(api, kept)
  const next = numbered(kept, messages, requests)
  const ways = new Map(Object.entries(api.paths).flatMap(([path, of]) => Object.entries(of).map(([method, { operationId }]) => [operationId ?? '', `${method.toUpperCase()} ${path.replace(/^\/api\/v1/, '')}`] as const)))
  const row = (value: unknown): string => JSON.stringify(value)
  const numbers = `{\n  "messages": {\n${Object.entries(next.messages).map(([name, fields]) => `    ${row(name)}: {${Object.entries(fields).map(([field, of]) => `\n      ${row(field)}: ${row(of)}`).join(',')}${Object.keys(fields).length > 0 ? '\n    ' : ''}}`).join(',\n')}\n  },\n  "calls": {\n${Object.entries(next.calls).map(([name, of]) => `    ${row(name)}: ${row(of)}`).join(',\n')}\n  }\n}\n`
  const table = tableOf(messages, requests, next)
  const proto = protoText(messages, requests, next, ways)
  return {
    [PROTO]: proto,
    [HANDED_ON]: proto,
    [NUMBERS]: numbers,
    [TABLE]: `{\n  "messages": {\n${Object.entries(table.messages).map(([name, fields]) => `    ${row(name)}: ${row(fields)}`).join(',\n')}\n  },\n  "calls": ${row(table.calls)}\n}\n`,
  }
}

const git = (...args: string[]) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 100_000_000 })

/** What would break programs that were made with the files of `ref`, and without one, with those of any commit until now. The exit code. */
function since(ref: string | undefined): number {
  const log = ref === undefined ? git('log', '--format=%H', '--', NUMBERS) : null
  if (log && log.status !== 0) throw new Error(log.stderr)
  const refs = ref === undefined ? log!.stdout.split('\n').filter(Boolean) : [ref]
  const breaks: string[] = []
  let count = 0
  for (const one of refs) {
    const shown = git('show', `${one}:${NUMBERS}`)
    // a state from before these files, or a commit that took them away
    if (shown.status !== 0 && /exists on disk, but not in|does not exist in/.test(shown.stderr)) continue
    if (shown.status !== 0) throw new Error(shown.stderr)
    count++
    for (const what of breaksOf(JSON.parse(shown.stdout) as Kept, keptNow())) breaks.push(`${one.slice(0, 10)}: ${what}`)
  }
  for (const one of breaks) console.error(one)
  console.log(breaks.length === 0 ? `Programs that were made with one of ${count} older states of the .proto file work on.` : `${breaks.length} changes would break programs that were made with an older .proto file.`)
  return breaks.length === 0 ? 0 : 1
}

if (import.meta.main) {
  if (process.argv.includes('--since')) process.exit(since(process.argv[process.argv.indexOf('--since') + 1]))
  const { openApi } = await import('../src/http/openapi.ts')
  const { ROUTES } = await import('../src/routes/index.ts')
  for (const [path, text] of Object.entries(grpcFiles(JSON.parse(JSON.stringify(openApi(ROUTES))) as ApiDocument, keptNow()))) {
    mkdirSync(dirname(resolve(ROOT, path)), { recursive: true })
    writeFileSync(resolve(ROOT, path), text)
    console.log(`wrote ${path}`)
  }
}
