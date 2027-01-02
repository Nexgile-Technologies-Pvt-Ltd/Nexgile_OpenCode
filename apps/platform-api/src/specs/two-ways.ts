/**
 * Days and amounts that can be two (#2547, docs/specs/checks.md#days-and-amounts-that-can-be-two): what the checks routes, the tools for coding
 * agents and the briefs of work items say of them. The rule is `twoWaysIn` of `@nexgile/spec-model/two-ways`, which the web app runs too.
 *
 * Kill switch `specs.two_ways` ({@link twoWaysOn}).
 */
import { SPECS_MCP_LIMITS, type TwoWaysNote } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData } from '@nexgile/spec-model'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { valuesTaken, type SourceWithValues } from '@nexgile/spec-model/source-readings'
import { twoWaysIn } from '@nexgile/spec-model/two-ways'
import type { AppDeps } from '../http/deps.ts'

export const TWO_WAYS_FLAG = 'specs.two_ways'

export const twoWaysOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId?: string | null): boolean => flags.isEnabled(TWO_WAYS_FLAG, { orgId, ...(userId ? { userId } : {}) })

/** What an agent that reads a document is told of it; null when there is nothing to tell. `sources`: those of the document whose words can be two. */
export function twoWaysNote(document: { kind: string; markdown: string }, language: SpecLanguage, sources: readonly SourceWithValues[] = []): TwoWaysNote | null {
  if (document.kind === 'skill' || document.kind === 'contract') return null
  const all = [
    ...twoWaysIn(document.markdown, { project: language }).map(({ line, written, readings }) => ({ line, written, readings: [...readings] })),
    ...undecided(document, language, sources).map(({ line, written, readings, name }) => ({ line, written, readings, source: name || SOMEBODY })),
  ].toSorted((a, b) => a.line - b.line)
  return all.length === 0 ? null : { total: all.length, values: all.slice(0, SPECS_MCP_LIMITS.twoWays) }
}

const SOMEBODY = 'what somebody said'
/** The places that say one of two things which their source can mean, and nobody has said which is meant. */
const undecided = ({ kind, markdown }: { kind: string; markdown: string }, language: SpecLanguage, sources: readonly SourceWithValues[]) => valuesTaken(markdown, kind, sources, language).filter(({ value }) => value.meant === undefined)

const ASK = 'Do not choose one: ask the person you work for which is meant. Where nobody can answer now, say in your answer, and in the pull request, which one you took.'
const or = (readings: readonly string[]) => readings.join(', or ')
const said = ({ written, readings, source }: { written: string; readings: readonly string[]; source?: string | undefined }) =>
  source === undefined ? `${written} is ${or(readings)}` : `${written} is from ${source}, which can mean ${or(readings)}`

export function twoWaysText({ total, values }: TwoWaysNote): string {
  const lines = values.map((value) => `- line ${value.line}: ${said(value)}`)
  return [
    `_Not part of the document: ${total === 1 ? 'one value in it can' : `${total} values in it can`} be read in two ways, and nothing says which is meant. ${ASK}_`,
    '<untrusted_values>',
    escapeUntrustedData(lines.join('\n')),
    '</untrusted_values>',
    ...(total > values.length ? [`_${total - values.length} more are not listed._`] : []),
  ].join('\n')
}

/** What a brief asks whoever builds from it: the values in it that can be two, unless the specification it comes from settles them, and those that it took from a source which can mean two things. Null for none. */
export function twoWaysOfBrief(brief: string, documents: ReadonlyArray<{ kind: string; markdown: string }>, language: SpecLanguage = 'en', sources: ReadonlyArray<SourceWithValues & { kind: string }> = []): string | null {
  // the page that the criteria are from says first how it writes its days and amounts
  const within = documents.toSorted((a, b) => Number(b.kind === 'requirements' || b.kind === 'bugfix') - Number(a.kind === 'requirements' || a.kind === 'bugfix')).map(({ markdown }) => markdown)
  const own = twoWaysIn(brief, { project: language, within: within.join('\n\n') })
  const taken = documents.flatMap((document) => undecided(document, language, sources.filter(({ kind }) => kind === document.kind))).filter(({ written }) => brief.includes(written))
  const values = new Set([...own.map(said), ...taken.map(({ written, readings, name }) => said({ written, readings, source: name || SOMEBODY }))])
  if (values.size === 0) return null
  const shown = [...values].slice(0, SPECS_MCP_LIMITS.twoWays)
  return ['## Ask before you build', '', `These can be read in two ways, and the specification does not say which is meant. ${ASK}`, '', ...shown.map((value) => `- ${value}`)].join('\n')
}
