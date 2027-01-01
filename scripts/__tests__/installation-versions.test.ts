/** What the check of a version compares and asks, and how a version gets its name (CTL-10, scripts/deploy/installation-versions.ts). */
import { describe, expect, test } from 'bun:test'
import { KNOWN_VERSIONS } from '../../apps/platform-api/src/modules/installation/versions.ts'
import { type Answers, askable, before, lost, whole, withName } from '../deploy/installation-versions.ts'

const named = (name: string) => ({ name, commit: 'a'.repeat(40), from: '2027-01-01', postgres: 16 })

describe('what an update loses', () => {
  test('nothing that is new, in another order, or a moment that goes on', () => {
    const old = { id: 'a', name: 'Shop', checkedAt: '10:00', asOf: 1, items: [{ id: '1', n: 1 }, { id: '2', n: 2 }] }
    expect(lost(old, { ...old, checkedAt: '11:00', asOf: 2, more: true, items: [{ id: '3', n: 3 }, { id: '2', n: 2 }, { id: '1', n: 1 }] })).toEqual([])
  })

  test('each thing that is missing or another one, with the place where it stood', () => {
    expect(lost({ name: 'Shop', limits: { a: 1, b: 2 } }, { name: 'shop', limits: { a: 1 } })).toEqual(['name: "Shop" is now "shop"', 'limits.b: 2 is now nothing'])
    expect(lost({ items: [{ id: '1', n: 1 }, { id: '2', n: 2 }] }, { items: [{ id: '2', n: 3 }] })).toEqual(['items[1]: {"id":"1","n":1} is now nothing', 'items[2].n: 2 is now 3'])
    expect(lost({ items: [1, 2] }, { items: null })).toEqual(['items: [1,2] is now null'])
    expect(lost({ a: { b: 1 } }, undefined)).toEqual([': {"a":{"b":1}} is now nothing'])
  })

  test('what somebody adds makes a sum larger, never smaller', () => {
    expect(lost({ used: 10, bytes: 5, rows: 1 }, { used: 12, bytes: 4, rows: 2 })).toEqual(['bytes: 5 is now 4', 'rows: 1 is now 2'])
    expect(lost({ used: 10 }, { used: null })).toEqual(['used: 10 is now null'])
  })

  test('a file for a spreadsheet may get a column at its end and rows anywhere', () => {
    expect(lost('name,id\r\nShop,1\r\n', 'name,id,state\r\nNew,2,on\r\nShop,1,on\r\n')).toEqual([])
    expect(lost('name,id\r\nShop,1\r\n', 'id,name\r\n1,Shop\r\n')).toEqual(['no row begins with "name,id"', 'no row begins with "Shop,1"'])
    expect(lost({ title: 'Shop' }, { title: 'Shop 2' })).toEqual(['title: "Shop" is now "Shop 2"'])
  })

  test('a word that several members share names none of them', () => {
    const kinds = [{ key: 'name', kind: 'groups', title: 'Groups' }, { key: 'name', kind: 'roles', title: 'Roles' }]
    expect(lost({ kinds }, { kinds: [...kinds].reverse() })).toEqual([])
    expect(lost({ kinds }, { kinds: [kinds[0]!, { ...kinds[1]!, title: 'Rights' }] })).toEqual(['kinds[roles].title: "Roles" is now "Rights"'])
  })
})

describe('what is asked', () => {
  const answers: Answers = {
    '/api/v1/orgs/o/threads': { status: 200, body: { nextCursor: null, items: [{ id: 't 1' }, { id: 't2' }] } },
    '/api/v1/orgs/o/groups': { status: 200, body: { items: [] } },
  }

  test('an address with the first thing that the list before it has, and none that nobody can fill in', () => {
    const at = (path: string) => askable(`/api/v1/orgs/{orgId}/${path}`, answers, 'o')
    expect([at('threads'), at('threads/{threadId}/steps'), at('groups/{groupId}'), at('unknown/{id}'), at('files/{name}.json')]).toEqual(['/api/v1/orgs/o/threads', '/api/v1/orgs/o/threads/t%201/steps', null, null, null])
  })

  test('a list to its last page, and not for ever', async () => {
    const asked: string[] = []
    const pages = (last: number) => async (_method: string, path: string) => {
      asked.push(path)
      const at = Number(new URL(path, 'http://x').searchParams.get('cursor') ?? 0)
      return { status: 200, body: { items: [{ id: String(at) }], nextCursor: at < last ? String(at + 1) : null } }
    }
    expect((await whole(pages(2), '/a')).body).toMatchObject({ items: [{ id: '0' }, { id: '1' }, { id: '2' }] })
    expect(asked).toEqual(['/a', '/a?cursor=1', '/a?cursor=2'])
    asked.length = 0
    await whole(pages(1_000), '/a')
    expect(asked.length).toBe(20)
    expect(await whole(async () => ({ status: 404, body: 'no' }), '/a')).toEqual({ status: 404, body: 'no' })
  })
})

describe('the name of a version', () => {
  test('the three before it are what it has to be able to follow, by the name and not by the place in the list', () => {
    const all = ['2026.9.0', '2026.10.0', '2026.12.0', '2026.12.1', '2027.1.0'].map(named)
    expect(before(all, null).map((one) => one.name)).toEqual(['2026.12.0', '2026.12.1', '2027.1.0'])
    expect(before(all, { name: '2026.12.1' }).map((one) => one.name)).toEqual(['2026.9.0', '2026.10.0', '2026.12.0'])
    expect(before(all, { name: '2026.9.0' })).toEqual([])
  })

  test('it goes to the end of the list, in the form that the file has; a name that does not come after the last one is refused', async () => {
    const text = await Bun.file(`${import.meta.dir}/../../apps/platform-api/src/modules/installation/versions.json`).text()
    const last = KNOWN_VERSIONS.at(-1)!
    const next = withName(text, named('2099.1.0'))
    expect(next.startsWith(text.slice(0, text.lastIndexOf('}', text.lastIndexOf(']')) + 1))).toBe(true)
    expect(JSON.parse(next).versions.at(-1)).toEqual(named('2099.1.0'))
    expect(() => withName(text, named(last.name))).toThrow(`does not come after ${last.name}`)
  })
})
