/**
 * SOU-2: the `flags` of `propose_document`: what the sources of a page do not agree on, and what is open, each at its line. They are checked
 * before the proposal is kept, so that none of them says what is not there: its line and the words it quotes are in the proposed text, and
 * the words of its other place are in the file, the ticket, the document or the lines of code, as the person may read them. One that does
 * not hold refuses the whole call with `source_refused`, which names each of them, so that the agent corrects them and calls again: a
 * difference that is only told in the chat is read once by one person.
 *
 * Where they go from there: specs/flags. While Specs in full depth is off, the page is taken without them, and the answer says so.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { isAmbiguousAnchor, resolveSourceAnchor, sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'
import { isStrictEars } from '@nexgile/spec-model/ears'
import { criterionLanguage } from '@nexgile/spec-model/ears-languages'
import { changedRuleId, replaceRuleIds } from '@nexgile/spec-model/feature-rule-ids'
import { commentPlaceOf, flagQuoteOf, type SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { namedOfPlace, placeOfInput, placeOfSource, type StoredPlace } from '../../specs/comment-kinds.ts'
import { readLiveDocument } from '../../specs/collab/index.ts'
import { holdsQuote, textUnder } from '../../specs/flags/place.ts'
import type { ProposalFlag } from '../../specs/flags/stored.ts'
import { checkNamedSources, problemText, type CheckedSource } from '../../specs/requirement-sources.ts'
import { checkCodeSources } from '../../specs/rule-evidence/check.ts'
import { codeCheckEnv } from '../../specs/rule-evidence/env.ts'
import { McpToolFailure } from '../errors.ts'
import { refuseSecrets } from './create-knowledge-note.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import type { NamedEvidence } from './named-sources.ts'
import { commentsEnvOf } from './services.ts'

export type NamedFlag = NonNullable<SpecsMcpToolInput<'propose_document'>['flags']>[number]

/** Refused flags the message names; `details.flags` has them all. */
const NAMED_IN_TEXT = 6

export interface Refused {
  index: number
  problem: string
}

interface FlaggedPage {
  projectId: string
  markdown: string
  kind: SpecDocumentKind
  renumbered: ReadonlyMap<string, string>
}

interface CheckedFlags {
  flags: ProposalFlag[]
  /** The files and tickets whose words they name. */
  read: Array<{ checked: CheckedSource; comment: number | null }>
}

/** The flags of a call whose other places in documents and in the code were looked up. */
export interface AskedFlags {
  /** Checks what the transaction of the proposal can: the text, the files and the tickets. Answers the flags in the order of the text, or refuses the call. */
  check(tx: OrgTx, page: FlaggedPage): Promise<CheckedFlags>
  /** The same for a page that is proposed already: those that hold, and what is wrong with each of the others (`index` in the call). */
  sift(tx: OrgTx, page: FlaggedPage): Promise<CheckedFlags & { refused: Refused[] }>
}

function refusal(flags: readonly NamedFlag[], refused: readonly Refused[]): McpToolFailure {
  const line = (text: string, max: number) => {
    const chars = Array.from(text.replace(/\s+/g, ' ').trim())
    return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
  }
  const inOrder = refused.toSorted((a, b) => a.index - b.index)
  const named = inOrder.slice(0, NAMED_IN_TEXT).map((r) => `flags[${r.index}] (${line(flags[r.index]!.at, 40)}, “${line(flags[r.index]!.question, 60)}”): ${r.problem}`)
  const more = inOrder.length > NAMED_IN_TEXT ? `\nand ${inOrder.length - NAMED_IN_TEXT} more (details.flags).` : ''
  return new McpToolFailure(
    'source_refused',
    `Nothing was written: ${refused.length === 1 ? 'a flag was' : `${refused.length} flags were`} refused.\n${named.join('\n')}${more}\nCorrect ${refused.length === 1 ? 'it' : 'them'} and call again with all flags. Do not leave out a difference because its words were wrong: read the place again and copy them as they stand there.`,
    { flags: inOrder.map(({ index, problem }) => ({ index, problem })) },
  )
}

const quoteOf = (flag: NamedFlag, now: (text: string) => string): string | null => {
  const quote = flagQuoteOf(flag)
  return quote === undefined ? null : now(quote)
}

/** DPH-4: the text of an answer that adds a whole criterion after another one begins a line of its own: in the line of the other it would be one criterion with two rules. */
function addedText(answer: { side?: string | undefined; change: string; text?: string | undefined }, at: Pick<SourceAnchor, 'kind'>): string {
  const text = answer.text ?? ''
  const line = text.trim().replace(/^(?:\d{1,3}[.)]|[-*])\s+/, '')
  if (answer.change !== 'insert' || answer.side === 'there' || at.kind !== 'criterion' || line.includes('\n')) return text
  const language = criterionLanguage(line)
  return language !== null && isStrictEars(line, language) ? `\n${line}` : text
}

/** Whether lines that a rule of the same call rests on hold these: they were compared with the file for it. */
const isCovered = (other: { repository?: string | undefined; path?: string | undefined; line?: number | undefined; endLine?: number | undefined }, evidence: readonly NamedEvidence[]) =>
  evidence.some((e) => e.path === other.path && (!other.repository || !e.repository || e.repository === other.repository) && other.line !== undefined && e.lineFrom <= other.line && (e.lineTo ?? e.lineFrom) >= (other.endLine ?? other.line))

/** Looks up what a transaction cannot: the documents that are named, and the lines of code. Refuses the call when a place is not what it says. */
export async function askedFlags(deps: McpToolDeps, ctx: McpToolContext, where: { orgId: string; projectId: string; inRepository?: string }, flags: readonly NamedFlag[], evidence: readonly NamedEvidence[]): Promise<AskedFlags> {
  for (const f of flags) refuseSecrets([f.says, f.wrote, f.question, ...(f.answers ?? []).flatMap((a) => [a.title, a.text, a.pro, a.con])].filter(Boolean).join('\n'))
  const { userId } = ctx.principal
  const refused: Refused[] = []
  const places: Array<StoredPlace | null> = []
  const comments = commentsEnvOf(deps)
  for (const [index, flag] of flags.entries()) {
    const input = flag.other ? commentPlaceOf(flag.other) : null
    let place: StoredPlace | null = null
    if (input) {
      try {
        place = await placeOfInput({ db: deps.app.db, read: comments.readLiveDocument ?? readLiveDocument }, userId, where.orgId, input)
        if (place.type === 'document' && place.quote !== null && !place.range && flag.answers?.some((a) => a.side === 'there')) refused.push({ index, problem: 'other.quote stands more than once in that document: quote more of it, so that the change there has one place.' })
      } catch (err) {
        if (!(err instanceof ApiError) || err.status >= 500) throw err
        const [detail] = Array.isArray(err.details) ? (err.details as Array<{ path?: string; message?: string }>) : []
        refused.push({ index, problem: detail?.message ? `${(detail.path ?? 'other').replace(/^body\./, '')} ${detail.message}.` : err.message })
      }
    }
    // the change of the other side is one of the answers
    places.push(place?.type === 'document' ? { ...place, offer: null } : place)
  }

  const inCode = flags.flatMap((flag, index) => (places[index]?.type === 'code' && !isCovered(flag.other!, evidence) ? [{ index, other: flag.other!, place: places[index] }] : []))
  const withWords = inCode.filter(({ index, other }) => {
    if (other.quote?.trim()) return true
    refused.push({ index, problem: 'other needs quote: those lines of code as they are, so that they can be compared.' })
    return false
  })
  const outcomes = await checkCodeSources(
    codeCheckEnv(deps.app),
    { ...where, userId, byAgent: true },
    withWords.map(({ other, place }) => ({ ...(other.repository ? { repository: other.repository } : {}), path: place.path, lineFrom: place.line, lineTo: place.endLine, quote: other.quote! })),
  )
  for (const [i, outcome] of outcomes.entries()) {
    const { index, place } = withWords[i]!
    if ('refused' in outcome) refused.push({ index, problem: `other: ${problemText(outcome.refused)}` })
    else places[index] = { ...place, repository: outcome.code.repository, line: outcome.code.lineFrom, endLine: outcome.code.lineTo }
  }

  const sift: AskedFlags['sift'] = async (tx, { projectId, markdown, kind, renumbered }) => {
    const wrong = [...refused]
    const anchors = sourceAnchorsOf(markdown, kind)
    const now = (text: string) => replaceRuleIds(text, renumbered)
    const stands = flags.map((flag, index) => {
      const at = changedRuleId(flag.at, renumbered)
      const found = resolveSourceAnchor(at, anchors)
      if (!found || isAmbiguousAnchor(at, found)) {
        wrong.push({ index, problem: found ? `the text has ${at} more than once: give each its own number.` : `the text has no ${at}: name a criterion or a rule by the id its line begins with, or a heading by its words.` })
        return null
      }
      const quote = flagQuoteOf(flag)
      if (quote === undefined) {
        // DPH-4: what an answer adds follows the line of the flag then, and that of a requirement its last criterion
        if (found.kind === 'criterion' || found.isLine || !flag.answers?.some((a) => a.side !== 'there' && a.change === 'insert')) return found
        const last = found.kind === 'requirement' ? anchors.findLast((a) => a.kind === 'criterion' && a.line > found.line && a.line <= found.endLine) : undefined
        if (!last) wrong.push({ index, problem: `its answers add words, and ${found.id} is a heading: name in at the criterion that they follow, or words of the text in quote.` })
        return last ?? found
      }
      if (!holdsQuote(textUnder(markdown, found), now(quote))) wrong.push({ index, problem: `quote is not in ${found.id}: copy the words from there, or leave quote out for the whole line.` })
      else if (found.kind === 'heading' && !holdsQuote(found.text, now(quote))) {
        // words that a rule says are flagged at the rule: over a whole section nobody sees which "50" is meant
        const last = found.line + textUnder(markdown, found).split('\n').length - 1
        const own = anchors.filter((a) => a.kind !== 'heading' && a.line > found.line && a.line <= last && holdsQuote(textUnder(markdown, a), now(quote)))
        const rules = own.some((a) => a.kind === 'criterion') ? own.filter((a) => a.kind === 'criterion') : own
        if (rules.length > 0) wrong.push({ index, problem: `${found.id} is a heading: name the rule that says these words, ${rules.slice(0, 3).map((a) => a.id).join(' or ')}.` })
      }
      return found
    })
    const lookedUp = places.flatMap((place, index) => {
      const named = place && namedOfPlace(place)
      return named ? [{ index, named, place }] : []
    })
    const said = await checkNamedSources(tx, { userId }, projectId, lookedUp.map((l) => l.named))
    for (const r of said.refused) wrong.push({ index: lookedUp[r.index]!.index, problem: `other: ${problemText(r)}` })
    const isWrong = new Set(wrong.map((r) => r.index))
    const kept = [...places]
    for (const [i, { index, place }] of lookedUp.entries()) if (!isWrong.has(index)) kept[index] = placeOfSource(place, said.checked[i]!)
    const order = new Map(anchors.map((a) => [a.id, a.line]))
    return {
      flags: flags
        .flatMap((flag, index): ProposalFlag[] => isWrong.has(index) ? [] : [{
          anchor: stands[index]!.id, anchorText: stands[index]!.text, quote: quoteOf(flag, now), kind: flag.kind, says: now(flag.says), wrote: now(flag.wrote ?? ''), question: now(flag.question),
          answers: (flag.answers ?? []).map((a) => ({ title: now(a.title), pro: now(a.pro ?? ''), con: now(a.con ?? ''), side: a.side ?? 'here', change: a.change, text: now(addedText(a, stands[index]!)) })),
          recommended: flag.recommended ?? null, other: kept[index]!,
        }])
        .toSorted((a, b) => (order.get(a.anchor) ?? 0) - (order.get(b.anchor) ?? 0)),
      read: said.checked.flatMap((checked, i) => (checked && !isWrong.has(lookedUp[i]!.index) ? [{ checked, comment: flags[lookedUp[i]!.index]!.other?.comment ?? null }] : [])),
      refused: wrong.toSorted((a, b) => a.index - b.index),
    }
  }
  return {
    sift,
    async check(tx, page) {
      const { refused: wrong, ...checked } = await sift(tx, page)
      if (wrong.length > 0) throw refusal(flags, wrong)
      return checked
    },
  }
}

/** What the answer of the tool says of the flags of a page. */
export const flagsNote = (n: number): string => (n === 0 ? '' : ` ${n === 1 ? 'Its flag stands' : `Its ${n} flags stand`} at ${n === 1 ? 'its' : 'their'} lines once the person creates the page. In your answer say how many there are and name the three most important ones in a line each; do not repeat the others.`)
export const FLAGS_OFF_NOTE = ' Its flags were not kept: they are turned off for now. Name the differences and the open questions in your answer.'
