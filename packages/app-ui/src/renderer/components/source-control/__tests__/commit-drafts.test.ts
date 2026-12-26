import { describe, expect, it } from 'bun:test'
import { keepDrafts, keptDrafts, withDraft } from '../commit-drafts'

describe('withDraft', () => {
  it('keeps one message for each folder', () => {
    const one = withDraft({}, '/lab/bench', 'fix(rate): a limit')
    const both = withDraft(one, '/lab/replay', 'first version')
    expect(both).toEqual({ '/lab/bench': 'fix(rate): a limit', '/lab/replay': 'first version' })
    expect(withDraft(both, '/lab/bench', now => `${now} of 200`)['/lab/bench']).toBe('fix(rate): a limit of 200')
  })

  it('an empty message is no draft, and nothing changes when the text is the same', () => {
    const one = withDraft({}, '/lab/bench', 'fix')
    expect(withDraft(one, '/lab/bench', '')).toEqual({})
    expect(withDraft(one, '/lab/bench', 'fix')).toBe(one)
    expect(withDraft({}, '/lab/bench', '')).toEqual({})
  })

  it('outlives the pane', () => {
    keepDrafts(withDraft(keptDrafts(), '/lab/bench', 'half a message'))
    expect(keptDrafts()['/lab/bench']).toBe('half a message')
    keepDrafts({})
  })
})
