import { describe, expect, it } from 'bun:test'
import { PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/modes'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { PERMISSION_LEVEL_LABEL_KEYS, permissionLevelLabelKey } from '../permission-labels'

const messages = en as Record<string, string>

describe('permission level names (COW-05)', () => {
  it('names every level in full, as the Permissions control does', () => {
    // Claude Code's names, in the stored order safe, ask, accept-edits, guarded, allow-all
    expect(PERMISSION_MODE_ORDER.map(mode => messages[permissionLevelLabelKey(mode)])).toEqual(['Plan', 'Manual', 'Edit automatically', 'Auto', 'Bypass permissions'])
    expect(Object.keys(PERMISSION_LEVEL_LABEL_KEYS).sort()).toEqual([...PERMISSION_MODE_ORDER].sort())
  })

  it('keeps an unknown level on its own key', () => {
    expect(permissionLevelLabelKey('future-level')).toBe('mode.future-level')
  })
})
