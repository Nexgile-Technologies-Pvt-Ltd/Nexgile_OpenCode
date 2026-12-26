import { describe, expect, it } from 'bun:test'
import type { ArtifactConfig } from '@nexgile/core/types'
import { answerDraft, blockDraft, isValidArtifactName, savedArtifactCards, withSavedCards } from '../save-as-artifact-model'

function config(id: string, extra: Partial<ArtifactConfig> = {}): ArtifactConfig {
  return {
    id,
    type: 'doc',
    name: `${id} name`,
    description: 'd.',
    icon: 'document',
    createdAt: `2026-11-19T10:0${id.length}:00Z`,
    updatedAt: '2026-11-19T10:00:00Z',
    currentVersion: 1,
    provenance: { sessionId: 's', turnId: 'u', place: 'chat', createdBy: 'user' },
    owner: { kind: 'session', sessionId: 's' },
    origin: 'local',
    ...extra,
  }
}

const target = { sessionId: 's', messageId: 'm', text: '# Quarterly market summary\n\nBody' }

describe('answerDraft', () => {
  it('a first save is a doc named from the first heading', () => {
    expect(answerDraft(target, [])).toEqual({ savedFrom: { sessionId: 's', messageId: 'm' }, type: 'doc', name: 'Quarterly market summary' })
  })

  it('a save again names the artifact it updates, with its current name', () => {
    const saved = config('a', { name: 'My summary', currentVersion: 2, savedFrom: { sessionId: 's', messageId: 'm' } })
    const draft = answerDraft(target, [config('b'), saved])
    expect(draft.existing?.id).toBe('a')
    expect(draft.name).toBe('My summary')
  })
})

describe('blockDraft', () => {
  it('a slides block saves its canvas JSON as slides, named from its title', () => {
    const code = '{"title":"Board update","slides":[{"layout":"title","title":"Board"}]}'
    const draft = blockDraft(target, { kind: 'slides', code, path: 'line:4-6' }, [])
    expect(draft).toMatchObject({ type: 'slides', content: code, name: 'Board update', savedFrom: { block: 'line:4-6' } })
  })

  it('an html preview is named from its page title; an empty block saves nothing', () => {
    const draft = blockDraft(target, { kind: 'html-preview', code: '{"src":"/x.html"}', path: 'line:1-3', resolved: { html: '<title>Pricing page</title><p>x</p>' } }, [])
    expect(draft?.name).toBe('Pricing page')
    expect(blockDraft(target, { kind: 'html-preview', code: '{"src":"/x.html"}', path: 'line:1-3' }, [])).toBeNull()
  })

  it('finds the artifact the same block was saved as', () => {
    const saved = config('deck', { type: 'slides', savedFrom: { sessionId: 's', messageId: 'm', block: 'line:4-6' } })
    expect(blockDraft(target, { kind: 'slides', code: '{"slides":[]}', path: 'line:4-6' }, [saved])?.existing?.id).toBe('deck')
    expect(blockDraft(target, { kind: 'slides', code: '{"slides":[]}', path: 'line:8-9' }, [saved])?.existing).toBeUndefined()
  })
})

describe('names', () => {
  it('a person names a creation as they like, on one line of up to 80 characters', () => {
    expect(isValidArtifactName('Launch plan')).toBe(true)
    expect(isValidArtifactName(' One two three four ')).toBe(true)
    expect(isValidArtifactName('Plan')).toBe(true)
    expect(isValidArtifactName('Kopie 🎁 / <b>望</b> "x" für den Sommer')).toBe(true)
    expect(isValidArtifactName('x'.repeat(81))).toBe(false)
    expect(isValidArtifactName('  ')).toBe(false)
    expect(isValidArtifactName('one\ntwo')).toBe(false)
    expect(isValidArtifactName('週次レポート')).toBe(true)
  })
})

describe('cards under the answer', () => {
  it('lists what was saved from that answer, the answer first, at its current version', () => {
    const list = [
      config('deck', { type: 'slides', savedFrom: { sessionId: 's', messageId: 'm', block: 'line:4-6' } }),
      config('doc', { currentVersion: 3, savedFrom: { sessionId: 's', messageId: 'm' } }),
      config('other', { savedFrom: { sessionId: 's', messageId: 'm2' } }),
      config('agent'),
    ]
    expect(savedArtifactCards(list, 's', 'm')).toEqual([
      { kind: 'ref', key: 'saved:doc', id: 'doc', version: 3, action: 'updated', type: 'doc', name: 'doc name' },
      { kind: 'ref', key: 'saved:deck', id: 'deck', version: 1, action: 'created', type: 'slides', name: 'deck name' },
    ])
  })

  it('does not repeat a card the turn already shows', () => {
    const turn = [{ kind: 'ref' as const, key: 't1', id: 'doc', version: 1, action: 'created' as const }]
    const saved = savedArtifactCards([config('doc', { savedFrom: { sessionId: 's', messageId: 'm' } }), config('x', { savedFrom: { sessionId: 's', messageId: 'm' } })], 's', 'm')
    expect(withSavedCards(turn, saved).map(c => c.key)).toEqual(['t1', 'saved:x'])
  })
})
