/**
 * TRC-1: the `sources` of `suggest_spec_change` and `propose_document`: which words of which knowledge file (or of a file
 * attached to the chat) each criterion, requirement or section of the agent's text rests on. Every quote is looked for in
 * the file's text with the person's own rights (`checkNamedSources`) before anything is written. One that is not there,
 * a file that is not there or not theirs to open, and a place the text does not have refuse the whole call with
 * `source_refused`: its message names each refused source and why, and `details.sources` lists them, so that the agent
 * corrects them and calls again. So an invented source never becomes a link, and none is dropped without a word.
 *
 * While `specs.requirement_sources` or `specs.knowledge` is off, the text is taken without its sources, and the answer
 * says so.
 */
import type { OrgTx } from '@nexgile/db'
import { checkNamedSources, PROBLEM_TEXT, SourcesRefused, type CheckedSource, type InsertedSource, type NamedSource, type RefusedSource } from '../../specs/requirement-sources.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { requireScope } from './lookup.ts'

/** Refused sources the message names; `details.sources` has them all. */
const NAMED_IN_TEXT = 5
/** Characters of a refused quote the message repeats, to say which one it is. */
const QUOTE_CHARS = 60

/** Whether a call's sources are kept: they are never a reason to refuse the text while the switch is off. */
export function namedSourcesOn(deps: McpToolDeps, ctx: McpToolContext, orgId: string): boolean {
  const who = { orgId, userId: ctx.principal.userId }
  return deps.app.flags.isEnabled('specs.requirement_sources', who) && deps.app.flags.isEnabled('specs.knowledge', who)
}

export const SOURCES_OFF_NOTE = ' Its sources were not kept: sources of requirements are turned off for now.'

/** What a refusal says: nothing was written, which sources, and what to do about them. */
export function sourcesRefusedText(named: ReadonlyArray<Pick<NamedSource, 'anchor' | 'quote'>>, refused: readonly RefusedSource[]): string {
  const one = (text: string, max: number) => {
    const line = text.replace(/\s+/g, ' ').trim()
    const chars = Array.from(line)
    return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line
  }
  const lines = refused.slice(0, NAMED_IN_TEXT).map((r) => {
    const source = named[r.index]
    const quote = source?.quote ? `, “${one(source.quote, QUOTE_CHARS)}”` : ''
    return `sources[${r.index}] (${one(source?.anchor ?? '', 40)}${quote}): ${PROBLEM_TEXT[r.problem]}`
  })
  const more = refused.length > NAMED_IN_TEXT ? `\nand ${refused.length - NAMED_IN_TEXT} more (details.sources).` : ''
  return `Nothing was written: ${refused.length === 1 ? 'a source was' : `${refused.length} sources were`} refused.\n${lines.join('\n')}${more}\nCopy each quote word for word from the file as you read it, name each place as your text writes it, or leave the source out; then call again.`
}

export function sourcesRefused(named: ReadonlyArray<Pick<NamedSource, 'anchor' | 'quote'>>, refused: readonly RefusedSource[]): McpToolFailure {
  return new McpToolFailure('source_refused', sourcesRefusedText(named, refused), { sources: refused.map((r) => ({ index: r.index, problem: r.problem })) })
}

/** The files and words of a call's sources, checked as the person; refuses the call when one is not what it says. */
export async function checkedNamedSources(tx: OrgTx, ctx: McpToolContext, projectId: string, named: readonly NamedSource[]): Promise<CheckedSource[]> {
  requireScope(ctx, 'document.read')
  const { checked, refused } = await checkNamedSources(tx, { userId: ctx.principal.userId }, projectId, named)
  if (refused.length > 0) throw sourcesRefused(named, refused)
  return checked as CheckedSource[]
}

/** Runs what writes the text, with the refusal of a place said in the tool's words. */
export async function refusingSources<T>(named: readonly NamedSource[], write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    if (err instanceof SourcesRefused) throw sourcesRefused(named, err.refused)
    throw err
  }
}

/** What the answer says of the sources that went with a suggestion. */
export function sourcesNote(made: readonly InsertedSource[]): string {
  const kept = made.filter((m) => 'id' in m || m.problem === 'already_there').length
  const limit = made.find((m) => 'problem' in m && m.problem === 'limit')
  const gone = made.filter((m) => 'problem' in m && m.problem === 'not_found').length
  const parts: string[] = []
  if (kept > 0) parts.push(` It has ${kept === 1 ? 'its source' : `its ${kept} sources`}, which ${kept === 1 ? 'counts' : 'count'} once it is accepted.`)
  if (limit && 'max' in limit) parts.push(` ${made.filter((m) => 'problem' in m && m.problem === 'limit').length} of its sources were not kept: the document or the place has as many as it may (${limit.max}).`)
  if (gone > 0) parts.push(` ${gone} of its sources ${gone === 1 ? 'was' : 'were'} not kept: the file was deleted meanwhile.`)
  return parts.join('')
}
