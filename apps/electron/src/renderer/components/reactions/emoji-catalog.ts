/**
 * The emoji picker's catalog: Unicode's emoji from emojibase-data (MIT), grouped as Unicode groups
 * them, with English names and search words. Loaded on first use (its own chunk, ~0.8 MB).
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

/** The picker's groups from emojibase's entries. */
export function buildEmojiCatalog(entries: readonly EmojibaseEntry[], maxVersion = MAX_EMOJI_VERSION): PickerGroup[] {
  const groups = new Map<number, PickerEmoji[]>()
  const sorted = [...entries].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  for (const entry of sorted) {
    if (entry.group === undefined || entry.group === 2 || entry.version > maxVersion) continue
    const list = groups.get(entry.group) ?? []
    const skins = skinsOf(entry, maxVersion)
    list.push({ emoji: entry.emoji, label: entry.label, tags: entry.tags ?? [], ...(skins ? { skins } : {}) })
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
 * Emoji whose name or search words match `query`, best first: a name that starts with it, then a
 * search word that is it, then one that starts with it, then a name that contains it.
 */
export function searchEmoji(groups: readonly PickerGroup[], query: string, limit = 120): PickerEmoji[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: { item: PickerEmoji; score: number; order: number }[] = []
  let order = 0
  for (const group of groups) {
    for (const item of group.emojis) {
      order++
      const label = item.label.toLowerCase()
      const labelWords = label.split(/[\s:,-]+/)
      let total = 0
      for (const word of words) {
        let score = 0
        if (label.startsWith(word)) score = 4
        else if (item.tags.includes(word)) score = 3
        else if (labelWords.some(w => w.startsWith(word)) || item.tags.some(tag => tag.startsWith(word))) score = 2
        else if (label.includes(word)) score = 1
        if (score === 0) { total = 0; break }
        total += score
      }
      if (total > 0) scored.push({ item, score: total, order })
    }
  }
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit).map(s => s.item)
}

let catalog: Promise<PickerGroup[]> | null = null

/** The catalog, loaded once. */
export function loadEmojiCatalog(): Promise<PickerGroup[]> {
  catalog ??= import('emojibase-data/en/data.json')
    .then(module => buildEmojiCatalog((module.default ?? module) as unknown as EmojibaseEntry[]))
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
