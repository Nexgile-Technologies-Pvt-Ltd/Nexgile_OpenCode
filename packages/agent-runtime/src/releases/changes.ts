/** What a release does that another one does not, for the person who decides which of them new runs take (CNS-4). */
import { describeChanges, RISKS, shorten, wordsBetween, type Change, type Risk, type ShownPiece, type Version } from '@nexgile/agent-spec/changes'
import type { Json } from '@nexgile/agent-spec/schema'

/** What stands on a page. The number of all stands beside it. */
const MOST_CHANGES = 300
/** Two texts of this length can be read side by side. Of longer ones, the words that are different are shown. */
const SHORT_TEXT = 120
const MOST_CHARACTERS = 4_000

export interface ReleaseChange extends Pick<Change, 'key' | 'kind' | 'risk' | 'part' | 'id' | 'title' | 'inside' | 'before' | 'after'> {
  /** Of a long text, in place of the two values. */
  words?: ShownPiece[]
  /** More is different than what stands here. */
  isCut: boolean
}

export interface ReleaseChanges {
  total: Record<Risk, number>
  /** What lets it do more comes first. */
  changes: ReleaseChange[]
}

/** What lets it do more, what nobody can say, what lets it do less, and what is only different. */
const ORDER: readonly Risk[] = ['riskier', 'unclear', 'safer', 'neutral']

export function changesBetween(before: Version, after: Version): ReleaseChanges {
  const { changes } = describeChanges(before, after)
  const total = Object.fromEntries(RISKS.map((risk) => [risk, changes.filter((change) => change.risk === risk).length])) as Record<Risk, number>
  // the number of the version is different in every release, and the page has both
  const shown = ORDER.flatMap((risk) => changes.filter((change) => change.risk === risk && change.key !== 'manifest.version'))
  total.neutral -= changes.some(({ key }) => key === 'manifest.version') ? 1 : 0
  return { total, changes: shown.slice(0, MOST_CHANGES).map(({ key, kind, risk, part, id, title, inside, ...values }) => ({ key, kind, risk, part, ...(id !== undefined && { id }), ...(title !== undefined && { title }), inside, ...valuesOf(key, values) })) }
}

function valuesOf(key: string, { before, after }: Pick<Change, 'before' | 'after'>): Pick<ReleaseChange, 'before' | 'after' | 'words' | 'isCut'> {
  if (typeof before === 'string' && typeof after === 'string' && Math.max(before.length, after.length) > SHORT_TEXT) {
    const { words, cut } = wordsBetween(before, after, MOST_CHARACTERS)
    return { words, isCut: cut }
  }
  const [was, is] = [before, after].map((value) => (value === undefined ? undefined : shorten(withoutQuotes(key, value), MOST_CHARACTERS)))
  return { ...(was && { before: was.value }), ...(is && { after: is.value }), isCut: (was?.cut ?? false) || (is?.cut ?? false) }
}

/** The words of a source are for those who may read it, and nobody has asked for that here. */
function withoutQuotes(key: string, value: Json): Json {
  const plain = (source: Json): Json => {
    if (Array.isArray(source)) return source.map(plain)
    if (typeof source !== 'object' || source === null) return source
    const { quote: _quote, ...rest } = source
    return rest
  }
  if (key === 'entry.source') return plain(value)
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !key.includes('.') && value.source !== undefined ? { ...value, source: plain(value.source) } : value
}
