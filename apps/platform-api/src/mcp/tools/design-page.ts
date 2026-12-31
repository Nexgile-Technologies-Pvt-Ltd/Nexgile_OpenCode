/**
 * DGN-2: `propose_document` and `suggest_spec_change` for an answer that writes one page of the system's design in a long recovery run
 * (docs/specs/recovery-runs.md#the-pages-of-the-design). The page is known before the answer begins, so what it is does not depend on the call:
 *
 * - Its name, title and scope are those that the run gave it. When the project has it, nothing is proposed: the answer suggests in that document, and in
 *   no other.
 * - A page has all its sections, and none of them empty: what is missing is said, and the run has it written before it calls the page done.
 * - A credential refuses the call: the settings of a part are on its page by their names.
 * - The lines that it names are looked up on the default branch: a line behind the end of its file, and a name that stands somewhere else in the file, are
 *   said with the right line, so that the answer corrects them. Nothing is said of what cannot be read.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference'
import { designPageProblems, designPageScope, type SystemPageKind } from '@nexgile/spec-model/design-pages'
import { personScopeCheck } from '../../specs/agent-jobs/person-scope.ts'
import { projectRepositories } from '../../specs/design-docs/coverage.ts'
import { coverageEnv } from '../../specs/design-docs/routes.ts'
import { readPlaces } from '../../specs/design-map/from-code/read-parts.ts'
import { addressesOfRun, headingsOfPage, isOfSystem, liveDesign } from '../../specs/recovery/page-docs.ts'
import { productPagesThere } from '../../specs/recovery/product-pages.ts'
import type { AreaPage } from '../../specs/recovery/store.ts'
import type { AgentTurnRef } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { refuseSecrets } from './create-knowledge-note.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'

export interface PageWork {
  jobId: string
  runId: string
  /** The row of the run that this answer works on. */
  areaId: string
  projectId: string
  title: string
  page: AreaPage
  /** The product has no code (WHL-7). */
  isNew: boolean
}

export interface SystemPageWork extends PageWork {
  page: AreaPage & { kind: SystemPageKind }
}

/** The page that this answer writes, or the row whose designs it writes; null: any other answer. */
export function pageWorkOf(turn: Pick<AgentTurnRef, 'recovery'> | null | undefined): PageWork | null {
  const work = turn?.recovery
  return work?.kind === 'area' && work.area?.page ? { jobId: work.jobId, runId: work.runId, areaId: work.area.id, projectId: work.projectId, title: work.area.name, page: work.area.page, isNew: work.isNew } : null
}

type Asked = SpecsMcpToolInput<'propose_document'>

/** The answer writes a page about the system; else the designs of features (feature-design.ts). */
export const isSystemPage = (work: PageWork): work is SystemPageWork => isOfSystem(work.page)

/** The call as it is about this page. */
export function asPage(given: Asked, work: SystemPageWork): Asked {
  if (given.type !== 'system_design' || given.change) throw new McpToolFailure('invalid_input', `type: this answer writes one page of the system's design, "${work.title}", and nothing else: system_design.`)
  if (/^ {0,3}(`{3,}|~{3,}) *component\b/m.test(given.markdown)) throw new McpToolFailure('invalid_input', 'markdown: leave out the `component` blocks. The parts are on the map already; say in words what this one does.')
  const { parent: _parent, folder: _folder, open: _open, ...rest } = given
  return { ...rest, title: work.title, name: work.page.name, scope: designPageScope(work.page.kind) }
}

/** Refuses a page that the project has: a person may have written it. */
export async function refuseWhenThere(tx: OrgTx, work: SystemPageWork): Promise<void> {
  const doc = await liveDesign(tx, work.projectId, work.page.name)
  if (doc) throw new McpToolFailure('invalid_input', `The project has the page "${doc.title}" (${doc.id}) already, so nothing was proposed. Suggest in it what is new or wrong: suggest_spec_change with document "${doc.id}".`)
}

/** Refuses a suggestion in any other document than the page of this answer. */
export async function onlyOnPage(deps: McpToolDeps, orgId: string, work: SystemPageWork, documentId: string): Promise<void> {
  const doc = await deps.app.db.withOrg(orgId, (tx) => liveDesign(tx, work.projectId, work.page.name), { name: 'mcp.design_page.document' })
  if (doc?.id !== documentId) throw new McpToolFailure('forbidden', `This answer writes the page "${work.title}" and changes no other document. ${doc ? `Suggest in "${doc.id}".` : 'The project does not have it yet: propose it with propose_document.'}`)
}

/** WHL-7: refuses a suggestion in any other document than the pages of the product that this answer writes. */
export async function onlyInProduct(deps: McpToolDeps, ctx: McpToolContext, orgId: string, names: readonly string[], documentId: string): Promise<void> {
  const work = ctx.agentTurn!.recovery!
  const there = await deps.app.db.withOrg(orgId, (tx) => productPagesThere(tx, { id: work.runId, projectId: work.projectId }, names), { name: 'mcp.product_page.document' })
  if (there.some((p) => p.documentId === documentId)) return
  throw new McpToolFailure('forbidden', `This answer writes the pages of the product and changes no other document. ${there.length > 0 ? `Suggest in ${there.map((p) => `"${p.title}" (${p.documentId})`).join(', ')} alone, and propose the others.` : 'The project has none of them yet: propose them with propose_document.'}`)
}

export const quoted = (names: readonly string[]) => names.map((n) => `"${n}"`).join(', ')

/** What a page has to have before it is kept; `isPiece`: more of it comes. Answers what is still missing of it. */
export async function checkPage(tx: OrgTx, work: SystemPageWork, markdown: string, isPiece: boolean): Promise<string> {
  refuseSecrets(markdown)
  const { missing, empty } = designPageProblems(markdown, await headingsOfPage(tx, work.projectId, work.page))
  const what = [...(missing.length > 0 ? [`these sections are missing: ${quoted(missing)}`] : []), ...(empty.length > 0 ? [`these hold nothing: ${quoted(empty)}`] : [])].join(', and ')
  if (what === '') return withoutLines(markdown)
  if (!isPiece) throw new McpToolFailure('invalid_input', `markdown: ${what}. Nothing was proposed. A page has all of its sections with these words as second-level headings; where there is nothing to say, one sentence says so and where you looked. Propose the whole page in one call.`)
  return ` The page is not whole yet: ${what}. Go on with it (goesOn) until it is.`
}

const WORDS_WITHOUT_LINES = 40
/** Sections that say something at length and name no place in the code. */
export function withoutLines(markdown: string): string {
  const sections = markdown.split(/^## +/m).slice(1).map((s) => ({ heading: s.split('\n', 1)[0]!.trim(), text: s.slice(s.indexOf('\n') + 1) }))
  // the last one says what the code does not
  const bare = sections.slice(0, -1).filter((s) => !s.text.includes('#[[') && s.text.split(/\s+/).length > WORDS_WITHOUT_LINES)
  if (bare.length === 0) return ''
  return ` Note: ${bare.length === 1 ? 'one section names' : `${bare.length} sections name`} no place in the code: ${quoted(bare.map((s) => s.heading))}. Add the lines behind each statement, or say what you concluded it from, and propose the page again under the same name.`
}

// ── the lines that a page names ─────────────────────────────────────────────

interface NamedLines {
  repository: string | null
  path: string
  from: number
  to: number
  /** What the sentence before the link names in backticks. */
  name: string | null
}

/** A name of the code: a function, a type, a constant, a setting. A path, a command and a word of prose are none. */
const CODE_NAME = /`([A-Za-z_$][\w$]*(?:[.#:]+[A-Za-z_$][\w$]*)*)(?:\(\))?`/g
const NAME_CHARS_BEFORE = 160
/** Lines around the ones that a link names in which a name may stand: a decorator, a comment, a signature over several lines. */
const NEAR = 3
const FILES_READ = 60
const SAID = 12

/** The lines that a page's references name, each with the name of the code right before it. Pure. */
export function linesNamed(markdown: string): NamedLines[] {
  return markdown.split('\n').flatMap((line) => {
    let end = 0
    return [...line.matchAll(CODE_REFERENCE_PATTERN)].flatMap((m): NamedLines[] => {
      const before = line.slice(Math.max(end, m.index - NAME_CHARS_BEFORE), m.index)
      end = m.index + m[0].length
      const target = m[1] === 'file' ? codeReferenceTarget(m[2]!) : null
      if (!target?.lineFrom || !target.path) return []
      // of this sentence, or this cell of a table
      const near = before.split(/[.;!?] |\|/).at(-1)!
      const name = [...near.matchAll(CODE_NAME)].at(-1)?.[1] ?? null
      return [{ repository: target.repository, path: target.path, from: target.lineFrom, to: target.lineTo ?? target.lineFrom, name }]
    })
  })
}

/** What is wrong with a line that a page names; null: nothing, or it cannot be told. Pure. */
export function lineProblem(at: Pick<NamedLines, 'path' | 'from' | 'to' | 'name'>, text: string): string | null {
  const lines = text.replace(/\n$/, '').split('\n')
  if (at.to > lines.length) return `\`${at.path}\` has ${lines.length} lines, so there is no line ${at.to}`
  // `Orders.place` is written `place` where it is made
  const last = at.name?.split(/[.#:]+/).at(-1)
  if (!last || last.length < 4) return null
  const word = new RegExp(`(?<![\\w$])${last.replace(/\$/g, '\\$')}(?![\\w$])`)
  const found = lines.flatMap((l, i) => (word.test(l) ? [i + 1] : []))
  if (found.length === 0 || found.some((n) => n >= at.from - NEAR && n <= at.to + NEAR)) return null
  return `\`${at.name}\` is not at ${at.path}#L${at.from}${at.to === at.from ? '' : `-L${at.to}`} but at line ${found.slice(0, 3).join(', ')}`
}

/** What the answer is told of the lines that its page names, as far as the default branches can be read. */
export async function linesNote(deps: McpToolDeps, ctx: McpToolContext, place: { orgId: string; projectId: string }, markdown: string): Promise<string> {
  const named = linesNamed(markdown)
  if (named.length === 0) return ''
  const all = await deps.app.db.withOrg(place.orgId, (tx) => projectRepositories(tx, place.projectId), { name: 'mcp.design_page.repositories' })
  const scope = await personScopeCheck({ db: deps.app.db, git: deps.app.git })({ ...place, userId: ctx.principal.userId })
  const repositories = scope === null ? all : all.filter((r) => scope.readable.has(r.gitRepositoryId.toLowerCase()))
  // a link without a repository is into the first one
  const own = all[0]?.fullName
  const files = new Map<string, { repository: string; path: string }>()
  for (const n of named) {
    const repository = n.repository ?? own
    if (repository && files.size < FILES_READ) files.set(`${repository.toLowerCase()}//${n.path}`, { repository, path: n.path })
  }
  const read = await readPlaces(coverageEnv(deps.app), place.orgId, repositories, [...files.values()], [])
  const problems = new Set<string>()
  for (const n of named) {
    const repository = n.repository ?? own
    const text = repository ? read.textOf({ repository, path: n.path }) : null
    const problem = text === null ? null : lineProblem(n, text)
    if (problem) problems.add(problem)
  }
  if (problems.size === 0) return ''
  const more = problems.size > SAID ? `; and ${problems.size - SAID} more` : ''
  return ` Note: ${problems.size === 1 ? 'one link does' : `${problems.size} links do`} not open the right lines: ${[...problems].slice(0, SAID).join('; ')}${more}. Read these files again, correct the lines, and send the text again.`
}

/** The files of documents that a page may link to although no repository has them yet. */
export const pageAddresses = (deps: McpToolDeps, orgId: string, work: PageWork): Promise<Set<string>> =>
  deps.app.db.withOrg(orgId, (tx) => addressesOfRun(tx, work.runId, work.projectId), { name: 'mcp.design_page.addresses' })
