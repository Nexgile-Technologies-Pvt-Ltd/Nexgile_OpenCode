/** Who wrote a message of a shared workspace comes from the connection, never from what the client says. */
import { describe, expect, test } from 'bun:test'
import type { Principal } from '../../transport/types'
import { authorOf, timeZoneOfPeople, withAuthor } from '../message-author'

const erin: Principal = { sub: 'user-erin', orgId: 'org', workspaceId: 'ws', role: 'editor', name: 'Erin Editor', kind: 'person', tokenId: 't1' }

describe('authorOf', () => {
  test('is the person of the connection', () => {
    expect(authorOf(erin)).toEqual({ id: 'user-erin', name: 'Erin Editor' })
    expect(authorOf({ ...erin, name: ' ' })).toEqual({ id: 'user-erin', name: 'user-erin' })
  })

  test('is nobody on the desktop and for the platform', () => {
    expect(authorOf(undefined)).toBeUndefined()
    expect(authorOf({ ...erin, sub: 'platform:automations', kind: 'platform', role: 'platform' })).toBeUndefined()
  })
})

describe('withAuthor', () => {
  test('keeps the other options and puts the real author in place of a claimed one', () => {
    expect(withAuthor({ skillSlugs: ['a'], author: { id: 'user-owner', name: 'Olivia' } }, erin)).toEqual({ skillSlugs: ['a'], author: { id: 'user-erin', name: 'Erin Editor' } })
    expect(withAuthor(undefined, erin)).toEqual({ author: { id: 'user-erin', name: 'Erin Editor' } })
  })

  test('drops a claimed place outside the app: only a door of the platform says that (DOR-1)', () => {
    const outside = { door: 'slack', from: '#shop' }
    expect(withAuthor({ outside }, erin)).toEqual({ author: { id: 'user-erin', name: 'Erin Editor' } })
    expect(withAuthor({ hidden: true, outside }, undefined)).toEqual({ hidden: true })
    expect(withAuthor({ outside }, { ...erin, sub: 'platform:automations', kind: 'platform', role: 'platform' })).toEqual({})
  })

  test('drops a claimed author where the connection names nobody', () => {
    expect(withAuthor({ hidden: true, author: { id: 'x', name: 'X' } }, undefined)).toEqual({ hidden: true })
    expect(withAuthor(undefined, undefined)).toBeUndefined()
  })
})

describe('timeZoneOfPeople', () => {
  const calls = (sub: string, timeZone?: string) => authorOf({ ...erin, sub, ...(timeZone ? { timeZone } : {}) })
  test('is the zone in which all of them sit, by their latest calls', () => {
    calls('zone-ana', 'Asia/Kolkata')
    calls('zone-ben', 'Asia/Kolkata')
    calls('zone-cleo', 'Europe/London')
    calls('zone-dan')
    expect(timeZoneOfPeople(['zone-ana'])).toBe('Asia/Kolkata')
    expect(timeZoneOfPeople(['zone-ana', 'zone-ben'])).toBe('Asia/Kolkata')
    expect(timeZoneOfPeople(['zone-ana', 'zone-cleo'])).toBeUndefined()
    expect(timeZoneOfPeople(['zone-ana', 'zone-dan'])).toBeUndefined()
    expect(timeZoneOfPeople(['zone-never-seen'])).toBeUndefined()
    expect(timeZoneOfPeople([])).toBeUndefined()
    expect(timeZoneOfPeople(undefined)).toBeUndefined()
    // Ana flew to London
    calls('zone-ana', 'Europe/London')
    expect(timeZoneOfPeople(['zone-ana', 'zone-cleo'])).toBe('Europe/London')
  })
})
