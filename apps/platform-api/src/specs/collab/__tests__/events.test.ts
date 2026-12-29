/**
 * The names of the project's event stream. A page follows changes by an event's `type` or `objectType`; both are made
 * from the stored object type of the activity row (`spec_term` is `term` in the stream), so a page that listens for the
 * stored name, or for a name nobody sends, never hears anything, and no type check notices it.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SpecsProjectEvent } from '@nexgile/platform-client'
import { ownAccessEvent, parseMembershipChange, ReadRows, streamObjectType, toProjectEvent } from '../events.ts'

const ROOT = join(import.meta.dir, '../../../../../..')

/** The text of the TypeScript sources below `dir`, without the tests. */
function sources(dir: string): Array<{ file: string; text: string }> {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/__tests__/.test(entry.parentPath))
    .map((entry) => ({ file: join(entry.parentPath, entry.name).slice(ROOT.length + 1), text: readFileSync(join(entry.parentPath, entry.name), 'utf8') }))
}

const found = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]!)

describe('names of the project event stream', () => {
  it('gives a term the name pages listen for, not the stored one', () => {
    const row = { id: '7', verb: 'specs.term.updated', objectType: 'spec_term', objectId: 'a', documentId: null, eventType: null, at: new Date(0) }
    expect(toProjectEvent(row)).toMatchObject({ type: 'term.changed', objectType: 'term' })
  })

  it('sends every name a page of the web app listens for', () => {
    const api = sources('apps/platform-api/src')
    const objects = new Set(api.flatMap(({ text }) => found(text, /objectType: '([a-z_]+)'/g)).map(streamObjectType))
    const types = new Set([...objects].map((name) => `${name}.changed`))
    // An event type given by hand, in place of the one made from the object type.
    for (const { text } of api) for (const type of found(text, /'([a-z_]+\.changed)'/g)) types.add(type)
    expect(types.size).toBeGreaterThan(30)

    const unheard = sources('apps/web/src/specs').flatMap(({ file, text }) => [
      ...found(text, /'([a-z_]+\.changed)'/g).filter((type) => !types.has(type)),
      ...found(text, /event\.objectType === '([a-z_]+)'/g).filter((name) => !objects.has(name)),
    ].map((name) => `${file}: ${name}`))
    expect(unheard).toEqual([])
  })
})

describe('what a person may do in the project', () => {
  const me = '018f0000-0000-7000-8000-000000000001'

  it('is told as an event about that person, also in a project where nothing has happened yet', () => {
    for (const [last, id] of [[0n, '1'], [41n, '41']] as const) {
      const event = ownAccessEvent(me, last, 'specs.member.access_changed', new Date(0))
      expect(SpecsProjectEvent.parse(event)).toMatchObject({ id, type: 'member.changed', objectType: 'member', objectId: me })
    }
  })

  it('may change with a membership: of one person, or of everybody in the organisation', () => {
    expect(parseMembershipChange(JSON.stringify({ org_id: 'o1', user_id: 'u1' }))).toEqual({ orgId: 'o1', userId: 'u1' })
    expect(parseMembershipChange(JSON.stringify({ org_id: 'o1', user_id: null, reason: 'org_suspended' }))).toEqual({ orgId: 'o1', userId: null })
    for (const other of ['', 'null', '{}', '[1]', '{"org_id":7}', 'o1:u1']) expect(parseMembershipChange(other)).toBeNull()
  })
})

describe('the rows a stream has read', () => {
  it('waits a minute for a row below one it read, then takes the lower ids as complete', () => {
    let now = 0
    const rows = new ReadRows(10n, [12n], 60_000, 2_000, () => now)
    rows.add([14n])
    expect([10n, 11n, 12n, 13n, 14n, 15n].map((id) => rows.has(id))).toEqual([true, false, true, false, true, false])
    expect([rows.floor, rows.above]).toEqual([10n, '{12,14}'])
    now = 59_999
    rows.add([13n])
    expect([rows.floor, rows.above]).toEqual([10n, '{12,14,13}'])
    now = 60_000
    rows.add([20n])
    // 13 was read a moment ago, 14 a minute ago: nothing below 14 is waited for any more
    expect([rows.floor, rows.above]).toEqual([14n, '{20}'])
    expect(rows.has(11n)).toBe(true)
  })

  it('remembers a limited number of rows and gives up the lowest ones first', () => {
    const rows = new ReadRows(0n, [5n, 1n, 9n, 100n], 60_000, 2)
    expect([rows.floor, rows.above]).toEqual([5n, '{9,100}'])
  })
})
