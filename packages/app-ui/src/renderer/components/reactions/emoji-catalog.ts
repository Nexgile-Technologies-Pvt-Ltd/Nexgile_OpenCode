/**
 * The emoji picker's catalog: Unicode's emoji from emojibase-data (MIT), grouped as Unicode groups
 * them, with English names, search words and GitHub's shortcodes (`heart`, `tada`, `+1`), which
 * messaging apps search by. Loaded on first use (its own chunk, ~0.8 MB).
 *
 * Only emoji up to `MAX_EMOJI_VERSION` are offered: newer ones may not draw on the person's
 * system yet (an empty box), and the server's check (`normalizeReactionEmoji`) must accept every
 * one offered.
 */

/** Newest Emoji version offered (Emoji 15.0, September 2022). */
export const MAX_EMOJI_VERSION = 15

/** One entry of emojibase-data's `data.json` (only the fields used here). */
export interface EmojibaseEntry {
  emoji: string
  hexcode?: string
  label: string
  group?: number
  order?: number
  version: number
  tags?: string[]
  skins?: { emoji: string; tone?: number | number[]; version: number }[]
}

export interface PickerEmoji {
  emoji: string
  label: string
  tags: readonly string[]
  /** Shortcodes without colons (`heart`, `thumbsup`), lowercase */
  shortcodes?: readonly string[]
  /** The emoji in skin tones 1-5 (index 0 = tone 1), when it has all five */
  skins?: readonly string[]
}

/** emojibase's group keys, in its order (group 2, components, is never offered). */
export const EMOJI_GROUPS = [
  'smileys-emotion', 'people-body', 'component', 'animals-nature', 'food-drink',
  'travel-places', 'activities', 'objects', 'symbols', 'flags',
] as const

export type EmojiGroupKey = typeof EMOJI_GROUPS[number]

export interface PickerGroup {
  key: EmojiGroupKey
  emojis: PickerEmoji[]
}

/** The five skin tones of a one-person emoji (or of every person in a group emoji). */
function skinsOf(entry: EmojibaseEntry, maxVersion: number): string[] | undefined {
  if (!entry.skins?.length) return undefined
  const byTone: string[] = []
  for (const skin of entry.skins) {
    if (skin.version > maxVersion) continue
    // A group emoji (a handshake, a couple) counts only in one tone for every person
    const tones = Array.isArray(skin.tone) ? skin.tone : [skin.tone]
    const tone = tones.every(t => t === tones[0]) ? tones[0] : undefined
    if (tone && tone >= 1 && tone <= 5 && !byTone[tone - 1]) byTone[tone - 1] = skin.emoji
  }
  return byTone.filter(Boolean).length === 5 ? byTone : undefined
}

/** emojibase's shortcode files: hexcode → one shortcode or several. */
export type EmojibaseShortcodes = Record<string, string | string[]>

/** The picker's groups from emojibase's entries (and, when given, its shortcodes by hexcode). */
export function buildEmojiCatalog(entries: readonly EmojibaseEntry[], maxVersion = MAX_EMOJI_VERSION, shortcodes: EmojibaseShortcodes = {}): PickerGroup[] {
  const groups = new Map<number, PickerEmoji[]>()
  const sorted = [...entries].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  for (const entry of sorted) {
    if (entry.group === undefined || entry.group === 2 || entry.version > maxVersion) continue
    const list = groups.get(entry.group) ?? []
    const skins = skinsOf(entry, maxVersion)
    const codes = entry.hexcode ? shortcodes[entry.hexcode] : undefined
    const codeList = (Array.isArray(codes) ? codes : codes ? [codes] : []).map(c => c.toLowerCase())
    list.push({
      emoji: entry.emoji,
      label: entry.label,
      tags: entry.tags ?? [],
      ...(codeList.length ? { shortcodes: codeList } : {}),
      ...(skins ? { skins } : {}),
    })
    groups.set(entry.group, list)
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([index]) => EMOJI_GROUPS[index])
    .map(([index, emojis]) => ({ key: EMOJI_GROUPS[index]!, emojis }))
}

/** The emoji to show for `item` in skin tone `tone` (0 = the default yellow). */
export function withSkinTone(item: PickerEmoji, tone: number): string {
  return tone >= 1 && tone <= 5 && item.skins ? item.skins[tone - 1]! : item.emoji
}

/**
 * Emoji whose name, search words or shortcodes match `query`, best first. The emoji whose
 * shortcode is the query (`heart` → ❤️, `fire` → 🔥, `+1` → 👍, `:tada:` too), then the one whose
 * whole name it is (`party popper`); then, word by word: a name that starts with it, a search word
 * or shortcode that is it, one that starts with it, then a name that contains it. Ties keep
 * Unicode's order, so Enter picks what a person typing that word means. An emoji typed or pasted
 * finds itself.
 */
export function searchEmoji(groups: readonly PickerGroup[], query: string, limit = 120): PickerEmoji[] {
  const typed = typedEmoji(query)
  if (typed) return findTypedEmoji(groups, typed)
  const words = query.trim().toLowerCase().replace(/^:+|:+$/g, '').split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const asShortcode = words.join('_')
  const asName = words.join(' ')
  const scored: { item: PickerEmoji; score: number; order: number }[] = []
  let order = 0
  for (const group of groups) {
    for (const item of group.emojis) {
      order++
      const label = item.label.toLowerCase()
      const labelWords = label.split(/[\s:,-]+/)
      const codes = item.shortcodes ?? []
      let total = codes.includes(asShortcode) ? 100 : label === asName ? 50 : 0
      for (const word of words) {
        let score = 0
        if (label.startsWith(word)) score = 4
        else if (item.tags.includes(word) || codes.includes(word)) score = 3
        else if (labelWords.some(w => w.startsWith(word)) || item.tags.some(tag => tag.startsWith(word)) || codes.some(c => c.startsWith(word))) score = 2
        else if (label.includes(word)) score = 1
        if (score === 0 && total < 50) { total = 0; break }
        total += score
      }
      if (total > 0) scored.push({ item, score: total, order })
    }
  }
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit).map(s => s.item)
}

/** Variation selector 16 (the emoji form of a character): typed or not, it is the same emoji. */
const VS16 = /️/g

/** A search that is an emoji itself (typed or pasted), without its variation selectors; null for words. */
function typedEmoji(query: string): string | null {
  const text = query.trim()
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(text) ? text.replace(VS16, '') : null
}

/** The catalog's entry for an emoji typed into the search: in the very skin tone typed, when it has one. */
function findTypedEmoji(groups: readonly PickerGroup[], typed: string): PickerEmoji[] {
  for (const group of groups) {
    for (const item of group.emojis) {
      if (item.emoji.replace(VS16, '') === typed) return [item]
      const skin = item.skins?.find(s => s.replace(VS16, '') === typed)
      // The tone typed, whatever tone the picker is set to
      if (skin) return [{ ...item, emoji: skin, skins: undefined }]
    }
  }
  return []
}

/** The arrow keys the picker's grid moves with. */
export type GridKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

/**
 * Where an arrow key moves in the picker's grid: its sections (`sizes`, emoji in each) each start a
 * new row of `columns`, so Up and Down keep the column across a section's end (the nearest emoji
 * when the row there is shorter); Left and Right go one emoji along. 'search' for Up from the top
 * row; the same index where nothing is further.
 */
export function moveInEmojiGrid(sizes: readonly number[], index: number, key: GridKey, columns: number): number | 'search' {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (total === 0) return index
  if (key === 'ArrowLeft') return Math.max(0, index - 1)
  if (key === 'ArrowRight') return Math.min(total - 1, index + 1)
  // The section `index` is in, where it starts, and its place there
  let section = 0
  let start = 0
  while (section < sizes.length - 1 && index >= start + sizes[section]!) start += sizes[section++]!
  const at = index - start
  const column = at % columns
  const row = Math.floor(at / columns)
  if (key === 'ArrowDown') {
    if ((row + 1) * columns < sizes[section]!) return start + Math.min((row + 1) * columns + column, sizes[section]! - 1)
    let next = start + sizes[section]!
    for (let s = section + 1; s < sizes.length; next += sizes[s++]!) {
      if (sizes[s]! > 0) return next + Math.min(column, sizes[s]! - 1)
    }
    return index
  }
  if (row > 0) return start + (row - 1) * columns + column
  // Up from a section's top row: the last row of the section before (Up from the first: the search)
  let sectionStart = start
  for (let s = section - 1; s >= 0; s--) {
    const size = sizes[s]!
    sectionStart -= size
    if (size > 0) return sectionStart + Math.min(Math.floor((size - 1) / columns) * columns + column, size - 1)
  }
  return 'search'
}

let catalog: Promise<PickerGroup[]> | null = null

/** The catalog, loaded once. */
export function loadEmojiCatalog(): Promise<PickerGroup[]> {
  catalog ??= Promise.all([import('emojibase-data/en/data.json'), import('emojibase-data/en/shortcodes/github.json')])
    .then(([data, codes]) => buildEmojiCatalog(
      (data.default ?? data) as unknown as EmojibaseEntry[],
      MAX_EMOJI_VERSION,
      (codes.default ?? codes) as unknown as EmojibaseShortcodes,
    ))
    .catch(error => {
      catalog = null
      throw error
    })
  return catalog
}

// ─── The person's picks (this device only) ─────────────────────────────────

/** Most recent picks kept. */
export const MAX_RECENT_EMOJI = 24

/** The quick reactions offered before the person has picked any (a messaging app's usual ones). */
export const DEFAULT_QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '🙏'] as const

/** `emoji` first in the recent list, without repeats. */
export function rememberEmoji(recent: readonly string[], emoji: string): string[] {
  return [emoji, ...recent.filter(e => e !== emoji)].slice(0, MAX_RECENT_EMOJI)
}

/** The quick reactions: the latest picks, then the usual ones, `count` in all. */
export function quickReactions(recent: readonly string[], count = 6): string[] {
  const out: string[] = []
  for (const emoji of [...recent, ...DEFAULT_QUICK_REACTIONS]) {
    if (!out.includes(emoji)) out.push(emoji)
    if (out.length === count) break
  }
  return out
}
