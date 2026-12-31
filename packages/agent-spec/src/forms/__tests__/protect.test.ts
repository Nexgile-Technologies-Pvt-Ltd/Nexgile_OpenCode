import { expect, test } from 'bun:test'
import { bytes } from '../../check/__tests__/helpers.ts'
import { changeProtect, protectAt, readAgain } from '../index.ts'

const files = (step: object, input: object = { file: { type: 'string', format: 'file' }, text: { type: 'string' }, letter: { type: 'object', properties: { iban: { type: 'string' }, person: { type: 'object', properties: { name: { type: 'string' } }, required: [] } }, required: [] } }) =>
  new Map([['workflows/w.yaml', bytes(JSON.stringify({ id: 'w', title: 'W', triggers: [{ kind: 'manual' }], input: { type: 'object', properties: input, required: Object.keys(input) }, steps: [{ id: 'open', title: 'Open', kind: 'protect', do: 'decrypt', way: 'openpgp', key: 'north', ...step }] }))]])
const here = (step: object) => protectAt(files(step), 'workflows/w.yaml', ['steps', 0])
const CONTRACT = {
  type: 'object', required: [], properties: {
    contract: { type: 'object', required: [], properties: { number: { type: 'string' }, until: { type: 'string', format: 'date' } } },
    account: { type: 'string', title: 'Bank account' }, lines: { type: 'array', items: { type: 'object', required: [], properties: { amount: { type: 'string', title: 'Amount' } } } },
  },
}
const fields = (step: object) => here(step)!.fields.map(({ path, title, mayRead }) => `${path}${title ? ` "${title}"` : ''}${mayRead ? ' ✓' : ''}`)

test('knows whether it is a file, and says nothing while the value is missing or wrong', () => {
  expect(here({ value: '${input.file}' })).toEqual({ do: 'decrypt', way: 'openpgp', isFile: true, mayReadAll: false, fields: [] })
  expect(here({ value: '${input.text}' })?.isFile).toBe(false)
  for (const value of [undefined, 7, '${input.nothing}', '${']) expect(here({ value })?.isFile).toBeNull()
  expect(here({ do: undefined, way: 'des' })).toMatchObject({ do: null, way: null })
})

test('is nothing for another step, another place and a file that nobody can read', () => {
  expect(here({ kind: 'read' })).toBeNull()
  expect(protectAt(files({}), 'workflows/w.yaml', ['steps', 5])).toBeNull()
  expect(protectAt(new Map([['workflows/w.yaml', bytes('{')]]), 'workflows/w.yaml', ['steps', 0])).toBeNull()
})

test('names what agents could read: the fields of the opened text, those that are opened one by one, and columns of a file', () => {
  const value = '${input.text}'
  expect(fields({ value, output: CONTRACT })).toEqual(['contract.number', 'contract.until', 'account "Bank account"', 'lines.amount "Amount"'])
  expect(fields({ value, output: CONTRACT, agents_may_read: ['contract', 'lines.amount'] })).toEqual(['contract.number ✓', 'contract.until ✓', 'account "Bank account"', 'lines.amount "Amount" ✓'])
  expect(fields({ value, output: CONTRACT, agents_may_read: ['nowhere'] })).toContain('nowhere ✓')
  expect(fields({ value: '${input.letter}', fields: ['iban', 'person.name'], agents_may_read: ['person.name'] })).toEqual(['iban', 'person.name ✓'])
  expect(fields({ value: '${input.file}', agents_may_read: ['Name', 'Bank account'] })).toEqual(['Name ✓', 'Bank account ✓'])
  expect(fields({ value, output: { type: 'string' } })).toEqual([])
  expect(here({ value, agents_may_read: true })).toMatchObject({ mayReadAll: true, fields: [] })
  // only what is opened can be read or not
  expect(fields({ do: 'encrypt', value: '${input.letter}', fields: ['iban'] })).toEqual([])
})

test('a press takes one field in or out, and "everything" all of them', () => {
  const step = { value: '${input.text}', output: CONTRACT }
  expect(readAgain(here(step)!, 'account')).toEqual(['account'])
  expect(readAgain(here({ ...step, agents_may_read: ['account'] })!, 'account')).toBeUndefined()
  // a whole group is opened up when one of it goes
  expect(readAgain(here({ ...step, agents_may_read: ['contract'] })!, 'contract.until')).toEqual(['contract.number'])
  expect(readAgain(here(step)!, null)).toBe(true)
  expect(readAgain(here({ ...step, agents_may_read: true })!, null)).toBeUndefined()
  expect(readAgain(here({ ...step, agents_may_read: true })!, 'account')).toEqual(['contract.number', 'contract.until', 'lines.amount'])
})

test('what belonged to the choice of before goes with it', () => {
  const step = { kind: 'protect', do: 'decrypt', way: 'openpgp', key: 'north', value: '${input.file}', signed_by: 'north-sign', agents_may_read: true, file_name: 'x.csv' }
  expect(changeProtect(step, { do: 'decrypt' })).toEqual({})
  expect(changeProtect(step, { do: 'encrypt' })).toEqual({ do: 'encrypt', signed_by: undefined, agents_may_read: undefined })
  expect(changeProtect(step, { do: 'sign' })).toEqual({ do: 'sign', signed_by: undefined, agents_may_read: undefined, file_name: undefined })
  expect(changeProtect(step, { way: 'aes-256-gcm' })).toEqual({ way: 'aes-256-gcm', signed_by: undefined })
  const own = { kind: 'protect', do: 'encrypt', way: 'aes-256-gcm', key: 'north', value: '${input.text}', layout: { as: 'hex', order: ['nonce', 'tag', 'text'] }, bound_to: 'x' }
  expect(changeProtect(own, { do: 'decrypt' })).toEqual({ do: 'decrypt' })
  expect(changeProtect(own, { way: 'rsa-oaep-256' })).toEqual({ way: 'rsa-oaep-256', layout: undefined })
  expect(changeProtect(own, { way: 'openpgp' })).toEqual({ way: 'openpgp', layout: undefined, bound_to: undefined })
  // no way does both
  expect(changeProtect(own, { do: 'sign' })).toEqual({ do: 'sign', way: 'hmac-sha256', layout: undefined, bound_to: undefined })
  expect(changeProtect({ ...own, way: undefined }, { do: 'sign' })).toEqual({ do: 'sign', layout: undefined, bound_to: undefined })
  expect(changeProtect({ kind: 'protect' }, { way: 'ed25519' })).toEqual({ way: 'ed25519' })
})
