/**
 * What an area wants to read as it is: the name of the company, its products, its own people. A name, an address or a way to reach somebody
 * is not touched where the text has a whole entry: with `Rose & Partner` in the list, `Rose & Partner` stays, and `Petra Rose` is still a
 * person. The same holds for towns, organisations and jobs: a company that hides those of its customers still reads its own name.
 */
import { LONGEST_READABLE, READABLE_MOST } from '@nexgile/agent-spec/content-rules'
import { CONTENT_MEANINGS, type ContentShape } from '../contracts/index.ts'
import { plainOf } from './meaning/features.ts'

/** A number that opens an account, or proves who somebody is, has no reason to stand in such a list. */
export const READABLE_KINDS = [...CONTENT_MEANINGS, 'email', 'phone'] as const satisfies readonly ContentShape[]
const KINDS: ReadonlySet<ContentShape> = new Set<ContentShape>(READABLE_KINDS)

const ONE_VALUE: ReadonlySet<ContentShape> = new Set<ContentShape>(['email', 'phone', 'user_name'])

export { LONGEST_READABLE, READABLE_MOST }

const WORD = /[\p{L}\p{M}\p{N}]+/gu
const LEGAL_FORM = /^(?:(?:g?gmbh|mbh|ag|kg|kgaa|ohg|gbr|ug|se|e\.?\s?[vkg]|co|ltd|limited|inc|llc|llp|plc|corp|corporation|company|group|gruppe|holding|sa|sas|sarl|spa|srl|bv|nv|ab|oy|as|pty)[\s.,&]*)+$/i
interface Token {
  word: string
  start: number
  end: number
}
const tokensOf = (text: string): Token[] => [...text.matchAll(WORD)].map((m) => ({ word: plainOf(m[0]), start: m.index, end: m.index + m[0].length }))

export class Readable {
  /** The entries by each word that they hold. */
  private readonly byWord = new Map<string, Set<readonly string[]>>()
  /** `@acme.test`: every mailbox there. */
  private readonly mailDomains: readonly string[]

  /** Read only where the whole find is one of them: `Claude` of the engine, not of `Claude Dupont`. */
  private readonly alone: ReadonlySet<string>

  constructor(entries: readonly string[], alone: readonly string[] = []) {
    this.alone = new Set(alone.map((entry) => entry.toLowerCase()))
    this.mailDomains = entries.filter((entry) => /^@[^\s@]+$/.test(entry.trim())).map((entry) => entry.trim().toLowerCase())
    for (const entry of entries) {
      if (entry.trim().startsWith('@')) continue
      const words = tokensOf(entry).map(({ word }) => word)
      for (const word of words) this.byWord.set(word, (this.byWord.get(word) ?? new Set()).add(words))
    }
  }

  /** What of a find stands in no entry: nothing, the whole find, or `Petra` of `Clara Schwarz und Petra`. */
  restOf<T extends { kind: ContentShape; start: number; end: number }>(text: string, hit: T): Array<Pick<T, 'start' | 'end'>> {
    const { kind, start, end } = hit
    if (!KINDS.has(kind)) return [hit]
    if (this.alone.has(text.slice(start, end).toLowerCase())) return []
    if (kind === 'email' && this.mailDomains.some((domain) => text.slice(start, end).toLowerCase().endsWith(domain))) return []
    if (this.byWord.size === 0) return [hit]
    const from = Math.max(0, start - LONGEST_READABLE)
    const around = tokensOf(text.slice(from, end + LONGEST_READABLE))
    const inside = around.flatMap((one, i) => (one.start + from >= start && one.end + from <= end ? [i] : []))
    const isRead = inside.map((i) => this.standsInEntry(around, i))
    // half of an email address is another one
    if (!isRead.includes(true) || (ONE_VALUE.has(kind) && isRead.includes(false))) return [hit]
    const rest: Array<{ start: number; end: number }> = []
    for (const [k, i] of inside.entries()) {
      if (isRead[k]) continue
      const place = { start: around[i]!.start + from, end: around[i]!.end + from }
      if (k > 0 && !isRead[k - 1]) rest.at(-1)!.end = place.end
      else rest.push(place)
    }
    // `von` between two entries is nobody, and `GmbH` behind the name of the company is no other company
    return rest.map((place) => ({ ...place, words: text.slice(place.start, place.end) })).filter(({ words }) => /[\p{Lu}\p{N}]/u.test(words) && !(kind === 'organisation' && LEGAL_FORM.test(words))).map(({ start, end }) => ({ start, end }))
  }

  isHere(text: string, hit: { kind: ContentShape; start: number; end: number }): boolean {
    return this.restOf(text, hit).length === 0
  }

  /** Whether the text has a whole entry here, and this word is part of it. */
  private standsInEntry(around: readonly Token[], i: number): boolean {
    for (const entry of this.byWord.get(around[i]!.word) ?? []) {
      for (let at = 0; at < entry.length; at++) if (entry[at] === around[i]!.word && i - at >= 0 && entry.every((word, k) => around[i - at + k]?.word === word)) return true
    }
    return false
  }
}
