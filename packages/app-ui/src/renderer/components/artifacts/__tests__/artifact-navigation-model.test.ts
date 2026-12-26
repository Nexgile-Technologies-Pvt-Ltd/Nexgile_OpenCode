/**
 * ART-30 #263: the artifact Ctrl+] opens, and where Open in chat goes.
 */

import { describe, expect, it } from 'bun:test'
import type { ArtifactConfig } from '@nexgile/core/types'
import { artifactChatTarget, latestArtifact, sentMessageIndex } from '../artifact-navigation-model'
import { actions } from '../../../actions/definitions'
import { hotkeysEqual } from '../../../actions/hotkeys'

function artifact(id: string, over: Partial<ArtifactConfig> = {}): ArtifactConfig {
  return {
    id,
    type: 'doc',
    name: id,
    description: '',
    icon: 'file',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    currentVersion: 1,
    provenance: { sessionId: 's-made', turnId: 'u-made', place: 'chat', createdBy: 'agent' },
    owner: { kind: 'session', sessionId: 's-made' },
    origin: 'local',
    ...over,
  }
}

describe('latestArtifact', () => {
  it('is the one changed last, by anyone', () => {
    const a = artifact('a', { updatedAt: '2026-11-19T09:00:00.000Z' })
    const b = artifact('b', { updatedAt: '2026-11-19T11:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' })
    const c = artifact('c', { updatedAt: '2026-11-19T10:00:00.000Z', pinned: true })
    expect(latestArtifact([a, b, c])?.id).toBe('b')
  })

  it('is null when there are none', () => {
    expect(latestArtifact([])).toBeNull()
  })
})

describe('artifactChatTarget', () => {
  it('goes to the session and turn that made the current version, at that version', () => {
    const config = artifact('plan', { currentVersion: 3 })
    expect(artifactChatTarget(config, { n: 3, sessionId: 's-later', turnId: 'u-later' })).toEqual({
      sessionId: 's-later', turnId: 'u-later', version: 3, place: 'session',
    })
  })

  it('a version the person wrote goes to the chat and turn that made the artifact', () => {
    const config = artifact('plan', { currentVersion: 2 })
    expect(artifactChatTarget(config, { n: 2 })).toEqual({ sessionId: 's-made', turnId: 'u-made', version: 2, place: 'session' })
  })

  it('a thread artifact opens the thread pane in its project', () => {
    const config = artifact('plan', {
      provenance: { sessionId: 's-thread', turnId: 'u-1', place: 'thread', projectId: 'p1', threadId: 'th-1', createdBy: 'agent' },
    })
    expect(artifactChatTarget(config, { n: 1, sessionId: 's-thread', turnId: 'u-1' })).toEqual({
      sessionId: 's-thread', turnId: 'u-1', version: 1, place: 'thread', projectId: 'p1', threadId: 'th-1',
    })
  })

  it("a scheduled run's artifact opens the thread the run ran in", () => {
    const config = artifact('plan', {
      provenance: { sessionId: 's-run', turnId: 'u-1', place: 'scheduled', runId: 'weekly', projectId: 'p1', threadId: 'th-2', createdBy: 'agent' },
    })
    expect(artifactChatTarget(config, { n: 1, sessionId: 's-run', turnId: 'u-1' })).toEqual({
      sessionId: 's-run', turnId: 'u-1', version: 1, place: 'thread', projectId: 'p1', threadId: 'th-2',
    })
  })

  it('a project chat artifact opens the project chat', () => {
    const config = artifact('plan', {
      provenance: { sessionId: 's-coord', turnId: 'u-1', place: 'project-chat', projectId: 'p1', createdBy: 'agent' },
    })
    expect(artifactChatTarget(config, { n: 1, sessionId: 's-coord', turnId: 'u-1' })?.place).toBe('project-chat')
  })

  it('a version made in another chat goes to that chat, not the thread', () => {
    const config = artifact('plan', {
      currentVersion: 2,
      provenance: { sessionId: 's-thread', turnId: 'u-1', place: 'thread', projectId: 'p1', threadId: 'th-1', createdBy: 'agent' },
    })
    expect(artifactChatTarget(config, { n: 2, sessionId: 's-other', turnId: 'u-9' })?.place).toBe('session')
  })

  it('a scheduled run goes to the run\'s session', () => {
    const config = artifact('report', {
      provenance: { sessionId: 's-run', turnId: 'u-1', place: 'scheduled', runId: 'auto-1', createdBy: 'agent' },
    })
    expect(artifactChatTarget(config, null)).toEqual({ sessionId: 's-run', turnId: 'u-1', version: 1, place: 'session' })
  })

  it('an artifact saved from an answer goes to that answer', () => {
    const config = artifact('notes', { savedFrom: { sessionId: 's-chat', messageId: 'm-answer' } })
    expect(artifactChatTarget(config, { n: 1 })).toEqual({ sessionId: 's-chat', messageId: 'm-answer', version: 1, place: 'session' })
  })

  it('a version saved again from the answer goes to the answer, not the chat\'s turn at saving time', () => {
    const config = artifact('notes', { currentVersion: 2, savedFrom: { sessionId: 's-chat', messageId: 'm-answer' } })
    expect(artifactChatTarget(config, { n: 2, sessionId: 's-chat', turnId: 'u-latest', author: 'user' })).toEqual({
      sessionId: 's-chat', messageId: 'm-answer', version: 2, place: 'session',
    })
  })

  it('an agent\'s later update of a saved artifact goes to that turn', () => {
    const config = artifact('notes', { currentVersion: 3, savedFrom: { sessionId: 's-chat', messageId: 'm-answer' } })
    expect(artifactChatTarget(config, { n: 3, sessionId: 's-chat', turnId: 'u-7', author: 'agent' })).toEqual({
      sessionId: 's-chat', turnId: 'u-7', version: 3, place: 'session',
    })
  })

  it('is null when no chat is known', () => {
    const config = artifact('imported', { provenance: { sessionId: '', turnId: '', place: 'chat', createdBy: 'user' } })
    expect(artifactChatTarget(config, { n: 1 })).toBeNull()
  })
})

describe('Ctrl+] (artifacts.openLatest)', () => {
  it('is Ctrl+] on every platform, outside text fields', () => {
    expect(actions['artifacts.openLatest'].defaultHotkey).toBe('ctrl+]')
    expect(actions['artifacts.openLatest'].when).toBe('!inputFocus')
  })

  it('no other default shortcut takes the same key on this platform (Go Forward keeps ⌘] on macOS only)', () => {
    const clashes = Object.values(actions).filter(action =>
      action.id !== 'artifacts.openLatest' && action.defaultHotkey !== null && hotkeysEqual(action.defaultHotkey, 'ctrl+]'))
    expect(clashes.map(action => action.id)).toEqual([])
  })
})

describe('the turn Open in chat goes to', () => {
  const turns = [
    { type: 'user', message: { id: 'drawn-1', serverId: 'kept-1' } },
    { type: 'assistant' },
    { type: 'user', message: { id: 'kept-2' } },
  ]

  it('is found for a message sent in this window, which keeps the id it was drawn with', () => {
    expect(sentMessageIndex(turns, 'kept-1')).toBe(0)
    expect(sentMessageIndex(turns, 'drawn-1')).toBe(0)
  })

  it('is found for a loaded message, and is -1 for one the chat does not have', () => {
    expect(sentMessageIndex(turns, 'kept-2')).toBe(2)
    expect(sentMessageIndex(turns, 'gone')).toBe(-1)
  })
})
