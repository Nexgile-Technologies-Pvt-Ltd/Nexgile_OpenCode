/** An area whose packages use tools of a made-up MCP server, with the real connector and the store on PostgreSQL. */
import { readTool } from '@nexgile/agent-spec/mcp'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { openWorld, type World } from '../../connectors/mcp/__tests__/world.ts'
import type { MadeUpTool, ServerOptions } from '../../connectors/mcp/__tests__/made-up-server.ts'
import { createMcpConnector, type McpConnector } from '../../connectors/mcp/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { confirmedToolDigests, getOpenToolChange, listOpenToolChanges } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ToolWatch } from '../index.ts'

export const tool = (name: string, description = `The tool ${name}.`): MadeUpTool => ({ name, description, inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }, annotations: { readOnlyHint: true } })

export const digestOf = async (item: MadeUpTool): Promise<string> => (await readTool(item))!.digest!

type EntryOf = { tool: string; digest: string; owner?: string; connection?: string }

/** A package with these reads and actions; what the watch does not look at is left out. */
export function packageOf(name: string, { reads = {}, actions = {} }: { reads?: Record<string, EntryOf>; actions?: Record<string, EntryOf> }): AgentPackage {
  const entries = (all: Record<string, EntryOf>) =>
    Object.fromEntries(Object.entries(all).map(([id, { tool: named, digest, owner = 'role:finance-head', connection = 'tools' }]) => [id, { id, title: id, connection, call: { tool: named, digest }, owner, state: 'approved', approved: { by: 'person:cora', at: '2026-01-01T00:00:00Z', digest: `sha256:${'c'.repeat(64)}` } }]))
  return { manifest: { name }, reads: entries(reads), actions: entries(actions), connections: { connections: { tools: { kind: 'mcp' }, others: { kind: 'mcp' }, web: { kind: 'http' } } } } as unknown as AgentPackage
}

export interface WatchWorld {
  t: TestStore
  server: World['server']
  connector: McpConnector
  clock: ManualClock
  watch: ToolWatch
  /** What the area uses now; a test changes it. */
  packages: AgentPackage[]
  /** The changes that wait for an owner in finance. */
  open(): Promise<Array<NonNullable<Awaited<ReturnType<typeof getOpenToolChange>>>>>
  logged: Array<[string, Record<string, string | number | null>]>
  close(): Promise<void>
}

export async function watchWorld(t: TestStore, options: Partial<ServerOptions> = {}): Promise<WatchWorld> {
  const mcp = await openWorld(options)
  const clock = new ManualClock(new Date('2027-01-04T08:00:00Z'))
  const logged: WatchWorld['logged'] = []
  const note = (event: string, details: Record<string, string | number | null>) => void logged.push([event, details])
  const world = { packages: [] as AgentPackage[] }
  const connector: McpConnector = createMcpConnector({
    connectionOf: async (areaId, name) => (areaId === 'finance' && name === 'tools' ? mcp.connection : null),
    confirmed: ({ areaId, connection, tool: named, digest }) => t.store.inArea(areaId, (tx) => confirmedToolDigests(tx, { connection, tool: named, pinnedDigest: digest })),
    changed: ({ areaId, connection, tool: named, seen }) => watch.sawAtCall(areaId, connection, named, seen),
    now: () => clock.now(),
  })
  const watch = new ToolWatch({ store: t.store, clock, packagesOf: async () => world.packages, look: (areaId, connection, signal) => connector.look(areaId, connection, signal), log: { warn: note } })
  return Object.assign(world, {
    t,
    server: mcp.server,
    connector,
    clock,
    watch,
    logged,
    open: () => t.store.inArea('finance', async (tx) => {
      const changes = []
      for (const change of await listOpenToolChanges(tx)) changes.push((await getOpenToolChange(tx, change))!)
      return changes
    }),
    async close() {
      await connector.close()
      await mcp.close()
    },
  })
}

export { createTestStore }
