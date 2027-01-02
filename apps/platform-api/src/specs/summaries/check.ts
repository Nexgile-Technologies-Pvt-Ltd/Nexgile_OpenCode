/**
 * What the agent wrote for a one-page summary, held against its sources (PGE-7) before anything is made of it: every statement names one
 * that the person may open, and each number and date in it stands in one of those. All that is wrong is said at once, so that the agent
 * corrects it in one go.
 *
 * A statement that stands on the page already, word for word, is not questioned: a person may have written it.
 */
import type { OrgTx } from '@nexgile/db'
import { ONE_PAGE_LIMITS } from '@nexgile/platform-client'
import { agentChatHeadings } from '@nexgile/shared/specs/agent-chat-prompt'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { KnownFacts, saysNotDecided, sentencesOf, SUMMARY_LIMITS, SUMMARY_PARTS, summaryMarkdown, summaryWords, type SummaryPart, type SummaryStatement } from '@nexgile/spec-model/one-page-summary'
import { uuidArray } from '../work-items/rules.ts'
import { hrefOf, idsOfKeys, isNow, keyOf, labelOf, nameOf, parseRef, readSources, storedOf, textsOf, type LinkPlace, type ParsedRef, type SourceNow, type SourcesReader, type SourceState, type StoredSource } from './sources.ts'
import type { WrittenStatement } from './store.ts'

export interface GivenStatement {
  part: SummaryPart
  text: string
  sources: readonly string[]
}

export type SummaryParts = Record<SummaryPart, SummaryStatement[]>
export interface CheckedSummary {
  parts: SummaryParts
  sources: StoredSource[]
  words: number
}

/** A statement as one line that is a sentence of its own: no list mark, no heading. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/^(?:#{1,6}|[-*+>])\s+/, '')

/** A reference as the agent wrote it, and the source that it leads to for this person; null when there is none. */
export interface Named {
  ref: ParsedRef
  source: SourceNow | null
}

export interface SummaryPlace {
  place: LinkPlace
  language: SpecLanguage
  /** What stands on the page now, and what it rested on then: both empty for a new one. */
  current: readonly WrittenStatement[]
  stored: readonly StoredSource[]
}

/** What the project says about the references that the statements name. */
export interface KnownSources {
  named: ReadonlyMap<string, Named>
  /** The words of each source. */
  texts: ReadonlyMap<string, string>
  /** Documents that are one-page summaries themselves. */
  summaries: ReadonlySet<string>
  /** What the statements that stay as they are rest on, as it is now. */
  now: ReadonlyMap<string, SourceState>
}

export async function checkSummary(tx: OrgTx, reader: SourcesReader, given: readonly GivenStatement[], to: SummaryPlace & { now: number }): Promise<{ problems: string[]; checked: CheckedSummary }> {
  const kept = keptOf(given, to.current)
  const named = await namedSources(tx, reader, given.flatMap((s, i) => (kept[i] ? [] : s.sources)))
  const used = [...new Map([...named.values()].flatMap(({ source }) => (source ? [[keyOf(source), source] as const] : []))).values()]
  const summaries = await tx.named('specs.summaries.as_sources')<{ id: string }>`
    select document_id as id from document_summaries where org_id = ${tx.orgId} and document_id = any(${uuidArray(used.filter((s) => s.kind === 'document').map((s) => s.id))}::uuid[])`
  const cited = new Set(kept.flatMap((k) => k?.sources ?? []))
  return checkStatements(given, to, {
    named,
    texts: await textsOf(tx, reader, used, to.now),
    summaries: new Set(summaries.map((r) => r.id)),
    now: await readSources(tx, reader, to.stored.filter((s) => cited.has(keyOf(s)))),
  })
}

/** For each statement the one on the page that says the same in the same part, if there is one. */
const keptOf = (given: readonly GivenStatement[], current: readonly WrittenStatement[]) => given.map((s) => current.find((c) => c.part === s.part && c.text === oneLine(s.text)) ?? null)

/** The rules of a summary, without the database: what is wrong, and the page as it would be. */
export function checkStatements(given: readonly GivenStatement[], to: SummaryPlace, known: KnownSources): { problems: string[]; checked: CheckedSummary } {
  const problems: string[] = []
  const numbered = new Map<SummaryPart, number>()
  const kept = keptOf(given, to.current)
  const parts = Object.fromEntries(SUMMARY_PARTS.map((part) => [part, []])) as unknown as SummaryParts
  const cited = new Map<string, SourceState | undefined>()
  for (const [i, { part, text: words, sources: written }] of given.entries()) {
    const n = (numbered.get(part) ?? 0) + 1
    numbered.set(part, n)
    const [at, text, stays] = [`${part} ${n}`, oneLine(words), kept[i]]
    if (!/[\p{L}\p{N}]/u.test(text)) {
      problems.push(`${at}: has no words. Leave it out: a part without a statement says that nothing is decided yet.`)
      continue
    }
    if (stays) {
      parts[part].push({ text, sources: stays.links })
      for (const key of stays.sources) if (!cited.has(key)) cited.set(key, known.now.get(key))
      continue
    }
    if (Array.from(text).length > SUMMARY_LIMITS.statementChars) problems.push(`${at}: has more than ${SUMMARY_LIMITS.statementChars} characters. Say one thing in one statement.`)
    if (/\]\(|<[a-z/!]/i.test(text)) problems.push(`${at}: write it without links and HTML. What it rests on goes into sources.`)
    const own: Array<Named & { source: SourceNow }> = []
    for (const ref of written) {
      const found = known.named.get(ref)
      const { source } = found ?? {}
      if (!found) problems.push(`${at}: "${ref.slice(0, 80)}" is no reference. Take it as propose_summary or a search gave it: doc:<id>, doc:<id>#<heading>, phase:<id>, release:<id>, kb:<file id>, OP-1, THM-1 or the key of a work item (item:OP-1 when the project's own key is OP or THM).`)
      else if (!source) problems.push(`${at}: ${ref.slice(0, 80)} is not in this project, or the person cannot open it.${found.ref.kind === 'document' ? ' A knowledge file is named kb:<file id>.' : ''}`)
      else if (source.kind === 'document' && known.summaries.has(source.id)) problems.push(`${at}: ${ref.slice(0, 80)} is a one-page summary itself. Name the page that says it.`)
      else own.push({ ...found, source })
    }
    if (written.length === 0 && !saysNotDecided(text)) problems.push(`${at}: names no source. Name the page that says it, or leave the statement out.`)
    const missing = own.length === written.length ? new KnownFacts(own.map(({ source }) => known.texts.get(keyOf(source)) ?? '')).missingIn(text) : []
    if (missing.length > 0) problems.push(`${at}: ${missing.map((m) => `"${m}"`).join(', ')} ${missing.length === 1 ? 'is' : 'are'} in none of its sources${own.length > 0 ? ` (${own.map(({ source }) => source.label).join(', ')})` : ''}. Name the source that says it, or leave it out.`)
    if (part === 'decisions') {
      for (const { source } of own) if (source.kind === 'point' && source.owner && !namesPerson(text, source.owner)) problems.push(`${at}: say who decides ${source.label}: ${source.owner}.`)
    }
    for (const { source } of own) cited.set(keyOf(source), source)
    parts[part].push({ text, sources: linksOf(own, known.texts, to.place) })
  }

  for (const [part, n] of numbered) {
    const max = part === 'included' ? SUMMARY_LIMITS.included : SUMMARY_LIMITS.statements
    if (n > max) problems.push(`${part}: has ${n} statements, and at most ${max} are taken. Keep the most important ones.`)
  }
  const what = sentencesOf(parts.what.map((s) => s.text).join(' '))
  if (what > SUMMARY_LIMITS.whatSentences) problems.push(`what: has ${what} sentences, and at most ${SUMMARY_LIMITS.whatSentences} are taken.`)
  if (cited.size > ONE_PAGE_LIMITS.sources) problems.push(`The page rests on ${cited.size} different sources, and at most ${ONE_PAGE_LIMITS.sources} are taken. Name the ones that matter most.`)
  const words = summaryWords(summaryMarkdown({ title: '', language: to.language, parts }))
  if (words > SUMMARY_LIMITS.words) problems.push(`The page has ${words} words, and at most ${SUMMARY_LIMITS.words} are taken. Take ${words - SUMMARY_LIMITS.words} or more out.`)

  // what a kept statement rests on is as it is now, too: the agent looked at it and left the statement as it was
  const sources = [...cited].flatMap(([key, source]): StoredSource[] => {
    const before = to.stored.find((s) => keyOf(s) === key)
    return isNow(source) ? [{ ...storedOf(source), ...(before?.path ? { path: before.path } : {}) }] : before && source === 'hidden' ? [before] : []
  })
  return { problems, checked: { parts, sources, words } }
}

/** By any of the names that people call them. */
const namesPerson = (text: string, name: string): boolean => {
  const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))
  return name.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.some((word) => word.length > 1 && words.has(word)) ?? true
}

async function namedSources(tx: OrgTx, reader: SourcesReader, written: readonly string[]): Promise<Map<string, Named>> {
  const refs = [...new Set(written)].flatMap((w) => {
    const ref = parseRef(w)
    return ref ? [{ written: w, ref }] : []
  })
  const ids = await idsOfKeys(tx, reader.projectId, refs.map((r) => r.ref))
  const found = refs.map((r) => ({ ...r, id: r.ref.id ?? ids.get(nameOf(r.ref)) ?? null }))
  const now = await readSources(tx, reader, found.flatMap((r) => (r.id ? [{ kind: r.ref.kind, id: r.id }] : [])))
  return new Map(
    found.map(({ written: w, ref, id }) => {
      const source = id ? now.get(keyOf({ kind: ref.kind, id })) : undefined
      return [w, { ref, source: isNow(source) ? source : null }]
    }),
  )
}

/** The links behind a statement. A heading that the page does not have leads to the page. */
function linksOf(own: ReadonlyArray<Named & { source: SourceNow }>, texts: ReadonlyMap<string, string>, place: LinkPlace): SummaryStatement['sources'] {
  const links = own.map(({ ref, source }) => {
    const heading = ref.heading ? agentChatHeadings(texts.get(keyOf(source)) ?? '').find((h) => h.slug === ref.heading) : undefined
    return { label: labelOf(source, heading?.text), href: hrefOf(source, place, heading?.slug) }
  })
  return [...new Map(links.map((l) => [l.href, l])).values()]
}
