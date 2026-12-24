/** Who the activity page names (WEB-18 step 6): the name, a member who gave none, and a person who left. */
import { describe, expect, test } from 'bun:test'
import type { ActivitySummary } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { IDS } from '../../shell/__tests__/fake-fetch'
import { actorName } from '../pages/activity-model'

const t = (key: string) => (en as Record<string, string>)[key] ?? key
const actor = (over: Partial<ActivitySummary['actor']> = {}): ActivitySummary['actor'] => ({ type: 'user', id: IDS.user, displayName: null, isMember: true, ...over })

describe('actorName', () => {
  test('the name a member gave', () => {
    expect(actorName(actor({ displayName: ' Dora Decker ' }), t)).toBe('Dora Decker')
  })
  test('a member who gave no name is not called a former member', () => {
    expect(actorName(actor(), t)).toBe('Unnamed member')
    expect(actorName(actor({ displayName: '  ' }), t)).toBe('Unnamed member')
  })
  test('a person who left is', () => {
    expect(actorName(actor({ isMember: false }), t)).toBe('A former member')
  })
  test('other kinds of actor keep their own words', () => {
    expect(actorName(actor({ type: 'system', id: null, isMember: false }), t)).toBe(t('web.settings.activity.actor.system'))
    expect(actorName(actor({ type: 'runner' }), t)).toBe(t('web.settings.activity.actor.runner'))
  })
})
