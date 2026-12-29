/**
 * The other source of `draft-map` (ONT-3): the OpenAPI file of a service, or its WSDL file (CNX-13), becomes objects, reads and actions, each with what is guessed,
 * asked and warned. The file is only read, nothing is loaded from the network, and no service is called.
 *
 *     draft-map --openapi ledgerly.json                                                    which operations there are
 *     draft-map --openapi ledgerly.json --operations '*' --connection ledgerly --out map.json
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { mergeDrafts } from '@nexgile/agent-ontology/entry'
import { draftFromOpenApi, nameOfFile, operationsIn, sayTaken, textOfFile, type Operation } from '@nexgile/agent-ontology/from-openapi'
import { idProblem } from '@nexgile/agent-spec/schema'
import { count, number, readMap, sayReport, WrongCall, writeWhole } from './draft-map-file.ts'
import type { Output } from './main.ts'

export const OPENAPI_USAGE = `Or, for a service instead of a database: draft-map --openapi <file> [--operations <pattern>]... [--connection <name>] [--out <file>]
  --openapi <file>       What the service can do: OpenAPI 2.0, 3.0 or 3.1 as JSON or YAML, WSDL 1.1, a Postman collection, or a text with cURL commands
  --operations <pattern> 'POST /refunds', 'GET *', '* /invoices*', or '*' for all. Can stand several times. Without it, they are only listed
  --connection <name>    The name of the connection to this service, as in connections.yaml
  --files                Also draft calls that take or give files. Without it they are left out, each with its reason
  --name <name>          What the drafts call this description. Without it, the name of the file`

const BY = { kind: 'program', name: 'draft-map' } as const
/** So many questions and warnings are shown. All of them are in the map. */
const SHOWN = 20

export async function draftMapFromOpenApi(args: string[], output: Output): Promise<number> {
  const options = readOptions(args)
  const text = readText(options.openapi)
  const { files } = options
  const list = operationsIn(text, { files })
  if (!list.ok) throw new WrongCall(`${options.openapi}: ${list.message}`)
  if (options.operations.length === 0) { show(list.operations, output); return 0 }

  const chosen = choose(list.operations, options.operations)
  const { out, connection } = options
  if (connection === undefined || out === undefined) throw new WrongCall(connection === undefined ? 'Say through which connection the service is called: --connection <name>' : 'Say where to write the map: --out <file>')
  const before = readMap(out)
  const readAt = new Date().toISOString()
  const drafts = await draftFromOpenApi({ text, ref: options.name, connection, readAt, choose: chosen.map(({ place }) => place), files })
  if (!drafts.ok) throw new WrongCall(drafts.message)
  const { map, report } = await mergeDrafts(before, drafts.finds, BY, readAt)
  writeWhole(out, `${JSON.stringify(map, null, 2)}\n`)

  const { counts, open, leftOut } = drafts
  output.out(`Found: ${count(counts.objects, 'object')}, ${count(counts.links, 'link')}, ${count(counts.reads, 'read')} and ${count(counts.actions, 'action')} in ${count(counts.chosen, 'chosen operation')} of ${number(counts.operations)}.`)
  output.out(`Entries: ${sayReport(report)}`)
  if (counts.actions > 0) output.out('Each action is drafted as final, with a yes for every call and once in a month, until a person says something else.')
  if (drafts.taken.length > 0) output.out(sayTaken(drafts.taken))
  if (leftOut.length > 0) {
    output.out('Left out:')
    for (const { place, text: why } of leftOut.slice(0, SHOWN)) output.out(`- ${place}: ${why}`)
    if (leftOut.length > SHOWN) output.out(`- and ${number(leftOut.length - SHOWN)} more`)
  }
  output.out(`${count(open.length, 'open point')} for a person, the highest risk first:`)
  for (const { risk, entry, text: says } of open.slice(0, SHOWN)) output.out(`- [${risk}] ${entry ? `${entry.id}: ` : ''}${says}`)
  if (open.length > SHOWN) output.out(`- and ${number(open.length - SHOWN)} more. Each stands beside its entry in the map, as "open".`)
  output.out(`Written: ${out}`)
  return 0
}

interface Options {
  openapi: string
  operations: string[]
  connection?: string
  name: string
  files: boolean
  out?: string
}

function readOptions(args: string[]): Options {
  let values
  try {
    values = parseArgs({ args, options: { openapi: { type: 'string' }, operations: { type: 'string', multiple: true }, connection: { type: 'string' }, name: { type: 'string' }, files: { type: 'boolean' }, out: { type: 'string' } } }).values
  } catch {
    throw new WrongCall(OPENAPI_USAGE)
  }
  const { openapi, operations = [], connection, out } = values
  if (!openapi) throw new WrongCall(OPENAPI_USAGE)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(openapi)) throw new WrongCall('Nothing is loaded from the network here. Save the description as a file, and write its path after --openapi.')
  const problem = connection === undefined ? null : idProblem(connection)
  if (problem !== null) throw new WrongCall(`--connection: ${problem}`)
  const name = values.name ?? nameOfFile(openapi)
  if (name.trim() === '' || name.length > 200 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new WrongCall('Give the description a name of one line, at most 200 characters.')
  return { openapi, operations, name, files: values.files === true, ...(connection === undefined ? {} : { connection }), ...(out === undefined ? {} : { out }) }
}

function readText(path: string): string {
  let bytes: Buffer
  try {
    bytes = readFileSync(path)
  } catch (error) {
    throw new WrongCall(`${path} cannot be read (${(error as { code?: string }).code ?? 'unknown'}).`)
  }
  const text = textOfFile(bytes)
  if (text === null) throw new WrongCall(`${path} is no text. Give the file that describes the service, as JSON or YAML.`)
  return text
}

/** A star stands for any letters, also for "/". A pattern that fits nothing is a mistake. */
function choose(list: readonly Operation[], patterns: readonly string[]): Operation[] {
  const chosen = new Set<Operation>()
  for (const pattern of patterns) {
    const fits = new RegExp(`^${pattern.trim().split('*').map((part) => part.replace(/[\\^$.|?+()[\]{}]/g, '\\$&')).join('.*')}$`, 'su')
    const found = list.filter(({ place }) => fits.test(place))
    if (found.length === 0) throw new WrongCall(`No operation fits "${pattern}". Without --operations, this command lists them all.`)
    for (const one of found) chosen.add(one)
  }
  return list.filter((one) => chosen.has(one))
}

function show(list: readonly Operation[], output: Output): void {
  for (const { place, title, becomes, deprecated } of list) output.out(`${place}  ${deprecated ? 'goes away' : (becomes ?? 'not used')}, ${title}`)
  const [first] = list
  if (!first) { output.out('This file describes no operation.'); return }
  output.out(`${count(list.length, 'operation')}. Choose some with --operations, such as --operations '${first.place}', and say --connection and --out.`)
}
