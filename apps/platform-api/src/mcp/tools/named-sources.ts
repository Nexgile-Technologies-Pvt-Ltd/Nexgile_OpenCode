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
 * WHL-7: in place of a file, a source may name words of the project's description, of a product page, or of what the person answered in Get
 * started (`written`), while `specs.full_depth` is on.
 *
 * DBR-2: in place of a file, a source may name one value of a configuration table (`cell`), as `read_config_tables` answered
 * it: a table, a row or a value that is not there refuses the call in the same way.
 *
 * RUL-1: `evidence` of the same two tools: the lines of code each rule rests on. The files are read from their host at
 * the commit and compared (specs/rule-evidence/check.ts) before the transaction that writes. Wrong lines refuse the call
 * as a wrong quote does, with the lines where the words stand (`details.evidence`); a host that does not answer refuses
 * nothing: the piece is kept as not checked yet, and the answer says so. Kill switch `specs.rule_evidence`.
 *
 * RUL-2: `states` of the same two tools: which rules the agent read and which it concluded, with the reason. A
 * conclusion is kept as a source of its own kind; `read` is nothing to keep, for the lines say it. Kill switch
 * `specs.rule_certainty`.
 *
 * DPH-4: in full depth a rule of a feature's page for which nothing is named is kept as concluded too, with the reason that no source was
 * named (`reasonWithoutSource`), and the answer says so.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { parseFeatureRules, statementsOf, type FeatureRule } from '@nexgile/spec-model/feature-rules'
import { formatStableRequirementId, parseStableCriterionId, parseStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import { NO_SOURCE_NAMED } from '@nexgile/spec-model/rule-certainty'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { checkNamedSources, codeSource, conclusionSource, problemText, SourcesRefused, type CheckedSource, type InsertedSource, type NamedSource, type RefusedSource, type SuggestedSources, type TakenLineRef } from '../../specs/requirement-sources.ts'
import { checkCodeSources } from '../../specs/rule-evidence/check.ts'
import { codeCheckEnv } from '../../specs/rule-evidence/env.ts'
import { projectWritingStandard } from '../../specs/templates.ts'
import { takenLinesOf, noteWritten } from '../../specs/taken/store.ts'
import { agentTurnOf } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { requireScope } from './lookup.ts'

/** Refused sources the message names; `details.sources` has them all. */
const NAMED_IN_TEXT = 5
const NO_CHAT = '00000000-0000-0000-0000-000000000000'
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

/** A rule that no line of code says, as an agent names it, with why it is so sure. */
export interface NamedConclusion {
  rule: string
  reason: string
  /** Where it stands in the call's `states`. */
  index: number
}

/** How far a rule can be relied on, as an agent names it. */
export type NamedRuleState = NonNullable<SpecsMcpToolInput<'suggest_spec_change'>['states']>[number]

/** What a call names for its text: sources first, then evidence, then conclusions, in the order `SuggestedSources.items` has them. */
export interface NamedForText {
  sources: ReadonlyArray<Pick<NamedSource, 'anchor' | 'quote' | 'cell'> & { taken?: string | TakenLineRef | undefined }>
  evidence: readonly NamedEvidence[]
  concluded: readonly NamedConclusion[]
}

export const STATES_OFF_NOTE = ' The states of its rules were not kept: they are turned off for now.'

/** Whether it is kept that a rule was concluded. */
function conclusionsOn(deps: McpToolDeps, ctx: McpToolContext, orgId: string): boolean {
  const who = { orgId, userId: ctx.principal.userId }
  return deps.app.flags.isEnabled('specs.requirement_sources', who) && deps.app.flags.isEnabled('specs.rule_certainty', who)
}

/**
 * DPH-4: what stands beside a rule of a feature for which the agent named nothing, or null where nothing is said of it: in full depth no
 * sentence of an agent reads like something that somebody asked for when nobody is named for it. While evidence is turned off nothing is said
 * either: the lines that the agent did name are not kept then.
 */
export const reasonWithoutSource = async (deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, projectId: string): Promise<string | null> =>
  fullDepthOn(deps.app.flags, tx.orgId, ctx.principal.userId) && conclusionsOn(deps, ctx, tx.orgId) && evidenceOn(deps, ctx, tx.orgId) ? NO_SOURCE_NAMED[(await projectWritingStandard(tx, projectId)).language] : null

/**
 * The rules a call says it concluded (`states`); `kept`: whether they are kept, which is never a reason to refuse the
 * text while the switch is off. Only a feature document has rules with a state.
 */
export function namedConclusions(deps: McpToolDeps, ctx: McpToolContext, orgId: string, states: SpecsMcpToolInput<'suggest_spec_change'>['states'], feature: boolean): { concluded: NamedConclusion[]; kept: boolean } {
  if (!states?.length) return { concluded: [], kept: true }
  if (!feature) throw new McpToolFailure('invalid_input', 'states: only the rules of a feature document have one. Leave states out.')
  const kept = conclusionsOn(deps, ctx, orgId)
  return { concluded: kept ? states.flatMap((s, index) => (s.state === 'concluded' ? [{ rule: s.rule, reason: s.reason!, index }] : [])) : [], kept }
}

/** What goes with a suggestion's text, in the order `NamedForText` counts them. */
export const namedItems = (named: NamedForText, sources: readonly CheckedSource[], evidence: readonly CheckedSource[]): SuggestedSources['items'] => [
  ...sources.map((checked, i) => ({ anchor: named.sources[i]!.anchor, checked })),
  ...evidence.map((checked, i) => ({ anchor: named.evidence[i]!.rule, checked })),
  ...named.concluded.map((c) => ({ anchor: c.rule, checked: conclusionSource(c.reason) })),
]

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
  const [firstPiece, firstConcluded] = [named.sources.length, named.sources.length + named.evidence.length]
  const lines = refused.slice(0, NAMED_IN_TEXT).map((r) => {
    const conclusion = named.concluded[r.index - firstConcluded]
    if (conclusion) return `states[${conclusion.index}] (${one(conclusion.rule, 40)}): ${problemText(r)}`
    const piece = named.evidence[r.index - firstPiece]
    if (piece) {
      const at = one(`${piece.path}:${piece.lineFrom}${piece.lineTo && piece.lineTo !== piece.lineFrom ? `-${piece.lineTo}` : ''}`, 120)
      return `evidence[${r.index - firstPiece}] (${one(piece.rule, 40)}, ${at}): ${problemText(r)}`
    }
    const source = named.sources[r.index]
    const line = typeof source?.taken === 'object' ? source.taken.line : source?.taken
    const words = line ?? (source?.cell ? `${source.cell.table}, ${source.cell.column}: ${source.cell.value}` : source?.quote)
    const quote = words ? `, “${one(words, QUOTE_CHARS)}”` : ''
    return `sources[${r.index}] (${one(source?.anchor ?? '', 40)}${quote}): ${problemText(r)}`
  })
  const concluded = refused.filter((r) => r.index >= firstConcluded).length
  const pieces = refused.filter((r) => r.index >= firstPiece).length - concluded
  const sources = refused.length - pieces - concluded
  const what = [
    ...(sources > 0 ? [sources === 1 ? 'a source' : `${sources} sources`] : []),
    ...(pieces > 0 ? [pieces === 1 ? 'a piece of evidence' : `${pieces} pieces of evidence`] : []),
    ...(concluded > 0 ? [concluded === 1 ? 'the state of a rule' : `the states of ${concluded} rules`] : []),
  ].join(' and ')
  const more = refused.length > NAMED_IN_TEXT ? `\nand ${refused.length - NAMED_IN_TEXT} more (${[...(sources > 0 ? ['details.sources'] : []), ...(pieces > 0 ? ['details.evidence'] : []), ...(concluded > 0 ? ['details.states'] : [])].join(' and ')}).` : ''
  const cells = refused.filter((r) => named.sources[r.index]?.cell).length
  const [asked, statesOf] = [named.sources.map((s) => s.anchor), named.concluded.map((c) => c.rule)]
  const withoutCriterion = refused.some((r) => r.problem === 'anchor_not_found' && parseStableCriterionId((r.index < firstPiece ? asked[r.index] : r.index < firstConcluded ? named.evidence[r.index - firstPiece]?.rule : statesOf[r.index - firstConcluded]) ?? '') !== null)
  const todo = [
    ...(withoutCriterion ? [CRITERIA_FORM] : []),
    ...(cells > 0 ? ['Read the table with read_config_tables and name the value, the row and the column as it answers them, or leave the source out'] : []),
    ...(sources > cells ? ['Copy each quote word for word from the text as you read it, name each place as your text writes it, or leave the source out'] : []),
    ...(pieces > 0 ? ['Read the file again at that commit, name the lines that decide the rule and copy them as they are, or leave the evidence out'] : []),
    ...(concluded > 0 ? ['Name each concluded rule by the id its line begins with in your text, or leave its state out'] : []),
  ].join('. ')
  return `Nothing was written: ${what} ${refused.length === 1 ? 'was' : 'were'} refused.\n${lines.join('\n')}${more}\n${todo}; then call again.`
}

export function sourcesRefused(named: NamedForText, refused: readonly RefusedSource[]): McpToolFailure {
  const [firstPiece, firstConcluded] = [named.sources.length, named.sources.length + named.evidence.length]
  const sources = refused.filter((r) => r.index < firstPiece).map((r) => ({ index: r.index, problem: r.problem }))
  const evidence = refused.filter((r) => r.index >= firstPiece && r.index < firstConcluded).map(({ index, ...why }) => ({ index: index - firstPiece, ...why }))
  const states = refused.filter((r) => r.index >= firstConcluded).map((r) => ({ index: named.concluded[r.index - firstConcluded]!.index, problem: r.problem }))
  return new McpToolFailure('source_refused', sourcesRefusedText(named, refused), { ...(sources.length > 0 ? { sources } : {}), ...(evidence.length > 0 ? { evidence } : {}), ...(states.length > 0 ? { states } : {}) })
}

/** The files and words of a call's sources, checked as the person; refuses the call when one is not what it says. */
export async function checkedNamedSources(tx: OrgTx, ctx: McpToolContext, projectId: string, named: ReadonlyArray<Omit<NamedSource, 'taken'> & { taken?: string | undefined }>): Promise<CheckedSource[]> {
  requireScope(ctx, 'document.read')
  const reader = { userId: ctx.principal.userId }
  const chatId = agentTurnOf(ctx)?.chatId
  // DPH-8: a line is one of the lists of this chat; elsewhere there are none
  const all = named.map(({ taken, ...s }): NamedSource => (taken === undefined ? s : { ...s, taken: { chatId: chatId ?? NO_CHAT, line: taken } }))
  const { checked, refused } = await checkNamedSources(tx, reader, projectId, all, takenLinesOf(tx, reader, projectId))
  if (refused.length > 0) throw sourcesRefused({ sources: named, evidence: [], concluded: [] }, refused)
  return checked as CheckedSource[]
}

/** DPH-8: notes at the lines of the chat's lists that text is written on them now, and says which of the agreed ones nothing rests on yet. */
export async function noteLinesWritten(tx: OrgTx, chatId: string | undefined, written: ReadonlyArray<{ line: string; anchor: string }>, page: { title: string; documentId: string | null }): Promise<string> {
  if (!chatId || written.length === 0) return ''
  const open = await noteWritten(tx, chatId, written.map((w) => ({ ...w, ...page })))
  if (open.length === 0) return ' Each line that the person agreed to has a criterion now.'
  const names = open.slice(0, WITHOUT_NAMED).map((l) => `${l.id} (${l.name})`).join(', ')
  return ` ${open.length} of the lines that the person agreed to ${open.length === 1 ? 'has' : 'have'} no criterion yet: ${names}${open.length > WITHOUT_NAMED ? ` and ${open.length - WITHOUT_NAMED} more` : ''}. Write ${open.length === 1 ? 'it' : 'them'} too, or say why not.`
}

/**
 * The lines of a call's evidence, compared with their files; refuses the call when one holds other code. Outside a
 * transaction: the hosts are asked. `unchecked`: how many could not be compared now. `also`: what else is wrong with the
 * text, for the same refusal: an agent that is told one thing at a time writes its page once for each.
 */
export async function checkedEvidence(deps: McpToolDeps, ctx: McpToolContext, where: { orgId: string; projectId: string; documentId?: string; inRepository?: string }, evidence: readonly NamedEvidence[], also: () => string | null = () => null): Promise<{ checked: CheckedSource[]; unchecked: number }> {
  if (evidence.length === 0) return { checked: [], unchecked: 0 }
  requireScope(ctx, 'document.read')
  const outcomes = await checkCodeSources(codeCheckEnv(deps.app), { ...where, userId: ctx.principal.userId, byAgent: true }, evidence.map((e) => ({ ...e, lineTo: e.lineTo ?? e.lineFrom })))
  const refused = outcomes.flatMap((o, index) => ('refused' in o ? [{ index, ...o.refused }] : []))
  if (refused.length > 0) {
    const refusal = sourcesRefused({ sources: [], evidence, concluded: [] }, refused)
    const more = also()
    throw more === null ? refusal : new McpToolFailure(refusal.code, `${refusal.message}\nBeside that: ${more}`, refusal.details)
  }
  const checked = outcomes.flatMap((o) => ('code' in o ? [codeSource(o.code)] : []))
  return { checked, unchecked: checked.filter((c) => c.code?.state === 'unchecked').length }
}

export const uncheckedNote = (unchecked: number): string =>
  unchecked === 0 ? '' : ` ${unchecked === 1 ? 'One piece of evidence is' : `${unchecked} pieces of evidence are`} not checked yet, because the repository's host did not answer; Nexgile checks ${unchecked === 1 ? 'it' : 'them'} later.`

/** Rules without evidence the answer names. */
const WITHOUT_NAMED = 10

/** How a requirement's criteria get their ids: an agent that is told only that there is none writes ids by hand, which are then none either. */
const CRITERIA_FORM = 'The criteria of a requirement are a numbered list under its heading “#### Acceptance Criteria” (“1. WHEN …”), and the number in the list makes the id (AC-BIL-003.1): write no id before one'

/** Lines without an id that a refusal quotes, and the characters of each. */
const QUOTED_LINES = 5
const QUOTED_CHARS = 60

/**
 * The rules that can name nothing because they have no id, by their words, with the page's next id. "4 criteria have no id" of a page
 * whose criteria all had their number made an agent write the same page five times: the four were lines under Rules. In a product that nobody
 * built (`isNew`) such a line becomes a criterion, so that it has its cases as the others do.
 */
function withoutId(rules: readonly FeatureRule[], isNew = false): string[] {
  const lines = statementsOf(rules).filter((r) => r.ref === null)
  if (lines.length === 0) return []
  const own = rules.flatMap((r) => parseStableRequirementId(parseStableCriterionId(r.ref ?? '')?.requirementId ?? r.ref ?? '') ?? [])
  const last = own.reduce<(typeof own)[number] | null>((a, b) => (a && a.number >= b.number ? a : b), null)
  const words = (r: FeatureRule) => `“${r.text.length > QUOTED_CHARS ? `${r.text.slice(0, QUOTED_CHARS).trimEnd()}…` : r.text}”`
  const one = lines.length === 1
  const underRules = lines.some((r) => r.section !== 'requirements') || last === null
  return [
    `${lines.length} ${one ? 'rule has' : 'rules have'} no id: ${lines.slice(0, QUOTED_LINES).map(words).join(', ')}${lines.length > QUOTED_LINES ? ` and ${lines.length - QUOTED_LINES} more` : ''}.`,
    ...(underRules
      ? [
          `${isNew ? `Leave the heading Rules out, and write ${one ? 'it' : 'each'} as a criterion of the requirement that it belongs to, or as a requirement of its own with its criteria` : `A line under the heading Rules is a rule of its own: begin ${one ? 'it' : 'each'} with the page's next id${last ? `, “- ${formatStableRequirementId(last.prefix, last.number + 1)}: …” and so on` : ''}, so that its lines can be named`}. Take out a line that a criterion or another page says already.`,
        ]
      : []),
    ...(last !== null && lines.some((r) => r.section === 'requirements') ? [`${CRITERIA_FORM}.`] : []),
  ]
}

/**
 * What the answer says of the rules of a feature document that go without evidence, once some of its rules have any: a
 * rule nobody found code for is allowed, and one that was forgotten can still be given its lines. `accounted`: the ids
 * of rules with evidence, and of those the agent says it concluded. Of a requirement in full depth each criterion counts, by
 * its number, and not its title. `told`: those of which nothing is said here.
 */
export function withoutEvidenceNote(markdown: string, accounted: ReadonlySet<string>, told: readonly string[] = []): string {
  if (accounted.size === 0) return ''
  const rules = statementsOf(parseFeatureRules(markdown))
  const unnumbered = rules.filter((r) => r.ref === null).length
  const without = [...new Set(rules.flatMap((r) => r.ref ?? []))].filter((id) => !accounted.has(id) && !told.includes(id))
  const count = without.length + unnumbered
  if (count === 0) return ''
  const named = without.slice(0, WITHOUT_NAMED).join(', ')
  const more = without.length > WITHOUT_NAMED ? ` and ${without.length - WITHOUT_NAMED} more` : ''
  const noId = unnumbered > 0 ? `${unnumbered} without an id, which can have none` : ''
  return ` ${count} of its ${rules.length} rules ${count === 1 ? 'has' : 'have'} no evidence (${[...(named ? [named + more] : []), ...(noId ? [noId] : [])].join('; ')}).`
}

/**
 * #1443: the refusal of a feature written from the code in which not one rule names its lines, or null when the text has
 * no rules. In a long answer the skill that asks for them is far back or summed up: 60 rules came without, and nobody was
 * told. One rule with its lines, or one said to be concluded, and the answer names the others instead (`withoutEvidenceNote`).
 */
export function noEvidenceAtAll(markdown: string): string | null {
  const rules = statementsOf(parseFeatureRules(markdown)).length
  if (rules === 0) return null
  return `evidence: ${rules === 1 ? 'the one rule of this document does not name' : `none of the ${rules} rules of this document names`} the lines of code that decide it, so nobody can check it against the code. In a Reverse engineering run each rule does. Propose the document again with, for each rule: its id, the path, the first and the last line (at most 20 lines), and those lines as the quote; read the files again where you no longer have them before you. A rule that no lines say goes into states instead, as concluded, with what you concluded it from.`
}

/**
 * SOU-1: the refusal of a feature of a long run that reads what people wrote too, in which a rule does not say what it rests on; null when
 * each does. `accounted`: the rules with lines of code, and those that it says it concluded; `told`: those that a file or a ticket says. A
 * rule that only people wrote is no rule of the product: whoever reads the page would take it for what the product does.
 */
export function restsOnNothing(markdown: string, accounted: ReadonlySet<string>, told: ReadonlySet<string>): string | null {
  const rules = statementsOf(parseFeatureRules(markdown))
  const without = [...new Set(rules.flatMap((r) => r.ref ?? []))].filter((id) => !accounted.has(id))
  const unnumbered = withoutId(parseFeatureRules(markdown))
  if (without.length + unnumbered.length === 0) return null
  const names = (ids: readonly string[]) => `${ids.slice(0, WITHOUT_NAMED).join(', ')}${ids.length > WITHOUT_NAMED ? ` and ${ids.length - WITHOUT_NAMED} more` : ''}`
  const [onlyTold, nothing] = [without.filter((id) => told.has(id)), without.filter((id) => !told.has(id))]
  return [
    'evidence: nothing was proposed, for each rule of a run names what it rests on.',
    ...(onlyTold.length > 0 ? [`Only what people wrote says ${names(onlyTold)}. Name the lines of code that do it. When no code does it, take it out and keep it with note_only_on_paper. When it is how people work beside the product, keep it and name it in states as concluded, with a reason such as "said by customer service, not found in the code".`] : []),
    ...(nothing.length > 0 ? [`These rest on nothing: ${names(nothing)}. Name the lines of code (evidence), or say in states that you concluded it, with the reason.`] : []),
    ...unnumbered,
    'Then propose the whole document again.',
  ].join(' ')
}

/**
 * WHL-7: the same for a product that nobody built yet: there is no code, so each criterion names who asks for it, or says that the agent
 * concluded it. `accounted`: the criteria that do.
 */
export function askedByNobody(markdown: string, accounted: ReadonlySet<string>): string | null {
  const rules = statementsOf(parseFeatureRules(markdown))
  const without = [...new Set(rules.flatMap((r) => r.ref ?? []))].filter((id) => !accounted.has(id))
  const unnumbered = withoutId(parseFeatureRules(markdown), true)
  if (without.length + unnumbered.length === 0) return null
  return [
    'sources: nothing was proposed, for each criterion of a new product names who asks for it.',
    ...(without.length > 0
      ? [`These rest on nothing: ${without.slice(0, WITHOUT_NAMED).join(', ')}${without.length > WITHOUT_NAMED ? ` and ${without.length - WITHOUT_NAMED} more` : ''}. Name in sources the words that ask for it: of a file (fileId), of a ticket (ticket), or of the project's description, a product page or the answers (written). When nobody asks for it and the page needs it all the same, name it in states as concluded, with why.`]
      : []),
    ...unnumbered,
    'Then propose the whole document again.',
  ].join(' ')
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

/** RUL-2: what an answer says of the rules it called concluded. */
export const concludedNote = (n: number): string => (n === 0 ? '' : n === 1 ? ' One rule is marked as concluded, with your reason.' : ` ${n} rules are marked as concluded, with your reasons.`)

/** DPH-4: what an answer says of the `count` rules that name no source: they are marked, so the agent need not write the page again for it. `ids`: which they are. */
export function unnamedNote(count: number, ids: readonly string[] = []): string {
  if (count === 0) return ''
  const which = ids.length === 0 ? '' : ` (${ids.slice(0, WITHOUT_NAMED).join(', ')}${ids.length > WITHOUT_NAMED ? ` and ${ids.length - WITHOUT_NAMED} more` : ''})`
  return count === 1
    ? ` One rule${which} names no source: it is marked as concluded, so that the person sees that nobody asked for it. Do not write it again for that.`
    : ` ${count} rules${which} name no source: each is marked as concluded, so that the person sees that nobody asked for them. Do not write them again for that.`
}

/** What the answer says of the sources, the evidence and the conclusions that went with a suggestion (`made`: in the order of `named`). */
export function sourcesNote(made: readonly InsertedSource[], named?: NamedForText): string {
  const kept = (list: readonly InsertedSource[]) => list.filter((m) => 'id' in m || m.problem === 'already_there').length
  const [firstPiece, firstConcluded] = named ? [named.sources.length, named.sources.length + named.evidence.length] : [made.length, made.length]
  const keptSources = kept(made.slice(0, firstPiece))
  const keptEvidence = kept(made.slice(firstPiece, firstConcluded))
  const firstUnnamed = firstConcluded + (named?.concluded.length ?? 0)
  const keptConcluded = kept(made.slice(firstConcluded, firstUnnamed))
  const limit = made.find((m) => 'problem' in m && m.problem === 'limit')
  const gone = made.filter((m) => 'problem' in m && m.problem === 'not_found').length
  const parts: string[] = []
  const has = [
    ...(keptSources > 0 ? [keptSources === 1 ? 'its source' : `its ${keptSources} sources`] : []),
    ...(keptEvidence > 0 ? [keptEvidence === 1 ? 'its piece of evidence' : `its ${keptEvidence} pieces of evidence`] : []),
  ].join(' and ')
  if (has) parts.push(` It has ${has}, which ${keptSources + keptEvidence === 1 ? 'counts' : 'count'} once it is accepted.`)
  parts.push(concludedNote(keptConcluded))
  parts.push(unnamedNote(kept(made.slice(firstUnnamed))))
  if (limit && 'max' in limit) parts.push(` ${made.filter((m) => 'problem' in m && m.problem === 'limit').length} of its sources were not kept: the document or the place has as many as it may (${limit.max}).`)
  if (gone > 0) parts.push(` ${gone} of its sources ${gone === 1 ? 'was' : 'were'} not kept: the file was deleted meanwhile.`)
  return parts.join('')
}
