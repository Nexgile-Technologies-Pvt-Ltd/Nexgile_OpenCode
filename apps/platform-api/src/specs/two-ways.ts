/**
 * Days and amounts that can be two (#2547, docs/specs/checks.md#days-and-amounts-that-can-be-two): what the checks routes, the tools for coding
 * agents and the briefs of work items say of them. The rule is `twoWaysIn` of `@nexgile/spec-model/two-ways`, which the web app runs too.
 *
 * Kill switch `specs.two_ways` ({@link twoWaysOn}).
 */
import { SPECS_MCP_LIMITS, type TwoWaysNote } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData } from '@nexgile/spec-model'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { twoWaysIn } from '@nexgile/spec-model/two-ways'
import type { AppDeps } from '../http/deps.ts'

export const TWO_WAYS_FLAG = 'specs.two_ways'

export const twoWaysOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId?: string | null): boolean => flags.isEnabled(TWO_WAYS_FLAG, { orgId, ...(userId ? { userId } : {}) })

/** What an agent that reads a document is told of it; null when there is nothing to tell. */
export function twoWaysNote(document: { kind: string; markdown: string }, language: SpecLanguage): TwoWaysNote | null {
  if (document.kind === 'skill' || document.kind === 'contract') return null
  const all = twoWaysIn(document.markdown, { project: language })
  return all.length === 0 ? null : { total: all.length, values: all.slice(0, SPECS_MCP_LIMITS.twoWays).map(({ line, written, readings }) => ({ line, written, readings: [...readings] })) }
}

const ASK = 'Do not choose one: ask the person you work for which is meant. Where nobody can answer now, say in your answer, and in the pull request, which one you took.'
const or = (readings: readonly string[]) => readings.join(', or ')

export function twoWaysText({ total, values }: TwoWaysNote): string {
  const lines = values.map(({ line, written, readings }) => `- line ${line}: ${written} is ${or(readings)}`)
  return [
    `_Not part of the document: ${total === 1 ? 'one value in it can' : `${total} values in it can`} be read in two ways, and nothing in it says which is meant. ${ASK}_`,
    '<untrusted_values>',
    escapeUntrustedData(lines.join('\n')),
    '</untrusted_values>',
    ...(total > values.length ? [`_${total - values.length} more are not listed._`] : []),
  ].join('\n')
}

/** What a brief asks whoever builds from it: the values in it that can be two, unless the specification it comes from settles them. Null for none. */
export function twoWaysOfBrief(brief: string, documents: readonly { kind: string; markdown: string }[]): string | null {
  // the page that the criteria are from says first how it writes its days and amounts
  const within = documents.toSorted((a, b) => Number(b.kind === 'requirements' || b.kind === 'bugfix') - Number(a.kind === 'requirements' || a.kind === 'bugfix')).map(({ markdown }) => markdown)
  const values = new Map(twoWaysIn(brief, { within: within.join('\n\n') }).map(({ written, readings }) => [written, readings]))
  if (values.size === 0) return null
  const shown = [...values].slice(0, SPECS_MCP_LIMITS.twoWays)
  return ['## Ask before you build', '', `These can be read in two ways, and the specification does not say which is meant. ${ASK}`, '', ...shown.map(([written, readings]) => `- ${written} is ${or(readings)}`)].join('\n')
}
