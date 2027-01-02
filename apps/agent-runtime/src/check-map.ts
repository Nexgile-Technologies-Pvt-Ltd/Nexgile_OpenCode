/**
 * Checks the business map of a package in a folder against real systems, before a person reads it (ONT-5): `nexgile-agents map check` of the
 * ADK, and with it the reads and the actions, because only the Runtime can call a system. It changes nothing, and needs no settings and no running Runtime.
 * docs/agents/map-checks.md is the guide.
 *
 *     check-map shop --connection ledgerly=ledgerly.yaml --inputs inputs.yaml
 *     check-map shop --connection ledgerly=ledgerly.yaml --from-sql ORDERS_DATABASE_URL --cases refunds.csv --report refund
 */
import { mapCheckWith, runAlone, wrongUse, type Call, type SystemCalls } from '@nexgile/adk/cli'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { askSeveral, checkCalls, INPUTS } from '@nexgile/agent-runtime/ontology-checks'
import { startOf } from '@nexgile/agent-spec/cut'
import { valueOfFile, type PackageFiles } from '@nexgile/agent-spec/files'
import { ConnectionsSchema, type ConnectionKind } from '@nexgile/agent-spec/schema'
import { openConnectionFile, yamlIn, type OpenedConnection } from './connection-file.ts'
import { WrongCall } from './draft-map-file.ts'
import type { Output } from './main.ts'

const TYPED = 'check-map'

export async function checkMap(args: string[], output: Output, env: Record<string, string | undefined>, signal: AbortSignal): Promise<number> {
  // the output of this program ends each text with a new line
  const line = (write: (text: string) => void) => (text: string) => { if (text !== '') write(text.replace(/\n$/, '')) }
  return await runAlone(mapCheckWith(systems(env, signal)), TYPED, args, { cwd: process.cwd(), env, ask: null, listen: null, untilStopped: () => signal, windows: process.platform === 'win32' }, { out: line((text) => output.out(text)), error: line((text) => output.err(text)) })
}

const systems = (env: Record<string, string | undefined>, signal: AbortSignal): SystemCalls => ({
  typed: TYPED,
  several: askSeveral,
  options: {
    connection: { value: '<name>=<file>', many: true, says: 'For reads and actions: a name of connections.yaml, and a YAML file with its settings and its secret, as "try-read" takes it.' },
    inputs: { value: '<file>', says: `What to ask with: a YAML file such as { read/get-invoice: [{ invoiceId: INV-7 }] }, at most ${INPUTS} for each read.` },
  },
  more: 'A read is called with the inputs of --inputs. Without one, it is called when it needs none, or when another read has answered the key that\nit needs. An action is never called. With an input of --inputs, its check is asked whether it says "done" already.',
  examples: [{ line: `${TYPED} shop --connection ledgerly=ledgerly.yaml --inputs inputs.yaml`, says: 'Does the finance system answer as the map says?' }],
  open({ options, lists }: Call) {
    if (!lists.connection) {
      if (options.inputs !== undefined) throw wrongUse('--inputs belongs to --connection.')
      return null
    }
    const opened = new Map<string, OpenedConnection>()
    const inputs = asWrongUse(() => {
      for (const one of lists.connection!) {
        const [, name, path] = /^([a-z0-9][a-z0-9-]*)=(.+)$/s.exec(one) ?? []
        if (name === undefined || path === undefined) throw new WrongCall('--connection takes a name of connections.yaml and a file: --connection ledgerly=ledgerly.yaml')
        if (opened.has(name)) throw new WrongCall(`--connection names "${name}" twice.`)
        opened.set(name, openConnectionFile(path, env))
      }
      return options.inputs === undefined ? new Map<string, JsonObject[]>() : inputsIn(options.inputs)
    })
    return {
      names: new Set(opened.keys()),
      async check({ map, files, only, report }) {
        const connections = connectionsIn(files)
        for (const [name, { kind, path }] of opened) {
          const said = connections[name]
          if (!said) throw wrongUse(`connections.yaml has no "${name}".`)
          if (said.kind !== kind) throw wrongUse(`${path} is for a connection of the kind "${kind}", and connections.yaml says that "${name}" is of the kind "${said.kind}".`)
        }
        for (const key of inputs.keys()) if (!map.entries.some((entry) => `${entry.kind}/${entry.content.id}` === key)) throw wrongUse(`${options.inputs} has an input for ${key}, and that is not in the package.`)
        return await checkCalls({ map, connections, systems: new Map([...opened].map(([name, { connector }]) => [name, connector])), inputs, only, report, signal })
      },
      async close() {
        for (const { connector } of opened.values()) if ('close' in connector) await connector.close()
      },
    }
  },
})

function connectionsIn(files: PackageFiles): Record<string, { kind: ConnectionKind; access: 'person' | 'itself' }> {
  const bytes = files.get('connections.yaml')
  const read = ConnectionsSchema.safeParse(bytes && valueOfFile('connections.yaml', bytes))
  if (!read.success) throw wrongUse('The package needs a connections.yaml without mistakes. "nexgile-agents check" names them.')
  return read.data.connections
}

/** `{ read/get-invoice: [{ invoiceId: INV-7 }], action/book-refund: { … } }`. The messages name no value. */
function inputsIn(path: string): Map<string, JsonObject[]> {
  const isGroup = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
  const file = yamlIn(path)
  if (!isGroup(file)) throw new WrongCall(`${path}: it needs a name and an input for each entry, such as "read/get-invoice: { invoiceId: INV-7 }".`)
  return new Map(Object.entries(file).map(([key, value]) => {
    const all = Array.isArray(value) ? value : [value]
    if (!/^(read|action)\/[a-z0-9-]+$/.test(key)) throw new WrongCall(`${path}: "${startOf(key, 80)}" is no read and no action. Write read/get-invoice, or action/book-refund.`)
    if (all.length === 0 || !all.every(isGroup)) throw new WrongCall(`${path}: the input for ${key} is a group of fields, such as { invoiceId: INV-7 }, or a list of them.`)
    if (all.length > INPUTS) throw new WrongCall(`${path}: ${key} has ${all.length} inputs, and ${INPUTS} are possible.`)
    if (key.startsWith('action/') && all.length > 1) throw new WrongCall(`${path}: ${key} has ${all.length} inputs. Its check is asked once, so give it one.`)
    return [key, all]
  }))
}

function asWrongUse<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    throw error instanceof WrongCall ? wrongUse(error.message) : error
  }
}
