/**
 * RPO-15 and SCP-10: what a fork does differently, said in the feature that all customers share. When the project has a variant
 * with the name or the code of a fork, a person has a difference suggested in the feature document: the rule is not for that
 * customer, has another value for it, or is added only for it (`../variants/copies.ts` writes the marks). Nothing is changed
 * before somebody accepts, and nothing is suggested by itself: whether a difference becomes common is what the comparison is for.
 */
import type { OrgTx } from '@nexgile/db'
import type { ForkCellDetail, ForkSuggestRefusal, SuggestionStatus } from '@nexgile/platform-client'
import { featureRuleSectionOf, parseFeatureRules, plainRuleText, ruleKey, splitRuleRef, type FeatureRule } from '@nexgile/spec-model/feature-rules'
import { isValueName } from '@nexgile/spec-model/variant-copies'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { variantUnits, wordsFor } from '@nexgile/spec-model/variant-view'
import { ApiError } from '../../http/errors.ts'
import type { Principal } from '../../http/context.ts'
import { alignKeys } from '../agent-jobs/block-diff.ts'
import { documentActionsOf } from '../authz.ts'
import { rightWords } from '../rule-checks/correction.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SuggestionsEnv } from '../suggestions.ts'
import { copyDifferences, suggestDifferences, type CopyOfVariant, type NotSuggested } from '../variants/copies.ts'
import { chooseVariant, projectVariants, variantCalled } from '../variants/store.ts'
import { lockForks, readCell, readComparison, readForks, writeCell, type CellRow, type StoredFinding } from './store.ts'

const KIND = 'feature'

/** Whether marks can say it: a rule of the feature that reads otherwise or is not there, or something that only the fork does. */
export const canBeSaid = (f: Pick<StoredFinding, 'kind' | 'rule' | 'fork'>): boolean => f.fork.says !== null || (f.rule !== null && f.kind !== 'only')

/** The fork has nothing of the feature: the whole document is not for it. */
export const isWithout = (cell: Pick<CellRow, 'verdict' | 'findings'>): boolean => cell.verdict === 'missing' && cell.findings.length === 0

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]]\][ \t]+)?/
const LINE_START = /^\s*(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/

const isSpace = (sign: string | undefined): boolean => sign !== undefined && /\s/.test(sign)

/**
 * A rule as it stands in the document, with other words: only the words that differ are replaced. Code, bold words and links stay,
 * or the difference is more than the one number that a value can hold. Null when the words cannot be found in the text.
 */
export function reworded(source: string, before: string, after: string): string | null {
  /** Where each sign of the plain words stands in the source; what lies between are marks of Markdown. */
  const at: number[] = []
  let next = 0
  for (const sign of before.split('')) {
    while (next < source.length && source[next] !== sign && !(isSpace(sign) && isSpace(source[next]))) next++
    if (next === source.length) return null
    at.push(next++)
    if (isSpace(sign)) while (isSpace(source[next])) next++
  }
  const old = [...before.matchAll(/\S+/g)].map((m) => ({ word: m[0], from: at[m.index]!, to: at[m.index + m[0].length - 1]! + 1 }))
  const now = after.match(/\S+/g) ?? []
  const shared = [...alignKeys(old.map((w) => w.word), now), [old.length, now.length] as const]
  let out = ''
  let [taken, i, j] = [0, 0, 0]
  for (const [a, b] of shared) {
    const words = now.slice(j, b).join(' ')
    if (a > i) {
      // what goes without another in its place takes the space after it along
      out += source.slice(taken, old[i]!.from) + words
      taken = words === '' && a < old.length ? old[a]!.from : old[a - 1]!.to
    } else if (words !== '') {
      const place = a < old.length ? old[a]!.from : source.length
      out += `${source.slice(taken, place)}${a < old.length ? `${words} ` : ` ${words}`}`
      taken = place
    }
    ;[i, j] = [a + 1, b + 1]
  }
  out = (out + source.slice(taken)).trimEnd()
  return ruleKey(plainRuleText(out)) === ruleKey(after) ? out : null
}

const OPEN_MARK = /\[open:[^\][\n]*\]/giu
const WORD_OR_MARK = /\[open:[^\][\n]*\]|\S+/giu

/**
 * The rule as the agent says it for the fork, with the open questions that stand in the feature's rule: `[open: which days count,
 * OP-14]` is no part of what the rule says, so an answer that leaves it out does not take it away. Each goes before the word that
 * follows it, or to the end.
 */
export function withOpenMarks(rule: string, words: string): string {
  if (!rule.match(OPEN_MARK)) return words
  const old: string[] = rule.match(WORD_OR_MARK)!
  const now: string[] = words.match(WORD_OR_MARK) ?? []
  const shared = alignKeys(old, now)
  const left = old.flatMap((word, i) => (word.search(OPEN_MARK) === 0 && !shared.some(([a]) => a === i) ? [{ word, to: shared.find(([a]) => a > i)?.[1] ?? now.length }] : []))
  if (left.length === 0) return words
  return [...now, null].flatMap((word, i) => [...left.flatMap((mark) => (mark.to === i ? [mark.word] : [])), ...(word === null ? [] : [word])]).join(' ')
}

type Said = Pick<StoredFinding, 'kind' | 'ref' | 'rule' | 'ruleText' | 'fork'>

/**
 * The feature's text for the fork with this one difference in it, from its text for the fork as it is now. `said`: that says it
 * already; `gone`: the rule reads otherwise than when the agent read it, or is not there any more.
 */
export function forkText(now: string, finding: Said): { text: string } | 'said' | 'gone' {
  // what only the fork does is a rule of its own: one that the agent named with it holds for the fork as well
  const f: Said = finding.kind === 'only' ? { ...finding, ref: null, rule: null, ruleText: null } : finding
  const lines = now.split(/\r?\n/)
  const rules = parseFeatureRules(now)
  const reads = (words: string, ref: string | null) => rules.find((r) => r.ref === ref && ruleKey(r.text) === ruleKey(words))
  const units = variantUnits(now, KIND)
  const own = f.rule === null ? null : f.ruleText
  const words = f.fork.says === null ? null : own === null ? rightWords(f.fork.says, f.ref) : withOpenMarks(f.rule!, rightWords(own, f.ref))
  if (f.rule === null) {
    if (words === null || rules.some((r) => ruleKey(r.text) === ruleKey(words))) return 'said'
    // the last rule that is not inside another one, and no criterion of a requirement: what only the fork does would become one more
    const deep = rules.filter((r) => r.section === 'requirements' && r.kind === 'requirement')
    const isInside = (r: FeatureRule) => deep.some((d) => r.line >= d.line && r.line < (d.blockEnd ?? d.endLine))
    const listed = new Set(rules.flatMap((r) => (r.section === 'requirements' && !isInside(r) ? [r.line] : [])))
    const last = units.findLast((u) => u.kind === 'item' && listed.has(u.line) && (u.parent === null || units[u.parent]!.kind !== 'item'))
    const item = `${last ? LIST_ITEM.exec(lines[last.line]!)![0] : '- '}${words}`
    if (!last && deep[0]) {
      lines.splice(deep[0].line, 0, item, '')
      return { text: lines.join('\n') }
    }
    if (!last) {
      // the section is there and holds no rule yet: a new feature has it from the start
      const section = units.find((u) => u.kind === 'heading' && featureRuleSectionOf(lines[u.line]!) === 'requirements')
      if (!section) return { text: `${now.trimEnd()}\n\n## Requirements\n\n${item}\n` }
      const next = units.find((u) => u.kind === 'heading' && u.line > section.line)?.line ?? lines.length
      const own = lines.slice(0, next).findLastIndex((l) => l.trim() !== '') + 1
      lines.splice(own, next - own, '', item, '')
      return { text: lines.join('\n') }
    }
    lines.splice(lines.slice(0, last.endLine).findLastIndex((l) => l.trim() !== '') + 1, 0, item)
    return { text: lines.join('\n') }
  }
  const rule = reads(f.rule, f.ref)
  if (!rule) return words !== null && reads(words, f.ref) ? 'said' : 'gone'
  if (words === null) lines.splice(rule.line, (units.find((u) => u.line === rule.line)?.endLine ?? rule.endLine) - rule.line)
  else {
    const line = lines[rule.line]!
    const { rest } = splitRuleRef(line.replace(LINE_START, ''))
    const source = [rest, ...lines.slice(rule.line + 1, rule.endLine)].join('\n')
    lines.splice(rule.line, rule.endLine - rule.line, `${line.slice(0, line.length - rest.length)}${reworded(source, rule.text, words) ?? words}`)
  }
  return { text: lines.join('\n') }
}

/** What the agent read is the rule for everybody, which names its values (`{Refund limit}`): what it says of it as the variant reads it. */
function asRead(markdown: string, variants: ProjectVariants, code: string, f: StoredFinding): StoredFinding {
  const rule = f.rule === null ? undefined : parseFeatureRules(markdown).find((r) => r.ref === f.ref && ruleKey(r.text) === ruleKey(f.rule!))
  if (!rule) return f
  const words = (text: string) => wordsFor(text, markdown, rule.line, KIND, variants, [code])
  return { ...f, rule: words(f.rule!), ruleText: f.ruleText === null ? null : words(f.ruleText) }
}

const refused = (reason: ForkSuggestRefusal, message: string) => new ApiError('conflict', message, { details: { reason } })
const WHY: Record<NotSuggested, () => ApiError> = {
  gone: () => refused('rule_changed', 'The feature has changed since the agent read it: compare the fork again and have the agent read it, or write the difference into the feature yourself.'),
  no_mark: () => refused('no_mark', 'This difference cannot be said with marks: write it into the feature yourself.'),
  blocked: () => refused('blocked', 'Another suggestion waits at this rule: decide on it first.'),
  waiting: () => refused('suggested', 'This is suggested already.'),
  rejected: () => refused('rejected', 'Somebody rejected this suggestion before.'),
}

/** What the feature has to say for the fork, as its text for that variant and the differences of the two; `f` null: the fork does not have it. */
export function whatToSay(markdown: string, variants: ProjectVariants, code: string, f: StoredFinding | null): { copy: CopyOfVariant; wanted: string[] } {
  const now = chooseVariant(variants, [code], 'variant').text(markdown, KIND).markdown
  const said = f === null ? { text: '' } : forkText(now, asRead(markdown, variants, code, f))
  const is = said === 'gone' && f!.fork.says === null && forkText(markdown, f!) !== 'gone' ? 'said' : said
  if (is === 'gone') throw WHY.gone()
  const as = (copy: string): CopyOfVariant => ({ variants, code, kind: KIND, copy })
  // a value that nobody gave for this customer differs too, and is another matter
  const others = new Set(copyDifferences(markdown, as(now)).differences.map((d) => d.id))
  const found = is === 'said' ? [] : copyDifferences(markdown, as(is.text)).differences.filter((d) => !others.has(d.id))
  if (is === 'said' || found.length === 0) throw refused('said', 'The feature says this already.')
  const name = f?.valueName ?? ''
  const names = new Map(found.flatMap((d) => (d.kind === 'value' && d.values.length === 1 && isValueName(name) ? [[d.id, [name]] as const] : [])))
  return { copy: { ...as(is.text), names }, wanted: found.map((d) => d.id) }
}

/** What a person may do with the differences of a cell, and what became of those that were suggested. */
export async function suggestedOf(tx: OrgTx, principal: Principal, projectId: string, on: boolean, cell: Pick<CellRow, 'documentId' | 'verdict' | 'findings' | 'suggestionId'>, fork: string): Promise<Pick<ForkCellDetail, 'suggest' | 'variant'> & { status: ReadonlyMap<string, SuggestionStatus> }> {
  const ids = [cell, ...cell.findings].flatMap((x) => x.suggestionId ?? [])
  const rows = ids.length === 0 ? [] : await tx.named('specs.product_forks.suggestions')<{ id: string; status: SuggestionStatus }>`select id, status from spec_suggestions where org_id = ${tx.orgId} and id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: ids }}::jsonb) -> 'v')))`
  const status = new Map(rows.map((r) => [r.id, r.status]))
  const may = on && cell.documentId !== null && (isWithout(cell) || cell.findings.some(canBeSaid)) && (await documentActionsOf(tx, principal, cell.documentId))?.actions.has('specs.document.suggest') === true
  if (!may) return { suggest: 'no', variant: null, status }
  const variant = variantCalled((await projectVariants(tx, projectId)).dimensions, fork)
  return { suggest: variant ? 'yes' : 'no_variant', variant: variant && { code: variant.code, name: variant.name }, status }
}

/** Suggests one difference of a cell in its feature, for the variant that the fork is; `at` null: that the feature is not for it. */
export async function suggestFinding(env: SuggestionsEnv, principal: Principal, actor: SpecsChangeActor & { userId: string }, orgId: string, projectId: string, cellId: string, at: number | null): Promise<void> {
  const run = { userId: actor.userId, name: 'specs.product_forks.suggest' }
  const { documentId, markdown, finding, fork, variants, variant } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const cell = await readCell(tx, { id: cellId })
      const comparison = cell && (await readComparison(tx, cell.comparisonId, projectId))
      const named = comparison && (await readForks(tx, projectId)).find((f) => f.repositoryId === comparison.repositoryId)
      const found = at === null ? null : cell?.findings[at]
      if (!cell?.documentId || !named || found === undefined || !(found ? canBeSaid(found) : isWithout(cell))) throw new ApiError('not_found')
      const access = await documentActionsOf(tx, principal, cell.documentId)
      if (!access) throw new ApiError('not_found')
      if (!access.actions.has('specs.document.suggest')) throw new ApiError('forbidden')
      const [doc] = await tx.named('specs.product_forks.suggest_document')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${cell.documentId} and deleted_at is null`
      if (!doc) throw new ApiError('not_found')
      const { dimensions } = await projectVariants(tx, projectId)
      const mine = variantCalled(dimensions, named.name)
      if (!mine) throw refused('no_variant', `The project has no variant with the name ${named.name}.`)
      return { documentId: cell.documentId, markdown: doc.markdown, finding: found, fork: named.name, variants: dimensions, variant: mine }
    },
    run,
  )
  const { copy, wanted } = whatToSay(markdown, variants, variant.code, finding)
  const { made, not } = await suggestDifferences(env, actor, orgId, documentId, { ...copy, wanted, note: finding ? `${fork}: ${finding.title}` : fork }, (write) => write())
  const suggestionId = made[0]?.suggestion.id
  if (!suggestionId) throw WHY[not[0]?.why ?? 'gone']()
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await lockForks(tx, projectId)
      const cell = await readCell(tx, { id: cellId })
      if (!cell) return
      const when = new Date(env.now())
      if (at === null || !finding) return void (await writeCell(tx, { ...cell, suggestionId }, when))
      // read again meanwhile: the suggestion stays in the document, and what was found is something else
      const now = cell.findings[at]
      if (now?.title !== finding.title || now.rule !== finding.rule) return
      await writeCell(tx, { ...cell, findings: cell.findings.map((f, i) => (i === at ? { ...f, suggestionId } : f)) }, when)
    },
    run,
  )
}
