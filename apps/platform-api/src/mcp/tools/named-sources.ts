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
 *
 * RUL-1: `evidence` of the same two tools: the lines of code each rule rests on. The files are read from their host at
 * the commit and compared (specs/rule-evidence/check.ts) before the transaction that writes. Wrong lines refuse the call
 * as a wrong quote does, with the lines where the words stand (`details.evidence`); a host that does not answer refuses
 * nothing: the piece is kept as not checked yet, and the answer says so. Kill switch `specs.rule_evidence`.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { checkNamedSources, codeSource, problemText, SourcesRefused, type CheckedSource, type InsertedSource, type NamedSource, type RefusedSource } from '../../specs/requirement-sources.ts'
import { checkCodeSources } from '../../specs/rule-evidence/check.ts'
import { codeCheckEnv } from '../../specs/rule-evidence/env.ts'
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

/** A piece of code as an agent names it for a rule. */
export type NamedEvidence = NonNullable<SpecsMcpToolInput<'suggest_spec_change'>['evidence']>[number]

/** What a call names for its text: sources first, then evidence, in the order `SuggestedSources.items` has them. */
export interface NamedForText {
  sources: ReadonlyArray<Pick<NamedSource, 'anchor' | 'quote'>>
  evidence: readonly NamedEvidence[]
}

/** Whether a call's evidence is kept: like sources, never a reason to refuse the text while the switch is off. */
export function evidenceOn(deps: McpToolDeps, ctx: McpToolContext, orgId: string): boolean {
  const who = { orgId, userId: ctx.principal.userId }
  return deps.app.flags.isEnabled('specs.requirement_sources', who) && deps.app.flags.isEnabled('specs.rule_evidence', who)
}

export const EVIDENCE_OFF_NOTE = ' Its evidence was not kept: evidence from code is turned off for now.'

/** What a refusal says: nothing was written, which sources or pieces of evidence, and what to do about them. */
export function sourcesRefusedText(named: NamedForText, refused: readonly RefusedSource[]): string {
  const one = (text: string, max: number) => {
    const line = text.replace(/\s+/g, ' ').trim()
    const chars = Array.from(line)
    return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line
  }
  const lines = refused.slice(0, NAMED_IN_TEXT).map((r) => {
    const piece = named.evidence[r.index - named.sources.length]
    if (piece) {
      const at = one(`${piece.path}:${piece.lineFrom}${piece.lineTo && piece.lineTo !== piece.lineFrom ? `-${piece.lineTo}` : ''}`, 120)
      return `evidence[${r.index - named.sources.length}] (${one(piece.rule, 40)}, ${at}): ${problemText(r)}`
    }
    const source = named.sources[r.index]
    const quote = source?.quote ? `, “${one(source.quote, QUOTE_CHARS)}”` : ''
    return `sources[${r.index}] (${one(source?.anchor ?? '', 40)}${quote}): ${problemText(r)}`
  })
  const pieces = refused.filter((r) => r.index >= named.sources.length).length
  const sources = refused.length - pieces
  const what = [...(sources > 0 ? [sources === 1 ? 'a source' : `${sources} sources`] : []), ...(pieces > 0 ? [pieces === 1 ? 'a piece of evidence' : `${pieces} pieces of evidence`] : [])].join(' and ')
  const more = refused.length > NAMED_IN_TEXT ? `\nand ${refused.length - NAMED_IN_TEXT} more (${[...(sources > 0 ? ['details.sources'] : []), ...(pieces > 0 ? ['details.evidence'] : [])].join(' and ')}).` : ''
  const todo = [
    ...(sources > 0 ? ['Copy each quote word for word from the file as you read it, name each place as your text writes it, or leave the source out'] : []),
    ...(pieces > 0 ? ['Read the file again at that commit, name the lines that decide the rule and copy them as they are, or leave the evidence out'] : []),
  ].join('. ')
  return `Nothing was written: ${what} ${refused.length === 1 ? 'was' : 'were'} refused.\n${lines.join('\n')}${more}\n${todo}; then call again.`
}

export function sourcesRefused(named: NamedForText, refused: readonly RefusedSource[]): McpToolFailure {
  const first = named.sources.length
  const sources = refused.filter((r) => r.index < first).map((r) => ({ index: r.index, problem: r.problem }))
  const evidence = refused.filter((r) => r.index >= first).map(({ index, ...why }) => ({ index: index - first, ...why }))
  return new McpToolFailure('source_refused', sourcesRefusedText(named, refused), { ...(sources.length > 0 ? { sources } : {}), ...(evidence.length > 0 ? { evidence } : {}) })
}

/** The files and words of a call's sources, checked as the person; refuses the call when one is not what it says. */
export async function checkedNamedSources(tx: OrgTx, ctx: McpToolContext, projectId: string, named: readonly NamedSource[]): Promise<CheckedSource[]> {
  requireScope(ctx, 'document.read')
  const { checked, refused } = await checkNamedSources(tx, { userId: ctx.principal.userId }, projectId, named)
  if (refused.length > 0) throw sourcesRefused({ sources: named, evidence: [] }, refused)
  return checked as CheckedSource[]
}

/**
 * The lines of a call's evidence, compared with their files; refuses the call when one holds other code. Outside a
 * transaction: the hosts are asked. `unchecked`: how many could not be compared now.
 */
export async function checkedEvidence(deps: McpToolDeps, ctx: McpToolContext, where: { orgId: string; projectId: string }, evidence: readonly NamedEvidence[]): Promise<{ checked: CheckedSource[]; unchecked: number }> {
  if (evidence.length === 0) return { checked: [], unchecked: 0 }
  requireScope(ctx, 'document.read')
  const outcomes = await checkCodeSources(codeCheckEnv(deps.app), { ...where, userId: ctx.principal.userId }, evidence.map((e) => ({ ...e, lineTo: e.lineTo ?? e.lineFrom })))
  const refused = outcomes.flatMap((o, index) => ('refused' in o ? [{ index, ...o.refused }] : []))
  if (refused.length > 0) throw sourcesRefused({ sources: [], evidence }, refused)
  const checked = outcomes.flatMap((o) => ('code' in o ? [codeSource(o.code)] : []))
  return { checked, unchecked: checked.filter((c) => c.code?.state === 'unchecked').length }
}

export const uncheckedNote = (unchecked: number): string =>
  unchecked === 0 ? '' : ` ${unchecked === 1 ? 'One piece of evidence is' : `${unchecked} pieces of evidence are`} not checked yet, because the repository's host did not answer; Nexgile checks ${unchecked === 1 ? 'it' : 'them'} later.`

/** Rules without evidence the answer names. */
const WITHOUT_NAMED = 10

/**
 * What the answer says of the rules of a feature document that go without evidence, once some of its rules have any: a
 * rule nobody found code for is allowed, and one that was forgotten can still be given its lines.
 */
export function withoutEvidenceNote(markdown: string, withEvidence: ReadonlySet<string>): string {
  if (withEvidence.size === 0) return ''
  const rules = parseFeatureRules(markdown)
  const unnumbered = rules.filter((r) => r.ref === null).length
  const without = ruleIdsOf(markdown).filter((id) => !withEvidence.has(id))
  const count = without.length + unnumbered
  if (count === 0) return ''
  const named = without.slice(0, WITHOUT_NAMED).join(', ')
  const more = without.length > WITHOUT_NAMED ? ` and ${without.length - WITHOUT_NAMED} more` : ''
  const noId = unnumbered > 0 ? `${unnumbered} without an id, which can have none` : ''
  return ` ${count} of its ${rules.length} rules ${count === 1 ? 'has' : 'have'} no evidence (${[...(named ? [named + more] : []), ...(noId ? [noId] : [])].join('; ')}).`
}

/** Runs what writes the text, with the refusal of a place said in the tool's words. */
export async function refusingSources<T>(named: NamedForText, write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    if (err instanceof SourcesRefused) throw sourcesRefused(named, err.refused)
    throw err
  }
}

/** What the answer says of the sources and the evidence that went with a suggestion (`made`: the `sources` first ones are sources). */
export function sourcesNote(made: readonly InsertedSource[], sources: number = made.length): string {
  const kept = (list: readonly InsertedSource[]) => list.filter((m) => 'id' in m || m.problem === 'already_there').length
  const keptSources = kept(made.slice(0, sources))
  const keptEvidence = kept(made.slice(sources))
  const limit = made.find((m) => 'problem' in m && m.problem === 'limit')
  const gone = made.filter((m) => 'problem' in m && m.problem === 'not_found').length
  const parts: string[] = []
  const has = [
    ...(keptSources > 0 ? [keptSources === 1 ? 'its source' : `its ${keptSources} sources`] : []),
    ...(keptEvidence > 0 ? [keptEvidence === 1 ? 'its piece of evidence' : `its ${keptEvidence} pieces of evidence`] : []),
  ].join(' and ')
  if (has) parts.push(` It has ${has}, which ${keptSources + keptEvidence === 1 ? 'counts' : 'count'} once it is accepted.`)
  if (limit && 'max' in limit) parts.push(` ${made.filter((m) => 'problem' in m && m.problem === 'limit').length} of its sources were not kept: the document or the place has as many as it may (${limit.max}).`)
  if (gone > 0) parts.push(` ${gone} of its sources ${gone === 1 ? 'was' : 'were'} not kept: the file was deleted meanwhile.`)
  return parts.join('')
}
