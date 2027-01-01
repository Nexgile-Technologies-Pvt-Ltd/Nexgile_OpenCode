/** How a change of ours is found again when its answer got lost: by the mark that stands with the issue, and by its key where the search is behind. */
import { BadInput } from '../../calls/fill.ts'
import { quoted } from '../atlassian.ts'
import { attemptAt, CLOCKS_MS, isNotThere, isTooEarly, squeezed } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, attemptsIn, type Issue, issueIn, keyOf, MARK, projectIn, searched, since, type Way, wordOf } from './shared.ts'

// ── What is found again ───────────────────────────────────────────────────────────

export const hasMark = ({ properties }: Issue, { attempt }: FunctionParts['run']): boolean => attemptsIn(properties).includes(attempt!)
export async function withMarks({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>, fields: string): Promise<Issue> {
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields, properties: MARK } }, { issue: issueIn(input) })
  return value as unknown as Issue
}
export const changedNow: AppFunction = async (parts) => ({ found: hasMark(await withMarks(parts, 'updated'), parts.run) ? [{}] : [] })
/** Another change of ours may have taken the place of the mark. When the issue stands where it should be, once more would be wrong all the same. */
export const movedNow: AppFunction = async (parts) => {
  const issue = await withMarks(parts, 'status')
  const state = wordOf(issue.fields.status)
  return { found: hasMark(issue, parts.run) || state?.toLowerCase() === String(parts.input.to).trim().toLowerCase() ? [{ state }] : [] }
}
export const goneIssue: AppFunction = async ({ input, ask }) => {
  try {
    await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'updated' } }, { issue: issueIn(input) })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

/** The search of a data center is a part of it, and only its other machines hear of a new issue a moment later. */
export const BEHIND_MS = 60_000
/** So many keys behind the last one that the search knows. */
export const NEXT_KEYS = 100
export const MOST_LOOKED_AT = 500
/**
 * The issues that carry the mark of this attempt. `count`: so many were asked for, and nobody looks on when they are there. `titles`: what a data center
 * is asked by, because its search says nothing of a mark.
 */
export async function withThisMark(way: Way, parts: Pick<FunctionParts, 'run' | 'now' | 'ask'>, { projects, titles, count }: { projects: readonly string[]; titles: ReadonlySet<string>; count: number }): Promise<Issue[]> {
  const { run, now, ask } = parts
  const from = since(new Date(Date.parse(attemptAt(run)) - CLOCKS_MS).toISOString(), 'attempt', now())
  // it may have been moved into another project since then
  const { all, isWhole } = await searched(way, parts, { jql: `creator = currentUser() AND created >= ${from} ORDER BY created DESC`, fields: ['summary'], properties: [MARK], most: MOST_LOOKED_AT })
  const ours = (issues: readonly Issue[]) => issues.filter((one) => hasMark(one, run))
  const found = ours(way.isCloud ? all : await eachWithMark({ ask }, all.filter(({ fields: f }) => titles.has(squeezed(String(f.summary))))))
  if (found.length >= count) return found
  if (!isWhole) throw new BadInput('So many issues were made since then that nobody can say yet whether this one is among them.')
  if (!way.isCloud) {
    if (isTooEarly(parts, BEHIND_MS)) throw new BadInput('The search of Jira may not know the issue yet.')
    return found
  }
  for (const project of projects) {
    const { all: [last] } = await searched(way, parts, { jql: `project = ${quoted(project)} ORDER BY key DESC`, fields: ['summary'], most: 1 })
    const [, prefix = `${project.toUpperCase()}-`, latest = '0'] = /^(.+-)(\d+)$/.exec(last?.key ?? '') ?? []
    for (let next = Number(latest) + 1; found.length < count; next += NEXT_KEYS) {
      const { value } = await ask({ method: 'POST', path: '/issue/bulkfetch', body: { issueIdsOrKeys: '${input.keys}', fields: ['summary'], properties: [MARK] } }, { keys: Array.from({ length: NEXT_KEYS }, (_, index) => `${prefix}${next + index}`) })
      const { issues } = value as unknown as { issues: Issue[] }
      found.push(...ours(issues))
      if (issues.length === 0) break
    }
  }
  return found
}
export const madeIssue = (way: Way): AppFunction => async (parts) => {
  const { input } = parts
  const found = await withThisMark(way, parts, { projects: [projectIn(input)], titles: new Set([squeezed(String(input.title))]), count: 1 })
  return { found: found.map(({ key }) => ({ issue: key })) }
}
/** A search of a data center gives no properties, so each one is read. */
export async function eachWithMark({ ask }: Asks, issues: readonly Issue[]): Promise<Issue[]> {
  const all: Issue[] = []
  for (const one of issues) all.push((await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'summary', properties: MARK } }, { issue: keyOf(one) })).value as unknown as Issue)
  return all
}
