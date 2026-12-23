/**
 * SCP-1: what the chat's agent reads and proposes for a list of demands (docs/specs/demands.md).
 *
 * - `read_demand_section` hands over the next section of the source that nobody read, with the places in it that look
 *   like a demand, numbered. A run that stopped goes on there: what was read is kept with the list.
 * - `propose_demands` takes what the agent found in a section: a place by its number, or the exact words with their
 *   number. The server looks each up in the section (`addFound`): what is not there is refused and named, and the section
 *   counts as read only once nothing is refused. What it adds waits until a person accepts it.
 *
 * Both only from an Ask the agent answer (chat-only), in the chat's project. Reading takes what the person may read, the
 * file included. Proposing takes the token's `specs.document.suggest` and a person whose role may edit the project's
 * documents, as for reading a section by hand. The text is a stranger's: it stands in an `<untrusted_…>` tag, and nothing
 * of it goes into a log line or an audit entry. Kill switch `specs.demands`.
 */
import type { OrgTx } from '@nexgile/db'
import type { DemandList } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpDemandWhy } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import type { DemandPlace } from '@nexgile/spec-model/demands'
import { SpecsForbidden } from '../../specs/authz.ts'
import { addFound, compareEdition, missedOf, recordFound, type FoundResult, type NewDemand } from '../../specs/demands/finds.ts'
import { DEMANDS_FLAG, demandsOn } from '../../specs/demands/handlers.ts'
import { DemandsRefused, sectionReader, type SourceSection } from '../../specs/demands/source.ts'
import { demandProgress, findList, listJson, newestUnread, sectionRows, type ListRow, type SectionRow } from '../../specs/demands/store.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, inOrg, requireScope } from './lookup.ts'
import { turnPlace, type TurnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tools answer while `specs.demands` is off. */
export const DEMANDS_OFF = 'Lists of demands are turned off for now in this organisation: put the demands into your answer instead.'

export const demandToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => demandsOn(deps.app.flags, orgId, ctx.principal.userId)

export const NO_LIST = 'This project has no list of demands with sections nobody read. A person makes one on the page Demands of the project, from the files of the tender.'
export const FORBIDDEN = 'Only people who may edit the documents of this project fill its list of demands: put what you found in your answer instead.'
const CHANGED = 'The file this list was made from has another text now. A person starts the new version of the source on the page Demands; what was found stays.'

/** The checks both tools begin with: the switch, and the chat's project. */
async function placeOf(deps: McpToolDeps, ctx: McpToolContext, name: string): Promise<TurnPlace> {
  const place = await turnPlace(deps, ctx, name)
  if (!demandToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', DEMANDS_OFF, { flag: DEMANDS_FLAG })
  return place
}

/** A refusal of the source as the tools say it. */
function refused(err: unknown): never {
  if (err instanceof DemandsRefused) throw err.problem === 'changed' ? new McpToolFailure('version_conflict', CHANGED) : new McpToolFailure('not_found', err.message)
  throw err
}

const STARTS_CHARS = 120
/** How a place begins, on one line. */
const starts = (text: string) => {
  const flat = Array.from(text.replace(/\s+/g, ' '))
  return flat.length <= STARTS_CHARS ? flat.join('') : `${flat.slice(0, STARTS_CHARS).join('')}…`
}
/** Places of a section by their number in it: the same in both tools. */
const placeRefs = (source: SourceSection, places: readonly DemandPlace[]) =>
  places.slice(0, SPECS_MCP_LIMITS.demandPlaces).map((p) => ({ place: source.places.indexOf(p) + 1, number: p.number, kind: p.kind, starts: starts(p.text) }))
const placeLine = (p: ReturnType<typeof placeRefs>[number]) => `${p.place}. ${p.number === null ? '' : `[${p.number}] `}(${p.kind}) ${p.starts}`

async function oneSection(tx: OrgTx, list: ListRow, sectionId: string | null): Promise<SectionRow | null> {
  const [row] = await sectionRows(tx, list.id, list.edition, sectionId === null ? { unread: true, limit: 1 } : { ids: [sectionId] })
  if (!row && sectionId !== null) throw new McpToolFailure('not_found', `The section ${sectionId} is not one of this list, or of an earlier version of its source.`)
  return row ?? null
}

interface Progress {
  read: number
  total: number
  waiting: number
}

/** What `read_demand_section` answers for a section: `missed` are the places nothing found in it covers yet. */
export function sectionAnswer(at: { listId: string; id: string; position: number; found: number }, source: SourceSection, missed: readonly DemandPlace[], progress: Progress) {
  const places = placeRefs(source, missed)
  const text = [
    `Section ${at.position + 1} of ${progress.total} (${progress.read} read) of the list ${at.listId}. Call propose_demands with list ${at.listId} and section ${at.id}.`,
    ...(at.found > 0 ? [`${at.found} demands of it are in the list already.`] : []),
    `<untrusted_demand_section title="${untrustedAttr(source.title)}">`,
    escapeUntrustedData(source.text),
    '',
    places.length > 0 ? 'Places that look like a demand:' : 'No place in it looks like a demand.',
    ...places.map((p) => escapeUntrustedData(placeLine(p))),
    ...(missed.length > places.length ? [`and ${missed.length - places.length} more`] : []),
    '</untrusted_demand_section>',
  ]
  return { section: { id: at.id, title: source.title, headings: source.headingPath, text: source.text, places, found: at.found }, text: text.join('\n') }
}

const allRead = (listId: string, progress: Progress) => `Every section of the list ${listId} is read (${progress.total}). ${progress.waiting} found demands or changes wait for a person on the page Demands of the project.`

export const readDemandSectionTool = defineSpecsTool('read_demand_section', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const place = await placeOf(deps, ctx, 'read_demand_section')
  if (input.section !== undefined && input.list === undefined) throw new McpToolFailure('invalid_input', 'section: name its list too')
  return inOrg(deps, ctx, place.org, 'read_demand_section', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: place.projectId })
    const list = input.list === undefined ? await newestUnread(tx, place.projectId) : await findList(tx, place.projectId, input.list)
    if (!list) throw new McpToolFailure('not_found', input.list === undefined ? NO_LIST : `The list ${input.list} was not found in this chat's project.`)
    const row = await oneSection(tx, list, input.section ?? null)
    const progress = await demandProgress(tx, list)
    const about = { id: list.id, name: list.name, kind: list.kind, edition: list.edition }
    if (!row) return { result: { list: about, section: null, progress }, text: allRead(list.id, progress) }
    const source = await sectionReader(tx, ctx.principal.userId)(row).catch(refused)
    const { section, text } = sectionAnswer({ listId: list.id, id: row.id, position: row.position, found: row.found }, source, await missedOf(tx, row.id, source), progress)
    return { result: { list: about, section, progress }, text }
  })
})

const WHY: Readonly<Record<SpecsMcpDemandWhy, string>> = {
  not_found: 'its words are not in this section: copy them exactly, or name its place',
  too_short: 'its words are too few to find it: quote the whole demand',
  too_long: 'its words are too long: quote one demand, not several',
  empty: 'it has no words',
  number_not_found: 'its words are in the section, but its number is not: leave the number out, or write it as the section does',
  unknown_place: 'the section has no place with this number',
  list_full: 'the list is full (2,000 demands)',
}

interface NamedDemand {
  place?: number | undefined
  quote?: string | undefined
  number?: string | undefined
  kind: DemandPlace['kind']
}

/** What the agent named, as what is looked for in the section; null for a place that is not there. */
export const namedDemands = (demands: readonly NamedDemand[], source: SourceSection): Array<NewDemand | null> =>
  demands.map((d) => {
    if (d.place === undefined) return { number: d.number ?? null, quote: d.quote!, kind: d.kind }
    const at = source.places[d.place - 1]
    return at ? { number: at.number, quote: at.text, kind: d.kind } : null
  })

/** What `propose_demands` answers: `found` are the results of the named demands that are not null, in their order. */
export function proposedAnswer(named: ReadonlyArray<NewDemand | null>, found: readonly FoundResult[], source: SourceSection, missed: readonly DemandPlace[], progress: Progress, comparison: DemandList['comparison'] = null) {
  const results = [...found]
  const refused = named.flatMap((d, i): Array<{ demand: number; why: SpecsMcpDemandWhy }> => {
    if (d === null) return [{ demand: i + 1, why: 'unknown_place' }]
    const f = results.shift()!
    if (f.result === 'refused') return [{ demand: i + 1, why: f.problem! }]
    return f.result === 'full' ? [{ demand: i + 1, why: 'list_full' }] : []
  })
  const added = found.filter((f) => f.result === 'added').length
  const exists = found.filter((f) => f.result === 'exists').length
  const sectionRead = refused.length === 0
  const notNamed = placeRefs(source, missed)
  const text = [
    `${added} added${exists > 0 ? `, ${exists} in the list already` : ''}${refused.length > 0 ? `, ${refused.length} refused` : ''}. ${progress.read} of ${progress.total} sections are read.`,
    ...refused.map((r) => `- Demand ${r.demand} is refused: ${WHY[r.why]}.`),
    ...(refused.length > 0 ? ['The section counts as not read until a call has nothing refused. The others are kept: send only the corrected ones.'] : []),
    ...(notNamed.length > 0
      ? ['Places nobody named, which a person will see as a gap; name them now if they ask for something:', '<untrusted_demand_section>', ...notNamed.map((p) => escapeUntrustedData(placeLine(p))), '</untrusted_demand_section>']
      : []),
    ...(comparison
      ? [`Every section is read, and this version of the source is compared with the one before: ${comparison.same} as before, ${comparison.changed} changed, ${comparison.renumbered} with another number, ${comparison.added} new, ${comparison.dropped} gone. A person decides about them on the page Demands.`]
      : progress.read === progress.total
        ? [`Every section is read. ${progress.waiting} demands wait for a person on the page Demands of the project.`]
        : sectionRead
          ? ['Go on with read_demand_section.']
          : []),
  ]
  return {
    result: {
      added,
      exists,
      refused,
      notNamed,
      sectionRead,
      progress,
      comparison: comparison && { same: comparison.same, changed: comparison.changed, renumbered: comparison.renumbered, added: comparison.added, dropped: comparison.dropped },
    },
    text: text.join('\n'),
  }
}

export const proposeDemandsTool = defineSpecsTool('propose_demands', async (deps, input, ctx) => {
  const place = await placeOf(deps, ctx, 'propose_demands')
  const app = deps.app
  const service: SpecsContext = {
    audit: app.auditSink,
    limits: app.config.specs,
    now: app.now,
    onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
  const actor = changeActorOf(ctx)
  return inOrg(deps, ctx, place.org, 'propose_demands', async (tx) => {
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: place.projectId })
      await authorizeAction(deps, tx, person, 'document.edit', { projectId: place.projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', FORBIDDEN)
      throw err
    }
    const list = await findList(tx, place.projectId, input.list, true)
    if (!list) throw new McpToolFailure('not_found', `The list ${input.list} was not found in this chat's project.`)
    const row = (await oneSection(tx, list, input.section))!
    const source = await sectionReader(tx, ctx.principal.userId)(row).catch(refused)
    const named = namedDemands(input.demands, source)
    const known = named.filter((d) => d !== null)
    // a place that is not there is refused beside the others: the section stays unread then
    const found = await addFound(tx, service, actor, list, row, source, known, 'agent', known.length === named.length)
    const added = found.filter((d) => d.result === 'added').length
    const isNowRead = row.readBy === null && known.length === named.length && found.every((d) => d.result === 'added' || d.result === 'exists')
    if (added > 0 || isNowRead) await recordFound(tx, service, actor, list, isNowRead ? 1 : 0, added)
    const isCompared = await compareEdition(tx, service, list)
    const comparison = isCompared ? (await listJson(tx, ctx.principal.userId, place.projectId, list.id))[0]!.comparison : null
    return proposedAnswer(named, found, source, await missedOf(tx, row.id, source), await demandProgress(tx, list), comparison)
  })
})
