import { describe, expect, it } from 'bun:test'
import data from 'emojibase-data/en/data.json'
import shortcodes from 'emojibase-data/en/shortcodes/github.json'
import { normalizeReactionEmoji } from '@nexgile/shared/reactions'
import { buildEmojiCatalog, quickReactions, rememberEmoji, searchEmoji, withSkinTone, MAX_EMOJI_VERSION, MAX_RECENT_EMOJI, type EmojibaseEntry, type EmojibaseShortcodes } from '../emoji-catalog'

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
