/**
 * SPC-03 step 6: one status line per SPC-02 provider status (each key in en.json), the read-only reasons, caret label
 * colours (4.5:1 for every colour the server hands out, and nothing but `#rrggbb` taken from someone else's state) and
 * the paste limits.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import type { CollabStatus } from '@nexgile/spec-editor'
import { caretLabelColours, contrastRatio, isProjectDocKind, PASTE_MAX_BYTES, pasteRefusal, pasteRefusalKey, readOnlyReasonKey, statusLine } from '../status'

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>
const STATUSES: CollabStatus[] = ['connecting', 'connected', 'synced', 'offline', 'read-only', 'denied', 'too-large', 'signed-out', 'offline-stale', 'unreadable']

/** The colours the collaboration server gives people (`colourOf` in platform-api's collab socket). */
function serverColours(): string[] {
  const source = readFileSync(join(import.meta.dir, '../../../../../platform-api/src/specs/collab/socket.ts'), 'utf8')
  const list = /COLOURS\s*=\s*\[([^\]]+)\]/.exec(source)?.[1] ?? ''
  return [...list.matchAll(/'(#[0-9a-f]{6})'/gi)].map(match => match[1]!)
}

describe('the status line', () => {
  test('every provider status has a sentence', () => {
    for (const status of STATUSES) {
      const line = statusLine(status, null, 0)
      expect(messages[line.key], `${status} → ${line.key}`).toBeString()
    }
  })

  test('the sentences of step 6', () => {
    const say = (status: CollabStatus, reason: Parameters<typeof statusLine>[1] = null, pending = 0) => messages[statusLine(status, reason, pending).key]
    expect(say('synced')).toBe('Saved')
    expect(say('synced', null, 2)).toBe('Saving…')
    expect(statusLine('synced', null, 2).status).toBe('saving')
    expect(say('offline')).toBe('Offline. Your changes are kept on this device and sent when you are back.')
    expect(messages[statusLine('offline', null, 1, 'design', false).key]).toBe('Offline. This browser cannot keep your changes, so leave this page open until you are back.')
    // #2231: a viewer was told that their changes are kept, and may change nothing; what somebody wrote before their role changed is still theirs
    const reads = (pending: number, keepsCopy = true) => messages[statusLine('offline', 'role', pending, 'feature', keepsCopy, true).key]
    expect([reads(0), reads(0, false)]).toEqual(Array(2).fill('Offline. What others write comes when you are back.'))
    expect(reads(1)).toBe('Offline. Your changes are kept on this device and sent when you are back.')
    // the server answers and takes no change: nobody is offline then
    const held = (pending: number, keepsCopy: boolean, onlyReads: boolean) => messages[statusLine('offline', null, pending, 'feature', keepsCopy, onlyReads, true).key]
    expect(held(0, true, true)).toBe('Nothing can be changed at the moment. You can still read everything.')
    for (const onlyReads of [true, false]) expect(held(1, true, onlyReads)).toBe('Nothing can be saved at the moment. What you write is kept on this device and saved as soon as that works again.')
    expect(held(1, false, false)).toBe('Nothing can be saved at the moment. This browser cannot keep your changes, so leave this page open until they are saved.')
    expect(say('read-only')).toBe('Read only')
    expect(say('denied')).toBe('You no longer have access')
    expect(say('too-large')).toBe('This document reached its size limit (512 KB)')
    expect(say('signed-out')).toBe('You were signed out. Sign in again to send your changes.')
    expect(say('offline-stale')).toBe('You have changes from {{date}} that were never sent.')
    expect(say('unreadable')).toBe('This document cannot be opened.')
    // the kill switch is OPS-16's own sentence
    expect(say('read-only', 'feature_disabled')).toBe('Editing is turned off for now, so this document is read-only.')
  })

  test('tones: errors stand out, quiet states do not', () => {
    expect(statusLine('denied', null, 0).tone).toBe('danger')
    expect(statusLine('too-large', null, 0).tone).toBe('danger')
    expect(statusLine('unreadable', null, 0).tone).toBe('danger')
    expect(statusLine('offline', null, 0).tone).toBe('warning')
    expect(statusLine('synced', null, 0).tone).toBe('neutral')
    expect(statusLine('connecting', null, 0).tone).toBe('busy')
  })

  test('the reasons a document is read-only', () => {
    expect(readOnlyReasonKey('role')).toBe('specs.editor.readOnly.role')
    // a Commenter reads what they may do, and never that they may only read
    expect(readOnlyReasonKey('role', { maySuggest: true })).toBe('specs.editor.readOnly.roleSuggests')
    // the system was switched off: that is no matter of anybody's role
    expect(readOnlyReasonKey('role', { isOnlyRead: true })).toBe('specs.closing.note.onlyRead')
    expect(readOnlyReasonKey('locked')).toBe('specs.editor.readOnly.locked')
    expect(readOnlyReasonKey('rights_changed')).toBe('specs.editor.readOnly.rightsChanged')
    expect(readOnlyReasonKey('feature_disabled')).toBeNull()
    expect(readOnlyReasonKey(null)).toBeNull()
    for (const key of ['specs.editor.readOnly.role', 'specs.editor.readOnly.locked', 'specs.editor.readOnly.rightsChanged']) expect(messages[key]).toBeString()
  })
})

describe('caret labels', () => {
  test('every colour the server gives people reads at 4.5:1 or more', () => {
    const colours = serverColours()
    expect(colours.length).toBeGreaterThanOrEqual(8)
    for (const colour of colours) {
      const { background, text } = caretLabelColours(colour)
      expect(contrastRatio(background, text), colour).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('a light colour gets dark text, a dark one white text, and a colour that fails both is darkened', () => {
    expect(caretLabelColours('#ffff00').text).toBe('#111827')
    expect(caretLabelColours('#1e3a8a').text).toBe('#ffffff')
    const mid = caretLabelColours('#808080')
    expect(contrastRatio(mid.background, mid.text)).toBeGreaterThanOrEqual(4.5)
  })

  test('anything but #rrggbb becomes grey: no CSS from someone else\'s awareness state', () => {
    for (const hostile of ['red; background-image: url(https://x.test/a)', 'url(javascript:alert(1))', '#fff', '', 'rgb(0,0,0)', '#12345g']) {
      expect(caretLabelColours(hostile).background).toBe('#4b5563')
    }
    expect(caretLabelColours('#2563EB').background).toBe('#2563eb')
  })
})

describe('paste limits', () => {
  test('256 KB is the most one paste adds', () => {
    expect(pasteRefusal('a'.repeat(PASTE_MAX_BYTES), 0)).toBeNull()
    expect(pasteRefusal('a'.repeat(PASTE_MAX_BYTES + 1), 0)).toBe('pasteTooLarge')
    // bytes, not characters: 100 000 three-byte characters are 300 KB
    expect(pasteRefusal('€'.repeat(100_000), 0)).toBe('pasteTooLarge')
  })

  test('a paste that would take the document past 512 KB is refused', () => {
    expect(pasteRefusal('a'.repeat(1000), 512 * 1024 - 1000)).toBeNull()
    expect(pasteRefusal('a'.repeat(1001), 512 * 1024 - 1000)).toBe('pasteTooLarge')
    expect(messages['specs.editor.pasteTooLarge']).toBeString()
  })

  test('product and steering documents stop at 256 KB, and say so (SPC-08)', () => {
    const limit = 256 * 1024
    expect(pasteRefusal('a'.repeat(1000), limit - 1000, limit)).toBeNull()
    expect(pasteRefusal('a'.repeat(1001), limit - 1000, limit)).toBe('pasteTooLarge')
    expect(pasteRefusalKey('steering')).toBe('specs.productDocs.pasteTooLarge')
    expect(pasteRefusalKey('product')).toBe('specs.productDocs.pasteTooLarge')
    expect(pasteRefusalKey('requirements')).toBe('specs.editor.pasteTooLarge')
    expect(messages['specs.productDocs.pasteTooLarge']).toContain('256 KB')
    expect(messages[statusLine('too-large', null, 0, 'steering').key]).toBe('This document reached its size limit (256 KB)')
    expect(messages[statusLine('too-large', null, 0, 'product').key]).toBe('This document reached its size limit (256 KB)')
    expect(messages[statusLine('too-large', null, 0, 'design').key]).toBe('This document reached its size limit (512 KB)')
    expect([isProjectDocKind('steering'), isProjectDocKind('product'), isProjectDocKind('system_design'), isProjectDocKind(null)]).toEqual([true, true, false, false])
  })

  test('a knowledge note stops at 200 KB, and says 200 KB (KB-3)', () => {
    const limit = 200 * 1024
    expect(pasteRefusal('a'.repeat(1000), limit - 1000, limit)).toBeNull()
    expect(pasteRefusal('a'.repeat(1001), limit - 1000, limit)).toBe('pasteTooLarge')
    expect(messages[pasteRefusalKey('knowledge')]).toBe('That paste is too large. A note can hold at most 200 KB.')
    expect(messages[statusLine('too-large', null, 0, 'knowledge').key]).toBe('This note reached its size limit (200 KB)')
    expect(statusLine('too-large', null, 0, 'knowledge').tone).toBe('danger')
  })
})
