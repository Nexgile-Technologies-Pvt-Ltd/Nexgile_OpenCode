/**
 * DBR-4.2: the code graph of a fixture's repository for the skill test harness: built by the packed engine from the
 * fixture's files in a folder of its own, and asked as a runner asks it. So a scripted run reads what the agent's
 * `nxgraph_*` tools really say of that code.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { ask, build, hasNode } from '../../../../packages/code-graph/src/__tests__/helpers.ts'
import { repositoryFileText, type SkillFixture } from './fixtures.ts'

/** The tools a runner offers a session beside the Specs tools (`packages/session-tools-core`). */
export const SKILL_GRAPH_TOOLS = ['nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact'] as const
export type SkillGraphTool = (typeof SKILL_GRAPH_TOOLS)[number]
export const isGraphTool = (name: string): name is SkillGraphTool => (SKILL_GRAPH_TOOLS as readonly string[]).includes(name)

// The names and types of the tools' input (`tool-defs.ts` there); the runner gives the engine nothing else.
const symbol = z.object({ symbol: z.string().trim().min(1), file: z.string().optional() })
const page = symbol.extend({ limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).optional() }).strict()
const INPUT = {
  nxgraph_explore: z.object({ query: z.string().trim().min(1), maxFiles: z.number().int().min(1).max(20).optional() }).strict(),
  nxgraph_callers: page,
  nxgraph_callees: page,
  nxgraph_impact: symbol.extend({ depth: z.number().int().min(1).max(5).optional(), includeTests: z.boolean().optional(), summaryOnly: z.boolean().optional() }).strict(),
}
export const graphArguments = (tool: SkillGraphTool, args: unknown) => INPUT[tool].safeParse(args) as z.ZodSafeParseResult<Record<string, unknown>>

export interface SkillCodeGraph {
  ask(tool: SkillGraphTool, args: Record<string, unknown>): Promise<string>
  /** DBR-2: its tables that look like settings, as the runner answers platform-api. */
  settingTables(): Promise<unknown>
  /** DBR-5: where it reads these flags, in the same way. */
  flagReads(names: readonly string[]): Promise<unknown>
  /** DBR-8: its code that nothing uses, in the same way. */
  unused(): Promise<unknown>
}

/** The engine needs Node; a machine without it skips the tests that ask a graph. */
export const graphRuns = hasNode

export function codeGraphOf(fixture: SkillFixture): SkillCodeGraph & { close(): void } {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'skill-graph-')))
  const [root, store] = [join(dir, 'repository'), join(dir, 'store')]
  for (const path of fixture.repositoryFiles) {
    const text = repositoryFileText(fixture, fixture.repository!, path)
    if (text === null) continue
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const { last } = build({ root, store })
  if (last.type !== 'done') throw new Error(`the code graph of ${fixture.folder} was not built: ${JSON.stringify(last)}`)
  return {
    ask: async (tool, args) => (await ask(store, root, [[tool, args]]))[0]!,
    settingTables: async () => ({ state: 'answered', graph: { commit: null }, ...(JSON.parse((await ask(store, root, [['settings', { hidden: [] }]]))[0]!) as object) }),
    flagReads: async (names) => ({ state: 'answered', graph: { commit: null }, ...(JSON.parse((await ask(store, root, [['flags', { hidden: [], names }]]))[0]!) as object) }),
    unused: async () => ({ state: 'answered', graph: { commit: null }, ...(JSON.parse((await ask(store, root, [['unused', { hidden: [] }]]))[0]!) as object) }),
    close: () => rmSync(dir, { recursive: true, force: true }),
  }
}
