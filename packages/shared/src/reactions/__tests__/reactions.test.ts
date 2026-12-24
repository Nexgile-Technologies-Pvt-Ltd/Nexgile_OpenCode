import { describe, expect, it } from 'bun:test'
import type { MessageReaction } from '@nexgile/core/types'
import {
  MAX_REACTIONS_PER_MESSAGE,
  buildAgentReactionPrompt,
  normalizeReactionEmoji,
  parseAgentReaction,
  personGave,
  reactionsTurnNote,
  sanitizeReactions,
  setAgentReaction,
  summarizeReactions,
  togglePersonReaction,
  wantsAgentReaction,
} from '../index'

const DORA = { id: 'user_dora', name: 'Dora Decker' }
const EMIL = { id: 'user_emil', name: 'Emil Ek' }

describe('normalizeReactionEmoji', () => {
  it('takes exactly one emoji, sequences and skin tones included', () => {
    for (const emoji of ['👍', '👍🏽', '❤️', '👨‍👩‍👧', '🏳️‍🌈', '🇮🇳', '1️⃣', '🫡', '  🎉  ']) {
      expect(normalizeReactionEmoji(emoji)).toBe(emoji.trim())
    }
  })

  it('adds the emoji variation selector a model often leaves out', () => {
    expect(normalizeReactionEmoji('❤')).toBe('❤️')
    expect(normalizeReactionEmoji('☺')).toBe('☺️')
  })

  it('refuses words, two emoji, a lone modifier and non-strings', () => {
    for (const raw of ['', ' ', 'ok', 'thumbs up', '👍👍', '👍 nice', '🏽', '🦰', 'a', '1', '<b>', 'x'.repeat(40), null, undefined, 42, {}]) {
      expect(normalizeReactionEmoji(raw)).toBeNull()
    }
  })
})

describe('togglePersonReaction', () => {
  it('adds the person\'s emoji, then takes it back', () => {
    const added = togglePersonReaction(undefined, '👍', undefined, 10)!
    expect(added).toEqual({ reactions: [{ emoji: '👍', by: 'person', at: 10 }], added: true })
    const removed = togglePersonReaction(added.reactions, '👍', undefined, 20)!
    expect(removed).toEqual({ reactions: [], added: false })
  })

  it('keeps the agent\'s same emoji when the person takes theirs back', () => {
    const list: MessageReaction[] = [{ emoji: '👍', by: 'agent', at: 1 }, { emoji: '👍', by: 'person', at: 2 }]
    expect(togglePersonReaction(list, '👍', undefined, 3)!.reactions).toEqual([{ emoji: '👍', by: 'agent', at: 1 }])
  })

  it('treats ❤ and ❤️ as the same emoji', () => {
    const added = togglePersonReaction(undefined, '❤️', undefined, 1)!
    expect(togglePersonReaction(added.reactions, '❤', undefined, 2)!.reactions).toEqual([])
  })

  it('refuses one different emoji too many, and anything not one emoji', () => {
    let list: MessageReaction[] = []
    for (let i = 0; i < MAX_REACTIONS_PER_MESSAGE; i++) list = togglePersonReaction(list, String.fromCodePoint(0x1F600 + i), undefined, i)!.reactions
    expect(togglePersonReaction(list, '🚀', undefined, 99)).toBeNull()
    // An emoji already there can still be added by the other side, or taken back
    expect(togglePersonReaction(list, '😀', undefined, 99)!.added).toBe(false)
    expect(togglePersonReaction([], 'hello', undefined, 1)).toBeNull()
  })

  it('in a shared workspace adds each person\'s own, and takes back only theirs (#1261)', () => {
    const one = togglePersonReaction(undefined, '🚀', DORA, 1)!
    const two = togglePersonReaction(one.reactions, '🚀', EMIL, 2)!
    expect(two).toEqual({ added: true, reactions: [{ emoji: '🚀', by: 'person', person: DORA, at: 1 }, { emoji: '🚀', by: 'person', person: EMIL, at: 2 }] })
    expect(togglePersonReaction(two.reactions, '🚀', EMIL, 3)).toEqual({ added: false, reactions: one.reactions })
  })

  it('takes back a reaction from before names were kept', () => {
    expect(togglePersonReaction([{ emoji: '👍', by: 'person', at: 1 }], '👍', EMIL, 2)).toEqual({ added: false, reactions: [] })
  })
})

describe('personGave', () => {
  it('is true only for the one who gave it, where several share the workspace', () => {
    const list: MessageReaction[] = [{ emoji: '🚀', by: 'person', person: DORA, at: 1 }, { emoji: '👀', by: 'agent', at: 2 }]
    expect([personGave(list, '🚀', DORA.id), personGave(list, '🚀', EMIL.id), personGave(list, '👀', DORA.id)]).toEqual([true, false, false])
    expect(personGave([{ emoji: '🚀', by: 'person', at: 1 }], '🚀', undefined)).toBe(true)
  })
})

describe('setAgentReaction', () => {
  it('keeps at most one reaction of the agent\'s, replacing it', () => {
    const first = setAgentReaction([{ emoji: '🎉', by: 'person', at: 1 }], '👀', 2)
    expect(first).toEqual([{ emoji: '🎉', by: 'person', at: 1 }, { emoji: '👀', by: 'agent', at: 2 }])
    expect(setAgentReaction(first, '👍', 3)).toEqual([{ emoji: '🎉', by: 'person', at: 1 }, { emoji: '👍', by: 'agent', at: 3 }])
    expect(setAgentReaction(first, null, 4)).toEqual([{ emoji: '🎉', by: 'person', at: 1 }])
  })

  it('leaves the list as it was for a non-emoji', () => {
    const list: MessageReaction[] = [{ emoji: '👀', by: 'agent', at: 2 }]
    expect(setAgentReaction(list, 'NONE', 3)).toEqual(list)
  })
})

describe('summarizeReactions', () => {
  it('groups by emoji in the order each was first given, with who gave it', () => {
    expect(summarizeReactions([
      { emoji: '👍', by: 'person', at: 5 },
      { emoji: '🎉', by: 'agent', at: 1 },
      { emoji: '👍', by: 'agent', at: 3 },
    ])).toEqual([
      { emoji: '🎉', count: 1, byPerson: false, byAgent: true, others: [] },
      { emoji: '👍', count: 2, byPerson: true, byAgent: true, others: [] },
    ])
    expect(summarizeReactions(undefined)).toEqual([])
  })

  it('names the other people who gave it, and calls it one\'s own only for the one who gave it (#1261)', () => {
    const list: MessageReaction[] = [{ emoji: '🚀', by: 'person', person: DORA, at: 1 }, { emoji: '🚀', by: 'agent', at: 2 }]
    expect(summarizeReactions(list, EMIL.id)).toEqual([{ emoji: '🚀', count: 2, byPerson: false, byAgent: true, others: ['Dora Decker'] }])
    expect(summarizeReactions(list, DORA.id)).toEqual([{ emoji: '🚀', count: 2, byPerson: true, byAgent: true, others: [] }])
  })
})

describe('sanitizeReactions', () => {
  it('keeps well-formed reactions once each', () => {
    expect(sanitizeReactions([
      { emoji: '👍', by: 'person', at: 1 },
      { emoji: '👍', by: 'person', at: 2 },
      { emoji: 'nope', by: 'person', at: 3 },
      { emoji: '❤', by: 'agent', at: 4 },
      { emoji: '🎉', by: 'someone', at: 5 },
      { emoji: '🎉', by: 'person', at: Number.NaN },
      null,
      'x',
    ])).toEqual([{ emoji: '👍', by: 'person', at: 1 }, { emoji: '❤️', by: 'agent', at: 4 }])
    expect(sanitizeReactions('nope')).toEqual([])
    const shared = [{ emoji: '👍', by: 'person', person: DORA, at: 1 }, { emoji: '👍', by: 'person', person: EMIL, at: 2 }]
    expect(sanitizeReactions([...shared, { ...shared[0], at: 3 }])).toEqual(shared as MessageReaction[])
  })
})

describe('the agent\'s reaction', () => {
  it('asks for one emoji or NONE, with the message and the end of the reply before it', () => {
    const prompt = buildAgentReactionPrompt('Thanks, that worked!', `${'x'.repeat(2000)} THE END`)
    expect(prompt).toContain('Thanks, that worked!')
    expect(prompt).toContain('THE END')
    expect(prompt).toContain('NONE')
    expect(prompt.length).toBeLessThan(2500)
    expect(buildAgentReactionPrompt('hi')).not.toContain('previous reply')
  })

  it('reads the model\'s answer', () => {
    expect(parseAgentReaction('👍')).toBe('👍')
    expect(parseAgentReaction(' "🎉". ')).toBe('🎉')
    expect(parseAgentReaction('❤')).toBe('❤️')
    expect(parseAgentReaction('NONE')).toBeNull()
    expect(parseAgentReaction('none.')).toBeNull()
    expect(parseAgentReaction('I would react with 👍')).toBeNull()
    expect(parseAgentReaction('👍🎉')).toBeNull()
    expect(parseAgentReaction('')).toBeNull()
    expect(parseAgentReaction(null)).toBeNull()
  })

  it('reacts to the person\'s words, not to commands or nothing', () => {
    expect(wantsAgentReaction('Can you fix the login bug?')).toBe(true)
    expect(wantsAgentReaction('/compact')).toBe(false)
    expect(wantsAgentReaction('   ')).toBe(false)
  })
})

describe('reactionsTurnNote', () => {
  it('names the person\'s reactions since a time, on whose message, quoting its start', () => {
    const note = reactionsTurnNote([
      { content: 'Here is the fix for the login bug.', author: 'agent', reactions: [{ emoji: '🎉', by: 'person', at: 50 }, { emoji: '👀', by: 'agent', at: 60 }] },
      { content: 'old', author: 'agent', reactions: [{ emoji: '👍', by: 'person', at: 5 }] },
      { content: 'Please deploy it', author: 'person', reactions: [{ emoji: '🙏', by: 'person', at: 70 }] },
    ], 10)!
    expect(note).toContain('🎉 on your message "Here is the fix for the login bug."')
    expect(note).toContain('🙏 on their own message "Please deploy it"')
    expect(note).not.toContain('👍')
    expect(note).not.toContain('👀')
    expect(note.startsWith('<system-reminder>')).toBe(true)
    expect(note.endsWith('</system-reminder>')).toBe(true)
  })

  it('is null without new reactions, and names at most the latest five messages', () => {
    expect(reactionsTurnNote([], 0)).toBeNull()
    expect(reactionsTurnNote([{ content: 'a', author: 'agent', reactions: [{ emoji: '👍', by: 'agent', at: 9 }] }], 0)).toBeNull()
    const many = Array.from({ length: 8 }, (_, i) => ({ content: `m${i}`, author: 'agent' as const, reactions: [{ emoji: '👍', by: 'person' as const, at: 100 + i }] }))
    const note = reactionsTurnNote(many, 0)!
    expect(note.split('\n').filter(l => l.startsWith('- ')).length).toBe(5)
    expect(note).toContain('"m7"')
    expect(note).not.toContain('"m2"')
  })
})
