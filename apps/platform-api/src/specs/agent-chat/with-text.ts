/**
 * BIG-2: a page that the agent proposed arrives with its text. While `specs.full_depth` is on, **Create** makes the document, its text,
 * its sources and its first version in one transaction: a page is there with everything, or not at all.
 *
 * - The text is made by the code that makes the suggestions of a new document (`suggestSections`) and accepts them, on a document that is
 *   nowhere stored yet. So it is, letter by letter, the page that somebody got before by accepting them all.
 * - What a person changed while they read the page (`changed`) is what the page says. The sources are looked up in the agent's words and
 *   follow their places from there, as they do when somebody edits a page.
 * - A section that no document of its kind can hold is left out, as its suggestion was, and counted (`leftOut`). The preview says so before.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, SUGGESTION_LIMITS, type AgentChatProposal } from '@nexgile/platform-client'
import { agentChatDocumentSections } from '@nexgile/shared/specs/agent-chat-prompt'
import { decideSuggestion as decideMarks, SpecSerializeError, SuggestionTargetError, suggestionsIn, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model'
import { featureRuleSectionOf } from '@nexgile/spec-model/feature-rules'
import { ApiError } from '../../http/errors.ts'
import { sectionApart } from '../agent-jobs/block-diff.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { insertSources, placeSources, type SourceOfText } from '../requirement-sources.ts'
import { wordingKey } from '../rule-certainty.ts'
import { activeSourcesOf } from '../source-rows.ts'
import { blocksWriter, type SuggestionActor } from '../suggestions.ts'
import type { WrittenText } from '../store.ts'

const fitsSuggestion = (text: string): boolean => Buffer.byteLength(text, 'utf8') <= SUGGESTION_LIMITS.textBytes

/** At most `max` texts: with more, neighbours go together, about as many in each (a page that was written in pieces has more sections than one suggestion each). */
export function evenGroups(texts: readonly string[], max: number): string[] {
  if (texts.length <= max) return [...texts]
  return Array.from({ length: max }, (_, i) => texts.slice(Math.floor((i * texts.length) / max), Math.floor(((i + 1) * texts.length) / max)).join('\n\n'))
}

/**
 * The parts of a feature with all rules in the part that has the heading of their section: a requirement that somebody accepts
 * without the heading above it would be no rule, and lose what it rests on. Only what one suggestion can hold: the rules of a
 * very long page go on in the next one, which stands below.
 */
export function withRulesBelow(parts: readonly string[]): string[] {
  const out: string[] = []
  let isInRules = false
  for (const part of parts) {
    const level = /^ {0,3}(#{1,6})[ \t]/.exec(part)?.[1]!.length ?? 0
    const together: string | null = isInRules && level > 2 ? `${out.at(-1)!}\n\n${part}` : null
    if (together !== null && fitsSuggestion(together)) out[out.length - 1] = together
    else {
      out.push(part)
      isInRules = together !== null || part.split('\n').some((line) => featureRuleSectionOf(line) !== null)
    }
  }
  return out
}

/** The parts in which an agent's text goes into a new document, in order: its sections; in a requirements document each requirement. */
export function partsOfNewText(markdown: string, kind: SpecDocumentKind | undefined, options: { keepTitle?: boolean } = {}): string[] {
  const whole = agentChatDocumentSections(markdown, undefined, options)
  const apart = kind === 'requirements' ? whole.flatMap(sectionApart) : kind === 'feature' ? withRulesBelow(whole) : whole
  const most = AGENT_CHAT_LIMITS.sectionsPerDocument
  const fits = whole.length <= most && whole.every(fitsSuggestion)
  return apart.length <= most ? apart : fits ? whole : evenGroups(apart, most)
}

/** Whether **Create** of a card makes a page with its text: a new document. A note and a one-page summary have theirs already, and a new change (HLP-2) is written later. */
export const isWrittenPage = (env: { flagEnabled(flag: string, who: { orgId: string; userId: string }): boolean }, who: { orgId: string; userId: string }, proposal: AgentChatProposal): boolean =>
  proposal.kind === 'document' && proposal.documentType !== 'note' && !proposal.change && !proposal.onePage && env.flagEnabled(FULL_DEPTH_FLAG, who)

type Live = ReturnType<typeof yjsAdapter.fromMarkdown>

/** Puts parts at the end of the document, as suggestions that are accepted at once. False, and nothing of them is there, when they do not fit. */
function takeIn(live: Live, kind: SpecDocumentKind, parts: readonly string[]): boolean {
  let fits = true
  try {
    yjsAdapter.edit(
      live,
      kind,
      (tr) => {
        const before = tr.doc
        const ids = parts.map((markdown) => {
          const id = Bun.randomUUIDv7()
          blocksWriter((doc) => ({ from: doc.content.size, to: doc.content.size, markdown }))(tr, id, kind)
          return id
        })
        const there = suggestionsIn(tr.doc)
        fits = ids.every((id) => there.has(id))
        if (!fits) tr.replaceWith(0, tr.doc.content.size, before.content)
        else for (const id of ids) decideMarks(tr, id, 'accept')
      },
      'agent-chat',
    )
  } catch (err) {
    if (err instanceof SuggestionTargetError || err instanceof SpecSerializeError) return false
    throw err
  }
  return fits
}

export interface PageText {
  /** The whole page. */
  markdown: string
  /** The parts of the agent's text that a document of this kind cannot hold. */
  leftOut: string[]
}

/** The page that the agent's text makes of the one that the document starts with. */
export function pageWithText(start: string, markdown: string, kind: SpecDocumentKind): PageText {
  const parts = partsOfNewText(markdown, kind)
  if (parts.length === 0) return { markdown: start, leftOut: [] }
  const live = yjsAdapter.fromMarkdown(start, kind)
  const leftOut: string[] = []
  // all at once; one after the other only to find the one that does not fit
  if (!takeIn(live, kind, parts)) for (const part of parts) if (!takeIn(live, kind, [part])) leftOut.push(part)
  return { markdown: yjsAdapter.toMarkdown(live, kind), leftOut }
}

/** The page as a person changed it while they read it, written the way a document is stored. 422 when nothing is left of it, or no document can hold it. */
function changedPage(markdown: string, kind: SpecDocumentKind): string {
  let page: string
  try {
    page = yjsAdapter.toMarkdown(yjsAdapter.fromMarkdown(markdown, kind), kind)
  } catch (err) {
    if (err instanceof SpecSerializeError) throw new ApiError('validation_failed', 'body.text: is no text that this page can hold.', { details: { reason: 'text_misfit' } })
    throw err
  }
  if (partsOfNewText(page, kind).length === 0) throw new ApiError('validation_failed', 'body.text: nothing is left of the page.', { details: { reason: 'text_empty' } })
  return page
}

/** A page that a person takes over: what `createProjectDoc` and `createSpec` write as the text of the new document, and what was made of it. */
export interface TakenPage extends WrittenText {
  /** What `compose` made; null before it ran. */
  made(): (PageText & { kind: SpecDocumentKind; start: string; /** The page in the agent's words. */ agents: string; isChanged: boolean }) | null
}

export function takenPage(written: { agentChatId: string; markdown: string }, changed?: string): TakenPage {
  let made: ReturnType<TakenPage['made']> = null
  return {
    agentChatId: written.agentChatId,
    compose(start, kind) {
      const { markdown: agents, leftOut } = pageWithText(start, written.markdown, kind)
      const persons = changed === undefined ? agents : changedPage(changed, kind)
      // an end of line more or less is no change
      const isChanged = persons.trimEnd() !== agents.trimEnd()
      const markdown = isChanged ? persons : agents
      made = { kind, start, agents, markdown, leftOut, isChanged }
      return markdown
    },
    made: () => made,
  }
}

/**
 * The sources of a page that was just made, active at once, and in its first version. Those of a line that the person left out go with it.
 * Answers how many have no place although the text is there: words that the agent wrote differently, or a limit. One that is named twice has its place.
 */
export async function placeTakenSources(tx: OrgTx, actor: SuggestionActor, doc: { id: string; projectId: string }, page: TakenPage, sources: readonly SourceOfText[], now: Date): Promise<{ left: number }> {
  const made = page.made()
  if (!made) throw new Error('the page has no text yet')
  if (sources.length === 0) return { left: 0 }
  const items = sources.map(({ anchor, checked }) => ({ anchor: anchor.id, anchorText: anchor.text, checked }))
  const placed = placeSources({ items, strict: false }, made.start, made.agents, made.kind)
  const kept = made.isChanged ? followed(placed, made) : placed
  const inserted = await insertSources(tx, actor, doc, kept.map((source) => ({ ...source, suggestionId: null })), now)
  await tx.named('specs.agent_chat.page_version_sources')`
    update spec_document_versions set requirement_sources = ${activeSourcesOf(tx, doc.id)} where org_id = ${tx.orgId} and document_id = ${doc.id}`
  return { left: sources.length - placed.length + inserted.filter((source) => 'problem' in source && source.problem !== 'already_there').length }
}

type Placed = ReturnType<typeof placeSources>[number]

/** Where the sources stand in the page as the person changed it. What was said of the agent's words stays said of these (`wordingKey`). */
function followed(placed: readonly Placed[], made: { agents: string; markdown: string; kind: SpecDocumentKind }): Array<Placed & { wordingKey: string }> {
  const [before, after] = [sourceAnchorsOf(made.agents, made.kind), sourceAnchorsOf(made.markdown, made.kind)]
  const moved = followRememberedAnchors(placed.map(({ anchor }) => ({ anchor: anchor.id, text: anchor.text, gone: false })), before, after)
  return placed.flatMap((source, i) => {
    const to = moved[i]!
    const anchor = to.gone ? undefined : after.find((a) => a.id === to.anchor && a.text === to.text)
    return anchor ? [{ ...source, anchor, wordingKey: wordingKey(source.anchor.whole ?? source.anchor.text) }] : []
  })
}
