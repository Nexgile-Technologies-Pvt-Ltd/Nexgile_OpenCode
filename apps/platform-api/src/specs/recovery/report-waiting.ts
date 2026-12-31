/**
 * WHL-4: a flag of a page that nobody took over yet is decided where it is read, in the run or in its report (docs/specs/recovery-runs.md#decide-before-you-accept-a-page).
 *
 * - The page is a draft of the agent, so an answer that changes the text is in it at once, at the words that the flag is about, and the flag is
 *   none any more: it is in no number, and the page can be accepted without it. An answer that the text cannot take as it is written, and a
 *   person's own words, are written by the agent on request (report-change.ts); until they are in, the page keeps its flag.
 * - The decision stays with the flag (`settled`). When somebody takes the page over it becomes a comment that is closed, with who decided it and
 *   why (flags/raise.ts), so the same flag does not come back.
 * - Taking it back puts the words of before there again, as long as nobody changed them since.
 * - What a person decided is theirs: neither the check of the rules nor the second agent writes over that sentence (`heldPlaces`).
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { sameAnswer } from '../flags/decide.ts'
import { isOpenFlag, type ProposalFlag, type SettledFlag } from '../flags/stored.ts'
import { waitingPage, withChanges, writeWaiting, type Rests, type WaitingPage } from './waiting-page.ts'

/** Which flag of which page that waits: its row (`recovery_documents`), and its place in the list. */
export interface FlagAt {
  pageId: string
  n: number
}

type Answer = ProposalFlag['answers'][number]

/** `text` where `quote` stands, behind it, or in place of nothing. Null: the words are not there as they were quoted. */
export function changed(line: string, quote: string | null, { change, text }: Pick<Answer, 'change' | 'text'>): string | null {
  const about = quote ?? line
  const at = about === '' ? -1 : line.indexOf(about)
  if (at < 0 || change === 'keep') return null
  const [before, after] = [line.slice(0, at), line.slice(at + about.length)]
  if (change === 'replace') return `${before}${text}${after}`
  if (change === 'insert') return `${before}${about}${/^[\p{L}\p{N}("'„“«]/u.test(text) ? ' ' : ''}${text}${after}`
  // no gap where the words were
  return `${before.replace(/ +$/, after === '' || /^[\s.,;:!?)]/.test(after) ? '' : ' ')}${before === '' ? after.replace(/^ +/, '') : after.replace(/^ +(?=\S)/, before.endsWith(' ') ? '' : ' ')}`
}

/** What the sentence says with an answer of its flag; null for one that keeps it, that is about another place, or that has no words for it. */
export const lineWith = (flag: Pick<ProposalFlag, 'anchorText' | 'quote'>, answer: Answer): string | null => (answer.side === 'here' ? changed(flag.anchorText, flag.quote, answer) : null)

/** The lines of the page on which a flag stands, before and with the answer. Null: they do not have its words as it quotes them. */
function written(markdown: string, kind: SpecDocumentKind, flag: ProposalFlag, answer: Answer): { markdown: string; wrote: { before: string; after: string } } | null {
  const at = sourceAnchorsOf(markdown, kind).find((a) => a.id === flag.anchor && a.text === flag.anchorText)
  if (!at || answer.side !== 'here') return null
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const before = lines.slice(at.line - 1, at.kind === 'criterion' ? at.endLine : at.line).join('\n')
  const after = changed(before, flag.quote ?? flag.anchorText, answer)
  if (after === null || after.trim() === '') return null
  const next = [...lines.slice(0, at.line - 1), after, ...lines.slice(at.line - 1 + before.split('\n').length)].join('\n')
  // the change stays in its own line: one that makes another page of it is none
  return sourceAnchorsOf(next, kind).length === sourceAnchorsOf(markdown, kind).length ? { markdown: next, wrote: { before, after } } : null
}

const flagsOf = (page: WaitingPage): ProposalFlag[] => (page.card as DocumentProposal).flags ?? []

/** The page with these flags in place of its own, and with `markdown`. False when it does not hold that much. */
async function write(tx: OrgTx, page: WaitingPage, flags: ProposalFlag[], markdown: string, rests: Rests = {}): Promise<boolean> {
  return writeWaiting(tx, { ...page, card: { ...page.card, flags } as WaitingPage['card'] }, markdown, rests)
}

export interface Decided extends Pick<SettledFlag, 'text' | 'why' | 'by' | 'at'> {
  /** The answer that a person took, by its place in the flag of the line; null: their own words, or that there is nothing to decide. */
  n: number | null
  isNothing: boolean
}

/**
 * Settles the flags of a line. `false`: another flag stands there by now, so nothing was written. The same words of the same source can be flagged on
 * several pages: each of those has answers of its own, and the one that says the same is taken. Where none does, that flag stays open.
 */
export async function settleFlags(tx: OrgTx, projectId: string, at: readonly FlagAt[], question: string | null, d: Decided, rests: Rests = {}): Promise<boolean> {
  let taken: Answer | null = null
  for (const [i, { pageId, n }] of at.entries()) {
    const page = await waitingPage(tx, projectId, pageId, { lock: true })
    const flags = page ? flagsOf(page) : []
    const flag = flags[n]
    // the first one is what the person saw
    if (i === 0 && (!page || page.documentId || page.card.applied || !flag || !isOpenFlag(flag) || (question !== null && flag.question !== question))) return false
    if (!page || page.documentId || page.card.applied || !flag || !isOpenFlag(flag)) continue
    const own: number = d.n === null ? -1 : i === 0 ? d.n : sameAnswer(taken!, flag.answers)
    const answer: Answer | null = own < 0 ? null : (flag.answers[own] ?? null)
    if (d.n !== null && !answer) {
      if (i === 0) return false
      continue
    }
    if (i === 0) taken = answer
    const change = answer && answer.change !== 'keep' ? written(page.markdown, page.kind, flag, answer) : null
    const settled: SettledFlag = {
      as: d.isNothing ? 'nothing' : answer?.change === 'keep' ? 'keep' : change ? 'written' : 'words',
      text: d.text,
      why: d.why,
      by: d.by,
      at: d.at,
      line: flag.settled?.line ?? flag.quote ?? flag.anchorText,
      wrote: change?.wrote ?? null,
      was: flag.settled?.was ?? { quote: flag.quote, answers: flag.answers, recommended: flag.recommended },
    }
    const next = flags.map((f, k) => (k === n ? { ...f, settled } : f))
    if (!(await write(tx, page, next, change?.markdown ?? page.markdown, change ? rests : {}))) return false
  }
  return true
}

/** The decision goes: the words of before are there again where nobody changed them, and the flag waits for somebody. */
export async function reopenFlags(tx: OrgTx, projectId: string, at: readonly FlagAt[], rests: Rests = {}): Promise<void> {
  for (const { pageId, n } of at) {
    const page = await waitingPage(tx, projectId, pageId, { lock: true })
    if (!page || page.documentId || page.card.applied) continue
    const flag = flagsOf(page)[n]
    if (!flag?.settled) continue
    const { settled, ...open } = flag
    const back = settled.wrote ? withChanges(page.markdown, [{ before: settled.wrote.after, after: settled.wrote.before }]) : null
    const markdown = back?.made.length ? back.markdown : page.markdown
    // its answers are about the words of before: they are offered again when those are there, and none is when somebody wrote others
    const isBack = settled.wrote === null || back!.made.length > 0
    const anchor = sourceAnchorsOf(markdown, page.kind).find((a) => a.id === flag.anchor)
    const was: ProposalFlag = { ...open, ...(isBack ? settled.was : { quote: null, answers: [], recommended: null }), anchorText: anchor?.text ?? flag.anchorText }
    await write(tx, page, flagsOf(page).map((f, k) => (k === n ? was : f)), markdown, isBack && settled.wrote ? rests : {})
  }
}

/** The agent wrote what a person decided in their own words into the page: the flags that waited for that are none any more. */
export async function markWritten(tx: OrgTx, projectId: string, pageId: string, ns: readonly number[]): Promise<void> {
  if (ns.length === 0) return
  const page = await waitingPage(tx, projectId, pageId, { lock: true })
  if (!page || page.documentId || page.card.applied) return
  const flags = flagsOf(page)
  if (!ns.some((n) => flags[n]?.settled?.as === 'words')) return
  await write(tx, page, flags.map((f, n) => (ns.includes(n) && f.settled?.as === 'words' ? { ...f, settled: { ...f.settled, as: 'written' } } : f)), page.markdown)
}

