import { describe, expect, it } from 'bun:test'
import { PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/modes'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { PERMISSION_LEVEL_LABEL_KEYS, permissionLevelLabelKey } from '../permission-labels'

const messages = en as Record<string, string>

describe('permission level names (COW-05)', () => {
  it('names every level in full, as the Permissions control does', () => {
    expect(PERMISSION_MODE_ORDER.map(mode => messages[permissionLevelLabelKey(mode)])).toEqual(['Explore', 'Ask to Edit', 'Guarded', 'Execute'])
    expect(Object.keys(PERMISSION_LEVEL_LABEL_KEYS).sort()).toEqual([...PERMISSION_MODE_ORDER].sort())
  })

  it('keeps an unknown level on its own key', () => {
    expect(permissionLevelLabelKey('future-level')).toBe('mode.future-level')
  })
})
