/** The forms of the events (RTM-8): each has a schema, what was stored once can be read for ever, and what is personal or secret is known. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { RUN_EVENTS, type Json, type JsonObject, type RunEvent } from '../../contracts/index.ts'
import type { RunEventRow, Store } from '../../store/index.ts'
import { CannotDecrypt, decrypt, encrypt, newCaseKey, readRuntimeKeys, unwrapCaseKey, wrapCaseKey } from '../case-keys.ts'
import { areaEventDigest, digestOf, jsonDigest, runEventDigest, type RunEventFacts } from '../digest.ts'
import { BadEvent, checkEvent, emptyPersonal, EVENT_FORMS, personalFieldsOf, withoutPersonal } from '../event-schemas.ts'
import { hideSecrets } from '../hide-secrets.ts'
import { openRow } from '../run-record.ts'
import { EXAMPLES } from './examples.ts'
import { readStored, STORED_CASE_KEY, STORED_SCOPE, storedKeys, type StoredEvent } from './stored.ts'

const stored = (await readStored(join(import.meta.dir, 'stored-events.json')))!
const nameOf = (event: { type: string; v: number }): string => `${event.type} v${event.v}`
const noStore = { load: async (_area: string, kept: { inline: Json }) => kept.inline, objects: null } as unknown as Store
const rowOf = (event: StoredEvent): RunEventRow => ({
  number: event.number,
  key: event.key,
  at: new Date(event.at),
  type: event.type,
  v: event.v,
  actor: event.actor,
  releaseDigest: STORED_SCOPE.releaseDigest,
  details: { inline: event.details },
  ...(event.private ? { private: new Uint8Array(Buffer.from(event.private, 'base64')) } : {}),
  previousDigest: event.previousDigest,
  digest: event.digest,
})

describe('what was stored stays readable', () => {
  test('every type and version has a form, an example and a stored example', () => {
    const namesOf = (types: object): string[] => Object.entries(types).flatMap(([type, versions]: [string, readonly number[]]) => versions.map((v) => nameOf({ type, v })))
    const forms = namesOf(Object.fromEntries(Object.entries(EVENT_FORMS).map(([type, versions]) => [type, Object.keys(versions).map(Number)])))
    expect([...forms].sort()).toEqual(namesOf(RUN_EVENTS).sort())
    expect(EXAMPLES.map(nameOf).sort()).toEqual(forms.sort())
    // a missing one: bun src/record/__tests__/store-examples.ts
    expect(stored.events.map(nameOf).sort()).toEqual(forms.sort())
  })

  for (const event of stored.events) {
    test(`${nameOf(event)} opens as it was written, and its digest is the same`, async () => {
      const caseKey = unwrapCaseKey(storedKeys(), STORED_SCOPE, Buffer.from(stored.wrappedCaseKey, 'base64'))
      expect(Buffer.from(caseKey).equals(STORED_CASE_KEY)).toBe(true)
      const opened = await openRow(noStore, STORED_SCOPE, rowOf(event), caseKey)
      expect(opened.event).toEqual(EXAMPLES.find((example) => nameOf(example) === nameOf(event))!)
      expect(opened.personalDataDeleted).toBeUndefined()
      const row = rowOf(event)
      expect(runEventDigest({ ...STORED_SCOPE, ...row, detailsDigest: jsonDigest(event.details), privateDigest: row.private ? digestOf(row.private) : null })).toBe(event.digest)
      expect(event.previousDigest).toBe(stored.events[event.number - 2]?.digest ?? null)
    })
  }

  test('without the key of the case nothing personal is left, in no field, and the rest is as it was', async () => {
    for (const event of stored.events) {
      const opened = await openRow(noStore, STORED_SCOPE, rowOf(event), null)
      expect(JSON.stringify(opened)).not.toContain('Ada Example')
      expect(Object.fromEntries(Object.entries(opened.event).filter(([field]) => !personalFieldsOf(event.type, event.v).includes(field)))).toEqual(event.details as object)
      expect(opened.personalDataDeleted).toBe(event.private ? true : undefined)
      expect(JSON.stringify(event)).not.toContain('Ada Example')
    }
  })

  test('the digest of an event of an area does not change', () => {
    const event = { areaId: 'finance', number: 2, at: new Date('2026-12-04T10:00:00Z'), actor: { kind: 'person', id: 'person-1' }, type: 'role.given', v: 1, details: { role: 'operator', to: 'person-2' }, previousDigest: 'b'.repeat(64) }
    expect(areaEventDigest(event)).toBe(digestOf(`nexgile.area-event/1\n{"actor":"person","actorId":"person-1","area":"finance","at":"2026-12-04T10:00:00.000Z","details":{"role":"operator","to":"person-2"},"number":2,"previous":"${'b'.repeat(64)}","type":"role.given","v":1}`))
  })

  test('each part of an event is in its digest', () => {
    const facts = { ...STORED_SCOPE, number: 2, key: 'k', at: new Date('2026-12-04T10:00:00Z'), actor: { kind: 'agent', id: 'a' } as RunEventFacts['actor'], type: 'step.started', v: 1, detailsDigest: 'd', privateDigest: null, previousDigest: 'p' }
    const changes: Array<Partial<typeof facts> | { privateDigest: string }> = [
      { areaId: 'sales' }, { runId: 'x' }, { caseId: 'x' }, { releaseDigest: 'x' }, { number: 3 }, { key: 'x' }, { at: new Date('2026-12-04T10:00:00.001Z') }, { actor: { kind: 'person', id: 'a' } }, { actor: { kind: 'agent', id: 'b' } }, { actor: { kind: 'agent', id: 'a', calledBy: 'b' } },
      { type: 'x' }, { v: 2 }, { detailsDigest: 'x' }, { privateDigest: 'x' }, { previousDigest: 'x' },
    ]
    const digests = [facts, ...changes.map((change) => ({ ...facts, ...change }))].map(runEventDigest)
    expect(new Set(digests).size).toBe(changes.length + 1)
    expect(new Set(changes.flatMap((change) => Object.keys(change))).size).toBe(Object.keys(facts).length)
  })
})

describe('the form of an event', () => {
  const asked = EXAMPLES.find((event) => event.type === 'action.asked')!
  const bad = (event: object): string => {
    try {
      checkEvent(event as RunEvent)
    } catch (err) {
      if (err instanceof BadEvent) return err.message
      throw err
    }
    return 'it was taken'
  }

  test('refuses what is missing, too much or no JSON, and never says the value', () => {
    expect(bad({ ...asked, input: undefined })).toContain('input: is not a JSON object')
    expect(bad({ ...asked, input: ['Ada Example'] })).toContain('input: is not a JSON object')
    expect(bad({ ...asked, input: { at: new Date() } })).toContain('input: is not a JSON object')
    expect(bad({ ...asked, input: { amount: Number.NaN } })).toContain('input: is not a JSON object')
    expect(bad({ ...asked, customer: 'Ada Example' })).toContain('customer')
    expect(bad({ ...asked, tool: { kind: 'rule', id: 'x' } })).toContain('tool.kind')
    expect(bad({ ...asked, requestKey: 'x'.repeat(1001) })).toContain('requestKey')
    for (const wrong of [{ ...asked, agentId: { name: 'Ada Example' } }, { ...asked, step: 'Ada Example'.repeat(200) }]) expect(bad(wrong)).not.toContain('Ada')
  })

  test('refuses a type or a version that this program does not know', () => {
    expect(bad({ type: 'action.asked', v: 2 })).toContain('does not know version 2')
    expect(bad({ type: 'toString', v: 1 })).toContain('does not know')
    expect(bad({ type: 'action.asked', v: 'constructor' })).toContain('does not know')
  })

  test('the empty form of the personal fields is allowed by the form', () => {
    for (const example of EXAMPLES) expect(bad({ ...example, ...emptyPersonal(example.type, example.v) })).toBe('it was taken')
    expect(emptyPersonal('approval.decided', 1)).toEqual({ reason: null, decisions: [], saw: '' })
  })

  test('without what is personal, an event has its form and none of the values, and the rest is as it was', () => {
    for (const example of EXAMPLES) {
      const without = withoutPersonal(example)
      expect(bad(without)).toBe('it was taken')
      expect(JSON.stringify(without)).not.toContain('Ada Example')
      const kept = Object.entries(example).filter(([field]) => !personalFieldsOf(example.type, example.v).includes(field))
      expect(without).toMatchObject(Object.fromEntries(kept))
    }
  })

  test('a field with the text of a person or of a system is marked as personal', () => {
    // what every example says about a person has to be in a marked field
    for (const example of EXAMPLES) {
      const open = Object.entries(example).filter(([field]) => !personalFieldsOf(example.type, example.v).includes(field))
      expect([example.type, JSON.stringify(open).includes('Ada Example')]).toEqual([example.type, false])
    }
  })
})

describe('secrets', () => {
  test('are gone from the values, and what only looks like one stays', () => {
    const value: JsonObject = {
      apiKey: 'abc123',
      db_password: 12345678,
      'X-Api-Key': 'abc123',
      clientSecret: 'abc123',
      Authorization: 'Basic abc123',
      nested: [{ token: 'abc123', note: 'call it with Bearer abcdef1234567890' }],
      author: 'person-2',
      authorizedAmount: '300.00',
      keyFields: ['order', '4711'],
      tokens: 512,
      monkey: 'yes',
      isSecret: true,
      password: '',
      key: 'order-4711',
    }
    expect(hideSecrets(value)).toEqual({
      ...value,
      apiKey: '[REDACTED]',
      db_password: '[REDACTED]',
      'X-Api-Key': '[REDACTED]',
      clientSecret: '[REDACTED]',
      Authorization: '[REDACTED]',
      nested: [{ token: '[REDACTED]', note: 'call it with Bearer [REDACTED]' }],
    })
  })

  test('the digests and names of the examples are not taken for secrets', () => {
    for (const example of EXAMPLES) expect(hideSecrets(example as unknown as JsonObject)).toEqual(example as unknown as JsonObject)
  })

  test('a field with the name of a prototype stays a field', () => {
    const value = JSON.parse('{"__proto__":{"password":"abc"},"constructor":"x"}') as JsonObject
    expect(JSON.stringify(hideSecrets(value))).toBe('{"__proto__":{"password":"[REDACTED]"},"constructor":"x"}')
  })

  test('1 MB of text takes less than a second', () => {
    const text = 'The customer wrote: token = none, see https://shop.example/a?b=c. '.repeat(16_000)
    const from = performance.now()
    expect(hideSecrets(text).length).toBeGreaterThan(900_000)
    expect(performance.now() - from).toBeLessThan(1000)
  })
})

describe('the key of a case', () => {
  const key = Buffer.alloc(32, 1).toString('base64')
  const other = Buffer.alloc(32, 2).toString('base64')
  const place = { areaId: 'finance', caseId: 'case-1' }

  test('opens with the key of the Runtime that closed it, also after a newer one came', () => {
    const caseKey = newCaseKey()
    const wrapped = wrapCaseKey(readRuntimeKeys([{ id: 'k1', key }]), place, caseKey)
    const both = readRuntimeKeys([{ id: 'k2', key: other }, { id: 'k1', key }])
    expect(Buffer.from(unwrapCaseKey(both, place, wrapped)).equals(Buffer.from(caseKey))).toBe(true)
    expect(Buffer.from(wrapCaseKey(both, place, caseKey)).toString()).toStartWith('k2\0')
    expect(() => unwrapCaseKey(readRuntimeKeys([{ id: 'k2', key: other }]), place, wrapped)).toThrow('lack the key "k1"')
    // the same name with another key, another case, a changed byte
    expect(() => unwrapCaseKey(readRuntimeKeys([{ id: 'k1', key: other }]), place, wrapped)).toThrow(CannotDecrypt)
    expect(() => unwrapCaseKey(both, { ...place, caseId: 'case-2' }, wrapped)).toThrow(CannotDecrypt)
    const changed = Buffer.from(wrapped)
    changed[changed.length - 1]! ^= 1
    expect(() => unwrapCaseKey(both, place, changed)).toThrow(CannotDecrypt)
  })

  test('the settings are refused when a key is short, missing or there twice, and the message never holds the key', () => {
    expect(() => readRuntimeKeys([])).toThrow('needs a key')
    expect(() => readRuntimeKeys([{ id: 'k1', key }, { id: 'k1', key: other }])).toThrow('there twice')
    expect(() => readRuntimeKeys([{ id: 'K 1', key }])).toThrow('name of a key')
    try {
      readRuntimeKeys([{ id: 'k1', key: 'c2hvcnQ=' }])
      throw new Error('it was taken')
    } catch (err) {
      expect(String(err)).toContain('32 bytes')
      expect(String(err)).not.toContain('c2hvcnQ')
    }
  })

  test('the same text never gives the same bytes, and bytes of another place do not open', () => {
    const caseKey = newCaseKey()
    const text = new TextEncoder().encode('+49 30 1234567')
    const one = encrypt(caseKey, 'a', text)
    expect(Buffer.from(one).equals(Buffer.from(encrypt(caseKey, 'a', text)))).toBe(false)
    expect(new TextDecoder().decode(decrypt(caseKey, 'a', one))).toBe('+49 30 1234567')
    expect(() => decrypt(caseKey, 'b', one)).toThrow(CannotDecrypt)
    expect(() => decrypt(caseKey, 'a', one.subarray(0, 20))).toThrow('not in a form')
  })
})
