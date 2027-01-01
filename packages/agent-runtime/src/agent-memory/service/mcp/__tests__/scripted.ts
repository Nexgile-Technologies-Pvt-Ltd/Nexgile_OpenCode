/** A server for tests whose tools do what a test says, strange things too (REM-2). Those that do what a usual one does: `testing/made-up-memory-tools.ts`. */
import type { JsonObject } from '../../../../contracts/index.ts'
import { filled, type JoinedTool, type JoinValues, mostIn } from '../join.ts'
import { McpMemoryServer } from '../server.ts'

const clock = { now: () => new Date('2027-03-01T10:00:00Z') }
export const tool = (name: string, give: JsonObject): JoinedTool => ({ tool: name, digest: `sha256:${'0'.repeat(64)}`, give })
/** What a tool does with its input. */
export type Tools = Record<string, (input: JsonObject, turn: number) => unknown>
/** A server that has these tools, with everything that the Runtime keeps about one. Nothing goes over a network. */
export class Scripted extends McpMemoryServer {
  readonly turns: string[] = []
  constructor(private readonly does: Tools) {
    super({ address: 'https://tools.acme.example/mcp', key: 'a-made-up-key' }, { fetch: () => Promise.reject(new Error('Nobody asks')), clock })
  }
  override async listed({ tool, give }: JoinedTool, values: JoinValues, signal: AbortSignal): Promise<{ got: unknown; most: number }> {
    signal.throwIfAborted()
    const input = filled(give, values, {})
    this.turns.push(tool)
    await Bun.sleep(1)
    return { got: this.does[tool]!(input, this.turns.filter((one) => one === tool).length), most: mostIn(give, input) }
  }
}
