import { describe, expect, test } from 'bun:test'
import type { ColumnKind } from '../index.ts'
import { looksPersonal, mayGiveExamples } from '../index.ts'
import { isLogin } from '../personal.ts'

const column = (name: string, more: { kind?: ColumnKind; maxLength?: number; comment?: string } = {}) => ({ name, kind: 'text' as ColumnKind, type: 'text', nullable: true, ...more })

describe('what looks personal', () => {
  test.each([
    ['orders', 'contact_email'], ['orders', 'eMail'], ['orders', 'ship_to_street'], ['orders', 'PLZ'], ['staff', 'name'], ['customers', 'city'], ['mitarbeiter', 'Name'], ['x', 'vorname'], ['x', 'NachnameAlt'], ['x', 'date_of_birth'], ['x', 'GebDatum_geburtsdatum'], ['KNA1', 'STRAS'], ['KNA1', 'NAME1'], ['x', 'iban'], ['x', 'user_name'], ['x', 'api_token'], ['x', 'client_ip'],
  ])('%s.%s', (table, name) => { expect(looksPersonal({ name: table }, column(name))).toBe(true) })

  test.each([['products', 'name'], ['orders', 'status'], ['orders', 'customer_no'], ['cities', 'city'], ['orders', 'shipping_method'], ['orders', 'description'], ['orders', 'stripe_id'], ['orders', 'pinned']])('and not %s.%s', (table, name) => { expect(looksPersonal({ name: table }, column(name))).toBe(false) })

  test('by its comment too', () => {
    expect(looksPersonal({ name: 'x' }, column('c17', { comment: 'Privatadresse des Fahrers' }))).toBe(true)
    expect(looksPersonal({ name: 'x' }, column('c17', { comment: 'The address of the machine in the network' }))).toBe(false)
  })
})

test('a login is about a person, and it is a number that a company gave', () => {
  for (const name of ['login', 'LOGIN_NAME', 'user_name', 'userName', 'logon', 'Benutzername', 'Anmeldename']) expect({ name, login: isLogin({ name }), personal: looksPersonal({ name: 'x' }, column(name)) }).toEqual({ name, login: true, personal: true })
  for (const name of ['email', 'last_login', 'login_count', 'last_name', 'name']) expect({ name, login: isLogin({ name }) }).toEqual({ name, login: false })
})

describe('what may give example values', () => {
  test('a short text, a whole number or yes and no, that is not personal and no free text', () => {
    for (const good of [column('state', { maxLength: 10 }), column('priority'), column('level', { kind: 'integer' }), column('is_open', { kind: 'boolean' })]) expect([good.name, mayGiveExamples({ name: 'orders' }, good)]).toEqual([good.name, true])
    for (const bad of [column('email', { maxLength: 40 }), column('plz', { maxLength: 5 }), column('note'), column('Bemerkung', { maxLength: 40 }), column('text_1'), column('state', { maxLength: 400 }), column('total', { kind: 'decimal' }), column('born', { kind: 'date' }), column('data', { kind: 'json' })]) expect([bad.name, mayGiveExamples({ name: 'orders' }, bad)]).toEqual([bad.name, false])
  })
})
