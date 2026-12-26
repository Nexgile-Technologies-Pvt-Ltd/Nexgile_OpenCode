/** Two people change the same settings at once: the second one's page puts both changes together (#1148). */
import { describe, expect, test } from 'bun:test'
import { mergeSettings, saveList, settingsNow } from '../merge-settings'

describe('settings that somebody else saved meanwhile', () => {
  const base = { enabled: true, allowedDomains: ['bank.test'], reviewMonths: 3 }

  test('keep the changes of both; a list entry by entry', () => {
    const theirs = { enabled: true, allowedDomains: ['bank.test', 'audit.test'], reviewMonths: 6 }
    expect(mergeSettings({ enabled: false, allowedDomains: ['bank.test', 'law.test'], reviewMonths: 3 }, base, theirs)).toEqual({ enabled: false, allowedDomains: ['bank.test', 'audit.test', 'law.test'], reviewMonths: 6 })
    // taken out by one, kept by the other: it goes
    expect(mergeSettings({ ...base, allowedDomains: [] }, base, theirs).allowedDomains).toEqual(['audit.test'])
    expect(mergeSettings({ ...base, allowedDomains: ['bank.test', 'law.test'] }, base, { ...base, allowedDomains: [] }).allowedDomains).toEqual(['law.test'])
  })

  test('changed by both: what this person chose stands in the form', () => {
    expect(mergeSettings({ ...base, reviewMonths: 1 }, base, { ...base, reviewMonths: 12 }).reviewMonths).toBe(1)
  })

  test('only the answer that says so is read', () => {
    const current = { email: 'refuse' }
    expect(settingsNow({ code: 'conflict', details: { reason: 'settings_changed', current } })).toEqual(current as never)
    for (const other of [null, 'x', new Error('x'), { code: 'conflict' }, { code: 'conflict', details: { reason: 'list_changed', current } }, { code: 'validation_failed', details: { reason: 'settings_changed', current } }]) expect(settingsNow(other)).toBeNull()
  })
})

describe('a list that somebody else saved meanwhile', () => {
  const changed = (current: string[]) => ({ code: 'conflict', details: { reason: 'settings_changed', current } })
  /** A server that has `stored`, and refuses a list made from another one. */
  const server = (stored: string[]) => {
    const sent: string[][] = []
    return {
      sent,
      send: async (list: string[], expected: string[]) => {
        sent.push(list)
        if (JSON.stringify(expected) !== JSON.stringify(stored)) throw changed(stored)
        return list
      },
    }
  }

  test('is sent again with both changes in it', async () => {
    const quiet = server(['a', 'b'])
    expect(await saveList(['b', 'c'], ['a', 'b'], quiet.send)).toEqual(['b', 'c'])
    expect(quiet.sent).toHaveLength(1)
    const busy = server(['a', 'b', 'x'])
    expect(await saveList(['b', 'c'], ['a', 'b'], busy.send)).toEqual(['b', 'x', 'c'])
    expect(busy.sent).toHaveLength(2)
  })

  test('any other refusal reaches the page, and a list that changes all the time ends in the refusal too', async () => {
    let calls = 0
    await expect(saveList(['a'], [], async () => { calls++; throw new Error('gone') })).rejects.toThrow('gone')
    expect(calls).toBe(1)
    const never = saveList(['a'], [], async () => { throw changed([`${++calls}`]) })
    await expect(never).rejects.toMatchObject({ code: 'conflict' })
    expect(calls).toBe(5)
  })
})
