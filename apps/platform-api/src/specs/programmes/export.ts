/**
 * The release view of a programme as CSV (SGN-4.2): one line for each project, in the order of the page, with what the
 * reader may know of it. A project that keeps its numbers to itself, is archived or left out has a line that says so in
 * words and no numbers. The file is written as the work items' export writes its own (`work-items/export-csv.ts`).
 */
import type { ProgrammeReleaseProject, ProgrammeReleaseView } from '@nexgile/platform-client'
import { csvCell } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../work-items/export-csv.ts'

const READINESS_KEYS = {
  none: 'specs.programmes.readiness.none',
  named: 'specs.programmes.readiness.named',
  ready: 'specs.programmes.readiness.ready',
  frozen: 'specs.programmes.readiness.frozen',
} as const

/** The state of a project's line in one word, as the page says it. */
export const stateKeyOf = (p: Pick<ProgrammeReleaseProject, 'archived' | 'leftOut' | 'readiness'>): string =>
  p.leftOut ? 'specs.programmes.release.leftOut' : p.archived && p.readiness !== 'frozen' ? 'specs.programmes.state.archived' : READINESS_KEYS[p.readiness]

const count = (pick: (n: NonNullable<ProgrammeReleaseProject['numbers']>) => number) => (p: ProgrammeReleaseProject) => (p.numbers ? String(pick(p.numbers)) : '')

const COLUMNS: ReadonlyArray<{ header: string; value: (p: ProgrammeReleaseProject, words: Words, view: ProgrammeReleaseView) => string }> = [
  { header: 'specs.programmes.release.column.project', value: (p) => p.name },
  { header: 'specs.programmes.release.column.state', value: (p, words) => words(stateKeyOf(p)) },
  { header: 'specs.programmes.release.column.release', value: (p) => p.release?.name ?? '' },
  { header: 'specs.programmes.release.column.phasesApproved', value: count((n) => n.phases.approved) },
  { header: 'specs.programmes.release.column.phases', value: count((n) => n.phases.total) },
  { header: 'specs.programmes.release.column.openPoints', value: count((n) => n.openPoints) },
  { header: 'specs.workItems.status.backlog', value: count((n) => n.items.backlog) },
  { header: 'specs.workItems.status.ready', value: count((n) => n.items.ready) },
  { header: 'specs.workItems.status.blocked', value: count((n) => n.items.blocked) },
  { header: 'specs.workItems.status.inProgress', value: count((n) => n.items.in_progress) },
  { header: 'specs.workItems.status.inReview', value: count((n) => n.items.in_review) },
  { header: 'specs.workItems.status.done', value: count((n) => n.items.done) },
  { header: 'specs.workItems.status.canceled', value: count((n) => n.items.canceled) },
  { header: 'specs.programmes.release.column.failedTests', value: count((n) => n.tests.failed) },
  { header: 'specs.programmes.release.column.tests', value: count((n) => n.tests.total) },
  { header: 'specs.programmes.release.column.lateRequests', value: count((n) => n.lateRequests) },
  { header: 'specs.programmes.release.column.at', value: (p, words, view) => (p.numbers ? `${view.at.slice(0, 16).replace('T', ' ')} UTC` : p.archived || p.leftOut ? '' : words('specs.programmes.release.notPublished')) },
]

export function releaseCsv(view: ProgrammeReleaseView, words: Words = englishWords): string {
  const lines = [COLUMNS.map((c) => csvCell(words(c.header))).join(','), ...view.projects.map((p) => COLUMNS.map((c) => csvCell(c.value(p, words, view))).join(','))]
  return `\ufeff${lines.join('\r\n')}\r\n`
}

/**
 * `ONE-release-June-2027.csv`: the letters and digits of the name, whatever their script ("第11次发布"), with hyphens for
 * the rest. An accent is left out, as in the name of a repository.
 */
export const releaseFileName = (programmeKey: string, name: string): string => {
  const plain = [...name.normalize('NFKD').replace(/[\u0300-\u036f]+/g, '').normalize('NFC').replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '')].slice(0, 60).join('')
  return `${programmeKey}-release${plain ? `-${plain}` : ''}.csv`
}
