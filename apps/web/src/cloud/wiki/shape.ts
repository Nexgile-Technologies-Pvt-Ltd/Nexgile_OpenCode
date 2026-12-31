/** How the text of a wiki's page is laid out: which pages stand under which, when a picture is a row of boxes, and where the lines of a sentence stand. */
import { WIKI_LIMITS, type WikiBlock, type WikiClaim, type WikiPageEntry, type WikiSection, type WikiSpan } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'

type Picture = Extract<WikiBlock, { type: 'picture' }>

export interface TreePage extends WikiPageEntry {
  under: TreePage[]
}

/** The pages under those that they stand under. One whose place is gone, or that stands under itself, is a page of the first row. */
export function treeOf(pages: readonly WikiPageEntry[]): TreePage[] {
  const all = new Map(pages.map((page) => [page.slug, { ...page, under: [] as TreePage[] }]))
  const parentOf = (slug: string) => all.get(all.get(slug)?.parent ?? '')
  const isInItself = (slug: string) => {
    const seen = new Set([slug])
    for (let up = parentOf(slug); up; up = parentOf(up.slug)) {
      if (seen.has(up.slug)) return true
      seen.add(up.slug)
    }
    return false
  }
  const top: TreePage[] = []
  for (const page of all.values()) (isInItself(page.slug) ? top : (parentOf(page.slug)?.under ?? top)).push(page)
  return top
}

/** The page and all that it stands under. */
export function pathTo(pages: readonly WikiPageEntry[], slug: string | null): string[] {
  const path: string[] = []
  for (let at = pages.find((page) => page.slug === slug); at && !path.includes(at.slug); at = pages.find((page) => page.slug === at!.parent)) path.push(at.slug)
  return path
}

/** The places of the boxes in the order of the arrows when they are one row, as in a story: each box has one before it and one after it. */
export function rowOf({ boxes, arrows }: Pick<Picture, 'boxes' | 'arrows'>): number[] | null {
  if (boxes.length < 2 || arrows.length !== boxes.length - 1 || arrows.some(({ from, to }) => from === to || !boxes[from] || !boxes[to])) return null
  const next = new Map(arrows.map(({ from, to }) => [from, to]))
  const reached = new Set(arrows.map(({ to }) => to))
  if (next.size !== arrows.length || reached.size !== arrows.length) return null
  const row: number[] = []
  for (let at = boxes.findIndex((_, n) => !reached.has(n)); at >= 0; at = next.get(at) ?? -1) row.push(at)
  return row.length === boxes.length ? row : null
}

/** The words of a box or an arrow in a Mermaid flowchart. */
const quoted = (text: string): string => `"${written(text.replace(/[\r\n]+/g, ' ')).replace(/[&"<>#;]/g, (sign) => `#${sign.codePointAt(0)};`).replace(/[|`]+/g, ' ')}"`
export function flowchartOf({ boxes, arrows }: Pick<Picture, 'boxes' | 'arrows'>): string {
  const lines = [
    ...boxes.map(({ name }, n) => `  b${n}[${quoted(name)}]`),
    ...arrows.filter(({ from, to }) => boxes[from] && boxes[to]).map(({ from, to, label }) => `  b${from} -->${label ? `|${quoted(label)}|` : ''} b${to}`),
  ]
  return ['flowchart TD', ...lines].join('\n')
}

/** The end of a sentence stands behind its lines, not before them. */
export function withoutEnd(spans: readonly WikiSpan[]): { spans: readonly WikiSpan[]; end: string } {
  const last = spans.at(-1)
  const end = last && !last.style ? /[.!?…。！？]$/u.exec(last.text.trimEnd())?.[0] : undefined
  return last && end ? { spans: [...spans.slice(0, -1), { ...last, text: last.text.trimEnd().slice(0, -end.length) }], end } : { spans, end: '' }
}

/** Sentences that follow each other and are shown by the same lines name them once, behind the last one. */
export const isShownWithNext = (claims: readonly WikiClaim[], n: number): boolean => {
  const [own, next] = [claims[n]!.lines, claims[n + 1]?.lines]
  return next !== undefined && own.length === next.length && own.every((line) => next.includes(line))
}

export const plainOf = (spans: readonly WikiSpan[]): string => spans.map(({ text }) => text).join('')

const ROW_CHARS = 90
/** Short entries that each name where to go stand as rows, with the place at their end. */
export const isRows = (items: readonly WikiClaim[]): boolean => items.length > 0 && items.every(({ spans, lines }) => lines.length === 1 && plainOf(spans).length <= ROW_CHARS)

/** `pay.ts` of `src/shop/pay.ts`; for a file whose name says little, such as `index.ts`, its folder too. */
const SAYS_LITTLE = /^(?:index|main|mod|__init__|package|readme|dockerfile|makefile)(?:\.|$)/i
export function shortPath(path: string): string {
  const parts = path.split('/')
  const name = parts.at(-1)!
  return SAYS_LITTLE.test(name) && parts.length > 1 ? parts.slice(-2).join('/') : name
}
export const linesWord = ({ path, from, to }: { path: string; from: number; to: number }): string => `${shortPath(path)}:${from}${to > from ? `–${to}` : ''}`
export const wholeLinesWord = ({ path, from, to }: { path: string; from: number; to: number }): string => `${path}:${from}${to > from ? `–${to}` : ''}`

/** The page in pieces: each ends with a part that waits for a look, so that the question stands right below that part. */
export function piecesOf(sections: readonly WikiSection[]): WikiSection[][] {
  const pieces: WikiSection[][] = [[]]
  for (const [n, section] of sections.entries()) {
    pieces.at(-1)!.push(section)
    if (section.toLookAt && n < sections.length - 1) pieces.push([])
  }
  return pieces
}

/** `9f3ab21` */
export const shortCommit = (commit: string): string => commit.slice(0, 7)

/** A piece of text with the words that were searched for marked in it, whatever their case. */
export function markedOf(text: string, words: string): Array<{ text: string; isFound: boolean }> {
  const wanted = [...new Set(words.split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (wanted.length === 0) return [{ text, isFound: false }]
  const found = new RegExp(`(${wanted.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu')
  return text.split(found).flatMap((part, n) => (part === '' ? [] : [{ text: part, isFound: n % 2 === 1 }]))
}

/** What somebody typed as an amount of dollars: "20", "4.50", "4,50"; null when it is none, or no limit that a wiki can have. */
export function usdIn(typed: string): number | null {
  const plain = typed.trim().replace(/^\$\s*/, '')
  if (!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(plain)) return null
  const usd = Number(plain.replace(',', '.'))
  return usd >= WIKI_LIMITS.usdMin && usd <= WIKI_LIMITS.usdMax ? usd : null
}
