/** #1113: Update from base answered only at the end of the project chat, so whoever read further up saw nothing happen. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { tellUpdateFromBase } from '../update-from-base'

const thread = { title: 'Time zone note', base: 'origin/main' }

describe('Update from base', () => {
  beforeAll(() => { setupI18n() })

  test('says how it went where the person is: well, or with what stands in the way', () => {
    const told: string[] = []
    const keep = (kind: string) => (text: unknown) => told.push(`${kind}: ${String(text)}`)
    const say = { success: keep('success'), warning: keep('warning') }
    tellUpdateFromBase(i18n.t, { outcome: 'merged' }, thread, say)
    tellUpdateFromBase(i18n.t, { outcome: 'up_to_date' }, thread, say)
    tellUpdateFromBase(i18n.t, { outcome: 'conflict', detail: 'README.md' }, thread, say)
    tellUpdateFromBase(i18n.t, { outcome: 'refused', detail: 'merging' }, thread, say)
    tellUpdateFromBase(i18n.t, { outcome: 'refused', detail: 'dirty' }, thread, say)
    tellUpdateFromBase(i18n.t, { outcome: 'failed', detail: 'no such branch' }, thread, say)
    expect(told).toEqual([
      'success: Update from base: merged origin/main into “Time zone note”.',
      'success: Update from base: “Time zone note” already has everything from origin/main.',
      expect.stringMatching(/^warning: .* conflicts in README\.md\./),
      expect.stringMatching(/^warning: .* a merge is already in progress/),
      expect.stringMatching(/^warning: .* has uncommitted changes/),
      'warning: Update from base of “Time zone note” failed: no such branch',
    ])
  })

  test('both menus of a thread say it', () => {
    for (const file of ['ThreadPane.tsx', 'ProjectOverview.tsx']) {
      expect(readFileSync(join(import.meta.dir, '..', file), 'utf8')).toContain('.then(result => tellUpdateFromBase(t, result, thread))')
    }
  })
})
