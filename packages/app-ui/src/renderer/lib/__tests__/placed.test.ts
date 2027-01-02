/**
 * In the cloud every workspace has the same paths, and a person may have several, also of several organisations: what the browser keeps of
 * one file or chat is told apart by the workspace (END-5). On a computer the names stay as they were.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { emptyProjectDraft } from '@/components/projects/project-draft'
import { readDraft, withDraft } from '@/atoms/project-drafts'
import { installAppHost, resetAppHostForTests } from '../../host'
import { createTestHost } from '../../host/test'
import * as storage from '../local-storage'
import { reviewCommentStore, type ReviewComment } from '../markdown-review'

const kept = new Map<string, string>()
const before = globalThis.localStorage
beforeEach(() => {
  kept.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  })
})
afterEach(() => {
  resetAppHostForTests()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: before })
})

const inWorkspace = (sessionScope?: string): void => {
  resetAppHostForTests()
  installAppHost({ ...createTestHost(), ...(sessionScope ? { workspaceMenu: { sessionScope } as never } : {}) })
}
const README = '/workspace/shop/README.md'
const remark: ReviewComment = { id: 'r1', quote: 'Prices', occurrence: 0, note: 'Say which currency', createdAt: 1 }

describe('two workspaces with the same paths', () => {
  it('remarks on a file stand beside that file, and not beside the same path in another one', () => {
    inWorkspace('cloud/acme/me/w1')
    reviewCommentStore.set(README, [remark])
    inWorkspace('cloud/globex/me/w2')
    expect(reviewCommentStore.get(README)).toEqual([])
    inWorkspace('cloud/acme/me/w1')
    expect(reviewCommentStore.get(README)).toEqual([remark])
    expect([...kept.keys()]).toEqual([`nexgile.markdownReview.comments:cloud/acme/me/w1/${README}`])
  })

  it('so do the folders, the open files and the draft of a project', () => {
    inWorkspace('cloud/acme/me/w1')
    storage.set(storage.KEYS.recentWorkingDirs, ['/workspace/shop'], 'main')
    const drafts = withDraft({}, 'main', { ...emptyProjectDraft('scratch'), name: 'Refunds' })
    expect(readDraft(drafts, 'main')?.name).toBe('Refunds')
    inWorkspace('cloud/globex/me/w2')
    expect(storage.get<string[]>(storage.KEYS.recentWorkingDirs, [], 'main')).toEqual([])
    expect(readDraft(drafts, 'main')).toBeNull()
    expect(withDraft(drafts, 'main', null)).toEqual(drafts)
  })

  it('a name that has the workspace already gets it once, and the widths of panels are the same in all', () => {
    inWorkspace('cloud/acme/me/w1')
    expect(storage.getKeyString(storage.KEYS.lastSelectedSessionId, storage.sessionSelectionKey('main', 'cloud/acme/me/w1'))).toBe('craft-last-selected-session-id:cloud/acme/me/w1/main')
    expect(storage.getKeyString(storage.KEYS.panelLayout, 'chat')).toBe('craft-panel-layout:chat')
    expect(storage.getKeyString(storage.KEYS.sidebarWidth)).toBe('craft-sidebar-width')
  })
})

it('on a computer every name stays as it was', () => {
  inWorkspace()
  reviewCommentStore.set(README, [remark])
  storage.set(storage.KEYS.specsFolder, '/home/me/shop', 'main')
  expect([...kept.keys()]).toEqual([`nexgile.markdownReview.comments:${README}`, 'craft-specs-folder:main'])
  expect(Object.keys(withDraft({}, 'main', emptyProjectDraft('scratch')))).toEqual(['main'])
})
