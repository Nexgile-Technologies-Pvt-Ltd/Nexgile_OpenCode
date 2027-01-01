/**
 * PGE-7 in the skill harness: what `propose_summary` answers in a fixture's project. The facts are read from the fixture's files, and the
 * statements are held against them by the service's own rules (`checkStatements`), without a database.
 */
import { openPointKey } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { linesWithDates, SUMMARY_PARTS, summaryMarkdown, summaryTitle } from '@nexgile/spec-model/one-page-summary'
import { documentFilePath, type DesignRoots } from '../../src/specs/design-docs/export-path.ts'
import { checkStatements, type GivenStatement, type Named } from '../../src/specs/summaries/check.ts'
import { FACTS_LIMITS, openingOf, type SummaryFacts } from '../../src/specs/summaries/facts.ts'
import { keyOf, pagePath, pageTitle, parseRef, type PageRow, type ParsedRef, type SourceNow } from '../../src/specs/summaries/sources.ts'
import { DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT } from '../../src/specs/store.ts'
import type { FixtureDocument, FixtureNote, FixturePhase } from './fixtures.ts'

export interface SummarisedProject {
  name: string
  key: string
  /** Its page in the web app. */
  base: string
  language: SpecLanguage
  docs: readonly FixtureDocument[]
  notes: readonly FixtureNote[]
  phases: readonly FixturePhase[]
  points: ReadonlyArray<{ number: number; title: string; note: string | null }>
}

const ROOTS: DesignRoots = { repositoryId: null, specsRoot: DEFAULT_SPECS_ROOT, steeringRoot: DEFAULT_STEERING_ROOT }
const PAGES: ReadonlySet<string> = new Set(['product', 'steering', 'system_design', 'feature', 'requirements', 'bugfix', 'design', 'tasks'] satisfies Array<PageRow['kind']>)
const NEVER = new Date(0)

/** Every source of the project as the service reads it, with its words, by its key. */
function sourcesOf(p: SummarisedProject): { sources: Map<string, SourceNow>; texts: Map<string, string>; keys: Map<string, string> } {
  const found: Array<[SourceNow, string]> = [
    ...p.docs.filter((d) => PAGES.has(d.kind)).map((d): [SourceNow, string] => {
      const row: PageRow = { id: d.id, kind: d.kind as PageRow['kind'], name: d.name, title: d.title, exportPath: null, specSlug: d.spec?.slug ?? null, specTitle: d.spec?.title ?? null }
      const title = pageTitle(row)
      return [{ kind: 'document', id: d.id, mark: String(d.revision), title, label: title, path: pagePath(p.base, row), file: documentFilePath(ROOTS, row), owner: null, changedAt: NEVER }, d.markdown]
    }),
    ...p.phases.map((f): [SourceNow, string] => [{ kind: 'phase', id: f.id, mark: '1', title: f.name, label: `Phase ${f.name}`, path: `${p.base}/items/roadmap#phase-${f.id}`, file: null, owner: null, changedAt: NEVER }, `${f.name}\n${f.startDate ?? ''}\n${f.targetDate ?? ''}`]),
    ...p.points.map((o): [SourceNow, string] => {
      const key = openPointKey(o.number)
      return [{ kind: 'point', id: key, mark: '1', title: `${key} ${o.title}`, label: key, path: `${p.base}/open-points/${key}`, file: null, owner: null, changedAt: NEVER }, `${o.title}\n${o.note ?? ''}`]
    }),
    ...p.notes.map((n): [SourceNow, string] => [{ kind: 'knowledge', id: n.id, mark: '1', title: n.name, label: n.name, path: `${p.base}/knowledge?file=${n.id}`, file: null, owner: null, changedAt: NEVER }, `${n.name}\n${n.markdown}`]),
  ]
  return { sources: new Map(found.map(([s]) => [keyOf(s), s])), texts: new Map(found.map(([s, text]) => [keyOf(s), text])), keys: new Map(p.points.map((o) => [openPointKey(o.number), openPointKey(o.number)])) }
}

export function fixtureFacts(p: SummarisedProject): SummaryFacts {
  const order = (d: FixtureDocument) => (d.kind === 'product' ? 0 : d.kind === 'design' || d.kind === 'tasks' ? 2 : 1)
  const pages = p.docs.filter((d) => PAGES.has(d.kind) && d.kind !== 'steering').sort((a, b) => order(a) - order(b))
  return {
    about: { kind: 'product', id: null, name: p.name },
    language: p.language,
    pages: pages.map((d, i) => ({
      ref: `doc:${d.id}`,
      title: pageTitle({ kind: d.kind as PageRow['kind'], title: d.title, specTitle: d.spec?.title ?? null }),
      kind: d.kind,
      opening: openingOf(d.markdown, i === 0 ? FACTS_LIMITS.overview : FACTS_LIMITS.opening),
      dates: linesWithDates(d.markdown, FACTS_LIMITS.datesPerPage),
      moreDates: linesWithDates(d.markdown, FACTS_LIMITS.datesPerPage + 1).length > FACTS_LIMITS.datesPerPage,
      finished: false,
    })),
    morePages: 0,
    phases: p.phases.map((f) => ({ ref: `phase:${f.id}`, name: f.name, start: f.startDate, target: f.targetDate })),
    releases: [],
    moreReleases: 0,
    decisions: p.points.map((o) => ({ ref: openPointKey(o.number), title: o.title, owner: null, due: null })),
    moreDecisions: 0,
    themes: [],
    summary: null,
  }
}

export function fixtureSummary(p: SummarisedProject, given: readonly GivenStatement[]) {
  const { sources, texts, keys } = sourcesOf(p)
  const idOf = (ref: ParsedRef) => ref.id ?? keys.get(ref.key ?? '')
  const named = new Map(
    given.flatMap((s) => s.sources).flatMap((written): Array<[string, Named]> => {
      const ref = parseRef(written)
      return ref ? [[written, { ref, source: sources.get(`${ref.kind}:${idOf(ref)}`) ?? null }]] : []
    }),
  )
  const title = summaryTitle(p.name, p.language)
  const file = documentFilePath(ROOTS, { kind: 'product', name: 'on-one-page', specSlug: null, exportPath: null }) ?? ''
  const { problems, checked } = checkStatements(given, { place: { roots: ROOTS, file, publicUrl: 'https://app.test' }, language: p.language, current: [], stored: [] }, { named, texts, summaries: new Set(), now: new Map() })
  return { problems, words: checked.words, undecided: SUMMARY_PARTS.filter((part) => checked.parts[part].length === 0), title, markdown: summaryMarkdown({ title, language: p.language, parts: checked.parts }) }
}
