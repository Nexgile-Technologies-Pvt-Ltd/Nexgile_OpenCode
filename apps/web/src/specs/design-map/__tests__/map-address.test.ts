/** The place on the map as a part of the address (MAP-2). */
import { describe, expect, test } from 'bun:test'
import { withSheet } from '../../components/sheet-address'
import { boxSheet, livesSheet, readBoxSheet, readLivesSheet, readMapPlace, withMapPlace } from '../map-address'

const NOWHERE = { part: null, groups: [], spot: null, show: 'state', view: null, feature: null, on: null } as const

describe('the place', () => {
  test('comes back as it was written', () => {
    const place = { part: 'name:checkoutservice', groups: ['group:service', 'group:inside'], spot: { x: 640, y: -32, zoom: 75 }, show: 'tests' as const, view: 'list' as const, feature: null, on: null }
    const search = withMapPlace('', place)
    expect(search).toBe('?view=list&part=name:checkoutservice&more=group:service,group:inside&at=640,-32,75&show=tests')
    expect(readMapPlace(search)).toEqual(place)
    // the state is what everybody sees first, and stands in no address
    expect(withMapPlace(search, { show: 'state', view: null, part: null, groups: [], spot: null })).toBe('')
    expect(withMapPlace(search, NOWHERE)).toBe('')
  })
  test('takes any name: signs, spaces and other scripts', () => {
    for (const part of ['name:a&b=c?', 'name:سلةالتسوق', 'name:50%', '0198f000-0000-7000-8000-000000000001']) expect(readMapPlace(withMapPlace('', { part })).part).toBe(part)
  })
  test('leaves the rest of the address alone, the open sheet too', () => {
    const search = withSheet('?from=mail&part=name:shop', boxSheet('name:orders', 'code'))
    expect(withMapPlace(search, { part: null })).toBe('?from=mail&sheet=box:code:name:orders')
  })
  test('that nobody can mean is none', () => {
    for (const at of ['', '1,2', '1,2,3,4', 'a,b,c', '1,2,5', '1,2,999', '12345678,0,100']) expect(readMapPlace(`?at=${at}`).spot).toBeNull()
    expect(readMapPlace(`?part=${'x'.repeat(201)}&view=globe&show=money&more=service,group:A%20b,group:store`)).toEqual({ ...NOWHERE, groups: ['group:store'] })
    expect(readMapPlace('?part=%20')).toEqual(NOWHERE)
  })
})

describe('the features on the map (DGN-4)', () => {
  const ID = '0198f000-0000-7000-8000-000000000001'
  test('are what a map shows first where they are, and the state is written then', () => {
    expect(readMapPlace('', 'features').show).toBe('features')
    expect(withMapPlace('', { show: 'state' }, 'features')).toBe('?show=state')
    expect(withMapPlace('?show=state', { show: 'features' }, 'features')).toBe('')
    expect(readMapPlace('?show=state', 'features').show).toBe('state')
  })
  test('cannot be asked for by an address where the switch is off', () => {
    expect(readMapPlace('?show=features').show).toBe('state')
  })
  test('the feature that one looks at and the part whose card is open are in the address', () => {
    expect(withMapPlace('', { feature: ID, on: 'name:shop' }, 'features')).toBe(`?feature=${ID}&on=name:shop`)
    expect(readMapPlace(`?feature=${ID}&on=name:shop`, 'features')).toMatchObject({ feature: ID, on: 'name:shop' })
    for (const id of ['', 'x', `${ID}0`, "' or 1=1"]) expect(readMapPlace(`?feature=${encodeURIComponent(id)}`, 'features').feature).toBeNull()
    expect(readMapPlace(`?on=${'x'.repeat(201)}`, 'features').on).toBeNull()
  })
  test('what stands behind a feature is a page beside the map', () => {
    expect(readLivesSheet(livesSheet(ID, 'code'))).toEqual({ feature: ID, tab: 'code' })
    expect(readLivesSheet(null)).toBeNull()
    expect(readLivesSheet({ kind: 'box', id: `code:${ID}` })).toBeNull()
    for (const id of ['code:', `text:${ID}`, ID]) expect(readLivesSheet({ kind: 'lives', id })).toBeNull()
  })
})

describe('the page of a box', () => {
  test('says which box and what of it', () => {
    expect(readBoxSheet(boxSheet('name:orders'))).toEqual({ box: 'name:orders', tab: 'text' })
    expect(readBoxSheet(boxSheet('0198f000-0000-7000-8000-000000000001', 'work'))).toEqual({ box: '0198f000-0000-7000-8000-000000000001', tab: 'work' })
  })
  test('of another page, or without a box, is none', () => {
    expect(readBoxSheet(null)).toBeNull()
    expect(readBoxSheet({ kind: 'item', id: 'text:name:orders' })).toBeNull()
    for (const id of ['text:', 'text', 'name:orders', ':name:orders']) expect(readBoxSheet({ kind: 'box', id })).toBeNull()
  })
})
