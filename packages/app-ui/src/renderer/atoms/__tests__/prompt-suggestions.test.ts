import { describe, expect, it } from 'bun:test'
import { visiblePromptSuggestion, withPromptSuggestion, withoutPromptSuggestion } from '../prompt-suggestions'

const guess = { text: 'yes build it', messageId: 'r1' }
const idleEmptyBox = { input: '', hasAttachments: false, isProcessing: false, disabled: false }

describe('next-message guesses', () => {
  it('shows the guess in an empty, idle box', () => {
    expect(visiblePromptSuggestion(guess, idleEmptyBox)).toBe('yes build it')
  })

  it('hides it once anything is typed, even a space', () => {
    expect(visiblePromptSuggestion(guess, { ...idleEmptyBox, input: 'n' })).toBeUndefined()
    expect(visiblePromptSuggestion(guess, { ...idleEmptyBox, input: ' ' })).toBeUndefined()
  })

  it('hides it while the chat works, with attachments, or when sending is off', () => {
    expect(visiblePromptSuggestion(guess, { ...idleEmptyBox, isProcessing: true })).toBeUndefined()
    expect(visiblePromptSuggestion(guess, { ...idleEmptyBox, hasAttachments: true })).toBeUndefined()
    expect(visiblePromptSuggestion(guess, { ...idleEmptyBox, disabled: true })).toBeUndefined()
  })

  it('shows nothing without a guess', () => {
    expect(visiblePromptSuggestion(undefined, idleEmptyBox)).toBeUndefined()
  })

  it('keeps one guess per chat, the newest', () => {
    let state = withPromptSuggestion({}, 's1', guess)
    state = withPromptSuggestion(state, 's2', { text: 'commit it', messageId: 'r9' })
    state = withPromptSuggestion(state, 's1', { text: 'run the tests', messageId: 'r2' })
    expect(state).toEqual({ s1: { text: 'run the tests', messageId: 'r2' }, s2: { text: 'commit it', messageId: 'r9' } })
    const without = withoutPromptSuggestion(state, 's1')
    expect(without).toEqual({ s2: { text: 'commit it', messageId: 'r9' } })
    expect(withoutPromptSuggestion(without, 's1')).toBe(without)
  })
})
