/** Whom the activity page names (WEB-18 step 6): who did it, and whose role it was. */
import { describe, expect, test } from 'bun:test'
import type { ActivitySummary } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { IDS } from '../../shell/__tests__/fake-fetch'
import { activitySentence, actorName } from '../pages/activity-model'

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

describe('activitySentence', () => {
  const said = (verb: string, displayName: string | null, summary: Record<string, unknown>) => {
    const { key, values } = activitySentence({ id: IDS.user, occurredAt: '2026-12-24T08:00:00.000Z', actor: actor({ displayName: 'Olga' }), verb, object: { type: 'user', id: IDS.user, displayName }, workspaceId: null, visibility: 'org', summary }, t)
    return Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), t(key))
  }
  test('whose role was changed and who was removed, while they are a member', () => {
    expect(said('member.role_changed', 'Adam', { from: 'editor', to: 'admin' })).toBe('Olga changed the role of Adam from Editor to Admin')
    expect(said('member.role_changed', null, { from: 'editor', to: 'admin' })).toBe("Olga changed a member's role from Editor to Admin")
    expect(said('member.removed', 'Adam', { role: 'editor' })).toBe('Olga removed Adam (was Editor)')
    expect(said('member.removed', null, { role: 'editor' })).toBe('Olga removed a member (was Editor)')
  })
})
