/**
 * The versions of a page: which there are, what one said, two beside each other, and the way back to one.
 *
 * Confluence never forgets one while the page is there. Going back writes the text of the old one as the next version, so what was there in between stays
 * in the list too, and whoever regrets it goes back to that.
 *
 * - The cloud: https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-version/#api-pages-id-versions-get
 * - Own servers show one version at a time: https://developer.atlassian.com/server/confluence/rest/v10223/api-group-content-resource/#api-rest-api-content-id-get
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json } from '../../json.ts'
import { filled, textOrNull } from '../common.ts'
import type { AppFunction, Prepare } from '../index.ts'
import type { Show, ShownVersion } from '../shown.ts'
import { sameIn } from '../texts/same.ts'
import { beforeChange, markOf, nextVersion, wholeText } from './changes.ts'
import { madeAndChanged, nameIn, openPage, type Page, pageIn, read, type Version, versionAt, versionOf, type Way } from './shared.ts'

const versionIn = (value: Json | undefined, name: string): number => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,9}$/.test(value.trim()) ? Number(value) : Number.NaN
  if (!Number.isSafeInteger(number) || number < 1) throw new BadInput(`"${name}" is the number of a version from "list-versions", such as 3.`)
  return number
}
/** What we write behind a note, to know a change of ours again, is nothing for people. */
const noteOf = (message: string): string => message.replace(/ ?\[[^\]\s]*\]$/, '')

const listVersions = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const page = await openPage(way, { ask }, pageIn(input))
  let left = limit + 1
  const all = await way.versions({ ask }, page.id, () => left-- > 0)
  const names = await way.named({ ask }, all.map(({ by }) => by))
  return { versions: all.map((one) => ({ version: textOrNull(one.number), at: one.at, by: one.by?.id ?? null, byName: nameIn(names, one.by), note: noteOf(one.message), isNow: one.number === page.last.number })) }
}
const readVersion = (way: Way): AppFunction => async ({ input, ask }) => {
  const page = await openPage(way, { ask }, pageIn(input))
  const one = await versionAt(way, { ask }, page, versionIn(input.version, 'version'))
  const names = await way.named({ ask }, [one.last.by])
  const { changedAt, changedBy, changedByName } = madeAndChanged(names, { ...page, last: one.last })
  return { page: page.id, version: textOrNull(one.last.number), title: one.title, text: read(way, one.text), note: noteOf(one.last.message), changedAt: changedAt!, changedBy: changedBy!, changedByName: changedByName!, isNow: one.last.number === page.last.number }
}

// ── Two beside each other ─────────────────────────────────────────────────────

/** So many lines that are the same stand before and behind a change, so that somebody sees where it is. */
const AROUND = 1
const MOST_SIGNS = 200_000
/**
 * Line by line: `- ` in the first one only, `+ ` in the second one only. What is the same is left out, and "…" stands in its place. An empty line between two
 * paragraphs is no line that anybody counts.
 */
export function besideEachOther(before: string, after: string): { changes: string; gone: number; new: number; isCut: boolean } {
  const [a, b] = [before, after].map((text) => text.split('\n').filter((line) => line.trim() !== '')) as [string[], string[]]
  const lines: Array<{ sign: '-' | '+' | ' '; text: string }> = []
  let [atA, atB] = [0, 0]
  const upTo = (endA: number, endB: number) => {
    while (atA < endA) lines.push({ sign: '-', text: a[atA++]! })
    while (atB < endB) lines.push({ sign: '+', text: b[atB++]! })
  }
  for (const [inA, inB] of sameIn(a, b)) {
    upTo(inA, inB)
    lines.push({ sign: ' ', text: a[atA++]! })
    atB++
  }
  upTo(a.length, b.length)
  const counted = (sign: string) => lines.filter((one) => one.sign === sign).length
  const isNear = lines.map(() => false)
  lines.forEach(({ sign }, at) => {
    if (sign === ' ') return
    for (let near = Math.max(0, at - AROUND); near <= Math.min(lines.length - 1, at + AROUND); near++) isNear[near] = true
  })
  const out: string[] = []
  let [signs, isCut] = [0, false]
  for (const [at, { sign, text }] of lines.entries()) {
    if (!isNear[at]) {
      if (out.length > 0 && out.at(-1) !== '…') out.push('…')
      continue
    }
    if ((signs += text.length + 3) > MOST_SIGNS) {
      isCut = true
      break
    }
    out.push(`${sign} ${text}`)
  }
  if (out.at(-1) === '…') out.pop()
  return { changes: out.join('\n'), gone: counted('-'), new: counted('+'), isCut }
}
const compareVersions = (way: Way): AppFunction => async ({ input, ask, note }) => {
  const page = await openPage(way, { ask }, pageIn(input))
  const [from, to] = [versionIn(input.version, 'version'), input.with === undefined ? versionOf(page) : versionIn(input.with, 'with')]
  const [one, other] = [await versionAt(way, { ask }, page, from), await versionAt(way, { ask }, page, to)]
  const names = await way.named({ ask }, [one.last.by, other.last.by])
  const found = besideEachOther(read(way, one.text), read(way, other.text))
  if (found.isCut) note('So much is different that not all of it stands here. Read the two versions.')
  const about = ({ title, last }: Pick<Page, 'title' | 'last'>) => ({ version: textOrNull(last.number), title, at: last.at, byName: nameIn(names, last.by), note: noteOf(last.message) })
  return { page: page.id, one: about(one), other: about(other), changes: found.changes, linesNew: found.new, linesGone: found.gone, isSame: found.new === 0 && found.gone === 0 && one.title === other.title }
}

// ── Back to one ───────────────────────────────────────────────────────────────

const olderOne = (way: Way) => async (parts: Parameters<Prepare>[0]) => {
  const page = await beforeChange(way, parts)
  const version = versionIn(parts.input.version, 'version')
  if (version === versionOf(page)) throw new BadInput(`Version ${version} is the one that "${page.title}" has now.`)
  return { page, version, old: await versionAt(way, parts, page, version) }
}
const versionBack = (way: Way): Prepare => async (parts) => {
  const { page, version, old } = await olderOne(way)(parts)
  return { page: nextVersion(way, { ...page, title: old.title }, wholeText(old), { message: `Back to version ${version} ${markOf(parts.run)}`, above: null }) }
}
const shownBack = (way: Way): Show => async (parts) => {
  // when it is tried again it may be done already, and then the page has the version after
  if (parts.known !== null) return { parts: [] }
  const { page, old } = await olderOne(way)(parts)
  const names = await way.named(parts, [page.last.by, old.last.by])
  const shown = (one: Version): ShownVersion => ({ version: String(versionOf({ last: one })), by: nameIn(names, one.by), at: one.at, comment: noteOf(one.message) || null })
  const [before, text] = [read(way, page.text), read(way, old.text)]
  return { parts: [{ title: old.title === page.title ? page.title : (filled`${page.title} → ${old.title}` ?? page.title ?? old.title), before, text }], versions: [{ ...shown(page.last), isNow: true }, shown(old.last)], facts: [{ kind: 'keeps', value: String(versionOf(page)) }] }
}

export const versionFunctions = (way: Way): Readonly<Record<string, AppFunction>> => ({ 'list-versions': listVersions(way), 'read-version': readVersion(way), 'compare-versions': compareVersions(way) })
export const versionPrepares = (way: Way): Readonly<Record<string, Prepare>> => ({ 'version-back': versionBack(way) })
export const versionShows = (way: Way): Readonly<Record<string, Show>> => ({ 'versions-of-page': shownBack(way) })

