/**
 * What an agent says of the cases of a page (DPH-6, `record_requirement_cases`): which criteria answer a case, that a case is not needed and
 * why, that it is a question, or that nothing answers it. A person sees the same numbers a moment later, and what a person said stays
 * (`states.ts`).
 *
 * - A criterion is named by its number, or by its words. **An answer counts only with words that are there**: in the text, or in a suggestion
 *   that waits on this page. With a suggestion the case is answered when somebody accepts it, and stays open when they reject it.
 * - The same for a requirement that is only suggested yet.
 * - What cannot be taken is refused one by one, with why; the rest is kept.
 */
import type { OrgTx } from '@nexgile/db'
import type { PageDepth } from '@nexgile/platform-client'
import type { SpecsMcpCaseWhy } from '@nexgile/platform-client/mcp-tools'
import { casedRequirementsOf, type CasedCriterion, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { depthOf, depthState } from '@nexgile/spec-model/page-depth'
import { sameAnchorWords } from '@nexgile/spec-model/source-anchors'
import { readLiveDocument } from '../collab/index.ts'
import { textWithAccepted } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'
import { keyOf, readCasedPage, recordFoundCases, statesOf, type CasedPage, type CasesContext, type FoundCase } from './states.ts'

/** As the agent names it: a requirement and its criteria by number or by words, a case by its id or its name. */
export interface NamedCase {
  requirement: string
  case: string
  state: FoundCase['state']
  criteria?: readonly string[] | undefined
  reason?: string | undefined
  /** The comment that asks a question of the case. */
  threadId?: string | undefined
}

export interface SettledCases {
  found: FoundCase[]
  /** One for each named case, in their order: null for one that is taken. */
  problems: Array<SpecsMcpCaseWhy | null>
  /** Taken, and not answered before a suggestion is accepted. */
  waiting: number
}

/** `1. `, `- `, `003.2 ` and `**` around what an agent copied are not its words. */
const bare = (name: string) => name.trim().replace(/^\[|\]$/g, '').replace(/^(?:[-*]|\d+[.)])\s+/, '').trim()
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The one that has this number, else the only one with these words. */
function named<T extends { anchor: string }>(all: readonly T[], name: string, wordsOf: (one: T) => string): T | null {
  const own = all.find((one) => sameId(one.anchor, name.trim()) || sameId(one.anchor, bare(name)))
  if (own) return own
  const same = all.filter((one) => sameAnchorWords(wordsOf(one), bare(name)))
  return same.length === 1 ? same[0]! : null
}

export const requirementNamed = (all: readonly CasedRequirement[], name: string) => named(all, name, (r) => r.title)
export const criterionNamed = (all: readonly CasedCriterion[], name: string) => named(all, name, (c) => c.text)

/**
 * Finds what the agent names. `suggested`: the requirements of the page as they would be with every suggestion that waits. Pure.
 */
export function settleNamedCases(page: Pick<CasedPage, 'cases' | 'requirements'>, suggested: readonly CasedRequirement[], all: readonly NamedCase[]): SettledCases {
  const found: FoundCase[] = []
  const seen = new Set<string>()
  let waiting = 0
  const problems = all.map((one): SpecsMcpCaseWhy | null => {
    const entry = page.cases.find((c) => c.id === one.case.trim()) ?? page.cases.find((c) => sameId(c.name.trim(), one.case.trim()))
    const here = requirementNamed(page.requirements, one.requirement)
    const then = here ? (suggested.find((r) => r.anchor === here.anchor && sameAnchorWords(r.title, here.title)) ?? requirementNamed(suggested, here.title)) : requirementNamed(suggested, one.requirement)
    const requirement = here ?? then
    if (!requirement) return 'requirement_not_found'
    if (!entry) return 'case_not_found'
    const key = keyOf(requirement.anchor, entry.id)
    if (seen.has(key)) return 'twice'
    const reason = one.reason?.trim() ?? ''
    if (one.state === 'not_needed' && reason === '') return 'no_reason'
    const criteria: string[] = []
    const later: CasedCriterion[] = []
    if (one.state === 'answered') {
      if (!one.criteria || one.criteria.length === 0) return 'no_criterion'
      for (const name of one.criteria) {
        const now = here && criterionNamed(here.criteria, name)
        const next = now ? null : then && criterionNamed(then.criteria, name)
        if (now) criteria.push(now.anchor)
        else if (next) later.push(next)
        else return 'criterion_not_found'
      }
    }
    seen.add(key)
    if (later.length > 0 ? criteria.length === 0 : !here) waiting++
    found.push({ anchor: requirement.anchor, caseId: entry.id, state: one.state, criteria, reason, ...(one.threadId ? { threadId: one.threadId } : {}), ...(then && (later.length > 0 || !here) ? { suggested: { requirement: then, criteria: later, isWhole: !here } } : {}) })
    return null
  })
  return { found, problems, waiting }
}

/** The requirements of the page with every suggestion that waits accepted; the document is not changed. None when the text cannot be opened now. */
export async function requirementsWithSuggestions(orgId: string, documentId: string, waiting: readonly string[], read: typeof readLiveDocument = readLiveDocument): Promise<CasedRequirement[]> {
  if (waiting.length === 0) return []
  return (await read(orgId, documentId, ({ doc, adapter, kind }) => casedRequirementsOf(textWithAccepted(doc, adapter, kind, waiting), kind))) ?? []
}

/** The suggestions that wait on a page, the oldest first. */
export async function waitingSuggestions(tx: OrgTx, documentId: string): Promise<string[]> {
  const rows = await tx.named('specs.case_states.waiting_suggestions')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' order by created_at, id limit 1000`
  return rows.map((r) => r.id)
}

export interface RecordedNames {
  recorded: number
  waiting: number
  /** What a person said of these stays as it is: they count as before. */
  kept: number
  problems: SettledCases['problems']
  depth: PageDepth
}

/** Records what the agent said, and answers how complete the page is now. The caller checked the rights. */
export async function recordNamedCases(tx: OrgTx, ctx: CasesContext, actor: SpecsChangeActor, documentId: string, suggested: readonly CasedRequirement[], all: readonly NamedCase[]): Promise<RecordedNames> {
  const page = await readCasedPage(tx, documentId)
  const { found, problems, waiting } = settleNamedCases(page, suggested, all)
  if (found.length > 0) await recordFoundCases(tx, ctx, actor, documentId, found)
  const now = await readCasedPage(tx, documentId)
  const states = new Map(now.requirements.map((r) => [r.anchor, new Map(statesOf(now, r).map((s) => [s.caseId, s]))]))
  const kept = found.filter((f) => !f.suggested?.isWhole && states.get(f.anchor)?.get(f.caseId)?.source === 'person').length
  return { recorded: found.length, waiting, kept, problems, depth: depthOfPage(now) }
}

/** How complete a page is, from its text and what was said about it. */
export function depthOfPage(page: CasedPage): PageDepth {
  const cases: Record<string, [number, number, number]> = {}
  for (const r of page.requirements)
    for (const { caseId, state } of statesOf(page, r)) {
      if (state === 'unchecked') continue
      const counts = (cases[caseId] ??= [0, 0, 0])
      counts[state === 'question' ? 1 : state === 'missing' ? 2 : 0]++
    }
  const depth = depthOf({ requirements: page.requirements.length, criteria: page.requirements.reduce((sum, r) => sum + r.criteria.length, 0), cases }, page.cases.map((c) => c.id))
  return { ...depth, state: depthState(depth) }
}
