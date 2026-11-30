import { describe, expect, it } from 'bun:test'
import data from 'emojibase-data/en/data.json'
import shortcodes from 'emojibase-data/en/shortcodes/github.json'
import { normalizeReactionEmoji } from '@nexgile/shared/reactions'
import { buildEmojiCatalog, moveInEmojiGrid, quickReactions, rememberEmoji, searchEmoji, withSkinTone, MAX_EMOJI_VERSION, MAX_RECENT_EMOJI, type EmojibaseEntry, type EmojibaseShortcodes, type GridKey } from '../emoji-catalog'

const groups = buildEmojiCatalog(data as unknown as EmojibaseEntry[], MAX_EMOJI_VERSION, shortcodes as unknown as EmojibaseShortcodes)
const all = groups.flatMap(g => g.emojis)

describe('emoji catalog', () => {
  it('offers the Unicode groups without components, in order', () => {
    expect(groups.map(g => g.key)).toEqual(['smileys-emotion', 'people-body', 'animals-nature', 'food-drink', 'travel-places', 'activities', 'objects', 'symbols', 'flags'])
    expect(all.length).toBeGreaterThan(1800)
    expect(all.some(e => e.emoji === '🏻')).toBe(false)
  })

  it('offers only emoji the server accepts as one reaction, skin tones included', () => {
    const offered = all.flatMap(e => [e.emoji, ...(e.skins ?? [])])
    const refused = offered.filter(e => normalizeReactionEmoji(e) !== e)
    expect(refused).toEqual([])
  })

  it('leaves out emoji newer than Emoji 15.0', () => {
    expect(all.some(e => e.emoji === '🫨')).toBe(true) // shaking face, 15.0
    expect(all.some(e => e.emoji === '🙂‍↔️')).toBe(false) // head shaking horizontally, 15.1
  })

  it('gives five skin tones to one-person emoji and same-tone group emoji', () => {
    const thumbs = all.find(e => e.emoji === '👍')!
    expect(thumbs.skins).toEqual(['👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿'])
    expect(withSkinTone(thumbs, 0)).toBe('👍')
    expect(withSkinTone(thumbs, 3)).toBe('👍🏽')
    expect(withSkinTone(all.find(e => e.emoji === '😀')!, 3)).toBe('😀')
    const handshake = all.find(e => e.label === 'handshake')!
    expect(handshake.skins?.[0]).toBe('🤝🏻')
  })

  it('finds emoji by name and search word, best match first', () => {
    expect(searchEmoji(groups, 'thumbs')[0]!.emoji).toBe('👍')
    expect(searchEmoji(groups, 'red heart')[0]!.emoji).toBe('❤️')
    expect(searchEmoji(groups, 'party popper')[0]!.emoji).toBe('🎉')
    expect(searchEmoji(groups, '  ')).toEqual([])
    expect(searchEmoji(groups, 'zzzqqq')).toEqual([])
  })

  it('puts the emoji a word names first, as messaging apps do (Enter picks it)', () => {
    const first = (q: string) => searchEmoji(groups, q)[0]?.emoji
    expect(first('heart')).toBe('❤️') // not 💘 "heart with arrow"
    expect(first('fire')).toBe('🔥') // not ❤️‍🔥 "heart on fire"
    expect(first('rocket')).toBe('🚀') // not 🧑‍🚀 "astronaut"
    expect(first('tada')).toBe('🎉')
    expect(first(':tada:')).toBe('🎉')
    expect(first('+1')).toBe('👍')
    expect(first('thumbsup')).toBe('👍')
    expect(first('thumbs up')).toBe('👍')
    expect(first('eyes')).toBe('👀')
    expect(first('pray')).toBe('🙏')
    expect(first('smile')).toBe('😄')
    expect(first('joy')).toBe('😂')
    expect(first('100')).toBe('💯')
    // A prefix still finds the rest
    expect(searchEmoji(groups, 'hear').map(e => e.emoji)).toContain('💘')
  })

  it('finds an emoji typed or pasted into the search, in the tone typed', () => {
    const found = (q: string) => searchEmoji(groups, q).map(e => e.emoji)
    expect(found('🎉')).toEqual(['🎉'])
    expect(found(' 🚀 ')).toEqual(['🚀'])
    expect(found('❤')).toEqual(['❤️']) // without its variation selector
    expect(found('❤️')).toEqual(['❤️'])
    expect(found('🇮🇳')).toEqual(['🇮🇳'])
    expect(found('1️⃣')).toEqual(['1️⃣'])
    expect(found('👨‍👩‍👧')).toEqual(['👨‍👩‍👧'])
    const toned = searchEmoji(groups, '👋🏾')
    expect(toned.map(e => e.emoji)).toEqual(['👋🏾'])
    expect(withSkinTone(toned[0]!, 1)).toBe('👋🏾') // the picker's own tone does not change it
    expect(found('🙂‍↔️')).toEqual([]) // newer than the picker offers
    // Words with digits are still words
    expect(found('100')[0]).toBe('💯')
  })
})

describe('the arrow keys in the picker', () => {
  // "Recently used" with 2, a section of 20, one of 5; 8 columns
  const sizes = [2, 20, 5]
  const move = (index: number, key: GridKey) => moveInEmojiGrid(sizes, index, key, 8)

  it('Down keeps the column across a section\'s end, or takes the nearest when the row there is shorter', () => {
    expect(move(0, 'ArrowDown')).toBe(2) // 1st recent → 1st of the next section, not the 7th
    expect(move(1, 'ArrowDown')).toBe(3)
    expect(move(2, 'ArrowDown')).toBe(10) // inside a section: one row down
    expect(move(2 + 15, 'ArrowDown')).toBe(2 + 19) // the next row has 4: its last
    expect(move(2 + 17, 'ArrowDown')).toBe(22 + 1) // the last row's 2nd → the next section's 2nd
    expect(move(2 + 19, 'ArrowDown')).toBe(22 + 3)
    expect(move(26, 'ArrowDown')).toBe(26) // nothing further
  })

  it('Up keeps the column into the last row of the section before, and goes to the search from the top row', () => {
    expect(move(2, 'ArrowUp')).toBe(0)
    expect(move(3, 'ArrowUp')).toBe(1)
    expect(move(2 + 5, 'ArrowUp')).toBe(1) // that row has 2: its last
    expect(move(22 + 2, 'ArrowUp')).toBe(2 + 18)
    expect(move(2 + 10, 'ArrowUp')).toBe(2 + 2)
    expect(move(0, 'ArrowUp')).toBe('search')
    expect(move(1, 'ArrowUp')).toBe('search')
  })

  it('Left and Right go one emoji along; empty sections are passed over', () => {
    expect(move(1, 'ArrowRight')).toBe(2)
    expect(move(2, 'ArrowLeft')).toBe(1)
    expect(move(0, 'ArrowLeft')).toBe(0)
    expect(move(26, 'ArrowRight')).toBe(26)
    expect(moveInEmojiGrid([0, 3, 0, 2], 1, 'ArrowDown', 8)).toBe(4)
    expect(moveInEmojiGrid([0, 3, 0, 2], 3, 'ArrowUp', 8)).toBe(0)
    expect(moveInEmojiGrid([0, 3], 0, 'ArrowUp', 8)).toBe('search')
    expect(moveInEmojiGrid([], 0, 'ArrowDown', 8)).toBe(0)
  })
})

describe('recent picks', () => {
  it('keeps the latest first, without repeats, up to the limit', () => {
    let recent: string[] = []
    for (let i = 0; i < 40; i++) recent = rememberEmoji(recent, String.fromCodePoint(0x1F600 + i))
    recent = rememberEmoji(recent, '😃')
    expect(recent[0]).toBe('😃')
    expect(recent.length).toBe(MAX_RECENT_EMOJI)
    expect(new Set(recent).size).toBe(recent.length)
  })

  it('fills the quick reactions with the usual ones', () => {
    expect(quickReactions([])).toEqual(['👍', '❤️', '😂', '🎉', '👀', '🙏'])
    expect(quickReactions(['🔥', '👍'])).toEqual(['🔥', '👍', '❤️', '😂', '🎉', '👀'])
  })
})
