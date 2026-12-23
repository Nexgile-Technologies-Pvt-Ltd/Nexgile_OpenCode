import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { shouldAllowToolInMode } from '../../agent/mode-manager.ts'
import { classifyModeTool } from '../../modes/tool-groups.ts'
import { isFetchedType, isLargeFileFetchOffered, LARGE_FILE_MAX_BYTES, largeFileText, setLargeFileHost } from '../index.ts'

describe('large files (RPO-11)', () => {
  it('are fetched for source and documents only', () => {
    for (const path of ['a.ts', 'db/dump.sql', 'docs/Spec.PDF', 'x/orders.csv', 'b.docx', 'COPY.cpy']) expect([path, isFetchedType(path)]).toEqual([path, true])
    for (const path of ['film.mp4', 'logo.psd', 'lib.dll', 'app.exe', 'model.bin', 'noending', 'photo.png']) expect([path, isFetchedType(path)]).toEqual([path, false])
  })

  it('are offered only by a host that fetches them now', () => {
    expect(isLargeFileFetchOffered()).toBe(false)
    let on = true
    setLargeFileHost({ offered: () => on, fetch: async () => ({ ok: false, reason: 'off' }) })
    expect(isLargeFileFetchOffered()).toBe(true)
    on = false
    expect(isLargeFileFetchOffered()).toBe(false)
    setLargeFileHost(null)
    for (const file of ['agent/session-scoped-tools.ts', 'agent/backend/pi/session-tool-defs.ts']) {
      expect(readFileSync(join(import.meta.dir, '../..', file), 'utf8')).toContain('includeLargeFiles: isLargeFileFetchOffered()')
    }
  })

  it('count as reading, so every mode that reads may fetch one unasked', () => {
    expect(classifyModeTool('mcp__session__fetch_large_file')).toBe('read')
    expect(shouldAllowToolInMode('mcp__session__fetch_large_file', { path: 'a.csv' }, 'safe').allowed).toBe(true)
  })

  it('tell the agent what it may not claim', () => {
    expect(largeFileText({ ok: true, path: '/w/a b.csv', bytes: 1_572_864 })).toBe('Fetched (1.5 MB). Read it at "/w/a b.csv". It is a copy to read: Git takes no change of it into a commit.')
    expect(largeFileText({ ok: false, reason: 'too_large', bytes: LARGE_FILE_MAX_BYTES * 2 })).toBe('The file is larger than 50 MB, the most that is fetched. It has 100 MB. Only its pointer is there: say that you could not read this file, and do not guess what is in it.')
    expect(largeFileText({ ok: false, reason: 'not_a_pointer' })).toBe('This file is not kept in Git LFS: read it as it is.')
    for (const reason of ['no_access', 'missing', 'blocked_host', 'no_space', 'wrong_content', 'failed', 'off', 'type'] as const) expect(largeFileText({ ok: false, reason })).toContain('do not guess')
  })
})
