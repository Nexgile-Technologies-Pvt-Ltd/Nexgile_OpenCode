/** By which requests the web app knows that somebody is about to change a setting that is kept in code (CLI-10). */
import { describe, expect, test } from 'bun:test'
import { isAboutSetting, settingChangedBy } from '../src/schemas/settings-requests.ts'

const group = { id: 'g1', name: 'Reviewers' }

describe('a request that changes a setting', () => {
  test('is known by its route, and a reading or anything else is not', () => {
    expect(settingChangedBy('studio.groups.update')).toBe('groups')
    expect(settingChangedBy('budgets.delete')).toBe('budgets')
    expect([settingChangedBy('studio.groups.list'), settingChangedBy('budgets.create'), settingChangedBy('toString')]).toEqual([undefined, undefined, undefined])
  })

  test('is about the setting that its address names, whatever the rest of it says', () => {
    expect(isAboutSetting(group, { params: { orgId: 'o', groupId: 'g1' }, body: { description: 'x' } })).toBe(true)
    expect(isAboutSetting(group, { params: { orgId: 'o', name: 'Reviewers' } })).toBe(true)
    expect(isAboutSetting(group, { params: { orgId: 'o', groupId: 'g2' }, body: { description: 'Reviewers', like: ['g1'] } })).toBe(false)
    expect(isAboutSetting({ id: 'o', name: null }, { params: { orgId: 'o', groupId: 'g2' } })).toBe(false)
  })

  test('of several settings of one thing it is about the one that both parts of the address name', () => {
    const [slow, barriers] = ['slow_places', 'barriers'].map((search) => ({ id: `r1-${search}`, name: `acme/web ${search}` }))
    const sent = { params: { orgId: 'o', repositoryId: 'r1', search: 'slow_places' }, body: { atNight: true } }
    expect([isAboutSetting(slow!, sent), isAboutSetting(barriers!, sent)]).toEqual([true, false])
  })

  test('is about the one that its body or its query names where the address holds the organisation only', () => {
    expect(isAboutSetting(group, { params: { orgId: 'o' }, body: { groups: [{ id: 'g1' }] } })).toBe(true)
    expect(isAboutSetting(group, { params: { orgId: 'o' }, query: { group: 'g1' } })).toBe(true)
    expect(isAboutSetting(group, { params: { orgId: 'o' }, body: { groups: ['g2', null, 3, { id: 'g10' }] } })).toBe(false)
    expect(isAboutSetting(group, undefined)).toBe(false)
    expect(isAboutSetting({ id: 'g1', name: null }, { params: { orgId: 'o' }, body: { note: null } })).toBe(false)
  })

  test('is always about what an organisation has once', () => {
    expect(isAboutSetting({ id: 'org', name: null }, { params: { orgId: 'o' }, body: { timeZone: 'Asia/Kolkata' } })).toBe(true)
  })
})
