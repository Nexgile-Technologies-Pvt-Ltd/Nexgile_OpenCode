/** One entry of the map as a person reviews it (ONT-6): what it says, where it comes from, what is open, and why the reader cannot approve it. */
import type { OrgTx } from '@nexgile/db'
import type { EntryKind } from '@nexgile/agent-ontology'
import { exampleProblems } from '@nexgile/agent-ontology/checks'
import { REFERENCES, aloneBecause, diffContents, fieldOf, riskOf, variantOfEntry, withKnown, type EntryContent, type FieldChange, type MapEntry, type OpenPoint } from '@nexgile/agent-ontology/entry'
import { namedIn } from '@nexgile/agent-spec/asked'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { checkRowsOfRoles } from '@nexgile/agent-spec/places'
import { checkRule, headsOf, partOfId, wholeRuleOf, withOnly } from '@nexgile/agent-spec/tables'
import { isObjectNumber, PACKAGE_PARTS, readPart, type BusinessObject, type PackageExample, type PackageNumber, type Rule, type Source } from '@nexgile/agent-spec/schema'
import {
  STUDIO_MAP_LIMITS as L, type OrgRole, type StudioMapDecides, type StudioMapBlock, type StudioMapChange, type StudioMapDecision, type StudioMapEntry, type StudioMapKey, type StudioMapPoint, type StudioMapProblem, type StudioMapSource, type StudioPerson,
} from '@nexgile/platform-client'
import { standingOfRow } from '../../authz/own-roles.ts'
import { type Standing } from '../../authz/policy.ts'
import { allowsInProject, studioProjectGrant, type ProjectStanding } from '../../authz/studio-project.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { person } from '../projects/store.ts'
import { fileOf, partOfKind } from './catch-up.ts'
import { approvalsOf, decisionsOf, linksAmong, readEntries, readEntry, sourceNames, stateOf, type GivenApproval, type MapRow } from './store.ts'

/** The person who looks at the map, or decides. */
export interface Caller extends ProjectStanding {
  userId: string
  /** The address with which this person signs in: `person:mia@acme.test` in a package. Null when they have none. */
  email: string | null
}

export const mayDecide = (one: ProjectStanding): boolean => allowsInProject(one, 'studio.entry.approve')

/**
 * What this person may decide about an entry. Whoever may approve entries may decide about all of them. Besides, the approved basis of a table with
 * variants names who approves each variant, and this person may decide about that one and about nothing else. What the file says now does not count:
 * anybody who may edit could write themselves into it.
 */
export async function decides(tx: OrgTx, projectId: string, { kind, id }: StudioMapKey, caller: Caller): Promise<StudioMapDecides> {
  if (mayDecide(caller)) return 'all'
  if (kind !== 'variant' || !allowsInProject(caller, 'studio.project.view')) return 'nothing'
  const { rule, variant } = partOfId(id)!
  const row = await readEntry(tx, projectId, { kind: 'rule', id: rule })
  const owner = row && !row.removed ? ownerInBasis(row.entry, variant) : undefined
  return owner !== undefined && (await ownerPersonOf(tx, projectId, owner))?.id === caller.userId ? 'variant' : 'nothing'
}

/** The person whom the basis that somebody approved names for this variant. A role says nothing here: only a Runtime knows who has it. */
function ownerInBasis({ state, content, inUse }: MapEntry, variant: string): string | undefined {
  const basis = state === 'approved' ? content : inUse?.content
  const owner = basis && headsOf(basis).find((head) => head.id === variant)?.owner
  return typeof owner === 'string' && owner.startsWith('person:') ? owner : undefined
}

export async function callerOf(tx: OrgTx, userId: string, standing: ProjectStanding): Promise<Caller> {
  const [row] = await tx.named('studio.map.caller')<{ email: string | null }>`select primary_email::text as email from users where id = ${userId}`
  return { ...standing, userId, email: row?.email ?? null }
}

/** How a package names this person. An address with a character that a package does not take is replaced by the id. */
export const nameInPackage = ({ email, userId }: Pick<Caller, 'email' | 'userId'>): `person:${string}` =>
  `person:${email && /^[A-Za-z0-9][A-Za-z0-9._%+@-]{0,253}$/.test(email) ? email.toLowerCase() : userId}`

export interface OwnerPerson extends ProjectStanding {
  id: string
  name: string | null
}

/** The member of the organisation that `person:…` names, with their right on the project, or null when there is none (any more). */
export async function ownerPersonOf(tx: OrgTx, projectId: string, owner: string): Promise<OwnerPerson | null> {
  const name = owner.slice('person:'.length)
  const [row] = await tx.named('studio.map.owner')<{ id: string; name: string | null; who: Standing }>`
    select u.id, u.display_name as name, ${standingOfRow(tx)} as who from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and (lower(u.primary_email::text) = lower(${name}) or u.id::text = lower(${name}))`
  return row ? { ...row.who, id: row.id, name: row.name, studioProject: await studioProjectGrant(tx, projectId, row.id, row.who) } : null
}

/** The first day that is over nowhere on earth: an entry is refused as past only when its last day is over for everybody. */
export const earliestToday = (now: number): string => new Date(now - 12 * 3_600_000).toISOString().slice(0, 10)

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const sourcesIn = (content: EntryContent): Source[] => (Array.isArray(content.source) ? content.source : content.source === undefined ? [] : [content.source]).filter(isGroup)

const asProblems = (problems: readonly { path: readonly (string | number)[]; message: string }[]): StudioMapProblem[] => problems.slice(0, L.problems).map(({ path, message }) => ({ path: path.map(String), message }))

/**
 * What keeps an entry from being complete: by the format of its file, and for a number, the rows that a role sees and the query of an example by
 * the columns that they name, because a database would find that only when somebody asks. `project`: for the object of a number.
 */
export async function problemsOf(tx: OrgTx, projectId: string, { kind, content }: Pick<MapEntry, 'kind' | 'content'>): Promise<StudioMapProblem[]> {
  if (kind === 'variant') return problemsOfVariant(tx, projectId, content)
  // of a table with variants, what each of them says is looked at with it, and not with the basis
  const whole = kind === 'rule' ? wholeRuleOf(content, () => null) : content
  const read = readPart(PACKAGE_PARTS[partOfKind(kind)].schema, { ...whole, state: 'draft' })
  if (!read.ok) return asProblems(read.problems)
  if (kind === 'object') return asProblems(checkRowsOfRoles(read.value as BusinessObject).filter(({ severity }) => severity === 'error'))
  if (kind === 'example') return asProblems(exampleProblems(read.value as PackageExample, await entriesNamedIn(tx, projectId, (read.value as PackageExample).query), new Date().toISOString().slice(0, 10)))
  if (kind !== 'number') return []
  const number = read.value as PackageNumber
  const wrong = (message: string) => [{ path: ['object'], message }]
  if (!isObjectNumber(number)) {
    const [thing] = await readEntries(tx, projectId, [{ kind: 'thing', id: number.thing! }])
    return thing && !thing.removed ? [] : asProblems([{ path: ['thing'], message: `The map has no thing "${number.thing}".` }])
  }
  const [row] = await readEntries(tx, projectId, [{ kind: 'object', id: number.object }])
  if (!row || row.removed) return wrong(`The map has no business object "${number.object}".`)
  const object = readPart(PACKAGE_PARTS.objects.schema, { ...row.entry.content, state: 'draft' })
  if (!object.ok) return wrong(`Something is missing in the business object "${number.object}", so nobody can work out a number over its rows.`)
  const table = object.value as BusinessObject
  if (!table.questions) return wrong(`Agents are not asked about the business object "${number.object}" yet. Say there in which database it lies, and which rows each role sees.`)
  return asProblems(checkNumber(number, table).problems.filter(({ severity }) => severity === 'error'))
}

/** What is wrong with a variant beside the basis as it is now, and nothing that is wrong with the basis or with another variant. */
async function problemsOfVariant(tx: OrgTx, projectId: string, content: EntryContent): Promise<StudioMapProblem[]> {
  const { rule: id, variant } = partOfId(content.id)!
  const rule = await readEntry(tx, projectId, { kind: 'rule', id })
  if (!rule || rule.removed) return [{ path: ['rule'], message: `The map has no rule "${id}".` }]
  if (!headsOf(rule.entry.content).some((head) => head.id === variant)) return [{ path: ['rule'], message: `The table "${titleOf(rule.entry)}" has no variant "${variant}" any more.` }]
  const read = readPart(PACKAGE_PARTS.rules.schema, { ...withOnly(rule.entry.content, variantOfEntry({ content, state: 'draft' })), state: 'draft' })
  // a cell in a row that the basis no longer has is written well, and holds nowhere
  const problems = read.ok ? checkRule(read.value as Rule).errors : read.problems
  const inIt = ['table', 'variants', 'of', '0']
  return asProblems(problems.filter(({ path }) => inIt.every((part, index) => String(path[index]) === part)).map((one) => ({ ...one, path: one.path.slice(inIt.length) })))
}

/** The tables and numbers that a query names, and the links between these tables. */
export async function entriesNamedIn(tx: OrgTx, projectId: string, query: string): Promise<MapEntry[]> {
  const ids = [...namedIn(query)].map((name) => name.replaceAll('_', '-'))
  const named = (await readEntries(tx, projectId, ids.flatMap((id) => [{ kind: 'object', id }, { kind: 'number', id }] as const))).filter(({ removed }) => !removed)
  // a number is worked out over the rows of a table that the query does not have to name
  const others = named.flatMap(({ entry }) => (entry.kind === 'number' && typeof entry.content.object === 'string' && !ids.includes(entry.content.object) ? [entry.content.object] : []))
  const tables = others.length === 0 ? [] : (await readEntries(tx, projectId, others.map((id) => ({ kind: 'object', id })))).filter(({ removed }) => !removed)
  const all = [...named, ...tables].map(({ entry }) => entry)
  const links = await linksAmong(tx, projectId, all.flatMap(({ kind, content }) => (kind === 'object' ? [content.id] : [])))
  return [...all, ...links.map(({ entry }) => entry)]
}

/** How many people have to approve this entry. */
export const neededFor = (entry: Pick<MapEntry, 'kind' | 'content'>, peopleForFinal: number): number => (entry.kind === 'action' && entry.content.effect === 'final' ? peopleForFinal : 1)

/** One place among those who approve an entry is its owner's, when it belongs to a person. The others are for everybody with the right. */
const isForOthers = (owner: OwnerPerson, { given, needed }: { given: readonly GivenApproval[]; needed: number }): boolean => given.some(({ personId }) => personId === owner.id) || given.length + 1 < needed

/** What stops this person from approving the entry, the most important first. `ruleFirst`: this variant waits for its rule (`waitsForRule`). */
export function blocksOf(
  row: MapRow, caller: Caller, now: { today: string; problems: readonly StudioMapProblem[]; owner: OwnerPerson | null; given: readonly GivenApproval[]; needed: number; decides: StudioMapDecides; ruleFirst: boolean },
): StudioMapBlock[] {
  const { kind, content } = row.entry
  const blocks: StudioMapBlock[] = []
  if (now.decides === 'nothing') blocks.push('no_right')
  if (row.removed || row.entry.state === 'approved') return [...blocks, 'nothing_to_approve']
  if (typeof content.owner !== 'string') blocks.push('no_owner')
  else if (content.owner.startsWith('person:')) {
    if (!now.owner) blocks.push('owner_left')
    else if (kind !== 'variant' && !mayDecide(now.owner)) blocks.push('owner_may_not')
    else if (now.owner.id !== caller.userId && !isForOthers(now.owner, now)) blocks.push('other_owner')
  }
  if (kind !== 'variant' && sourcesIn(content).length === 0) blocks.push('no_source')
  if (now.ruleFirst) blocks.push('rule_first')
  // the owner and the source are said above, in words of their own
  if (row.digest === null || now.problems.some(({ path }) => path[0] !== 'owner' && path[0] !== 'source') || (now.problems.length > 0 && !blocks.some((block) => block === 'no_owner' || block === 'no_source'))) blocks.push('not_complete')
  const until = isGroup(content.valid) ? content.valid.until : undefined
  if (typeof until === 'string' && until < now.today) blocks.push('last_day_is_over')
  if (now.given.some(({ personId }) => personId === caller.userId)) blocks.push('you_did')
  return blocks
}

/**
 * Whether a variant waits for the approval of its rule. Its rule is not in the package yet, so there is no file for it. Or its owner may not approve
 * entries: then only the approved basis lets them decide about this one, and it does not name them yet.
 */
export async function waitsForRule(tx: OrgTx, projectId: string, { kind, content }: MapEntry, owner: OwnerPerson | null): Promise<boolean> {
  if (kind !== 'variant') return false
  const { rule: id, variant } = partOfId(content.id)!
  const rule = await readEntry(tx, projectId, { kind: 'rule', id })
  if (!rule || rule.removed || !rule.inPackage) return true
  if (!owner || mayDecide(owner)) return false
  const named = ownerInBasis(rule.entry, variant)
  return named === undefined || (await ownerPersonOf(tx, projectId, named))?.id !== owner.id
}

/** The last line of the note in the file when several people had to approve an entry, because the format names one person only. */
export const alsoApproved = (names: readonly string[]): string => `Also approved by ${names.join(' and ')}.`
const ALSO_APPROVED = /(?:^|\n)Also approved by (person:\S+(?: and person:\S+)*)\.$/

/**
 * Who approved the same content before `last` did, and the note without the line about them: the page says people by their names, as everywhere,
 * and the addresses in the file are for programs. The line says how many they were, and `history` (the last decision first) who.
 */
function approvedBefore(note: string, history: readonly StudioMapDecision[], last: StudioMapDecision): { others: Array<StudioPerson | null>; note: string } {
  const line = ALSO_APPROVED.exec(note)
  const others: Array<StudioPerson | null> = []
  // what counts begins again with each other content, and nobody approves the same content twice: the approvals right before the last one are those that counted
  for (const { decision, person } of line ? history.slice(history.indexOf(last) + 1) : []) {
    if (others.length === line![1]!.split(' and ').length) break
    if (decision === 'approve') others.push(person)
  }
  return others.length > 0 ? { others: others.reverse(), note: note.slice(0, line!.index) } : { others, note }
}

/** `back`: there is an approved content to go back to. `out`: the entry goes. */
export const rejectMeans = ({ entry }: Pick<MapRow, 'entry'>): 'back' | 'out' => (entry.inUse ? 'back' : 'out')

// ── what the reader may see ──────────────────────────────────────────────────

/**
 * The documents of these contents that the reader cannot open: deleted, or not theirs to read. Which of the two is not said, as nowhere in
 * Knowledge. A document that this project knows only by its name is none of them.
 */
async function closedDocuments(tx: OrgTx, caller: Caller, row: MapRow, contents: readonly EntryContent[]): Promise<Set<string>> {
  const kept = row.documents ?? {}
  const refs = new Set(contents.flatMap(sourcesIn).filter((source) => source.kind === 'document' && Object.hasOwn(kept, source.ref)).map((source) => source.ref))
  if (refs.size === 0) return refs
  const open = await readableKnowledgeFiles(tx, caller.userId, [...refs].map((ref) => kept[ref]!))
  return new Set([...refs].filter((ref) => !open.has(kept[ref]!)))
}

/** The content without the words of documents that the reader cannot open. */
function withoutQuotes(content: EntryContent, closed: ReadonlySet<string>): EntryContent {
  const { source } = content
  if (closed.size === 0 || source === undefined) return content
  const strip = (one: Source): Source => {
    if (!isGroup(one) || one.kind !== 'document' || !closed.has(one.ref)) return one
    const { quote: _quote, ...rest } = one
    return rest
  }
  return { ...content, source: Array.isArray(source) ? source.map(strip) : strip(source) }
}

export const changesJson = (changes: readonly FieldChange[]): StudioMapChange[] => changes.slice(0, L.changes).map(({ path, ...sides }) => ({ path: path.slice(), ...sides }))
const pointsJson = (points: readonly OpenPoint[] | undefined): StudioMapPoint[] => (points ?? []).map(({ kind, code, field, risk, text, value, reason }) => ({ kind, code, risk, text, ...(field !== undefined && { field }), ...(value !== undefined && { value }), ...(reason !== undefined && { reason }) }))

/**
 * `source` comes without the words that the reader may not see (`withoutQuotes`). It is a draft, so any part of it can be anything: what is
 * no text is left out here, and stands among the problems of the entry.
 */
function sourceJson(source: Source, row: MapRow, closed: ReadonlySet<string>): StudioMapSource {
  const words = (value: unknown) => (typeof value === 'string' ? value : null)
  const found: Record<string, unknown> = isGroup(source.found_by) ? source.found_by : {}
  const method = words(found.method)
  const kept = source.kind === 'document' && Object.hasOwn(row.documents ?? {}, source.ref)
  const access = !kept ? 'not_kept' : closed.has(source.ref) ? 'closed' : 'open'
  return {
    kind: words(source.kind) ?? '', ref: words(source.ref) ?? '', place: words(source.place), quote: words(source.quote), access, file: access === 'open' ? row.documents![source.ref]! : null,
    readAt: words(source.read_at),
    foundBy: method === null ? null : { method, share: typeof found.share === 'number' ? found.share : null, model: words(found.model) },
  }
}

/** The entries that this one names, such as the object of a link, with their state. An entry that is not there has none. */
async function namedBy(tx: OrgTx, projectId: string, { kind, content }: MapEntry): Promise<StudioMapEntry['names']> {
  // the query of an example names them, each under its name with _ in the place of -
  if (kind === 'example') {
    const ids = typeof content.query === 'string' ? [...namedIn(content.query)].map((name) => name.replaceAll('_', '-')) : []
    const named = await readEntries(tx, projectId, ids.flatMap((id) => [{ kind: 'object', id }, { kind: 'number', id }] as const))
    return named.map((row) => ({ kind: row.entry.kind, id: row.entry.content.id, title: titleOf(row.entry), state: stateOf(row) }))
  }
  const keys = new Map<string, StudioMapKey>()
  for (const [field, to] of REFERENCES[kind]) {
    const id = fieldOf(content, field)
    if (typeof id === 'string' && id !== '' && id.length <= 64) keys.set(`${to}/${id}`, { kind: to, id })
  }
  const rows = new Map((await readEntries(tx, projectId, [...keys.values()])).map((row) => [`${row.entry.kind}/${row.entry.content.id}`, row]))
  return [...keys].map(([key, { kind: to, id }]) => {
    const row = rows.get(key)
    return { kind: to, id, title: row ? titleOf(row.entry) : null, state: row ? stateOf(row) : null }
  })
}

const titleOf = ({ content }: MapEntry): string => (typeof content.title === 'string' && content.title.trim() !== '' ? content.title : content.id)

/** Without the words of documents, as for the entry itself. */
const withoutSourceOf = ({ source: _source, ...content }: EntryContent): Record<string, unknown> => content

/** The entry with everything that a review needs. `row` is read anew when it is not given. */
export async function entryJson(tx: OrgTx, projectId: string, key: StudioMapKey, caller: Caller, about: { peopleForFinal: number; now: number }, given?: MapRow): Promise<StudioMapEntry> {
  const row = given ?? (await readEntry(tx, projectId, key))
  if (!row) throw new Error(`no row for ${key.kind}/${key.id}`)
  const { entry } = row
  const owner = typeof entry.content.owner === 'string' && entry.content.owner.startsWith('person:') ? await ownerPersonOf(tx, projectId, entry.content.owner) : null
  const problems = await problemsOf(tx, projectId, entry)
  const approvals = row.digest !== null && entry.state !== 'approved' && !row.removed ? await approvalsOf(tx, projectId, key, row.digest, row.countsFrom) : []
  const closed = await closedDocuments(tx, caller, row, [entry.content, ...(entry.inUse ? [entry.inUse.content] : []), ...(entry.proposals ?? []).map((one) => one.content)])
  const visible = (content: EntryContent) => withoutQuotes(content, closed)
  const { source: _source, ...content } = entry.content
  const needed = neededFor(entry, about.peopleForFinal)
  const inForce = entry.state === 'approved' || entry.state === 'outdated' ? (entry.approved ? { content: entry.content, approved: entry.approved } : undefined) : entry.inUse
  const { decisions: history, more: olderHistory } = await decisionsOf(tx, projectId, key, L.history)
  // The approval that is in force can be older than all of these: people gave the entry to somebody, or turned down what a machine found
  const ofContent = !inForce ? [] : olderHistory ? (await decisionsOf(tx, projectId, key, L.history, { approved: inForce.approved.digest })).decisions : history
  const approver = ofContent.find((one) => one.decision === 'approve' && one.digest === inForce!.approved.digest && one.version !== null)
  const said = inForce?.approved.note ?? ''
  const { others, note } = approver ? approvedBefore(said, ofContent, approver) : { others: [], note: said }
  const may = await decides(tx, projectId, key, caller)
  const rule = key.kind === 'variant' ? await readEntry(tx, projectId, { kind: 'rule', id: partOfId(key.id)!.rule }) : null
  // a variant comes from where its table comes from
  const from = rule && !rule.removed ? { row: rule, closed: await closedDocuments(tx, caller, rule, [rule.entry.content]) } : { row, closed }

  return {
    ...key, title: titleOf(entry), state: stateOf(row), risk: riskOf(entry), alone: aloneBecause(entry), owner: typeof entry.content.owner === 'string' ? entry.content.owner : null, sources: sourceNames(entry),
    inPackage: row.inPackage, revision: row.revision, digest: row.digest, updatedAt: row.updatedAt.toISOString(),
    content,
    origins: sourcesIn(withoutQuotes(from.row.entry.content, from.closed)).map((source) => sourceJson(source, from.row, from.closed)),
    file: fileOf(entry.kind, entry.content.id),
    names: await namedBy(tx, projectId, entry),
    open: pointsJson(entry.open),
    problems,
    checks: entry.checks && entry.checks.digest === row.digest ? { at: entry.checks.at, results: entry.checks.results.map(({ name, outcome, note }) => ({ name, outcome, note: note ?? null })) } : null,
    outdated: entry.outdated ? { at: entry.outdated.at, reason: entry.outdated.reason } : null,
    approved: inForce
      ? { by: approver?.person ?? null, others, at: inForce.approved.at, tested: inForce.approved.tested, note: note || null, changes: changesJson(diffContents(visible(inForce.content), visible(entry.content))) }
      : null,
    approvalNotKnown: row.saysApproved === true && !row.removed && inForce === undefined,
    proposals: (entry.proposals ?? []).map(({ content: other, digest, at, open }) => ({ digest, at, changes: changesJson(diffContents(visible(entry.content), visible(withKnown(other, entry.content)))), open: pointsJson(open) })),
    approvals: { needed, given: approvals.map(({ personId, name, at }) => ({ person: person(personId, name), at: at.toISOString() })) },
    ownerPerson: owner ? person(owner.id, owner.name) : null,
    blocks: blocksOf(row, caller, { today: earliestToday(about.now), problems, owner, given: approvals, needed, decides: may, ruleFirst: await waitsForRule(tx, projectId, entry, owner) }),
    rejectMeans: rejectMeans(row),
    decides: may,
    rule: rule && !rule.removed ? withoutSourceOf(rule.entry.content) : null,
    history,
    olderHistory,
  }
}
