import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPiCutBeforePrompt } from './session-manager/pi-session-cut.ts'

// Restore (KR-107) cuts the Pi context right before the restored prompt when no turn anchor was saved.
describe('findPiCutBeforePrompt', () => {
  let dir: string

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'pi-cut-')), '.pi-sessions')
    mkdirSync(dir)
  })

  afterEach(() => {
    rmSync(join(dir, '..'), { recursive: true, force: true })
  })

  const user = (id: string, parentId: string | null, text: string) =>
    ({ type: 'message', id, parentId, message: { role: 'user', content: [{ type: 'text', text: `<session_state>…</session_state>\n\n${text}` }] } })
  const assistant = (id: string, parentId: string, text: string) =>
    ({ type: 'message', id, parentId, message: { role: 'assistant', content: [{ type: 'text', text }] } })

  function writeSession(entries: object[]) {
    writeFileSync(join(dir, '2026-11-09_s.jsonl'), [{ type: 'session', id: 's' }, ...entries].map(e => JSON.stringify(e)).join('\n') + '\n')
  }

  it('returns the leaf before the prompt, or null for the first prompt', () => {
    writeSession([
      user('u1', null, 'Create the notes file'),
      assistant('a1', 'u1', 'done'),
      user('u2', 'a1', 'Update the notes file'),
      assistant('a2', 'u2', 'done again'),
    ])
    expect(findPiCutBeforePrompt(dir, 'Update the notes file', 1)).toBe('a1')
    expect(findPiCutBeforePrompt(dir, 'Create the notes file', 1)).toBeNull()
    expect(findPiCutBeforePrompt(dir, 'Never sent', 1)).toBeUndefined()
  })

  it('counts repeated prompts from the end and follows only the active branch', () => {
    writeSession([
      user('u1', null, 'again'),
      assistant('a1', 'u1', 'one'),
      user('old', 'a1', 'abandoned branch'),
      user('u2', 'a1', 'again'),
      assistant('a2', 'u2', 'two'),
      { type: 'custom', id: 'c1', parentId: 'a2', customType: 'craft-branch-point' },
    ])
    expect(findPiCutBeforePrompt(dir, 'again', 1)).toBe('a1')
    expect(findPiCutBeforePrompt(dir, 'again', 2)).toBeNull()
    expect(findPiCutBeforePrompt(dir, 'abandoned branch', 1)).toBeUndefined()
  })

  it('returns undefined without a session file', () => {
    expect(findPiCutBeforePrompt(join(dir, 'missing'), 'x', 1)).toBeUndefined()
  })
})
