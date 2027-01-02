/**
 * OLD-7: what an old system does, read once for all files of a publication, with the rights of the person who asked
 * (docs/specs/publish-old-system.md). Every number and state is the one that the page of its step shows: the state of a rule
 * (rule-certainty), what came of reading it beside its code (rule-verdicts), where the handbook differs (old-specs), what experts
 * graded (rule-samples).
 *
 * What the person may not open is left out and counted: the words of a handbook file, never the difference itself.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { forFile, OLD_SYSTEM_FILE_LIMITS as L, REQUIREMENT_SOURCE_KINDS, testCaseKey, type OldSystemFileRules, type OldSystemHolds, type RequirementSourceKind, type CodeToday } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { isReadByPerson } from '../../modules/git/git-settings.ts'
import { expertKey } from '@nexgile/spec-model/verdict-words'
import { ACCEPTED_LINKS } from '../../testing/rule-rows.ts'
import { codeToday, placeKey } from '../code-today/read.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { addressesOf, NOWHERE } from '../old-specs/addresses.ts'
import { differencesOf, shown, type Difference } from '../old-specs/differences.ts'
import { readPlan } from '../old-specs/store.ts'
import { featuresOf, freeRepositories, listSystems, repositoriesOf, type SystemRow } from '../old-system/store.ts'
import { peopleOf } from '../parity/reads.ts'
import { checkableRules, HOLDS, type CheckableRule } from '../rule-certainty.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { bestReasons } from '../rule-reasons/read.ts'
import { layersJson, rulesJson, sampleHeads, sampleNow } from '../rule-samples/read.ts'
import { layersOfSample, samplesOf } from '../rule-samples/store.ts'
import { codeKey, codeSays, decidingLines, type EvidenceLines } from '../rule-verdicts/evidence.ts'
import { checkedRules, newWordsOf, type CodeCheckStand } from '../rule-verdicts/marks.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { PublishedState } from './compare.ts'
import { DATA_FORMAT, DATA_VERSION, type Content, type DataDifference, type DataRule, type DataSample } from './form.ts'
import { isOther } from './words.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface Choice {
  rules: OldSystemFileRules
  /** Features; null: all. */
  areas: readonly string[] | null
}
/** Which parts are on, for the person who asked: one that is off says nothing. */
export interface Parts {
  handbook: boolean
  sample: boolean
  /** What people decided at open points about rules. */
  decisions: boolean
  names: boolean
  /** SOU-5: who asked, while the rules are compared with tickets and change requests; null: nothing is said of them. */
  reasonsFor: string | null
}
export interface Collected {
  content: Content
  /** What says whether a rule is another one than in the publication before, besides its words. */
  states: Map<string, PublishedState>
  /** Handbook files whose words are in it: whoever may not open one of them gets no file. */
  fileIds: string[]
  /** All of the handbook and of the system's features is open to the person. */
  isWhole: boolean
}

interface Area {
  id: string
  name: string
  title: string
  version: number
}

/** The live features of a system that the reader of the transaction sees, by title. */
export async function areasOf(tx: OrgTx, system: Pick<SystemRow, 'id' | 'projectId'>): Promise<Area[]> {
  const repositories = await repositoriesOf(tx, system.id)
  const isWholeProject = (await listSystems(tx, system.projectId)).length === 1 && (await freeRepositories(tx, system.projectId)).length === 0
  const ids = await featuresOf(tx, system.projectId, repositories.map((r) => r.id), isWholeProject)
  const rows = await tx.named('specs.old_system_files.areas')<Area>`
    select id, name, title, revision::int as version from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return rows.toSorted((a, b) => compareNames(a.title, b.title) || order(a.id, b.id))
}

const order = <T extends string | number>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0)

/** Whether a line of code is about the business, by the piece it was cut into (OLD-2). */
async function kindsOfCode(tx: OrgTx, lines: readonly EvidenceLines[]): Promise<(rule: readonly EvidenceLines[]) => DataRule['kind']> {
  const repositories = [...new Set(lines.flatMap((l) => l.repositoryId ?? []))]
  const files = await tx.named('specs.old_system_files.sorted_files')<{ id: string; repositoryId: string; path: string }>`
    select f.id, x.repository_id as "repositoryId", f.path from code_sort_repositories x join code_sort_files f on f.org_id = x.org_id and f.sort_repository_id = x.id
    where x.org_id = ${tx.orgId} and x.repository_id = any(${uuidArray(repositories)}::uuid[]) and f.reason is null`
  const at = (l: { repositoryId: string | null; path: string }) => `${l.repositoryId} ${l.path}`
  const wanted = new Set(lines.map(at))
  const named = new Map(files.filter((f) => wanted.has(at(f))).map((f) => [f.id, at(f)]))
  const pieces = await tx.named('specs.old_system_files.sorted_pieces')<{ fileId: string; kind: DataRule['kind']; from: number; to: number }>`
    select file_id as "fileId", kind, line_from as "from", line_to as "to" from code_sort_pieces where org_id = ${tx.orgId} and file_id = any(${uuidArray([...named.keys()])}::uuid[])`
  const byFile = Map.groupBy(pieces, (p) => named.get(p.fileId)!)
  return (rule) => {
    const kinds = new Set(rule.flatMap((l) => (byFile.get(at(l)) ?? []).filter((p) => p.from <= l.to && p.to >= l.from).map((p) => p.kind)))
    // a piece that nobody sorted yet can be of either kind
    if (kinds.size === 0 || kinds.has(null)) return null
    return kinds.size === 1 ? [...kinds][0]! : 'mixed'
  }
}

interface SameRow {
  ruleId: string
  textKey: string
  quote: string | null
  heading: string[]
  page: number | null
  fileId: string | null
}

/** Where the handbook says the same as a rule, and the names of its files that the reader may open. */
async function sameInHandbook(tx: OrgTx, planId: string): Promise<{ rows: SameRow[]; names: Map<string, string> }> {
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.old_system_files.same')<SameRow>`
    select x.rule_id as "ruleId", x.text_key as "textKey", x.quote, x.heading_path as heading, x.page, f.id as "fileId"
    from old_spec_rules x left join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id left join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
    where x.org_id = ${tx.orgId} and x.plan_id = ${planId} and x.state = 'same'`)
  return { rows, names: await openFiles(tx, rows.flatMap((r) => r.fileId ?? [])) }
}

/** The names of those files that the reader of the transaction may open. */
export async function openFiles(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.old_system_files.files_open')<{ id: string; name: string }>`
    select id, name from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(ids)])}::uuid[]) and status <> 'deleted'`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** People by the first thing they did in what is published, so that "Expert 1" stays the same one when more is confirmed. */
class People {
  private readonly deeds = new Map<string, string>()
  private readonly said: Array<{ id: string | null; at: string; set: (name: string | null) => void }> = []
  /** Those without an account (EAS-6), by what stands for their id here. */
  private readonly outside = new Map<string, string>()

  /** Fills in the name once everybody is known. `expert`: the name of somebody without an account, who said it in a table. */
  add(by: string | null, at: string, set: (name: string | null) => void, expert?: string | null): void {
    const id = expert ? `outside ${expertKey(expert)}` : by
    if (expert && !this.outside.has(id!)) this.outside.set(id!, expert)
    if (id !== null && at < (this.deeds.get(id) ?? '~')) this.deeds.set(id, at)
    this.said.push({ id, at, set })
  }

  async name(tx: OrgTx, isNamed: boolean, expert: (number: number) => string): Promise<void> {
    const ids = [...this.deeds].toSorted((a, b) => order(a[1], b[1]) || order(a[0], b[0])).map(([id]) => id)
    const known = isNamed ? await peopleOf(tx, ids.filter((id) => !this.outside.has(id))) : null
    const names = new Map(ids.map((id, i) => [id, known ? (this.outside.get(id) ?? known(id)?.name ?? null) : expert(i + 1)]))
    for (const { id, set } of this.said) set(id === null ? null : (names.get(id) ?? null))
  }
}

export interface CollectWords {
  /** Who a person is where files do not name people. */
  expert: (number: number) => string
}

/** The rules of some areas in as much detail as somebody needs who only counts them. */
interface CountedRules {
  read: ReadonlyArray<{ rule: Pick<CheckableRule, 'id' | 'documentId' | 'position' | 'textKey'> }>
  all: ReadonlyMap<string, Pick<CheckableRule, 'state'>>
}

/** Every rule with its code, its reason and what came of its check: for the files. */
async function rulesWithProof(tx: OrgTx, projectId: string, areas: readonly string[]) {
  const read = await checkedRules(tx, projectId, areas)
  return { read, all: new Map<string, CheckableRule>((await checkableRules(tx, projectId, areas)).map((r) => [r.id, r])) }
}

/** The same rules without their code: whether a person confirmed one is all that a number asks of it, and for 8,000 rules the rest takes half a second. */
async function rulesToCount(tx: OrgTx, _projectId: string, areas: readonly string[]): Promise<CountedRules> {
  const rows = await tx.named('specs.old_system_files.rules_to_count')<{ id: string; documentId: string; position: number; textKey: string; isConfirmed: boolean }>`
    select id, document_id as "documentId", position, text_key as "textKey", coalesce(confirmed_key = text_key, false) as "isConfirmed" from feature_rules
    where org_id = ${tx.orgId} and document_id = any(${uuidArray([...areas])}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)}`
  return { read: rows.map((rule) => ({ rule })), all: new Map(rows.map((r) => [r.id, { state: r.isConfirmed ? 'confirmed' : 'read' }])) }
}

/** What a choice is of: its areas, its rules in the order of the files, and the differences with their numbers. */
interface Chosen<R extends CountedRules = CountedRules> {
  chosen: Area[]
  /** How many rules the system has, in all its areas. */
  total: number
  /** The rules of the chosen areas, with what stands behind each. */
  all: R['all']
  mine: R['read']
  numbered: Difference[]
  same: Awaited<ReturnType<typeof sameInHandbook>>
  sameOf: (rule: { id: string; textKey: string }) => SameRow | undefined
  /** By the id of an area or a rule its place among the chosen ones. */
  place: Map<string, number>
  nth: Map<string, number>
}

/** How many live rules each area has; one without rules is not named. */
export const rulesByArea = async (tx: OrgTx, areas: ReadonlyArray<Pick<Area, 'id'>>): Promise<Map<string, number>> =>
  new Map(
    (await tx.named('specs.old_system_files.rules_by_area')<{ id: string; rules: number }>`
      select document_id as id, count(*)::int as rules from feature_rules where org_id = ${tx.orgId} and document_id = any(${uuidArray(areas.map((a) => a.id))}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)} group by document_id`).map((r) => [r.id, r.rules]),
  )

async function choose<R extends CountedRules>(tx: OrgTx, system: SystemRow, choice: Choice, parts: Pick<Parts, 'handbook'>, at: Date, rulesOf: (tx: OrgTx, projectId: string, areas: readonly string[]) => Promise<R>): Promise<Chosen<R> | null> {
  await syncProjectRules(tx, system.projectId, at)
  const everything = await areasOf(tx, system)
  const chosen = choice.areas === null ? everything : everything.filter((a) => choice.areas!.includes(a.id))
  if (chosen.length === 0 && choice.areas !== null) return null
  const counts = await rulesByArea(tx, everything)
  const sum = (areas: readonly Area[]) => areas.reduce((n, a) => n + (counts.get(a.id) ?? 0), 0)
  // before they are read with their code: that takes seconds for so many, and nobody would hear the reason
  if (sum(chosen) > L.rules) throw new ApiError('limit_reached', `At most ${L.rules} rules can be published at once. Choose areas.`, { details: { limit: 'old_system_file_rules', max: L.rules } })
  const ids = chosen.map((a) => a.id)
  const { read, all } = await rulesOf(tx, system.projectId, ids)
  const place = new Map(chosen.map((a, i) => [a.id, i]))

  // the handbook: each difference, and where it says the same
  const plan = parts.handbook && system.handbookId !== null ? await readPlan(tx, system.handbookId, { projectId: system.projectId }) : null
  const differences = plan ? (await differencesOf(tx, plan, at)).all : []
  const differing = new Set(differences.flatMap((d) => d.ruleId ?? []))
  const same = plan ? await sameInHandbook(tx, plan.id) : { rows: [], names: new Map<string, string>() }
  const sameOf = new Map(same.rows.map((r) => [`${r.ruleId} ${r.textKey}`, r]))

  const holds = (id: string) => choice.rules === 'all' || (choice.rules === 'confirmed' ? all.get(id)?.state === 'confirmed' : differing.has(id))
  const mine = read.filter(({ rule }) => place.has(rule.documentId) && all.has(rule.id) && holds(rule.id)).toSorted((a, b) => order(place.get(a.rule.documentId)!, place.get(b.rule.documentId)!) || a.rule.position - b.rule.position || order(a.rule.id, b.rule.id))
  const nth = new Map(mine.map(({ rule }, i) => [rule.id, i]))
  const isIn = (d: Difference) => (choice.rules === 'confirmed' ? d.ruleId !== null && nth.has(d.ruleId) : choice.areas === null || (d.documentId !== null && place.has(d.documentId)))
  const numbered = differences
    .filter(isIn)
    // not by the amount of money: its place would say something of a file that the reader may not open
    .toSorted((a, b) => order(nth.get(a.ruleId ?? '') ?? mine.length, nth.get(b.ruleId ?? '') ?? mine.length) || order(place.get(a.documentId ?? '') ?? chosen.length, place.get(b.documentId ?? '') ?? chosen.length) || order(a.id, b.id))
  return { chosen, total: sum(everything), all, mine, numbered, same, sameOf: (rule) => sameOf.get(`${rule.id} ${rule.textKey}`), place, nth }
}

/** Says of a choice what {@link holdsOf} says of its files, without making them. */
export async function holdsNow(tx: OrgTx, system: SystemRow, choice: Choice, parts: Pick<Parts, 'handbook' | 'sample'>, at: Date): Promise<OldSystemHolds> {
  const c = await choose(tx, system, choice, parts, at, rulesToCount)
  const [newest] = parts.sample ? await newestSample(tx, system) : []
  const [head] = newest ? await sampleHeads(tx, [newest]) : []
  if (!c) return { rules: 0, all: 0, confirmed: 0, areas: 0, differences: 0, hidden: 0, toAccept: 0, figure: null }
  const open = await openFiles(tx, c.numbered.flatMap((d) => d.fileIds))
  const toAccept = await newWordsOf(tx, system.projectId, c.chosen.map((a) => a.id))
  const inUse = new Set([...c.mine.map(({ rule }) => rule.documentId), ...c.numbered.flatMap((d) => (d.documentId !== null && c.place.has(d.documentId) ? d.documentId : []))])
  return {
    rules: c.mine.length,
    all: c.total,
    confirmed: c.mine.filter(({ rule }) => c.all.get(rule.id)!.state === 'confirmed').length,
    areas: inUse.size,
    differences: c.numbered.length,
    hidden:
      c.numbered.filter((d) => d.fileIds.length > 0 && !d.fileIds.some((id) => open.has(id))).length +
      c.mine.filter(({ rule }) => {
        const fileId = c.sameOf(rule)?.fileId
        return fileId != null && !c.same.names.has(fileId)
      }).length,
    toAccept: c.mine.filter(({ rule }) => toAccept.has(rule.id)).length,
    figure: head?.figure ? { ...head.figure, graded: head.graded } : null,
  }
}

/** What came of reading a rule beside its code, in a file that also says what else is known: it never says that the code agrees where it does something else. */
export function checkedToday(checked: CodeCheckStand | null, known: readonly Pick<CodeToday, 'why' | 'right'>[]): DataRule['checked'] {
  if (checked === 'to_accept') return 'waits'
  if (checked !== 'agrees') return checked
  const other = known.filter((c) => c.right === null)
  return other.some((c) => c.why === 'code_is_wrong') ? 'decided' : other.length > 0 ? 'waits' : 'agrees'
}

/** Null: the areas that were chosen are gone. */
export async function collect(tx: OrgTx, system: SystemRow, projectKey: string, choice: Choice, parts: Parts, words: CollectWords, at: Date): Promise<Collected | null> {
  const c = await choose(tx, system, choice, parts, at, rulesWithProof)
  if (!c) return null
  const { chosen, total, all, mine, numbered, same, place, nth } = c
  const people = new People()
  const numbersOf = Map.groupBy(numbered.map((d, i) => ({ ruleId: d.ruleId, number: i + 1 })), (d) => d.ruleId)

  const lines = mine.flatMap(({ rule }) => [...rule.evidence, ...(rule.earlier?.evidence ?? [])])
  const addresses = await addressesOf(tx, system.projectId, lines.map((l) => l.repository))
  const kindOf = await kindsOfCode(tx, lines)
  const ids = mine.map(({ rule }) => rule.id)
  const tests = Map.groupBy(
    await tx.named('specs.old_system_files.tests')<{ ruleId: string; number: number; title: string }>`
      select l.rule_id as "ruleId", c.number, c.title from ${ACCEPTED_LINKS(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${system.projectId} order by c.number`,
    (r) => r.ruleId,
  )
  const confirmed = new Map(
    (await tx.named('specs.old_system_files.confirmed')<{ id: string; by: string | null; expert: string | null; at: Date }>`
      select id, confirmed_by as by, confirmed_expert as expert, confirmed_at as at from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and confirmed_at is not null and confirmed_key = text_key`).map((r) => [r.id, r]),
  )
  const otherwise = Map.groupBy(await saidOtherwise(tx, ids), (o) => o.ruleId)
  const sources = await otherSources(tx, chosen.map((a) => a.id))
  const url = (l: Pick<EvidenceLines, 'repository' | 'path' | 'from' | 'to' | 'commit'>) => codeLinesUrl(addresses.get(l.repository) ?? NOWHERE, { path: l.path, lineFrom: l.from, lineTo: l.to, commit: l.commit })
  const byPlace = (a: EvidenceLines, b: EvidenceLines) => Number(a.isTest) - Number(b.isTest) || order(a.repository, b.repository) || order(a.path, b.path) || a.from - b.from || a.to - b.to
  const codeOf = (evidence: readonly EvidenceLines[]) => evidence.toSorted(byPlace).map((l) => ({ repository: l.repository, path: l.path, from: l.from, to: l.to, commit: l.commit, url: url(l), test: l.isTest }))

  // the reader of a file cannot look up in the project what is known of the code since. The same file is for everybody who reads the documents:
  // where the organisation shows code only to who may open the repository, it says that the code does something else, and not what
  const askedBy = parts.reasonsFor !== null ? new Map((await bestReasons(tx, system.projectId, { userId: parts.reasonsFor, forEverybody: true }, { documentIds: chosen.map((a) => a.id) })).map((r) => [r.ruleId, r])) : null
  const readable = (await isReadByPerson(tx)) ? new Set<string>() : null
  const today = await codeToday(tx, system.projectId, [...new Set(mine.map(({ rule }) => rule.documentId))], { readable, decisions: parts.decisions }, mine)

  const rules = mine.map(({ rule, checked }): DataRule => {
    const { state, reason } = all.get(rule.id)!
    const said = c.sameOf(rule)
    const isOpen = said?.fileId != null && same.names.has(said.fileId)
    const by = state === 'confirmed' ? confirmed.get(rule.id) : undefined
    const asked = askedBy?.get(rule.id)
    const known = (rule.anchor === null ? undefined : today.get(placeKey(rule.documentId, rule.anchor))) ?? []
    const one: DataRule = {
      id: rule.id,
      ref: rule.anchor,
      area: rule.documentId,
      heading: rule.heading,
      text: rule.text,
      kind: kindOf(decidingLines(rule.earlier?.evidence ?? rule.evidence)),
      state,
      reason,
      confirmed: by ? { by: null, at: by.at.toISOString() } : null,
      // the file says no more than what stands: words that an agent wrote are no rule before somebody accepts them
      checked: checkedToday(checked, known),
      ...(checked === 'to_accept' && { newWords: true as const }),
      // the form of the file is kept by others, who may refuse a field that it did not have
      codeToday: known.map(forFile).map(({ differences: projectDifferences, work, ...c }) => ({ ...c, projectDifferences, work: work.map(({ key, title }) => ({ key, title })) })),
      otherwise: (otherwise.get(rule.id) ?? []).map(({ at: said, right, codeWrong }) => ({ by: null, at: said.toISOString(), right, codeWrong })),
      code: codeOf(rule.evidence),
      codeRead: rule.earlier && { text: rule.earlier.text, code: codeOf(rule.earlier.evidence) },
      handbook: said && isOpen ? { file: same.names.get(said.fileId!)!, heading: said.heading, page: said.page, quote: said.quote } : null,
      handbookLeftOut: said?.fileId != null && !isOpen,
      differences: (numbersOf.get(rule.id) ?? []).map((d) => d.number),
      sources: (sources.get(`${rule.documentId} ${rule.anchor}`) ?? []).map(({ kind, count }) => ({ kind, count })),
      ...(asked && { askedBy: { kind: asked.wish.kind, name: asked.wish.name, title: asked.wish.title, askedOn: asked.wish.on, doneOn: asked.wish.done, url: asked.wish.url, fit: asked.fit, kept: asked.state === 'kept' } }),
      tests: (tests.get(rule.id) ?? []).map((c) => ({ key: testCaseKey(c.number), title: c.title })),
    }
    if (by) people.add(by.by, one.confirmed!.at, (name) => (one.confirmed!.by = name), by.expert)
    for (const [i, o] of (otherwise.get(rule.id) ?? []).entries()) people.add(o.by, one.otherwise[i]!.at, (name) => (one.otherwise[i]!.by = name), o.expert)
    return one
  })

  const sides = await shown(tx, system.projectId, numbered, { todayChars: Number.POSITIVE_INFINITY })
  const decided = sides.map((d, i): DataDifference => {
    const one: DataDifference = {
      number: i + 1,
      kind: d.kind,
      state: d.state,
      title: d.title,
      amount: d.amount,
      rule: numbered[i]!.ruleId !== null && nth.has(numbered[i]!.ruleId!) ? numbered[i]!.ruleId : null,
      area: numbered[i]!.documentId !== null && place.has(numbered[i]!.documentId!) ? numbered[i]!.documentId : null,
      today: { text: d.today.text, code: d.today.places.map((p) => ({ ...p, url: p.url ?? null })), changed: d.today.changed, other: isOther(rules[nth.get(numbered[i]!.ruleId ?? '') ?? -1]) },
      handbook: d.handbook && !d.handbook.hidden ? d.handbook.files.map((f) => ({ file: f.name, heading: f.headingPath, page: f.page, quote: d.handbook!.quote })) : [],
      leftOut: d.handbook?.hidden ?? false,
      decision: d.decision && { outcome: d.decision.outcome, reason: d.decision.reason, by: null, at: d.decision.at },
      openPoint: d.point?.number ?? null,
    }
    if (one.decision) people.add(numbered[i]!.decision!.by, one.decision.at, (name) => (one.decision!.by = name))
    return one
  })

  const sample = parts.sample ? await sampleOf(tx, system, people, at) : null
  await people.name(tx, parts.names, words.expert)

  const count = (state: DataRule['state']) => rules.filter((r) => r.state === state).length
  const content: Content = {
    format: DATA_FORMAT,
    version: DATA_VERSION,
    system: { id: system.id, name: system.name, project: projectKey },
    choice: { rules: choice.rules, areas: choice.areas === null ? null : chosen.map((a) => a.id) },
    people: parts.names ? 'named' : 'numbered',
    counts: {
      rules: rules.length,
      all: total,
      states: { confirmed: count('confirmed'), read: count('read'), concluded: count('concluded'), observed: count('observed'), without_evidence: count('without_evidence') },
      differences: decided.length,
      leftOut: rules.filter((r) => r.handbookLeftOut).length + decided.filter((d) => d.leftOut).length,
    },
    repositories: repositoriesIn(rules),
    areas: chosen.flatMap((a) => {
      const own = rules.filter((r) => r.area === a.id)
      const differs = decided.filter((d) => d.area === a.id).length
      return own.length === 0 && differs === 0 ? [] : [{ ...a, rules: own.length, confirmed: own.filter((r) => r.state === 'confirmed').length, differences: differs }]
    }),
    rules,
    differences: decided,
    sample,
  }
  const states = new Map(
    mine.map(({ rule }, i) => {
      const r = rules[i]!
      const about = (numbersOf.get(rule.id) ?? []).map(({ number }) => decided[number - 1]!).map((d) => [d.kind, d.state, d.decision?.outcome ?? null])
      const refuted = r.otherwise.map((o) => [o.right, o.codeWrong])
      const state = (key: (lines: readonly EvidenceLines[]) => string) =>
        digest(JSON.stringify([r.state, r.checked, key(decidingLines(rule.evidence)), about, r.tests.map((c) => c.key), ...(refuted.length > 0 ? [refuted] : []), ...(r.sources.length > 0 ? [r.sources] : []), ...(rule.earlier ? [{ codeRead: key(rule.earlier.evidence) }] : []), ...(r.codeToday.length > 0 ? [{ codeToday: r.codeToday.map((c) => [c.why, c.does, c.right, c.work.map((x) => x.key)]) }] : [])]))
      return [rule.id, { textKey: rule.textKey, state: state(codeKey), anywhere: state(codeSays) }]
    }),
  )
  const quoted = new Set([...same.rows.flatMap((r) => (nth.has(r.ruleId) && r.fileId !== null && same.names.has(r.fileId) ? r.fileId : [])), ...sides.flatMap((d) => (d.handbook ? d.handbook.files.map((f) => f.id) : []))])
  return { content, states, fileIds: [...quoted].toSorted(), isWhole: (await seesAll(tx, system, parts.handbook)).isWhole }
}

/**
 * What the documents name for their rules besides the code, by the document and the place: a meeting that decided it, a law, a decision at
 * an open point. Of each kind how many, for every reader the same; what they say is for whoever may open them.
 */
async function otherSources(tx: OrgTx, areas: readonly string[]): Promise<Map<string, Array<{ kind: RequirementSourceKind; count: number }>>> {
  const rows = await tx.named('specs.old_system_files.sources')<{ documentId: string; anchor: string; kind: RequirementSourceKind; count: number }>`
    select document_id as "documentId", anchor, kind, count(*)::int as count from requirement_sources
    where org_id = ${tx.orgId} and document_id = any(${uuidArray(areas)}::uuid[]) and kind not in ('code', 'conclusion', 'observation', 'open_point')
      and removed_at is null and activated_at is not null and anchor_gone_at is null
    group by document_id, anchor, kind`
  return Map.groupBy(rows.toSorted((a, b) => order(REQUIREMENT_SOURCE_KINDS.indexOf(a.kind), REQUIREMENT_SOURCE_KINDS.indexOf(b.kind))), (r) => `${r.documentId} ${r.anchor}`)
}

/**
 * Who says that a rule is not right with the words it has now, in the queue of rules or in a sample, as long as nobody decided the open
 * point about it. A decision to repair the code leaves it: the rule is what the code does, and the code does it wrong. What was said in
 * a sample that is still graded is not told, as in {@link sampleOf}.
 */
async function saidOtherwise(tx: OrgTx, ruleIds: readonly string[]): Promise<Array<{ ruleId: string; by: string | null; expert: string | null; at: Date; right: string | null; codeWrong: boolean }>> {
  return tx.named('specs.old_system_files.otherwise')<{ ruleId: string; by: string | null; expert: string | null; at: Date; right: string | null; codeWrong: boolean }>`
    select c.rule_id as "ruleId", c.expert_user_id as by, c.expert_name as expert, c.answered_at as at, c.right_text as right, coalesce(c.code_wrong, false) as "codeWrong"
    from rule_checks c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
    left join open_points o on o.org_id = c.org_id and o.id = c.open_point_id
    where c.org_id = ${tx.orgId} and c.rule_id = any(${uuidArray(ruleIds)}::uuid[]) and c.state in ('rejected', 'corrected') and c.answered_at is not null
      and c.wording_key = r.text_key and c.right_key is distinct from r.text_key
      and (o.id is null or o.state not in ('decided', 'dismissed') or o.verdict = 'fix')
      and not exists (select 1 from rule_sample_grades g join rule_samples s on s.org_id = g.org_id and s.id = g.sample_id
        where g.org_id = c.org_id and g.check_id = c.id and g.replaced_at is null and s.ended_because is null)
    order by c.answered_at, c.id`
}

const digest = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** Whether nothing of the system or its handbook is closed to the reader: then two people publish the same. With the handbook files that they may open. */
export async function seesAll(tx: OrgTx, system: SystemRow, hasHandbook: boolean): Promise<{ isWhole: boolean; handbookFiles: string[] }> {
  const count = async () => (await areasOf(tx, system)).length
  const isAll = (await wholeProject(tx, count)) === (await count())
  if (!hasHandbook || system.handbookId === null) return { isWhole: isAll, handbookFiles: [] }
  const files = await tx.readFilesAs('platform', () => tx.named('specs.old_system_files.handbook')<{ id: string }>`
    select f.id from old_spec_files o join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted' where o.org_id = ${tx.orgId} and o.plan_id = ${system.handbookId}`)
  const open = [...(await openFiles(tx, files.map((f) => f.id))).keys()]
  return { isWhole: isAll && open.length === new Set(files.map((f) => f.id)).size, handbookFiles: open }
}

const newestSample = async (tx: OrgTx, system: SystemRow) => samplesOf(tx, system.projectId, (await repositoriesOf(tx, system.id)).map((r) => r.id), 1)

/** The newest sample of the system. While rules are graded no single grade is told: whoever grades next would know it. */
async function sampleOf(tx: OrgTx, system: SystemRow, people: People, at: Date): Promise<DataSample | null> {
  const [sample] = await newestSample(tx, system)
  if (!sample) return null
  const [head] = await sampleHeads(tx, [sample])
  const now = await sampleNow(tx, sample)
  const graded = sample.endedBecause === null ? [] : now.places.filter((p) => p.grades.length > 0).toSorted((a, b) => a.place - b.place)
  const rules = await rulesJson(tx, system.projectId, now, graded.map((p) => p.id), { userId: '', mayDraw: true, seesAll: true, mayGrade: false }, at)
  return {
    number: sample.number,
    drawnAt: sample.createdAt.toISOString(),
    endedAt: sample.endedAt?.toISOString() ?? null,
    seed: sample.seed,
    population: sample.population,
    size: head!.size,
    graded: head!.graded,
    goal: head!.goal,
    figure: head!.figure,
    layers: layersJson(await layersOfSample(tx, sample.id), now).map(({ title, money, rules: all, graded: done, figure }) => ({ area: title, money, rules: all, graded: done, figure })),
    grades: rules.map((r) => ({
      place: r.place,
      rule: r.ruleId,
      ref: r.ref,
      area: r.title,
      text: r.text,
      now: r.now,
      answers: r.answers
        .filter((a) => a.replacedAt === null)
        .toSorted((a, b) => order(a.at, b.at) || order(a.answer, b.answer))
        .map((a) => {
          const answer: DataSample['grades'][number]['answers'][number] = { by: null, answer: a.answer, right: a.right, at: a.at, counts: a.counts }
          people.add(a.by?.id ?? null, a.at, (name) => (answer.by = name), a.expert?.name)
          return answer
        }),
    })),
  }
}

/** Where the code of the rules is from, and the commits at which it was read. */
function repositoriesIn(rules: readonly DataRule[]): Content['repositories'] {
  const byName = Map.groupBy(rules.flatMap((r) => [...r.code, ...(r.codeRead?.code ?? [])]), (l) => l.repository)
  return [...byName].toSorted((a, b) => compareNames(a[0], b[0])).map(([name, lines]) => ({
    name,
    commits: [...Map.groupBy(lines, (l) => l.commit)].flatMap(([commit, at]) => (commit === null ? [] : [{ commit, places: at.length }])).toSorted((a, b) => b.places - a.places || order(a.commit, b.commit)),
  }))
}

/** What the page and the list say of a content. */
export const holdsOf = ({ counts, areas, rules, sample }: Content): OldSystemHolds => ({
  rules: counts.rules,
  all: counts.all,
  confirmed: counts.states.confirmed,
  areas: areas.length,
  differences: counts.differences,
  hidden: counts.leftOut,
  toAccept: rules.filter((r) => r.newWords).length,
  figure: sample?.figure ? { ...sample.figure, graded: sample.graded } : null,
})
