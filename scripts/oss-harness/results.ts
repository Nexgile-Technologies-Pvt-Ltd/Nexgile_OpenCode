/**
 * What one person has checked, page by page: `docs/test-scenarios/open-source/results/<dev>.json`, and the report made of
 * it. Each person writes one file of their own, so 14 people never change the same one.
 */
import { join } from 'node:path'
import { coverageByGroup, personChannels, personRoutes, readJson, writeJson, type Coverage, type GroupCoverage, type Used } from './coverage.ts'
import { FEATURE_GROUPS, groupOfPage, pageFile, pagesFor } from './features.ts'
import { assignmentOf } from './repositories.ts'

export const RESULTS_DIR = 'docs/test-scenarios/open-source/results'

/** `pass`: it did what the page says. `fixed`: it did not, and does now. `blocked`: it could not be checked, and why. */
export const OUTCOMES = ['pass', 'fixed', 'blocked'] as const
export type Outcome = (typeof OUTCOMES)[number]

export interface PageResult {
  outcome: Outcome
  /** What was done and seen, with the project's own names: enough for somebody else to do it again */
  checked: string
  /** The issue of a defect, or of what blocks the check */
  issue?: number
  /** The commit on `main` that repaired it */
  commit?: string
  at: string
}

export interface Results {
  dev: string
  repository: string
  commit: string
  pages: Record<string, PageResult>
  /** Routes and channels that cannot answer on a local stack, with the reason */
  unreachable: Record<string, string>
  /** The routes and channels that answered well at least once, on this machine or on one before it */
  used: { routes: string[]; channels: string[] }
}

export const resultsFile = (root: string, dev: string): string => join(root, RESULTS_DIR, `${dev}.json`)

export function readResults(root: string, dev: string): Results {
  const { main } = assignmentOf(dev)
  return readJson<Results>(resultsFile(root, dev), { dev, repository: main.upstream, commit: main.commit, pages: {}, unreachable: {}, used: { routes: [], channels: [] } })
}

const answeredWell = (used: Record<string, Used>, known: readonly string[], before: readonly string[]): string[] => known.filter(id => used[id]?.ok || before.includes(id)).sort()

/** Keeps what this machine has seen: a cloud session's machine goes, the results are on `main`. */
export function withCoverage(results: Results, coverage: Coverage): Results {
  return { ...results, used: { routes: answeredWell(coverage.routes, personRoutes(), results.used.routes), channels: answeredWell(coverage.channels, personChannels(), results.used.channels) } }
}

/** What was used on all machines together. */
export function allCoverage(results: Results, coverage: Coverage): Coverage {
  const before = (ids: readonly string[], now: Record<string, Used>): Record<string, Used> => ({ ...Object.fromEntries(ids.filter(id => !now[id]?.ok).map(id => [id, { ok: 1, refused: 0, failed: 0, maxMs: 0 }])), ...Object.fromEntries(Object.entries(now).filter(([id, u]) => u.ok || !ids.includes(id))) })
  return { routes: before(results.used.routes, coverage.routes), channels: before(results.used.channels, coverage.channels) }
}

export interface NewPageResult {
  page: string
  outcome: string
  checked: string
  issue?: number
  commit?: string
}

const MIN_WORDS = 8

export function recordPage(results: Results, given: NewPageResult, at = new Date()): Results {
  if (!groupOfPage(given.page)) throw new Error(`no page "${given.page}": name it as in specs/approvals, cloud/billing or desktop/E3-terminal`)
  if (!(OUTCOMES as readonly string[]).includes(given.outcome)) throw new Error(`the outcome is ${OUTCOMES.join(', ')} (got "${given.outcome}")`)
  if (given.checked.trim().split(/\s+/).length < MIN_WORDS) throw new Error(`say what was done and what was seen, in at least ${MIN_WORDS} words`)
  if (given.outcome === 'fixed' && !given.commit) throw new Error('a fixed page names the commit: --commit=<sha>')
  if (given.outcome === 'blocked' && !given.issue) throw new Error('a blocked page names the issue that says what is missing: --issue=<number>')
  const page: PageResult = { outcome: given.outcome as Outcome, checked: given.checked.trim(), ...(given.issue ? { issue: given.issue } : {}), ...(given.commit ? { commit: given.commit } : {}), at: at.toISOString() }
  return { ...results, pages: { ...results.pages, [given.page]: page } }
}

export function recordUnreachable(results: Results, id: string, reason: string): Results {
  if (!personRoutes().includes(id) && !personChannels().includes(id)) throw new Error(`"${id}" is no route or channel that a person calls`)
  if (reason.trim().split(/\s+/).length < 5) throw new Error('say why it cannot answer on this stack, in at least 5 words')
  return { ...results, unreachable: { ...results.unreachable, [id]: reason.trim() } }
}

export const saveResults = (root: string, results: Results): void => writeJson(resultsFile(root, results.dev), results)

export interface Remaining {
  pages: string[]
  routes: string[]
  channels: string[]
}

export const groupsOf = (results: Results, coverage: Coverage): GroupCoverage[] => coverageByGroup(allCoverage(results, coverage), new Set(Object.keys(results.unreachable)))

/** What is left before the work is complete. */
export function remaining(results: Results, coverage: Coverage): Remaining {
  const groups = groupsOf(results, coverage)
  return {
    pages: pagesFor(assignmentOf(results.dev).deep).filter(page => !results.pages[page]),
    routes: groups.flatMap(g => g.routes.missing),
    channels: groups.flatMap(g => g.channels.missing),
  }
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')

export function report(results: Results, coverage: Coverage): string {
  const assignment = assignmentOf(results.dev)
  const left = remaining(results, coverage)
  const mine = new Set(pagesFor(assignment.deep))
  const count = (outcome: Outcome) => Object.values(results.pages).filter(p => p.outcome === outcome).length
  const groups = groupsOf(results, coverage)
  const lines = [
    `# ${results.dev}: ${results.repository}`,
    '',
    `<!-- Made by "bun run oss:harness report ${results.dev}" from ${results.dev}.json. Do not edit by hand. -->`,
    '',
    `The product tested with [${assignment.main.upstream}](https://github.com/${assignment.main.upstream}) at \`${assignment.main.commit.slice(0, 12)}\` (${assignment.main.languages}), which replaces`,
    `[${assignment.old.upstream}](https://github.com/${assignment.old.upstream}) (${assignment.old.languages}). How it is done: [README](../README.md).`,
    '',
    `${count('pass')} pages pass, ${count('fixed')} were repaired, ${count('blocked')} are blocked, ${left.pages.length} are not checked yet.`,
    '',
    '| Group | Pages | Routes used | Channels used |',
    '| --- | --- | --- | --- |',
    ...groups.map((g) => {
      const pages = FEATURE_GROUPS.find(f => f.id === g.id)!.pages.filter(p => mine.has(p))
      return `| ${g.title}${g.id === assignment.deep ? ' (in depth)' : ''} | ${pages.filter(p => results.pages[p]).length} of ${pages.length} | ${g.routes.used} of ${g.routes.all} | ${g.channels.used} of ${g.channels.all} |`
    }),
  ]
  for (const group of FEATURE_GROUPS) {
    const pages = group.pages.filter(page => results.pages[page])
    if (pages.length === 0) continue
    lines.push('', `## ${group.title}`, '', '| Page | Result | What was checked |', '| --- | --- | --- |')
    for (const page of pages) {
      const r = results.pages[page]!
      const where = [r.issue ? `#${r.issue}` : '', r.commit ? `\`${r.commit.slice(0, 9)}\`` : ''].filter(Boolean).join(', ')
      lines.push(`| [${page}](../../../../${pageFile(page)}) | ${r.outcome}${where ? ` (${where})` : ''} | ${cell(r.checked)} |`)
    }
  }
  const unreachable = Object.entries(results.unreachable).sort(([a], [b]) => (a < b ? -1 : 1))
  if (unreachable.length > 0) lines.push('', '## Not reachable on a local stack', '', '| Route or channel | Why |', '| --- | --- |', ...unreachable.map(([id, why]) => `| \`${id}\` | ${cell(why)} |`))
  return `${lines.join('\n')}\n`
}
