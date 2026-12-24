/**
 * IMP-9 in the skill harness: an upgrade of Salesforce or SAP of a project in memory. The components are read from files with the
 * platform's own code (`@nexgile/shared/platform-inventory`) and compared with the notes by name, as the job does; what the agent finds
 * is checked and answered by the tool's own functions (src/mcp/tools/check-platform-upgrade.ts). Without a database, so without who may
 * read what: `src/specs/__tests__/platform-upgrades.integration.ts` tests that.
 */
import { createHash } from 'node:crypto'
import type { Platform, PlatformRisk } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { apiVersionState, factsOf, foundIn, inventoryOf, notedNames, placeOf, verdictOf, verdictOfCalls, wayOf, type NamedVerdict, type SaidVerdict } from '@nexgile/shared/platform-inventory'
import { componentEntry, nothingKept, sayOfFindings, type ComponentEntry } from '../../src/mcp/tools/check-platform-upgrade.ts'
import { fixtureId } from './fixtures.ts'

export interface UpgradePassage {
  file: string
  ordinal: number
  heading: string
  text: string
}

export interface SkillPlatformUpgrade {
  id: string
  name: string
  platform: Platform
  /** The notes: knowledge files of the fixture. */
  notes: ReadonlyArray<{ fileId: string; name: string }>
  passages: readonly UpgradePassage[]
  components: ReadonlyArray<{ id: string; entry: (said: Said | null) => ComponentEntry; found: NamedVerdict | null }>
  said: Map<string, Said>
}
export interface Said {
  verdict: SaidVerdict
  reason: string
  agent: boolean
  from: { fileId: string; passage: number } | null
}

const print = (parts: readonly string[]) => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16)

/** The upgrade of a project whose repository has these files, compared with the notes. */
export function newSkillPlatformUpgrade(name: string, platform: Platform, files: Readonly<Record<string, string>>, notes: SkillPlatformUpgrade['notes'], passages: readonly UpgradePassage[]): SkillPlatformUpgrade {
  const names = notedNames(platform, passages)
  const { objects } = inventoryOf(
    Object.entries(files).map(([path, text]) => {
      const file = placeOf(path)
      return { path, sha: print([text]), facts: file && factsOf(path, file, text) }
    }),
    print,
  )
  return {
    id: fixtureId('platform-upgrade', name),
    name,
    platform,
    notes,
    passages,
    said: new Map(),
    components: objects.map((o) => {
      const id = fixtureId('platform-component', `${o.type} ${o.name}`)
      const byName = foundIn(o.uses, names)
      const byCall = verdictOfCalls(o.calls)
      const found: NamedVerdict | null = byName?.verdict === 'touched' || byCall === 'touched' ? 'touched' : (byName?.verdict ?? byCall)
      const risk: PlatformRisk = wayOf(o.platform, o.way)!.risk
      return {
        id,
        found,
        entry: (said) => {
          const verdict = verdictOf(found, said && { ...said, outdated: false })
          return componentEntry(
            {
              id, type: o.type, name: o.name, way: o.way, risk, repository: 'acme/crm', files: o.files.map((path) => ({ path })), calls: o.calls.map((c) => ({ version: c.version, state: apiVersionState(c.version).state })),
              finding: verdict && { verdict, names: (byName?.names ?? []).map((n) => ({ name: n.shown })), said },
            },
            o.uses,
          )
        },
      }
    }),
  }
}

type SaidVerdictCount = 'touched' | 'maybe' | 'nothingToDo' | 'notNamed'
/** What the tool answers, or in words why it kept nothing. */
export function checkUpgrade(of: SkillPlatformUpgrade, input: SpecsMcpToolInput<'check_platform_upgrade'>, url: string): { refused: string } | { result: Record<string, unknown> & { counts: Record<SaidVerdictCount, number>; total: number } } {
  let leftOut: string[] | null = null
  if (input.findings) {
    const { says, issues } = sayOfFindings(input.findings, of.passages)
    if (issues.length > 0) return { refused: nothingKept(issues) }
    if (says.some((s) => !of.components.some((c) => c.id === s.objectId))) return { refused: nothingKept(['An id is not one of the components. List them again and use their ids.']) }
    leftOut = says.filter((s) => of.said.get(s.objectId)?.agent === false).map((s) => s.objectId)
    for (const s of says) if (!leftOut.includes(s.objectId)) of.said.set(s.objectId, { ...s.say, agent: true, from: s.from })
  }
  const all = of.components.map((c) => c.entry(of.said.get(c.id) ?? null))
  const count = (verdict: SaidVerdict | null) => all.filter((c) => c.verdict === verdict).length
  const about = input.search?.toLowerCase()
  const wanted = all.filter(
    (c) =>
      (!input.findings || input.findings.some((f) => f.component === c.component)) &&
      (!input.list || c.verdict === (input.list === 'not_named' ? null : input.list)) &&
      (about === undefined || [c.name, c.type, ...c.uses].some((x) => x.toLowerCase().includes(about))),
  )
  const from = Number(input.cursor ?? 0)
  const components = wanted.slice(from, from + SPECS_MCP_LIMITS.upgradeComponents)
  return {
    result: {
      upgrade: { id: of.id, name: of.name, platform: of.platform, open: true },
      notes: of.notes.map((n) => ({ ...n, state: 'read' })),
      counts: { touched: count('touched'), maybe: count('maybe'), nothingToDo: count('nothing_to_do'), notNamed: count(null) },
      unread: [],
      components,
      total: wanted.length,
      nextCursor: from + components.length < wanted.length ? String(from + components.length) : null,
      recorded: leftOut && input.findings!.length - leftOut.length,
      leftOut: leftOut ?? [],
      url: `${url}/upgrades/${of.id}`,
    },
  }
}
