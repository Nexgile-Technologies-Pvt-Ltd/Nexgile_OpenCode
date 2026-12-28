/** The page asks for a secret before there are settings to ask the Runtime about. What it reads from the description is what the Runtime takes later. */
import { expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { exampleSettings, secretsOfWay, waysOf } from '@nexgile/agent-connectors/settings'
import type { JsonObject } from '../../../contracts/index.ts'
import { partsOf } from '../../index.ts'

const each = Object.values(APPS).flatMap((app) => waysOf(app).map((way) => ({ app, way })))

test('there are systems with a key, with a program, with a certificate, and with an account of the area and of each person', () => {
  expect([...new Set(each.map(({ way }) => way))].sort()).toEqual(expect.arrayContaining(['area', 'certificate', 'key', 'person', 'program']))
})
for (const { app, way } of each) {
  test(`${app.id}, ${way}`, () => {
    expect(secretsOfWay(app, way)).toEqual(partsOf({ kind: 'app', settings: { ...exampleSettings(app, way) } as unknown as JsonObject }))
  })
}
test('a service account signs with the key in its file, and a certificate stands beside the key where the system reads its number', () => {
  const of = (sign_in: object, way: 'certificate' | 'service_account') => secretsOfWay({ sign_in } as unknown as Parameters<typeof secretsOfWay>[0], way).map(({ name }) => name)
  expect(of({ service_account: {} }, 'service_account')).toEqual(['key', 'key_password'])
  expect(of({ certificate: { certificate_as: 'x5t#S256' } }, 'certificate')).toEqual(['certificate', 'key', 'key_password'])
})
test('a program that shows a certificate or signs with its key has no word for a secret', () => {
  const of = (client_in: string | undefined) => secretsOfWay({ sign_in: { program: { client_in } } } as unknown as Parameters<typeof secretsOfWay>[0], 'program').map(({ name }) => name)
  expect([of('header'), of('body'), of(undefined)]).toEqual([['secret'], ['secret'], ['secret']])
})
