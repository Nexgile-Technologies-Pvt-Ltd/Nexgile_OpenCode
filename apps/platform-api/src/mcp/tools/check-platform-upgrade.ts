/**
 * `check_platform_upgrade` (IMP-9): what an upgrade of SAP or Salesforce does to the components of the chat's project. The job
 * compares by name (`specs/platform-upgrades/compare.ts`); the agent reads the vendor's notes and finds what they say in other
 * words. Without `findings` the call lists components with what they use, with `findings` it keeps what the agent found.
 *
 * - Each finding needs the words of the notes: they are looked for in that file, as the person may read it. What is not there is refused,
 *   and nothing of the call is kept. The page shows the finding as the agent's, with the passage.
 * - The agent says `touched` or `maybe`, never that there is nothing to do, and nothing of a component that a person spoke of.
 * - Chat-only, for a person who may edit the documents of the project. Kill switch `specs.platform_upgrades`.
 *
 * No name, reason or quote goes into a log line or an audit entry. What people and the vendor wrote stands in an `<untrusted_…>` tag.
 */
import { escapeUntrustedData, quoteIndex, untrustedAttr } from '@nexgile/spec-model'
import type { PlatformObjectJson } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { recordLongTool } from '../../specs/agent-chat/workflow-caps.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { objectsOf, PLATFORM_UPGRADES_FLAG, sayOf, upgradeOf, type Viewer } from '../../specs/platform-upgrades/service.ts'
import { notesOf, passagesOf, upgradesOf, usesOfObjects, type Passage } from '../../specs/platform-upgrades/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, projectUrl } from './lookup.ts'
import { contextOf } from './propose-parity.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const PLATFORM_UPGRADES_OFF = 'Upgrades of SAP and Salesforce are turned off for now in this organisation: nothing can be checked. People still read the page Platform upgrades.'
const FORBIDDEN = 'Only a person who may edit the documents of this project checks its upgrades: say so, and answer from what you may read.'
const NO_UPGRADE = 'The project has no such upgrade. A person starts one on the page Platform upgrades, with the notes of the vendor: ask them to.'

export const platformUpgradeToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(PLATFORM_UPGRADES_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

export type Finding = NonNullable<SpecsMcpToolInput<'check_platform_upgrade'>['findings']>[number]

/** What the findings say, each with the passage that has its words; or, in words, why nothing of them is kept. `passages`: those of the notes that the person may read. */
export function sayOfFindings(findings: readonly Finding[], passages: ReadonlyArray<Pick<Passage, 'file' | 'ordinal' | 'text'>>): { says: AgentSays[]; issues: string[] } {
  const byFile = Map.groupBy(passages, (p) => p.file)
  const finders = new Map([...byFile].map(([file, of]) => [file, quoteIndex(of.map((p) => ({ headingPath: [], text: p.text })))]))
  const issues: string[] = []
  const says = findings.map((f, i): AgentSays => {
    const found = finders.get(f.fileId)?.find(f.quote)
    if (found === undefined) issues.push(`findings.${i}.fileId: is not one of the notes of this upgrade that can be read.`)
    else if (typeof found === 'string') issues.push(`findings.${i}.quote: ${found === 'not_found' ? 'these words are not in the file. Take them from read_knowledge_file, word for word' : `is ${found.replace('_', ' ')}`}.`)
    return { objectId: f.component, say: { verdict: f.verdict, reason: f.reason }, from: { fileId: f.fileId, passage: typeof found === 'object' ? byFile.get(f.fileId)![found.passage]!.ordinal : 0 } }
  })
  if (new Set(findings.map((f) => f.component)).size < findings.length) issues.push('A component is there more than once: say all of it in one finding.')
  return { says, issues }
}
interface AgentSays {
  objectId: string
  say: { verdict: Finding['verdict']; reason: string }
  from: { fileId: string; passage: number }
}
export const nothingKept = (issues: readonly string[]): string => `Nothing was kept. ${issues.slice(0, 10).join(' ')}`

async function checkedFindings(tx: OrgTx, projectId: string, upgradeId: string, userId: string, findings: readonly Finding[]): Promise<AgentSays[]> {
  const notes = new Set((await notesOf(tx, upgradeId)).map((n) => n.fileId))
  // as a person opens it: a source that has not said lately who may read the file is asked first (SRC-6.3)
  const files = [...(await readableKnowledgeFiles(tx, userId, findings.map((f) => f.fileId).filter((id) => notes.has(id)), { inProject: projectId })).keys()]
  const { says, issues } = sayOfFindings(findings, await tx.readFilesAs({ userId }, () => passagesOf(tx, projectId, files)))
  if (issues.length > 0) throw new McpToolFailure('invalid_input', nothingKept(issues))
  return says
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** One component of the answer. The tests of the skills answer with it too. */
export type EntryObject = Pick<PlatformObjectJson, 'id' | 'type' | 'name' | 'way' | 'risk' | 'repository'> & {
  files: ReadonlyArray<{ path: string }>
  calls: ReadonlyArray<Pick<PlatformObjectJson['calls'][number], 'version' | 'state'>>
  finding: { verdict: NonNullable<PlatformObjectJson['finding']>['verdict']; names: ReadonlyArray<{ name: string }>; said: Pick<NonNullable<NonNullable<PlatformObjectJson['finding']>['said']>, 'verdict' | 'reason'> | null } | null
}
export function componentEntry(o: EntryObject, kept: readonly string[]) {
  // a name that is a word of the language too is kept with a mark (`@nexgile/shared/platform-inventory`)
  const uses = [...new Set(kept.map((u) => u.replace(/^~/, '')))]
  return {
    component: o.id,
    type: o.type,
    name: o.name,
    way: o.way,
    risk: o.risk,
    verdict: o.finding?.verdict ?? null,
    named: o.finding?.names.map((n) => n.name) ?? [],
    said: o.finding?.said ? `${o.finding.said.verdict}: ${o.finding.said.reason}` : null,
    repository: o.repository,
    files: o.files.slice(0, 3).map((f) => f.path),
    uses: uses.slice(0, SPECS_MCP_LIMITS.upgradeNamesUsed),
    usesMore: Math.max(0, uses.length - SPECS_MCP_LIMITS.upgradeNamesUsed),
    calls: o.calls.map((c) => ({ version: c.version, state: c.state })),
  }
}
export type ComponentEntry = ReturnType<typeof componentEntry>
export const componentLine = (c: ComponentEntry): string =>
  `- ${oneLine(c.name)} (${c.type}, ${c.way}, risk ${c.risk}), component ${c.component}: ${c.verdict ?? 'not named'}${c.named.length > 0 ? `, by ${c.named.join(', ')}` : ''}${c.said ? `. Said: ${oneLine(c.said)}` : ''}. ` +
  `${c.uses.length > 0 ? `Uses ${c.uses.join(', ')}${c.usesMore > 0 ? ` and ${c.usesMore} more` : ''}` : 'Uses nothing by name'}${c.calls.length > 0 ? `. Calls API version ${c.calls.map((x) => `${x.version} (${x.state})`).join(', ')}` : ''}. In ${c.files.join(', ')}`

/**
 * What is left to do after a listing or a search. Without it a model tells the person what the comparison by name found, and nothing of
 * what the notes say in other words; or it finds that and never keeps it.
 */
export function upgradeNextStep(input: Pick<SpecsMcpToolInput<'check_platform_upgrade'>, 'findings' | 'search'>, { notNamed, found }: { notNamed: number; found: number }): string | null {
  if (input.findings || notNamed === 0) return null
  if (input.search) return found === 0 ? null : 'Can a change of the notes touch one of these? Keep it with findings and the words of the notes, as maybe when you cannot tell: only then the page has it.'
  return `The ${notNamed} not named were compared by name alone. Before you answer, read each file of the notes to its end, and for every change in it that names nothing of the code search these components for what it is about (search: one word of it, such as the thing that is counted, shown or stored).`
}

export const checkPlatformUpgradeTool = defineSpecsTool('check_platform_upgrade', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'check_platform_upgrade')
  if (!platformUpgradeToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', PLATFORM_UPGRADES_OFF, { flag: PLATFORM_UPGRADES_FLAG })
  const { findings } = input
  const read = await inOrg(deps, ctx, place.org, 'check_platform_upgrade', async (tx) => {
    await recordLongTool(tx, place.turn, 'check_platform_upgrade')
    const { projectId } = place
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new McpToolFailure('not_found', 'The project of this chat is gone.')
    const { allowed } = await allowedSpecsActions(tx, { userId: ctx.principal.userId }, project)
    if (!allowed.includes('document.edit')) throw new McpToolFailure('forbidden', FORBIDDEN)
    const rows = await upgradesOf(tx, projectId)
    const wanted = input.upgrade?.toLowerCase()
    const row = wanted === undefined ? rows[0] : rows.find((r) => r.id === wanted || r.name.toLowerCase() === wanted)
    if (!row) throw new McpToolFailure('not_found', rows.length === 0 ? NO_UPGRADE : `${NO_UPGRADE} It has: ${rows.slice(0, 10).map((r) => `\`${r.name}\``).join(', ')}.`)
    const viewer: Viewer = { reader: { userId: ctx.principal.userId }, enabled: true, mayEdit: true }
    let recorded: number | null = null
    let leftOut: string[] = []
    if (findings) {
      const says = await checkedFindings(tx, projectId, row.id, ctx.principal.userId, findings)
      try {
        leftOut = (await sayOf(tx, { db: deps.app.db, specs: contextOf(deps) }, changeActorOf(ctx), projectId, row.id, says, true)).left
      } catch (error) {
        const reason = error instanceof ApiError && error.code === 'conflict' ? (error.details as { reason?: string }).reason : null
        if (reason === 'upgrade_closed') throw new McpToolFailure('invalid_input', 'A later upgrade is there, so this one stays as it was: check the newest.')
        if (reason === 'not_compared') throw new McpToolFailure('invalid_input', 'The upgrade is not compared yet: try again when its page has a list.')
        if (reason === 'inventory_changed') throw new McpToolFailure('invalid_input', 'Nothing was kept: the components were read again meanwhile, or an id is not one of them. List them again and use their ids.')
        throw error
      }
      recorded = findings.length - leftOut.length
    }
    const upgrade = await upgradeOf(tx, projectId, row.id, viewer)
    const ids = findings?.map((f) => f.component)
    const page = await objectsOf(tx, projectId, { upgradeId: row.id, limit: SPECS_MCP_LIMITS.upgradeComponents, cursor: input.cursor, ...(input.list ? { list: input.list } : {}), ...(input.search ? { about: input.search } : {}), ...(ids ? { ids } : {}) }, viewer)
    const uses = await usesOfObjects(tx, page.items.map((o) => o.id))
    const [named] = await tx.named('mcp.platform_upgrade.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
    return { key: named?.key ?? '', upgrade, page, uses, recorded, leftOut }
  })
  const { upgrade: u, page, recorded, leftOut } = read
  const url = `${projectUrl(deps, place.org.slug, read.key)}/upgrades/${u.id}`
  const notes = u.notes.map((n) => ({ fileId: n.fileId, name: n.name, state: n.state }))
  const unread = u.repositories.flatMap((r) => (r.note ? [{ repository: r.fullName, why: r.note }] : []))
  const components = page.items.map((o) => componentEntry(o, read.uses.get(o.id) ?? []))
  const { counts } = u
  const next = upgradeNextStep(input, { notNamed: counts?.notNamed ?? 0, found: page.total })
  const text = [
    ...(recorded === null ? [] : [`Kept ${recorded} finding${recorded === 1 ? '' : 's'}, marked as yours until a person says something of the component.${leftOut.length > 0 ? ` Left out ${leftOut.length}: a person has spoken of them.` : ''}`]),
    counts ? `${counts.touched} touched, ${counts.maybe} maybe, ${counts.nothingToDo} with nothing to do, ${counts.notNamed} not named: ${url}` : `The upgrade is not compared yet: ${url}`,
    ...(unread.length > 0 ? [`Not in the list, or only a part: ${unread.map((r) => `${r.repository} (${r.why.replaceAll('_', ' ')})`).join(', ')}.`] : []),
    `<untrusted_upgrade name="${untrustedAttr(u.name)}" platform="${u.platform}">`,
    ...notes.map((n) => escapeUntrustedData(`Notes: ${oneLine(n.name ?? 'a file you cannot open')}, fileId ${n.fileId}${n.state === 'read' ? '' : ` (${n.state.replaceAll('_', ' ')})`}`)),
    ...components.map((c) => escapeUntrustedData(componentLine(c))),
    '</untrusted_upgrade>',
    ...(page.nextCursor ? [`${page.total} in all; go on with cursor ${page.nextCursor}`] : []),
    ...(next ? [next] : []),
  ].join('\n')
  return { result: { upgrade: { id: u.id, name: u.name, platform: u.platform, open: u.open }, notes, counts, unread, components, total: page.total, nextCursor: page.nextCursor, recorded, leftOut, url }, text }
})
