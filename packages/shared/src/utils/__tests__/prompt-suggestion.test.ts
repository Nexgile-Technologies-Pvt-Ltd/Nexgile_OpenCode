import { describe, expect, it } from 'bun:test'
import { buildPromptSuggestionPrompt, cleanPromptSuggestion, PROMPT_SUGGESTION_MAX_CHARS } from '../prompt-suggestion.ts'

describe('cleanPromptSuggestion', () => {
  it('keeps a plain guess as it is', () => {
    expect(cleanPromptSuggestion('yes build it')).toBe('yes build it')
  })

  it('takes the first non-empty line and folds spaces', () => {
    expect(cleanPromptSuggestion('\n  run   the tests  \nbecause the change touched math.js')).toBe('run the tests')
  })

  it('drops labels, quotes, bullets and bold around the guess', () => {
    expect(cleanPromptSuggestion('Suggestion: "add a test for it"')).toBe('add a test for it')
    expect(cleanPromptSuggestion("User: 'commit this'")).toBe('commit this')
    expect(cleanPromptSuggestion('- **push the branch**')).toBe('push the branch')
    expect(cleanPromptSuggestion('“now deploy it”')).toBe('now deploy it')
    expect(cleanPromptSuggestion('`npm test`')).toBe('npm test')
  })

  it('refuses NONE, empty answers and nothing at all', () => {
    expect(cleanPromptSuggestion('NONE')).toBeNull()
    expect(cleanPromptSuggestion('none.')).toBeNull()
    expect(cleanPromptSuggestion('"NONE"')).toBeNull()
    expect(cleanPromptSuggestion('   ')).toBeNull()
    expect(cleanPromptSuggestion('')).toBeNull()
    expect(cleanPromptSuggestion(null)).toBeNull()
    expect(cleanPromptSuggestion(undefined)).toBeNull()
  })

  it('refuses the assistant talking instead of the person', () => {
    expect(cleanPromptSuggestion('Let me run the tests for you')).toBeNull()
    expect(cleanPromptSuggestion("Here's the updated file")).toBeNull()
    // The person's own "I can't…" stays
    expect(cleanPromptSuggestion("I can't see the button")).toBe("I can't see the button")
  })

  it('refuses answers too long to be a next message', () => {
    expect(cleanPromptSuggestion('a'.repeat(PROMPT_SUGGESTION_MAX_CHARS + 1))).toBeNull()
    expect(cleanPromptSuggestion(Array.from({ length: 21 }, (_, i) => `w${i}`).join(' '))).toBeNull()
  })
})

describe('buildPromptSuggestionPrompt', () => {
  it('carries the person\'s latest three messages, oldest first, and the reply', () => {
    const prompt = buildPromptSuggestionPrompt(['first', 'second', 'third', 'fourth'], 'Done. Should I also add tests?')
    expect(prompt).not.toContain('- first')
    expect(prompt.indexOf('- second')).toBeLessThan(prompt.indexOf('- fourth'))
    expect(prompt).toContain('Done. Should I also add tests?')
    expect(prompt).toContain('NONE')
    expect(prompt.trimEnd().endsWith("The user's next message:")).toBe(true)
  })

  it('keeps the end of a long reply, where its question is', () => {
    const reply = `${'Intro words. '.repeat(400)}Want me to open a pull request?`
    const prompt = buildPromptSuggestionPrompt(['fix the bug'], reply)
    expect(prompt).toContain('Want me to open a pull request?')
    expect(prompt.length).toBeLessThan(reply.length)
  })
})
