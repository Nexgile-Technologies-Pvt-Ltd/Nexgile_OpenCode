/** The settings that a customer takes along into a Runtime of their own (RDY-7): their text as they wrote it, with the address of Studio in it, how people sign in, and whose releases may run. */
import { expect, test } from 'bun:test'
import { parse } from 'yaml'
import { settingsToTake } from '../settings.ts'

const studio = { address: 'https://studio.example.com', code: null, keys: [{ name: 'Finance', publicKey: 'made up' }] }
const signIn = { issuer: 'https://sign-in.example.com', clientId: 'agents', clientSecret: 'made-up-secret', groupsClaim: 'groups', scopes: ['openid'], trustAddresses: false, formerly: null }
const take = (settings: string, more: object = {}) => settingsToTake({ settings, secrets: { ERP_KEY: 'made-up-key' }, signIn, studio, ...more })

test('the text stays as it was, with what a Runtime of their own needs too, and no secret', () => {
  const { text, secrets } = take('# mine\nareas:\n  service: { name: Süd, timeZone: UTC } # for now')
  expect(text).toStartWith('# mine\nareas:\n  service: { name: Süd, timeZone: UTC } # for now\n')
  expect(parse(text)).toEqual({
    areas: { service: { name: 'Süd', timeZone: 'UTC' } }, studio: { address: studio.address }, releases: { keys: studio.keys },
    signIn: { issuer: signIn.issuer, clientId: 'agents', groupsClaim: 'groups', scopes: ['openid'], clientSecret: { env: 'SIGN_IN_SECRET' } },
  })
  expect(secrets).toEqual(['ERP_KEY', 'SIGN_IN_SECRET'])
  expect(text).not.toMatch(/made-up-(?:secret|key)/)
  // the services of before go along, and that somebody said they are other people: without a word the next Runtime would not start
  const formerly = [{ issuer: 'https://before.example.com', until: '2027-04-01' }]
  expect(parse(take('areas: {}\n', { signIn: { ...signIn, formerly } }).text).signIn.formerly).toEqual([{ ...formerly[0], people: 'address' }])
  expect(parse(take('areas: {}\n', { signIn: { ...signIn, formerly: [] } }).text).signIn.formerly).toEqual([])
  expect(parse(take('areas: {}\n', { signIn: { ...signIn, trustAddresses: true } }).text).signIn.trustAddresses).toBe(true)
  // a sign-in without a secret names none, and before there is a sign-in nothing is said about it
  expect(take('areas: {}\n', { signIn: { ...signIn, clientSecret: null } }).secrets).toEqual(['ERP_KEY'])
  expect(parse(take('areas: {}\n', { signIn: null }).text)).not.toHaveProperty('signIn')
})

test('the address of Studio goes into their own group, however it is written', () => {
  const here = 'https://studio.example.com'
  for (const [text, becomes] of [
    ['studio:\n  # says it\n  onPages: true\nareas: {}\n', { address: here, onPages: true }],
    ['studio:\n    onPages: true # x\n    orders: [try]\n', { address: here, onPages: true, orders: ['try'] }],
    ['studio: { onPages: true }\n', { address: here, onPages: true }],
    ['studio: {}\n', { address: here }],
    ['studio:\nareas: {}\n', { address: here }],
    ['', { address: here }],
  ] as const) {
    const taken = take(text).text
    expect(parse(taken).studio).toEqual(becomes)
    for (const line of text.split('\n').filter((one) => one.startsWith('  '))) expect(taken).toContain(`${line}\n`)
  }
})
