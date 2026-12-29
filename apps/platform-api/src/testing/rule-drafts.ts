/**
 * RUL-8: test cases that the agent drafts for the rules of a feature document (`propose_test_cases` with `feature`), and
 * what the rules still need (`list_test_cases` with `feature`), so that the agent neither counts nor searches: each rule
 * at least one case, and each limit a case below, at and above it (docs/specs/tests.md, "Cases for the rules of a
 * feature").
 *
 * A proposal names a rule by its id or its words and is refused when the feature has no such rule or the rule no such
 * number, with what it has instead. Cases that wait in the chat for Create drafts count as there: an answer proposes
 * twenty at a time, and the next proposal goes on where the last one ended.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, RULE_TEST_LIMITS, type AgentChatProposedTestCase, type TestLimitSide } from '@nexgile/platform-client'
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { casesMissing, ruleLimits, rulesNumber, type CaseOfRule } from '@nexgile/spec-model/rule-limits'
import { syncFeatureRules } from '../specs/feature-rules.ts'
import { evidenceOf, isAheadOfCode } from '../specs/open-points/behaviour-rows.ts'
import { pickRule } from '../specs/open-points/behaviour.ts'
import { checkableRules, rulesOfNow } from '../specs/rule-certainty.ts'
import { ACCEPTED_LINKS } from './rule-rows.ts'

/** A rule in the text of the feature. */
export interface DraftableRule {
  id: string
  ref: string | null
  text: string
  textKey: string
}
/** How a proposed case names a rule. */
export interface NamedRuleOfCase {
  rule: string
  limit?: string | undefined
  side?: TestLimitSide | undefined
}
type ProposedRules = NonNullable<AgentChatProposedTestCase['rules']>
type Needed = NonNullable<SpecsMcpToolOutput<'list_test_cases'>['needed']>

const NAMED_MAX = 60
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')
/** A rule in a sentence: its id, or how its words begin. */
export const ruleName = (r: Pick<DraftableRule, 'ref' | 'text'>): string => r.ref ?? (r.text.length > 80 ? `"${cut(r.text, 80)}…"` : `"${r.text}"`)
const listed = (names: readonly string[]) => `${names.slice(0, NAMED_MAX).join(', ')}${names.length > NAMED_MAX ? ` and ${names.length - NAMED_MAX} more` : ''}`

/** The rules each case names, as the feature has them; or what is wrong, as the agent reads it. Pure. */
export function rulesOfDrafts(rules: readonly DraftableRule[], feature: string, cases: ReadonlyArray<{ rules?: readonly NamedRuleOfCase[] | undefined }>): { rules: ProposedRules[] } | { problem: string } {
  const unknown: string[] = []
  const wrong: string[] = []
  const out = cases.map((c, i) => {
    const mine = new Map<string, ProposedRules[number]>()
    for (const n of c.rules ?? []) {
      const found = pickRule(rules, n.rule)
      if ('problem' in found) {
        unknown.push(`${cut(n.rule, 80)} (cases[${i}]${found.problem === 'repeated' ? ', more than one rule reads so' : ''})`)
        continue
      }
      const rule = rules.find((r) => r.id === found.id)!
      if (n.limit !== undefined && !rulesNumber(rule.text, n.limit)) {
        const has = ruleLimits(rule.text).map((l) => l.written)
        wrong.push(`${n.limit} (cases[${i}]) is no number of ${ruleName(rule)}${has.length > 0 ? `, which has ${has.join(', ')}` : ', which has none'}`)
        continue
      }
      mine.set(rule.id, { ruleId: rule.id, ref: rule.ref, text: cut(rule.text, AGENT_CHAT_LIMITS.testCaseRuleChars), key: rule.textKey, ...(n.limit !== undefined && n.side !== undefined ? { limit: n.limit, side: n.side } : {}) })
    }
    return [...mine.values()]
  })
  if (unknown.length > 0) {
    const ids = rules.flatMap((r) => r.ref ?? [])
    const has = rules.length === 0 ? 'it has no rules yet' : ids.length === 0 ? 'its rules have no ids: name each by its whole words, as the document has them' : `its rules are ${listed(ids)}${ids.length < rules.length ? '; name the ones without an id by their whole words' : ''}`
    return { problem: `rules: ${listed(unknown)} ${unknown.length === 1 ? 'is not a rule' : 'are not rules'} of the feature "${feature}" (${has}). Correct them and propose again: nothing was proposed.` }
  }
  if (wrong.length > 0) return { problem: `limit: ${wrong.slice(0, 10).join('; ')}. Name the limit as the rule writes it and propose again: nothing was proposed.` }
  const none = out.flatMap((r, i) => (r.length === 0 ? [`cases[${i}]`] : []))
  if (none.length > 0) return { problem: `rules: ${none.join(', ')} ${none.length === 1 ? 'names' : 'name'} no rule of the feature. Name the rules each case tests and propose again: nothing was proposed.` }
  return { rules: out }
}

/** What the rules lack, in the order of the document. Pure. */
export function neededBy<R extends DraftableRule>(rules: readonly R[], links: readonly CaseOfRule[]): Array<{ rule: R; cases: number; limits: Array<{ limit: string; missing: TestLimitSide[] }> }> {
  const missing = casesMissing(rules, links)
  const without = new Set(missing.rules)
  return rules.flatMap((rule) => {
    const limits = missing.limits.filter((l) => l.ruleId === rule.id).slice(0, 50).map((l) => ({ limit: cut(l.limit, 200), missing: l.sides }))
    return without.has(rule.id) || limits.length > 0 ? [{ rule, cases: links.filter((l) => l.ruleId === rule.id).length, limits }] : []
  })
}

const sidesText = (limits: ReadonlyArray<{ limit: string; missing: readonly TestLimitSide[] }>) => limits.map((l) => `${l.missing.join(', ')} ${l.limit}`).join('; ')

/** What the answer to a proposal says is left, or that nothing is. Pure. */
export function neededText(needed: ReturnType<typeof neededBy>): string {
  if (needed.length === 0) return ' With them every rule of the feature has a case, and every limit one below, at and above it.'
  const names = needed.map((n) => `${ruleName(n.rule)}${n.limits.length > 0 ? ` (${n.cases === 0 ? 'no case yet: ' : ''}${sidesText(n.limits)})` : ''}`)
  return ` ${needed.length === 1 ? 'One rule still needs' : `${needed.length} rules still need`} cases: ${listed(names)}. Propose them next, in this answer; name in your answer the ones no case can test, and why.`
}

/** The feature document of the project, its rules read up to its text. Null when it is not one. */
export async function draftableFeature(tx: OrgTx, projectId: string, documentId: string, at: Date): Promise<{ id: string; title: string; rules: DraftableRule[] } | null> {
  const [doc] = await tx.named('tests.rules.feature')<{ id: string; title: string }>`
    select id, title from spec_documents where org_id = ${tx.orgId} and id = ${documentId.toLowerCase()} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null`
  if (!doc || !(await syncFeatureRules(tx, doc.id, at))) return null
  return { id: doc.id, title: cut(doc.title, 300), rules: await checkableRules(tx, projectId, [doc.id]) }
}

/** The cases there are for the rules of a feature, with those that wait in the chat for Create drafts. */
export async function linksOfFeature(tx: OrgTx, documentId: string, chatId: string | null): Promise<CaseOfRule[]> {
  const made = await tx.named('tests.rules.drafted_for')<CaseOfRule>`
    select l.rule_id as "ruleId", l.limit_value as "limit", l.side from ${ACCEPTED_LINKS(tx)}
    where l.org_id = ${tx.orgId} and f.document_id = ${documentId} and c.status <> 'deprecated'`
  if (chatId === null) return made
  const waiting = await tx.named('tests.rules.proposed')<CaseOfRule>`
    select k.value ->> 'ruleId' as "ruleId", k.value ->> 'limit' as "limit", k.value ->> 'side' as side
    from spec_agent_chat_messages m cross join lateral jsonb_array_elements(m.proposals) as p(value)
    cross join lateral jsonb_array_elements(p.value -> 'cases') as c(value) cross join lateral jsonb_array_elements(coalesce(c.value -> 'rules', '[]'::jsonb)) as k(value)
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and m.role = 'agent' and p.value ->> 'kind' = 'test_cases' and p.value -> 'feature' ->> 'id' = ${documentId}
      and jsonb_typeof(p.value -> 'applied') is distinct from 'object'`
  return [...made, ...waiting]
}

/** What the rules of a feature still need, with the places of the code that says each. */
export async function neededOf(tx: OrgTx, feature: { id: string; rules: readonly DraftableRule[] }, chatId: string | null): Promise<Needed> {
  const needed = neededBy(feature.rules, await linksOfFeature(tx, feature.id, chatId))
  const shown = needed.slice(0, RULE_TEST_LIMITS.neededListed)
  const code = await evidenceOf(tx, [...(await rulesOfNow(tx, shown.map((n) => n.rule.id))).values()])
  return {
    rules: feature.rules.length,
    left: needed.length,
    list: shown.map((n) => {
      const all = code.get(n.rule.id) ?? []
      // the lines of the words of now, when there are any; else those of the words before, said to be that
      const reworded = isAheadOfCode(all)
      return {
        id: n.rule.ref,
        text: cut(n.rule.text, RULE_TEST_LIMITS.neededRuleChars),
        cases: n.cases,
        limits: n.limits,
        code: (reworded ? all : all.filter((c) => !c.earlier)).slice(0, RULE_TEST_LIMITS.neededCode).map((c) => {
          // where the lines stand now, when a push moved them
          const at = c.now ?? c
          return { repository: c.repository, path: at.path, from: at.lineFrom, to: at.lineTo }
        }),
        ...(reworded ? { codeOfEarlierWords: true as const } : {}),
      }
    }),
  }
}

/** The same as text beside the list of cases. */
export function neededList(title: string, needed: Needed): string {
  if (needed.rules === 0) return `"${title}" has no rules yet.`
  if (needed.left === 0) return `Every rule of "${title}" has a test case, and every limit one below, at and above it.`
  const lines = needed.list.map((n) => {
    const code = n.code.map((c) => `${c.repository}: ${c.path}:${c.from}${c.to === c.from ? '' : `-${c.to}`}`).join(', ')
    return `- ${n.id ? `**${n.id}** ` : ''}${n.text}\n  ${n.cases === 0 ? 'No case yet' : `${n.cases} ${n.cases === 1 ? 'case' : 'cases'}`}${n.limits.length > 0 ? `; still needed: ${sidesText(n.limits)}` : ''}${code ? `. ${n.codeOfEarlierWords ? 'Reworded since its code was read, so read these lines before you say what the code does' : 'Code'}: ${code}` : ''}`
  })
  const more = needed.left > needed.list.length ? `\n${needed.left - needed.list.length} more: ask again once cases for these are proposed.` : ''
  return `Rules of "${title}" that still need cases (${needed.left} of ${needed.rules}):\n${lines.join('\n')}${more}`
}
