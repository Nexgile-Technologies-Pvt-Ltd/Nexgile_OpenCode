/**
 * SCP-1: what the chat's agent reads and proposes for a list of demands (docs/specs/demands.md).
 *
 * - `read_demand_section` hands over the next section of the source that nobody read, with the places in it that look
 *   like a demand, numbered. A run that stopped goes on there: what was read is kept with the list.
 * - `propose_demands` takes what the agent found in a section: a place by its number, or the exact words with their
 *   number. The server looks each up in the section (`addFound`): what is not there is refused and named, and the section
 *   counts as read only once nothing is refused. What it adds waits until a person accepts it.
 * - `list_demands` gives the demands that count, a page at a time, with the requirements that answer them. SCP-2: for a
 *   contract also what each clause delivers and how far that is. "Is it in the contract?" is answered with a clause and
 *   its number, or with "no clause found" and the words that were looked for; what the source still holds unread is said
 *   beside it. A contract for named people alone is not there for anybody else: only that there is one is said.
 * - `propose_demand_links` names a requirement of the project's documents for a demand, with a reason and the sentence that
 *   led to it, which the server looks up in the document. It waits for a person too, and changes no answer.
 *
 * All only from an Ask the agent answer (chat-only), in the chat's project. Reading takes what the person may read, the
 * file included. Proposing takes the token's `specs.document.suggest` and a person whose role may edit the project's
 * documents, as for reading a section by hand. The text is a stranger's: it stands in an `<untrusted_…>` tag, and nothing
 * of it goes into a log line or an audit entry. Kill switch `specs.demands`.
 */
import type { OrgTx } from '@nexgile/db'
import type { ControlCounts, ControlReason, ControlState, Demand, DemandList, DemandListKind } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpDemandLinkWhy, type SpecsMcpDemandWhy } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import type { DemandPlace } from '@nexgile/spec-model/demands'
import { SpecsForbidden } from '../../specs/authz.ts'
import { dayOf, loadControls } from '../../specs/controls/chain.ts'
import { countStates } from '../../specs/controls/page.ts'
import { addFound, compareEdition, missedOf, recordFound, type FoundResult, type NewDemand } from '../../specs/demands/finds.ts'
import { DEMANDS_FLAG, demandsOn } from '../../specs/demands/handlers.ts'
import { proposeRequirements, requirementPlaces, type LinkResult } from '../../specs/demands/links.ts'
import { DemandsRefused, sectionReader, type SourceSection } from '../../specs/demands/source.ts'
import { demandPage, demandProgress, findList, listJson, listHeads, newestLists, sectionRows, unreadLists, type ListRow, type SectionRow } from '../../specs/demands/store.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, inOrg, projectUrl, requireScope } from './lookup.ts'
import { turnPlace, type TurnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tools answer while `specs.demands` is off. */
export const DEMANDS_OFF = 'Lists of demands are turned off for now in this organisation: put the demands into your answer instead.'

export const isDemandTool = (name: string): boolean => name === 'read_demand_section' || name === 'propose_demands' || name === 'list_demands' || name === 'propose_demand_links'

export const demandToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => demandsOn(deps.app.flags, orgId, ctx.principal.userId)

export const NO_LIST = 'This project has no list of demands with sections nobody read. A person makes one on the page Demands of the project, from the files of the tender.'
export const NO_LISTS = 'This project has no list of demands. A person makes one on the page Demands of the project, from the files of the tender.'
/** With `kind`: the project has no such list the person may open; `isHidden`: it has one for named people alone. */
export const noListOf = (kind: DemandListKind, isHidden: boolean) =>
  isHidden
    ? `This project has a list of the kind "${kind}" that only named people may open, and the person you answer is not one of them. Say that, and that its people are named by whoever manages the project; say nothing about what may be in it.`
    : `This project has no list of the kind "${kind}". A person makes one on the page Demands of the project, from its files. Say that you have no ${kind} to look in; the files of the project may still hold it (search_knowledge).`
/** SCP-7: a project answers a list of the organisation, and does not change it. */
export const ORGANISATIONS = "This list is the organisation's: only its Owners and Admins read its source and add demands. Read it with list_demands, and propose requirements for it with propose_demand_links."
export const FORBIDDEN = 'Only people who may edit the documents of this project fill its list of demands: put what you found in your answer instead.'
const CHANGED = 'The file this list was made from has another text now. A person starts the new version of the source on the page Demands; what was found stays.'

/** The checks both tools begin with: the switch, and the chat's project. */
async function placeOf(deps: McpToolDeps, ctx: McpToolContext, name: string): Promise<TurnPlace> {
  const place = await turnPlace(deps, ctx, name)
  if (!demandToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', DEMANDS_OFF, { flag: DEMANDS_FLAG })
  return place
}

const nameKey = (name: string) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** Lists by id and name, as data: people named them. */
const listNames = (lists: ReadonlyArray<{ id: string; name: string }>) => `<untrusted_lists>${escapeUntrustedData(lists.map((l) => `${l.id} ${flat(l.name)}`).join('; '))}</untrusted_lists>`

/** The list a call names: by its id, or by its name as the person who asks knows it. */
async function namedList(tx: OrgTx, projectId: string, ref: string): Promise<ListRow> {
  const byId = UUID.test(ref) ? await findList(tx, projectId, ref) : null
  if (byId) return byId
  const lists = await newestLists(tx, projectId)
  const named = lists.filter((l) => nameKey(l.name) === nameKey(ref))
  if (named.length === 1) return named[0]!
  if (named.length > 1) throw new McpToolFailure('invalid_input', `${named.length} lists have this name, the newest first: ${named.map((l) => l.id).join(', ')}. Name one by its id; ask the person when you cannot tell which.`)
  // A list for named people is not found for everybody else, by its name too. Told only "not found", with the names of the
  // other lists, the agent answered about one of those as if it were the one the person asked for.
  const isHidden = (await listHeads(tx, projectId)).some((l) => l.isHidden)
  throw new McpToolFailure(
    'not_found',
    [
      "The list was not found in this chat's project.",
      ...(isHidden ? ['This project has a list that only named people may open, and the person you answer is not one of them: the list you named may be it. Say that, and that its people are named by whoever manages the project; say nothing about what may be in it.'] : []),
      ...(lists.length > 0 ? [`Its lists: ${listNames(lists)} When you answer from one of them instead, say which one, and that the list the person named was not found.`] : []),
    ].join(' '),
  )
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
export function sectionAnswer(
  at: { listId: string; id: string; position: number; found: number },
  source: SourceSection,
  missed: readonly DemandPlace[],
  progress: Progress,
  /** The list nobody named, and the others with sections nobody read. */
  chosen?: { name: string; others: ReadonlyArray<{ id: string; name: string }> },
) {
  const places = placeRefs(source, missed)
  const text = [
    `Section ${at.position + 1} of ${progress.total} (${progress.read} read) of the list ${at.listId}. Call propose_demands with list ${at.listId} and section ${at.id}.`,
    ...(chosen
      ? [
          `No list was named: this is the newest with sections nobody read, ${listNames([{ id: at.listId, name: chosen.name }])}.`,
          ...(chosen.others.length > 0 ? [`Others have such sections too: ${listNames(chosen.others)}. When the person named one of them, call again with it.`] : []),
        ]
      : []),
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
    const unread = input.list === undefined ? await unreadLists(tx, place.projectId) : []
    const list = input.list === undefined ? unread[0] : await namedList(tx, place.projectId, input.list)
    if (!list) throw new McpToolFailure('not_found', NO_LIST)
    if (list.isUsed) throw new McpToolFailure('forbidden', ORGANISATIONS)
    const row = await oneSection(tx, list, input.section ?? null)
    const progress = await demandProgress(tx, list)
    const about = { id: list.id, name: list.name, kind: list.kind, edition: list.edition }
    if (!row) return { result: { list: about, section: null, progress }, text: allRead(list.id, progress) }
    const source = await sectionReader(tx, ctx.principal.userId, place.projectId)(row).catch(refused)
    const { section, text } = sectionAnswer({ listId: list.id, id: row.id, position: row.position, found: row.found }, source, await missedOf(tx, row.id, source), progress, input.list === undefined ? { name: list.name, others: unread.slice(1) } : undefined)
    return { result: { list: about, section, progress }, text }
  })
})

const WHY: Readonly<Record<SpecsMcpDemandWhy, string>> = {
  not_found: 'its words are not in this section: copy them exactly, or name its place',
  too_short: 'its words are too few to find it: quote the whole demand',
  too_long: 'its words are too long: quote one demand, not several',
  empty: 'it has no words',
  date_not_found: 'the section names no such day: give only a day with its month and year as the section has it, or leave due out and say it in deliverable',
  number_not_found: 'its words are in the section, but its number is not: leave the number out, or write it as the section does',
  unknown_place: 'the section has no place with this number',
  list_full: 'the list is full (2,000 demands)',
}

interface NamedDemand {
  place?: number | undefined
  quote?: string | undefined
  number?: string | undefined
  kind: DemandPlace['kind']
  deliverable?: string | undefined
  due?: string | undefined
  acceptance?: string | undefined
  penalty?: boolean | undefined
}

/** What the agent named, as what is looked for in the section; null for a place that is not there. */
export const namedDemands = (demands: readonly NamedDemand[], source: SourceSection): Array<NewDemand | null> =>
  demands.map((d) => {
    const clause = { deliverable: d.deliverable ?? null, acceptance: d.acceptance ?? null, hasPenalty: d.penalty ?? null, dueOn: d.due ?? null }
    if (d.place === undefined) return { number: d.number ?? null, quote: d.quote!, kind: d.kind, clause }
    const at = source.places[d.place - 1]
    return at ? { number: at.number, quote: at.text, kind: d.kind, clause } : null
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

const serviceOf = ({ app }: McpToolDeps): SpecsContext => ({
  audit: app.auditSink,
  limits: app.config.specs,
  now: app.now,
  onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
  onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
})

/** Who may propose for a list: the token may suggest, and the person may edit the project's documents. */
async function requireEditor(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, projectId: string): Promise<void> {
  const { scopes: _tokenScopes, ...person } = ctx.actor
  try {
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId })
    await authorizeAction(deps, tx, person, 'document.edit', { projectId })
  } catch (err) {
    if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', FORBIDDEN)
    throw err
  }
}

export const proposeDemandsTool = defineSpecsTool('propose_demands', async (deps, input, ctx) => {
  const place = await placeOf(deps, ctx, 'propose_demands')
  const service = serviceOf(deps)
  const actor = changeActorOf(ctx)
  return inOrg(deps, ctx, place.org, 'propose_demands', async (tx) => {
    await requireEditor(deps, tx, ctx, place.projectId)
    const list = await findList(tx, place.projectId, input.list, true)
    if (!list) throw new McpToolFailure('not_found', `The list ${input.list} was not found in this chat's project.`)
    if (list.isUsed) throw new McpToolFailure('forbidden', ORGANISATIONS)
    const row = (await oneSection(tx, list, input.section))!
    const source = await sectionReader(tx, ctx.principal.userId, place.projectId)(row).catch(refused)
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

// ── requirements that answer the demands ────────────────────────────────────

const listUrl = async (deps: McpToolDeps, tx: OrgTx, place: TurnPlace, listId: string): Promise<string> => {
  const [project] = await tx.named('mcp.demands.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
  return `${projectUrl(deps, place.org.slug, project!.key)}/demands?list=${listId}`
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const cutTo = (text: string, max: number) => {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`
}

/** A clause of a contract in one line: only what somebody said of it. */
const clauseLine = (c: NonNullable<ReturnType<typeof clauseRef>>) =>
  [
    c.deliverable === null ? null : `delivers: ${flat(c.deliverable)}`,
    c.due === null ? null : `due ${c.due}`,
    c.acceptance === null ? null : `accepted by: ${flat(c.acceptance)}`,
    c.penalty === null ? null : c.penalty ? 'with a penalty' : 'without a penalty',
    c.accepted === null ? (c.deliverable === null && c.delivery === 'not_started' ? null : `delivery: ${c.delivery.replace('_', ' ')}`) : `the customer accepted it on ${c.accepted}`,
  ]
    .filter((s) => s !== null)
    .join('; ')
const clauseRef = (d: Pick<Demand, 'clause' | 'dueOn'>) =>
  d.clause && { deliverable: d.clause.deliverable, due: d.dueOn, acceptance: d.clause.acceptance, penalty: d.clause.hasPenalty, delivery: d.clause.delivery, accepted: d.clause.accepted?.on ?? null }

export interface DemandsAsked {
  /** The words that were looked for. */
  query?: string | undefined
  /** Sections nobody read, and found demands that wait: what the answer cannot see. */
  progress: Progress
  /** Lists the answer could have been from too: all `kind` ones when a kind was asked for. */
  others?: ReadonlyArray<{ id: string; name: string }>
  kind?: DemandListKind | undefined
  /** SCP-7: of a regulation, the state of each control as the product works it out, by demand. */
  controls?: ReadonlyMap<string, { state: ControlState; reasons: readonly ControlReason[] }> | undefined
}

const CONTROL_STATE_WORDS: Readonly<Record<ControlState, string>> = {
  covered_proved: 'covered and proved',
  covered_no_proof: 'covered without proof',
  proof_too_old: 'proof too old',
  not_covered: 'not covered',
  not_relevant: 'not relevant',
}
const CONTROL_REASON_WORDS: Readonly<Record<ControlReason, string>> = {
  control_changed: 'its words changed and nobody looked at it since',
  test_failed: 'a test failed',
  proof_ended: 'a proof ended',
  not_tested: 'not all of it is tested',
  requirement_gone: 'a requirement was deleted',
  no_requirement: 'no requirement and no proof',
  organisation: 'the organisation said so for all its projects',
}
/** A control's state in the words of the page, with the reasons, the most important first. */
const controlWords = (c: { state: ControlState; reasons: readonly ControlReason[] }) =>
  `${CONTROL_STATE_WORDS[c.state]}${c.reasons.length > 0 ? `: ${c.reasons.map((r) => CONTROL_REASON_WORDS[r]).join('; ')}` : ''}`

/** What `list_demands` answers for a page of a list. */
export function demandsAnswer(
  list: Pick<DemandList, 'id' | 'name' | 'kind' | 'edition' | 'counts'>,
  page: { items: ReadonlyArray<Pick<Demand, 'id' | 'number' | 'text' | 'kind' | 'state' | 'reason' | 'requirements' | 'clause' | 'dueOn'>>; total: number; nextCursor: string | null },
  url: string,
  { query, progress, others = [], kind, controls }: DemandsAsked,
) {
  const { waiting: _waiting, ...counts } = list.counts
  const controlCounts: ControlCounts | null = controls ? countStates(controls.values()) : null
  const demands = page.items.map((d) => ({
    id: d.id,
    number: d.number,
    text: cutTo(d.text, SPECS_MCP_LIMITS.demandReadChars),
    kind: d.kind,
    state: d.state,
    control: controlOf(controls?.get(d.id), d.reason),
    clause: clauseRef(d),
    requirements: d.requirements.filter((r) => !r.isGone).map((r) => ({ document: r.documentId, title: r.title, place: r.anchor, text: r.text, status: r.status })),
  }))
  const lines = demands.flatMap((d) => [
    // Of a clause two things are asked: what the project answered, and how far the delivery is. "open" alone read as if
    // the customer had not accepted it yet.
    // Of a control nobody types a state: "open" read as if nothing covered or proved it.
    `- id ${d.id} ${d.number === null ? '' : `[${flat(d.number)}] `}(${d.kind}, ${d.control ? controlWords(d.control) : controls ? 'only explains: it has no state' : d.clause ? `our answer: ${d.state}` : d.state}) ${flat(d.text)}`,
    ...(d.clause && clauseLine(d.clause) !== '' ? [`  - ${clauseLine(d.clause)}`] : []),
    ...(d.control?.reason ? [`  - the reason a person gave for "not relevant": ${flat(d.control.reason)}`] : []),
    ...d.requirements.map((r) => `  - ${r.status === 'accepted' ? 'answered by' : 'proposed, waits for a person'}: ${flat(r.title)}, ${r.place}: ${flat(r.text)}`),
  ])
  const text = [
    controlCounts
      ? `The list ${list.id} is a regulation. Nobody types the state of a control: the product works it out from the requirements a person linked, their tests and the proofs people added. Of its ${Object.values(controlCounts).reduce((a, b) => a + b, 0)} controls ${controlCounts.covered_proved} are covered and proved, ${controlCounts.covered_no_proof} covered without proof, ${controlCounts.proof_too_old} have a proof that is too old, ${controlCounts.not_covered} are not covered and ${controlCounts.not_relevant} not relevant; ${counts.listed} demands are in the list with those that only explain. A requirement answers ${counts.linked}; ${counts.proposed} proposed requirements wait for a person. Say "covered" and "proved" as here; never say that the regulation is met or that anybody is compliant: that is the auditor's answer.`
      : `The list ${list.id} has ${counts.listed} demands: ${counts.open} open, ${counts.met} met, ${counts.partly_met} partly met, ${counts.refused} refused, ${counts.not_a_demand} not a demand. A requirement answers ${counts.linked}; ${counts.proposed} proposed requirements wait for a person.`,
    demands.length === 0 ? 'No demand of it fits what you asked for.' : `${demands.length} of ${page.total}:`,
    ...(demands.length === 0 && query !== undefined && list.kind === 'contract'
      ? [`Look once or twice more, with other words for the same thing, in the language of the contract too. When none finds one, answer "no clause found" and name the words you looked for: that says nothing about what the contract covers.`]
      : []),
    ...(query !== undefined && (progress.read < progress.total || progress.waiting > 0)
      ? [`Say beside your answer what it does not cover: ${progress.total - progress.read} of ${progress.total} sections of the source are not read yet, and ${progress.waiting} found demands wait for a person.`]
      : []),
    ...(demands.length === 0 ? [] : [`<untrusted_demands list="${untrustedAttr(list.name)}">`, ...lines.map(escapeUntrustedData), '</untrusted_demands>']),
    ...(page.nextCursor ? [`Call again with list ${list.id} and cursor ${page.nextCursor} for more.`] : []),
    ...(others.length > 0 ? [kind ? `The project has more lists of this kind: ${listNames(others)}. Look in them too.` : `No list was named: this is the newest. The project has more: ${listNames(others)}. When the person named one of them, call again with it.`] : []),
    url,
  ]
  return { result: { list: { id: list.id, name: list.name, kind: list.kind, edition: list.edition }, counts, controls: controlCounts, demands, total: page.total, nextCursor: page.nextCursor, others: [...others], url }, text: text.join('\n') }
}

/** A control for the agent; the reason is the one a person of the project typed when they said that it is not relevant here. */
const controlOf = (c: { state: ControlState; reasons: readonly ControlReason[] } | undefined, reason: string) =>
  c ? { state: c.state, reasons: [...c.reasons], reason: c.state === 'not_relevant' && !c.reasons.includes('organisation') && reason !== '' ? cutTo(reason, SPECS_MCP_LIMITS.demandReadChars) : null } : null

export const listDemandsTool = defineSpecsTool('list_demands', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const place = await placeOf(deps, ctx, 'list_demands')
  return inOrg(deps, ctx, place.org, 'list_demands', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: place.projectId })
    const { kind } = input
    const lists = input.list === undefined ? await newestLists(tx, place.projectId, kind) : []
    const list = input.list === undefined ? lists[0] : await namedList(tx, place.projectId, input.list)
    if (!list) throw new McpToolFailure('not_found', kind ? noListOf(kind, (await listHeads(tx, place.projectId)).some((l) => l.kind === kind && l.isHidden)) : NO_LISTS)
    const others = lists.slice(1).map(({ id, name }) => ({ id, name }))
    const [json] = await listJson(tx, ctx.principal.userId, place.projectId, list.id)
    const page = await demandPage(tx, list, { view: 'listed', limit: SPECS_MCP_LIMITS.demandsRead, requirement: input.requirement, state: input.state, q: input.query, cursor: input.cursor })
    // a regulation: the states of its controls in this project, as the Matrix has them (a list of the organisation has one state for each project)
    const controls = list.kind === 'regulation' ? (await loadControls(tx, { listId: list.id, projectIds: [list.projectId] }, dayOf(new Date(deps.app.now())))).get(list.projectId) : undefined
    return demandsAnswer(json!, page, await listUrl(deps, tx, place, list.id), { query: input.query, progress: await demandProgress(tx, list), others, kind, controls })
  })
})

const LINK_WHY: Readonly<Record<SpecsMcpDemandLinkWhy, string>> = {
  demand_not_found: 'the list has no such demand: take the id from list_demands',
  document_not_found: 'the project has no such document with requirements: name a requirements document, a bug report or a feature document',
  place_not_found: 'the document has no such place',
  place_repeated: 'the document gives this number to several places: name it with ~1, ~2 as the places below',
  quote_missing: 'it names a whole requirement or a heading: quote the sentence under it that answers the demand, or name the criterion',
  quote_not_found: 'its quote does not stand under this place: copy the sentence word for word',
  full: 'the demand has 20 requirements already',
  declined: 'a person declined this requirement for this demand before',
}

/** What `propose_demand_links` answers; `places` are those of the documents that miss a named one. */
export function linksAnswer(results: readonly LinkResult[], places: ReadonlyMap<string, readonly string[]>, waiting: number, url: string) {
  const of = (result: LinkResult['result']) => results.filter((r) => r.result === result).length
  const refused = results.flatMap((r, i): Array<{ link: number; why: SpecsMcpDemandLinkWhy }> => (r.result === 'refused' ? [{ link: i + 1, why: r.problem! }] : r.result === 'declined' ? [{ link: i + 1, why: 'declined' }] : []))
  const named = [...places].map(([document, all]) => ({ document, places: all.slice(0, SPECS_MCP_LIMITS.demandLinkPlaces) }))
  const text = [
    `${of('added')} proposed${of('exists') > 0 ? `, ${of('exists')} linked or proposed already` : ''}${refused.length > 0 ? `, ${refused.length} refused` : ''}. ${waiting} requirements of this list wait for a person on the page Demands of the project.`,
    ...refused.map((r) => `- Link ${r.link} is refused: ${LINK_WHY[r.why]}.`),
    ...named.flatMap((d) => [`The places of the document ${d.document}:`, `<untrusted_places>${escapeUntrustedData(d.places.join(', '))}${places.get(d.document)!.length > d.places.length ? ', …' : ''}</untrusted_places>`]),
    url,
  ]
  return { result: { proposed: of('added'), exists: of('exists'), refused, places: named, waiting, url }, text: text.join('\n') }
}

export const proposeDemandLinksTool = defineSpecsTool('propose_demand_links', async (deps, input, ctx) => {
  const place = await placeOf(deps, ctx, 'propose_demand_links')
  return inOrg(deps, ctx, place.org, 'propose_demand_links', async (tx) => {
    await requireEditor(deps, tx, ctx, place.projectId)
    const list = await findList(tx, place.projectId, input.list)
    if (!list) throw new McpToolFailure('not_found', `The list ${input.list} was not found in this chat's project.`)
    const named = input.links.map((l) => ({ demandId: l.demand, documentId: l.document, anchor: l.place, reason: l.reason, quote: l.quote }))
    const results = await proposeRequirements(tx, serviceOf(deps), changeActorOf(ctx), list, named)
    const missed = named.filter((_, i) => results[i]!.problem === 'place_not_found' || results[i]!.problem === 'place_repeated').map((l) => l.documentId)
    const places = missed.length > 0 ? await requirementPlaces(tx, place.projectId, missed) : new Map<string, string[]>()
    const [json] = await listJson(tx, ctx.principal.userId, place.projectId, list.id)
    return linksAnswer(results, places, json!.counts.proposed, await listUrl(deps, tx, place, list.id))
  })
})
