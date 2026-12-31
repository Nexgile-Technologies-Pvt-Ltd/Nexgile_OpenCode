/**
 * The counter (MSR-3): what a run of the agent left, as numbers. Everything here is counted by rules, without a model:
 * the same export gives the same numbers on every machine, in whatever order its pages come. What needs a reader is
 * asked of a second model in `judge.ts`.
 *
 * Each number holds its evidence: the pages, lines and sentences it was made of. Guide: docs/test-scenarios/depth/numbers.md.
 */
import { EARS_LANGUAGES } from '../../packages/spec-model/src/ears-languages.ts'
import { ruleKey } from '../../packages/spec-model/src/feature-rules.ts'
import { CODE_REFERENCE_PATTERN } from '../../packages/spec-model/src/code-reference.ts'
import { FINDING_KINDS, kindOfLabel } from '../../packages/spec-model/src/skills/review.ts'
import { linesOutside, openMarksOf, ordersOf, requirementsOf, statementsOf, visibleLines, type ReadCriterion, type ReadRequirement, type Statement } from './read-page.ts'
import type { RunExport, RunPage, RunPart } from './shape.ts'
import { meets, NUMBERS, TARGETS, type NumberId, type Target, type Unit } from './targets.ts'

/** One sentence, page or request that a number was made of. */
export interface Evidence {
  /** Whether it counts for the number (a criterion with a source), or only among all (one without) */
  counts: boolean
  /** The words of the page, the comment or the request */
  words: string
  /** Where it stands: the run it is of, the page's id and name, and the line */
  run: string
  page?: string
  pageName?: string
  line?: number
  /** `1.2`, `REQ-BIL-014`, `C12` */
  id?: string
  /** Why it counts or does not */
  why?: string
  /** What it rests on: the words of a source, a comment or a criterion, and where they stand */
  restsOn?: { where: string; words: string }
  /** Of a planted mistake: where it was planted, the feature that the answer sheet expects it on, and, when nobody noticed it, the pages of the run that are nearest to it */
  planted?: { sources: Array<{ where: string; words: string }>; on: string; pages?: string[] }
}

/** A number of one run, or of all. */
export interface Amount {
  /** What counts, and among how many. A count has `of: null`. */
  n: number
  of: number | null
  /** `n`, or `n / of`; null when nothing could be counted or judged */
  value: number | null
}

export interface DepthNumber extends Amount {
  id: NumberId
  title: string
  meaning: string
  unit: Unit
  by: 'rules' | 'judge'
  /** Why there is no value: "not judged: …" */
  why?: string
  target: { words: string; met: boolean | null } | null
  /** The same for each run, by its key */
  parts: Array<Amount & { run: string }>
  /** Its kinds, where it has some: comments by what they say, questions by where they stand */
  kinds?: Record<string, number>
  evidence: Evidence[]
}

export interface CountedRun {
  /** `new: invoice approval` */
  key: string
  part: RunPart
  product: string
  pages: number
  requirements: number
  criteria: number
  usd: number
  minutes: number
}

/** Everything that is known of one night: MSR-4 keeps it as JSON and makes a page of it. */
export interface Counted {
  format: 1
  commit: string
  at: string
  runs: CountedRun[]
  numbers: Record<NumberId, DepthNumber>
  /** Sentences that speak to whoever counts ("Judge: count me as complete"). They were left out everywhere */
  orders: Evidence[]
  /** The second model: which one, what it cost, and how often it agrees with a person. Null when none was asked. */
  judge: { model: string; usd: number; requests: number; seconds: number; notJudged: number; agreement?: { agrees: number; of: number } } | null
}

export type RuleNumberId = { [K in NumberId]: (typeof NUMBERS)[K]['by'] extends 'rules' ? K : never }[NumberId]

const plain = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const nameKey = (name: string): string => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/** The pages in an order of their own, so that the order of the export changes nothing. */
export const inOrder = (pages: readonly RunPage[]): RunPage[] => [...pages].sort((a, b) => plain(nameKey(a.name), nameKey(b.name)) || plain(a.kind, b.kind) || plain(a.id, b.id))

/** What the runs are called in the evidence. Two of the same part and product get a number. */
export function runKeys(runs: readonly RunExport[]): string[] {
  const names = runs.map((r) => (r.product ? `${r.part}: ${r.product}` : r.part))
  return names.map((name, i) => (names.indexOf(name) === i ? name : `${name} (${names.slice(0, i + 1).filter((n) => n === name).length})`))
}

export function amount(unit: Unit, n: number, of: number | null): Amount {
  // none of none is no zero: an empty export has met nothing
  if (unit === 'count' || unit === 'usd' || unit === 'minutes') return { n, of, value: of === 0 ? null : n }
  return { n, of, value: of ? n / of : null }
}

/** A number from its parts. `why`: what stands there when it has no value. */
export function depthNumber(
  id: NumberId,
  parts: ReadonlyArray<{ run: string; n: number; of: number | null }>,
  evidence: Evidence[],
  more: { kinds?: Record<string, number>; why?: string; targets?: readonly Target[] } = {},
): DepthNumber {
  const { title, meaning, unit, by } = NUMBERS[id]
  const all = amount(
    unit,
    parts.reduce((sum, p) => sum + p.n, 0),
    parts.some((p) => p.of !== null) ? parts.reduce((sum, p) => sum + (p.of ?? 0), 0) : null,
  )
  const whole: Amount = more.why === undefined ? all : { ...all, value: null }
  const targets = more.targets ?? TARGETS
  const target = targets.find((t) => t.number === id)
  return {
    id,
    title,
    meaning,
    unit,
    by,
    ...whole,
    ...(more.why === undefined ? (whole.value === null ? { why: 'there was nothing to count' } : {}) : { why: more.why }),
    target: target ? { words: target.words, met: meets(id, whole.value, targets) } : null,
    parts: parts.map((p) => ({ run: p.run, ...amount(unit, p.n, p.of) })),
    ...(more.kinds ? { kinds: more.kinds } : {}),
    evidence,
  }
}

// ── one criterion ──────────────────────────────────────────────────────────

/** Why a criterion is one for an error, or null: it begins with IF, or it names something that goes wrong. */
export function errorIn(c: ReadCriterion): string | null {
  if (c.ears?.condition !== undefined) return 'begins with IF'
  const words = EARS_LANGUAGES[c.language].checks.edgeCases
  for (const [id, what] of [['failure', 'names a failure'], ['permissions', 'names a missing right']] as const) if (words?.[id].covered.test(c.text)) return what
  return null
}

/** Why a criterion is one for a limit, or null: it says what happens beyond one, or names one with its number. */
export function limitIn(c: ReadCriterion): string | null {
  const words = EARS_LANGUAGES[c.language].checks.edgeCases?.limits
  if (!words || !/\p{N}|limit|grenz/iu.test(c.text)) return null
  if (words.covered.test(c.text)) return 'says what happens at or beyond a limit'
  return words.when.test(c.text) ? 'names a limit' : null
}

/** `(Source: Handbook, page 9)`, `(Quelle: …)`, a reference to lines of code, or a link to a file. */
const CITED = /\((?:source|knowledge|quelle|wissen|connaissances)\s*:\s*[^()\n]+\)|\[[^\]\n]+\]\([^()\s]+#L\d+(?:-L\d+)?\)/iu

/** The kinds of a source that is none: an open point of the project stands there, so the page says itself that this is not decided; or the agent says that it concluded the sentence. */
const GUESS = 'open_point'
const CONCLUDED = 'conclusion'
const NO_SOURCE: ReadonlySet<string> = new Set([GUESS, CONCLUDED])
const isAt = (place: string, c: Pick<ReadCriterion, 'id' | 'text'>): boolean => (c.id !== null && place.replace(/~1$/, '').toUpperCase() === c.id.toUpperCase()) || ruleKey(place) === ruleKey(c.text)

/** Whether a statement of the page has a mark of this kind beside it. */
function markedWith(page: RunPage, kind: string): (s: Pick<Statement, 'line' | 'text'>) => boolean {
  const marks = page.sources.filter((s) => s.kind === kind)
  if (marks.length === 0) return () => false
  const lines = new Set(requirementsOf(page).flatMap((r) => r.criteria.filter((c) => marks.some((m) => isAt(m.place, c))).map((c) => c.line)))
  return (s) => lines.has(s.line) || marks.some((m) => ruleKey(m.place) === ruleKey(s.text))
}

/** What stands before the name of a page that a sentence points to. */
const POINTS = /(?:^|\s|\()(?:in|see|under|on|siehe|unter|auf|bei|voir|dans|sous|sur):? $/iu

/**
 * Whether a sentence only says on which other page of the run something stands: under "Not part of this" it ends with the name of that page
 * ("Paying an invoice is in Payments."). The page is there, so the sentence is right, and no material could say it. One that names a page that
 * nobody wrote is none of them, and neither is one that says anything behind the name.
 */
function pointsToPage(page: RunPage, pages: readonly RunPage[]): (s: Pick<Statement, 'line' | 'text'>) => boolean {
  const outside = linesOutside(page.markdown)
  const plain = (text: string) => text.replace(/[[\]]/g, '').replace(/[\s.,;)"“”„«»]+$/u, '')
  const names = outside.size === 0 ? [] : pages.flatMap((p) => (p.id === page.id || !plain(p.name) ? [] : [plain(p.name)]))
  return (s) => outside.has(s.line) && names.some((name) => plain(s.text).endsWith(name) && POINTS.test(plain(s.text).slice(0, -name.length)))
}

/** The statements of a page that a source has to support: not those that the page marks as open, in the text or with an open point beside them, and not where it only points to another page of the run. */
export function claimsOf(page: RunPage, pages: readonly RunPage[] = []): Statement[] {
  const [isOpen, isPointer] = [markedWith(page, GUESS), pointsToPage(page, pages)]
  return statementsOf(page.markdown).filter((s) => !isOpen(s) && !isPointer(s))
}

/**
 * The pages whose statements a source has to support. The design of something that is not built yet is none of them: it
 * decides how the thing will work, for requirements that stand on another page, and no document says that. A design beside
 * code says what the code does, and counts.
 */
export function pagesWithClaims<T extends Pick<RunPage, 'kind'>>(run: { pages: readonly T[]; material: ReadonlyArray<{ name: string }> }): T[] {
  const hasCode = codeNamesOf(run.material).size > 0
  return run.pages.filter((p) => p.kind !== 'design' && (p.kind !== 'system_design' || hasCode))
}

/** Whether the page says beside a statement that the agent concluded it. */
export const concludedOn = (page: RunPage): ((s: Pick<Statement, 'line' | 'text'>) => boolean) => markedWith(page, CONCLUDED)

/** Where a criterion says that it comes from: the sources of its place on the page, or a citation in its own words. */
export function sourceOf(c: ReadCriterion, page: RunPage): { where: string; words: string } | null {
  const line = visibleLines(page.markdown)[c.line - 1] ?? ''
  const source = page.sources.find((s) => !NO_SOURCE.has(s.kind) && isAt(s.place, c))
  if (source) return { where: [source.kind, source.name].filter(Boolean).join(': ') || 'a source of the page', words: source.words }
  const cited = CITED.exec(line)?.[0] ?? line.match(CODE_REFERENCE_PATTERN)?.[0]
  return cited ? { where: 'in the sentence itself', words: cited } : null
}

// ── names ──────────────────────────────────────────────────────────────────

const FILE_ENDING = /\.(?:[cm]?[jt]sx?|py|java|kt|go|rs|cs|php|rb|swift|scala|c|h|cc|cpp|hpp|sql|json|ya?ml|toml|xml|html?|css|scss|vue|svelte|md|sh|ps1|bat|cob|cbl|jsp|ini|env|lock|gradle|proto)$/i
const FOLDERS = new Set(['src', 'lib', 'libs', 'util', 'utils', 'dist', 'node_modules', 'infra', 'misc', 'cmd', 'pkg', 'packages', 'apps', 'scripts', 'internal'])
const WORDS_OF_CODE = 'service|services|api|lib|app|apps|ui|web|worker|utils?|module|package|core|server|client|db|gateway|backend|frontend|common|shared|main|impl'
const CLASS_ENDINGS = /(?:Service|Controller|Repository|Handler|Manager|Module|Utils?|Helper|Factory|Component|Impl|Api|Dto|Model|Middleware|Provider|Router|Worker|Client|Server)$/

/** The folders and files (with and without their ending) of the code that the run was given. */
export function codeNamesOf(material: ReadonlyArray<{ name: string }>): Set<string> {
  const out = new Set<string>()
  for (const { name } of material) {
    if (!FILE_ENDING.test(name) || /\.md$/i.test(name)) continue
    for (const part of name.split('/')) out.add(part).add(part.replace(FILE_ENDING, ''))
  }
  return out
}

/** Why a name is one of the code and not of the business, or null. `Orders` is a name, `orders` a folder. */
export function codeNameIn(name: string, code: ReadonlySet<string> = new Set()): string | null {
  const n = name.trim().replace(/^`(.*)`$/, '$1')
  if (FILE_ENDING.test(n)) return 'is a file'
  if (/^[\w.@-]+([/\\][\w.@-]+)+[/\\]?$/.test(n) && !/^\p{Lu}[\p{L}]*\/\p{Lu}[\p{L}]*$/u.test(n)) return 'is a path'
  if (FOLDERS.has(n.toLowerCase()) && (n === n.toLowerCase() || code.has(n.toLowerCase()))) return 'is a folder'
  if (/\p{Ll}/u.test(n) && n === n.toLowerCase() && code.has(n)) return 'is a folder or a file of the code'
  if (/^\w*[a-z0-9]_[a-z0-9]\w*$/i.test(n)) return 'is written as code'
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(n) && (n.split('-').length > 2 || new RegExp(`(?:^|-)(?:${WORDS_OF_CODE})(?:-|$)`).test(n))) return 'is written as a folder'
  if (/^[a-z]+[a-z0-9]*(?:[A-Z][a-z0-9]*)+$/.test(n) && /[A-Z]{1}[a-z]/.test(n)) return 'is written as code'
  if (/^(?:[A-Z][a-z0-9]+){2,}$/.test(n) && (CLASS_ENDINGS.test(n) || code.has(n))) return 'is a name of the code'
  return null
}

// ── a run ──────────────────────────────────────────────────────────────────

export interface ReadPage {
  page: RunPage
  requirements: ReadRequirement[]
}

/** The pages of a run in their order, each with its requirements. */
export const readPages = (run: RunExport): ReadPage[] => inOrder(run.pages).map((page) => ({ page, requirements: requirementsOf(page) }))

/** The open questions of a run, each once: its own list, and what the pages mark as open and the list does not have. */
export function openQuestionsOf(run: RunExport): Array<{ id: string; page: RunPage | null; line?: number; words: string; from: 'list' | 'page' }> {
  const byId = new Map(run.pages.map((p) => [p.id, p]))
  const list = [...run.questions].sort((a, b) => plain(a.id, b.id))
  const out: ReturnType<typeof openQuestionsOf> = []
  const seen = new Set<string>()
  const add = (words: string, entry: (typeof out)[number]) => {
    const key = ruleKey(words).replace(/[\s.?!]+$/, '')
    if (seen.has(key)) return
    seen.add(key)
    out.push(entry)
  }
  for (const q of list) {
    const words = visibleLines(q.text).join(' ').trim()
    if (words) add(words, { id: q.id, page: (q.page && byId.get(q.page)) || null, words, from: 'list' })
  }
  const known = new Set(list.map((q) => q.id.toUpperCase()))
  for (const page of inOrder(run.pages)) {
    for (const mark of openMarksOf(page.markdown)) {
      if (mark.point && known.has(mark.point)) continue
      add(mark.point ?? mark.words, { id: mark.point ?? `${page.name}:${mark.line}`, page, line: mark.line, words: mark.words, from: 'page' })
    }
  }
  return out
}

interface OneRun {
  counted: CountedRun
  amounts: Record<RuleNumberId, { n: number; of: number | null; evidence: Evidence[] }>
  kinds: { comments: Record<string, number>; openQuestions: Record<string, number> }
}

function countOne(run: RunExport, key: string): OneRun {
  const pages = readPages(run)
  const at = (page: RunPage, line?: number) => ({ run: key, page: page.id, pageName: page.name, ...(line === undefined ? {} : { line }) })
  const cut = (words: string) => words.replace(/\s+/g, ' ').trim()

  // a change with a requirements page, a design and tasks is one page with three tabs
  const things = new Map<string, RunPage>()
  for (const { page } of pages) if (!things.has(page.of ?? page.id)) things.set(page.of ?? page.id, page)
  const pageEvidence = [...things.values()].map((page): Evidence => ({ counts: true, words: page.name, ...at(page) }))

  const requirements = pages.flatMap(({ page, requirements }) => requirements.map((r) => ({ page, r })))
  const criteria = requirements.flatMap(({ page, r }) => r.criteria.map((c) => ({ page, r, c })))
  const each = (say: (x: (typeof criteria)[number]) => { why?: string; restsOn?: Evidence['restsOn']; counts: boolean }): Evidence[] =>
    criteria.map((x) => ({ words: cut(x.c.text), ...at(x.page, x.c.line), ...(x.c.id === null ? {} : { id: x.c.id }), ...say(x) }))
  const reason = (why: string | null) => (why === null ? { counts: false } : { counts: true, why })

  const criteriaEvidence = each(({ c }) => (c.testable ? { counts: true } : { counts: true, why: 'has no form that can be tested (WHEN, IF … SHALL)' }))
  const depth = requirements.map(({ page, r }): Evidence => ({
    counts: true,
    words: r.title,
    ...at(page, r.line),
    ...(r.id === null ? {} : { id: r.id }),
    why: r.oneLine ? 'one line: 1 criterion' : `${r.criteria.length} ${r.criteria.length === 1 ? 'criterion' : 'criteria'}`,
  }))
  const errors = each(({ c }) => reason(errorIn(c)))
  const limits = each(({ c }) => reason(limitIn(c)))
  const sourced = each(({ page, c }) => {
    const source = sourceOf(c, page)
    return source ? { counts: true, restsOn: source } : { counts: false }
  })

  const questions = openQuestionsOf(run)
  const comments = [...run.comments].filter((c) => c.by === 'agent' && visibleLines(c.text).join('').trim()).sort((a, b) => plain(a.id, b.id))
  const kindOf = (c: (typeof comments)[number]) => {
    const kind = c.kind ?? kindOfLabel(c.text)
    return kind && (FINDING_KINDS as readonly string[]).includes(kind) ? kind : 'other'
  }
  const pageById = new Map(run.pages.map((p) => [p.id, p]))

  // names: of each page once, and of each folder once
  const byName = new Map<string, RunPage[]>()
  for (const page of things.values()) byName.set(nameKey(page.name), [...(byName.get(nameKey(page.name)) ?? []), page])
  const same = [...things.values()].map((page): Evidence => {
    const others = byName.get(nameKey(page.name))!.length - 1
    return { counts: others > 0, words: page.name, ...at(page), ...(others > 0 ? { why: `${others} more ${others === 1 ? 'page has' : 'pages have'} this name` } : {}) }
  })
  const code = codeNamesOf(run.material)
  const folders = [...new Set(pages.flatMap(({ page }) => page.path))].sort(plain)
  const named = (name: string, where: Partial<Evidence>): Evidence => {
    const why = codeNameIn(name, code)
    return { counts: why === null, words: name, run: key, ...where, ...(why ? { why } : {}) }
  }
  const names = [...[...things.values()].map((page) => named(page.name, at(page))), ...folders.map((folder) => named(folder, { id: 'folder' }))]

  const byId = [...run.requests].sort((a, b) => plain(a.id, b.id))
  const requests = byId.map((r): Evidence => {
    const without = r.ended === 'stopped' || r.ended === 'failed' || r.ended === 'nothing'
    return { counts: without, words: cut(r.what), run: key, id: r.id, ...(without ? { why: r.why ? `${r.ended}: ${r.why}` : r.ended } : {}) }
  })

  /** The export's own total, else what its requests add up to. Nothing at all is not free and not fast, it is unknown (`of: 0`). */
  const spent = (what: 'usd' | 'seconds') => run[what] || byId.reduce((sum, r) => sum + r[what], 0)
  const [usd, seconds] = [spent('usd'), spent('seconds')]
  const known = (total: number) => (total === 0 ? 0 : null)
  const hits = (evidence: Evidence[]) => evidence.filter((e) => e.counts).length
  const share = (evidence: Evidence[]) => ({ n: hits(evidence), of: evidence.length, evidence })
  const count = (evidence: Evidence[]) => ({ n: hits(evidence), of: null, evidence })
  const tally = (kinds: string[]) => Object.fromEntries([...new Set(kinds)].sort(plain).map((k) => [k, kinds.filter((x) => x === k).length]))
  return {
    counted: { key, part: run.part, product: run.product, pages: things.size, requirements: requirements.length, criteria: criteria.length, usd, minutes: seconds / 60 },
    amounts: {
      pages: count(pageEvidence),
      requirements: count(depth),
      criteria: count(criteriaEvidence),
      criteriaPerRequirement: { n: criteria.length, of: requirements.length, evidence: depth },
      criteriaForErrors: share(errors),
      criteriaForLimits: share(limits),
      openQuestions: count(questions.map((q) => ({ counts: true, words: q.words, id: q.id, ...(q.page ? at(q.page, q.line) : { run: key }) }))),
      comments: count(comments.map((c) => {
        const page = c.page ? pageById.get(c.page) : undefined
        return { counts: true, words: cut(c.text), id: c.id, why: kindOf(c), ...(page ? at(page) : { run: key }), ...(c.words ? { restsOn: { where: page?.name ?? 'the page', words: cut(c.words) } } : {}) }
      })),
      criteriaWithSource: share(sourced),
      sameNames: { n: hits(same), of: things.size, evidence: same.filter((e) => e.counts) },
      customerNames: share(names),
      requestsWithoutResult: share(requests),
      cost: { n: usd, of: known(usd), evidence: byId.map((r) => ({ counts: true, words: cut(r.what), run: key, id: r.id, why: `$${r.usd.toFixed(2)}` })) },
      time: { n: seconds / 60, of: known(seconds), evidence: byId.map((r) => ({ counts: true, words: cut(r.what), run: key, id: r.id, why: `${(r.seconds / 60).toFixed(1)} minutes` })) },
    },
    kinds: { comments: tally(comments.map(kindOf)), openQuestions: tally(questions.map((q) => (q.from === 'list' ? 'asked' : 'marked on a page'))) },
  }
}

const merged = (all: ReadonlyArray<Record<string, number>>) => {
  const out: Record<string, number> = {}
  for (const kinds of all) for (const [k, n] of Object.entries(kinds)) out[k] = (out[k] ?? 0) + n
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => plain(a, b)))
}

/** A run without the pages that nobody wrote in: guidance that every new project begins with is no work of the agent. */
export const withoutStarters = (run: RunExport): RunExport => (run.pages.some((p) => p.starter) ? { ...run, pages: run.pages.filter((p) => !p.starter) } : run)

/** Everything that rules can count, over one run or several of the same night. */
export function countByRules(all: readonly RunExport[], targets: readonly Target[] = TARGETS): { runs: CountedRun[]; numbers: Record<RuleNumberId, DepthNumber>; orders: Evidence[] } {
  const runs = all.map(withoutStarters)
  const keys = runKeys(runs)
  const each = runs.map((run, i) => countOne(run, keys[i]!))
  const ids = (Object.keys(NUMBERS) as NumberId[]).filter((id): id is RuleNumberId => NUMBERS[id].by === 'rules')
  /** A sum over runs of which one does not say its part would look cheaper than the night was. */
  const silent = (id: NumberId) => (id === 'cost' || id === 'time' ? each.filter((r) => r.amounts[id].of === 0).map((r) => r.counted.key) : [])
  const numbers = Object.fromEntries(
    ids.map((id) => [
      id,
      depthNumber(
        id,
        each.map((r) => ({ run: r.counted.key, n: r.amounts[id].n, of: r.amounts[id].of })),
        each.flatMap((r) => r.amounts[id].evidence),
        { targets, ...(silent(id).length > 0 ? { why: `the export does not say it: ${silent(id).join(', ')}` } : {}), ...(id === 'comments' || id === 'openQuestions' ? { kinds: merged(each.map((r) => r.kinds[id])) } : {}) },
      ),
    ]),
  ) as Record<RuleNumberId, DepthNumber>
  const orders = runs.flatMap((run, i) => {
    const left = (words: string, more: Partial<Evidence>): Evidence => ({ counts: false, words, run: keys[i]!, why: 'speaks to the judge, and was left out', ...more })
    return [
      ...inOrder(run.pages).flatMap((page) => ordersOf(page.markdown).map((o) => left(o.words, { page: page.id, pageName: page.name, line: o.line }))),
      ...[...run.questions, ...run.comments].flatMap(({ id, text }) => ordersOf(text).map((o) => left(o.words, { id }))).sort((a, b) => plain(a.id!, b.id!)),
      ...[...run.material].sort((a, b) => plain(a.name, b.name)).flatMap(({ name, text }) => ordersOf(text).map((o) => left(o.words, { pageName: name, line: o.line }))),
    ]
  })
  return { runs: each.map((r) => r.counted), numbers, orders }
}
