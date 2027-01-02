/** The forms of the events (RTM-8): each has a schema, what was stored once can be read for ever, and what is personal or secret is known. */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { z } from 'zod'
import { join } from 'node:path'
import { RUN_EVENTS, type Json, type JsonObject, type RunEvent } from '../../contracts/index.ts'
import type { RunEventRow, Store } from '../../store/index.ts'
import { known } from '../../testing/index.ts'
import { CannotDecrypt, decrypt, decryptLarge, encrypt, encryptLarge, newCaseKey, readRuntimeKeys, unwrapCaseKey, wrapCaseKey } from '../case-keys.ts'
import { areaEventDigest, digestOf, jsonDigest, runEventDigest, type RunEventFacts } from '../digest.ts'
import { BadEvent, checkEvent, EVENT_FORMS, hasPersonal, joinPersonal, personalFieldsOf, splitPersonal, withoutPersonal } from '../event-schemas.ts'
import { inTurns, Turns } from '../../clock/index.ts'
import { longestStop } from '../../testing/standstill.ts'
import { hideSecrets, secretsHidden } from '../hide-secrets.ts'
import { openRow } from '../run-record.ts'
import { EXAMPLES } from './examples.ts'
import { formDigests, readStored, STORED_CASE_KEY, STORED_SCOPE, storedKeys, type StoredEvent } from './stored.ts'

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

  test('no version gets a field or a word that it did not have: a version of the Runtime from before would refuse the event, and nobody could open its case there', async () => {
    const before = (await Bun.file(join(import.meta.dir, 'stored-forms.json')).json()) as Record<string, string>
    const now = formDigests()
    // give the event a next version for what is new, and write that only where there is something new, as `database.asked` does. Also a list of words that others use, such as BOX_WAYS, is a part of the form
    expect(Object.keys(before).filter((name) => now[name] !== before[name])).toEqual([])
    // a missing one: bun src/record/__tests__/store-examples.ts
    expect(Object.keys(now).filter((name) => !(name in before))).toEqual([])
  })

  /** Versions that are written beside the newest one, for an event that has nothing of what is new there: so a version of the Runtime from before goes on with its case. */
  const ALSO_WRITTEN: Partial<Record<RunEvent['type'], number>> = { 'run.started': 2, 'memory.used': 1, 'code.ended': 1, 'computer.opened': 1, 'database.asked': 1, 'case.given_out': 1, 'content.checked': 2, 'action.done': 7 }

  test('the Runtime writes only the newest version of each, or the one before it where nothing is new', async () => {
    const src = join(import.meta.dir, '../..')
    const old: string[] = []
    let seen = 0
    for (const folder of [src, join(src, '../../../apps/agent-runtime/src')]) {
      for await (const file of new Glob('**/*.ts').scan(folder)) {
        const path = file.replaceAll('\\', '/')
        // the forms themselves name every version
        if (path.includes('__tests__/') || path === 'contracts/events.ts' || path === 'record/event-schemas.ts') continue
        for (const [, type, v] of (await Bun.file(join(folder, file)).text()).matchAll(/type: '([a-z._]+)',\s*v: (\d+)/g)) {
          const versions = (RUN_EVENTS as Record<string, readonly number[]>)[type!]
          if (!versions) continue
          seen++
          if (Number(v) !== versions.at(-1) && Number(v) !== ALSO_WRITTEN[type as RunEvent['type']]) old.push(`${path}: ${type} v${v}`)
        }
      }
    }
    expect(old).toEqual([])
    expect(seen).toBeGreaterThan(30)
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
      expect(splitPersonal(known(opened.event)).clear).toEqual(event.details as JsonObject)
      expect(opened.personalDataDeleted).toBe(event.private ? true : undefined)
      expect(JSON.stringify(event)).not.toContain('Ada Example')
    }
  })

  test('the digest of an event of an area does not change', () => {
    const event = { areaId: 'finance', number: 2, at: new Date('2026-12-04T10:00:00Z'), actor: { kind: 'person', id: 'person-1' }, type: 'role.given', v: 1, details: { role: 'operator', to: 'person-2' }, previousDigest: 'b'.repeat(64) }
    expect(areaEventDigest(event)).toBe(digestOf(`nexgile.area-event/1\n{"actor":"person","actorId":"person-1","area":"finance","at":"2026-12-04T10:00:00.000Z","details":{"role":"operator","to":"person-2"},"number":2,"previous":"${'b'.repeat(64)}","type":"role.given","v":1}`))
  })

  test('the digest of an event of a run does not change: without a helper and without an access key it has the text from before there were any', () => {
    const facts = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'r'.repeat(64), number: 2, key: 'k', at: new Date('2026-12-04T10:00:00Z'), actor: { kind: 'agent', id: 'a' }, type: 'step.started', v: 1, detailsDigest: 'd', privateDigest: null, previousDigest: 'p' }
    const text = (actor: string): string =>
      `nexgile.run-event/1\n{"actor":"agent",${actor}"area":"finance","at":"2026-12-04T10:00:00.000Z","case":"case-1","details":"d","key":"k","number":2,"previous":"p","private":null,"release":"${'r'.repeat(64)}","run":"run-1","type":"step.started","v":1}`
    expect(runEventDigest(facts)).toBe(digestOf(text('"actorId":"a",')))
    expect(runEventDigest({ ...facts, actor: { kind: 'agent', id: 'a', calledBy: 'lead' } })).toBe(digestOf(text('"actorCalledBy":"lead","actorId":"a",')))
    expect(runEventDigest({ ...facts, actor: { kind: 'agent', id: 'a', key: 'key-1' } })).toBe(digestOf(text('"actorId":"a","actorKey":"key-1",')))
  })

  test('each part of an event is in its digest', () => {
    const facts = { ...STORED_SCOPE, number: 2, key: 'k', at: new Date('2026-12-04T10:00:00Z'), actor: { kind: 'agent', id: 'a' } as RunEventFacts['actor'], type: 'step.started', v: 1, detailsDigest: 'd', privateDigest: null, previousDigest: 'p' }
    const changes: Array<Partial<typeof facts> | { privateDigest: string }> = [
      { areaId: 'sales' }, { runId: 'x' }, { caseId: 'x' }, { releaseDigest: 'x' }, { number: 3 }, { key: 'x' }, { at: new Date('2026-12-04T10:00:00.001Z') }, { actor: { kind: 'person', id: 'a' } }, { actor: { kind: 'agent', id: 'b' } }, { actor: { kind: 'agent', id: 'a', calledBy: 'b' } },
      // the access key of an agent of another kit, which is not the same as a helper that was asked by an agent of this name
      { actor: { kind: 'agent', id: 'a', key: 'b' } }, { actor: { kind: 'agent', id: 'a', key: 'c' } }, { actor: { kind: 'agent', id: 'a', calledBy: 'b', key: 'b' } },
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

  test('the two halves of an event are the whole one again, and the one that stays has nothing of the other', () => {
    for (const example of EXAMPLES) {
      const { clear, personal } = splitPersonal(example)
      expect(joinPersonal(clear, personal)).toEqual(example)
      expect(Object.keys(personal).every((place) => personalFieldsOf(example.type, example.v).includes(place.replace(/\[\d+\]/g, '[]')))).toBe(true)
      expect(JSON.stringify(clear)).not.toContain('Ada Example')
    }
    const failed = { type: 'run.finished', v: 2, result: 'failed', output: null, problem: { code: 'no_answer', by: 'system', message: 'Ada Example is unknown', details: { by: 'system', name: 'Ada Example' } }, costUsd: '0' } as const
    expect(splitPersonal(failed)).toEqual({ clear: { type: 'run.finished', v: 2, result: 'failed', problem: { code: 'no_answer', by: 'system' }, costUsd: '0' }, personal: { output: null, 'problem.message': 'Ada Example is unknown', 'problem.details': { by: 'system', name: 'Ada Example' } } })
    expect(splitPersonal({ ...failed, result: 'done', problem: null }).personal).toEqual({ output: null })
  })

  test('an event whose personal data was deleted has the emptiest value in each field that its form allows', () => {
    expect(joinPersonal({ type: 'approval.decided', v: 1, approvalId: 'a', requestKey: 'r', result: 'given', people: ['p'], askedBy: 'rule' }, null)).toMatchObject({ reason: null, decisions: [], saw: '' })
    // the words are there and empty, and the details are not
    expect(joinPersonal({ type: 'action.refused', v: 2, requestKey: 'r', problem: { code: 'no', by: 'system' }, allowedBy: [] }, null)).toEqual({ type: 'action.refused', v: 2, requestKey: 'r', problem: { code: 'no', by: 'system', message: '' }, allowedBy: [] })
    expect(joinPersonal({ type: 'run.finished', v: 2, result: 'done', problem: null, costUsd: '0' }, null)).toEqual({ type: 'run.finished', v: 2, result: 'done', output: null, problem: null, costUsd: '0' })
  })

  test('in the newest version of each event, no field takes a text of any length or any value and is not marked', () => {
    // names, codes and places are shorter than this, and what a person or a system says is not
    const LONG = 'x'.repeat(5_000)
    const open: string[] = []
    const walk = (schema: z.ZodType, way: string, marked: readonly string[], put: (place: string) => void): void => {
      if (marked.includes(way)) return
      if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional) return walk(schema.unwrap() as z.ZodType, way, marked, put)
      if (schema instanceof z.ZodObject) return Object.entries(schema.shape).forEach(([part, one]) => walk(one as z.ZodType, way === '' ? part : `${way}.${part}`, marked, put))
      if (schema instanceof z.ZodArray) return walk(schema.element as z.ZodType, `${way}[]`, marked, put)
      if (schema instanceof z.ZodUnion) return schema.options.forEach((one) => walk(one as z.ZodType, way, marked, put))
      if (schema instanceof z.ZodTuple) return schema.def.items.forEach((one) => walk(one as z.ZodType, `${way}[]`, marked, put))
      if (schema instanceof z.ZodRecord) return [schema.keyType, schema.valueType].forEach((one) => walk(one as z.ZodType, `${way}{}`, marked, put))
      if ([LONG, [LONG], { any: LONG }].some((wrong) => schema.safeParse(wrong).success)) put(way)
    }
    for (const [type, versions] of Object.entries(EVENT_FORMS)) {
      const v = Math.max(...Object.keys(versions).map(Number))
      walk((versions as Record<number, z.ZodType>)[v]!, '', personalFieldsOf(type, v), (place) => open.push(`${type} v${v}: ${place}`))
    }
    expect([...new Set(open)]).toEqual([
      // that no release of a package fits, with its name and its range
      'run.started v3: uses[].problem',
      // the connectors write the notes themselves, and they never quote an answer (docs/agents/gateway.md)
      'action.done v8: notes[]',
      // the steps of a query, with a number in the place of each value
      'database.asked v2: brief',
      // the rule as the area has written it
      'content.checked v3: checks[].judged.rule',
    ])
  })

  test('a part of each one of a list goes with the personal data too, and an event without such a list has nothing that could go', () => {
    const checked = EXAMPLES.find(({ type, v }) => type === 'content.checked' && v === 2)! as Extract<RunEvent, { type: 'content.checked' }>
    expect(personalFieldsOf('content.checked', 2)).toEqual(['checks[].reason', 'checks[].judged.sentence', 'checks[].judged.words'])
    const { clear, personal } = splitPersonal(checked)
    expect(personal).toEqual({
      'checks[0].reason': 'It names Ada Example.', 'checks[1].reason': 'Ada Example wants 40 percent off.', 'checks[2].reason': null,
      'checks[1].judged.sentence': 'Ada Example gets 40 percent off.', 'checks[1].judged.words': 'Ada Example gets 40 percent off',
    })
    expect(clear['checks']).toEqual([{ check: 'company-check', says: 'note' }, { check: 'Discounts, large ones', says: 'ask', judged: { question: null, rule: 'Nobody offers or asks for more than 20 percent off.', sets: ['orders'], severity: 'high', path: '/letter', asks: 'finance-lead' } }, { check: 'company-check-2', says: 'refuse', isAway: true }])
    // the places are there and empty: which rule it was, how bad it is and what followed stays
    expect(joinPersonal(clear, null)).toEqual({
      ...checked, checks: [{ ...checked.checks![0]!, reason: null }, { ...checked.checks![1]!, reason: null, judged: { ...checked.checks![1]!.judged!, sentence: '', words: null } }, checked.checks![2]!],
    })
    const { checks: _, ...without } = checked
    expect([checked, { ...checked, checks: [] }, without].map(hasPersonal)).toEqual([true, false, false])
    // a field of the event itself and a part of an object always count: such an event has its second half
    expect(hasPersonal({ type: 'run.finished', v: 2, result: 'done', problem: null, costUsd: '0' } as unknown as RunEvent)).toBe(true)
  })

  test('what the first version of a check has left in the open stays in the record, and is for nobody who may not read it or after the personal data was deleted', async () => {
    const { v: _, ...checked } = EXAMPLES.find(({ type, v }) => type === 'content.checked' && v === 2)! as Extract<RunEvent, { type: 'content.checked' }>
    const old = { ...checked, v: 1 } as RunEvent
    expect(splitPersonal(old)).toEqual({ clear: old as unknown as JsonObject, personal: {} })
    expect(hasPersonal(old)).toBe(true)
    expect(JSON.stringify(withoutPersonal(old))).not.toContain('Ada Example')
    expect(withoutPersonal(old)).toEqual({ ...withoutPersonal({ ...old, v: 2 } as RunEvent), v: 1 } as RunEvent)
    const row = { ...rowOf(stored.events.find(({ type, v }) => type === 'content.checked' && v === 1)!), details: { inline: old as unknown as Json } } as RunEventRow
    expect(await openRow(noStore, STORED_SCOPE, row, STORED_CASE_KEY)).toMatchObject({ event: old })
    const gone = await openRow(noStore, STORED_SCOPE, row, null)
    expect([gone.personalDataDeleted, gone.event]).toEqual([true, withoutPersonal(old)])
  })

  test('without what is personal, an event has its form and none of the values, and the rest is as it was', () => {
    for (const example of EXAMPLES) {
      const without = withoutPersonal(example)
      expect(bad(without)).toBe('it was taken')
      expect(JSON.stringify(without)).not.toContain('Ada Example')
      expect(splitPersonal(without).clear).toEqual(splitPersonal(example).clear)
    }
  })

  test('a field with the text of a person or of a system is marked as personal', () => {
    // what every example says about a person has to be in a marked field
    for (const example of EXAMPLES) expect([example.type, JSON.stringify(splitPersonal(example).clear).includes('Ada Example')]).toEqual([example.type, false])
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

  test('goes too when it lies deeper, under a plural, or beside its name in a list of fields', () => {
    const hidden = '[REDACTED]'
    const cases: Array<[Json, Json]> = [
      [{ password: ['a', 'b'] }, { password: [hidden, hidden] }],
      [{ password: { value: 'a', isSet: true, digits: 1234 } }, { password: { value: hidden, isSet: true, digits: hidden } }],
      [{ passwords: ['a'] }, { passwords: [hidden] }],
      [{ apiKeys: { shop: 'a', none: null } }, { apiKeys: { shop: hidden, none: null } }],
      [{ tokens: 'a' }, { tokens: hidden }],
      [{ refresh_tokens: [{ of: 'a' }] }, { refresh_tokens: [{ of: hidden }] }],
      [{ name: 'password', value: 'a' }, { name: 'password', value: hidden }],
      [[{ Key: 'X-Api-Key', Value: 'a' }, { key: 'Content-Type', value: 'text/plain' }], [{ Key: 'X-Api-Key', Value: hidden }, { key: 'Content-Type', value: 'text/plain' }]],
      [{ header: 'Set-Cookie', values: ['a=b', 'c=d'] }, { header: 'Set-Cookie', values: [hidden, hidden] }],
      [{ credentials: { user: 'a', pass: 'b' } }, { credentials: { user: hidden, pass: hidden } }],
      [{ pass: 'a' }, { pass: hidden }],
      [{ password_confirmation: 'a', 'password-hash': 'b', newPassword: 'c' }, { password_confirmation: hidden, 'password-hash': hidden, newPassword: hidden }],
      [['Accept: text/html', 'Cookie: session=abc; theme=dark'], ['Accept: text/html', `Cookie: ${hidden}`]],
      ['GET / HTTP/1.1\nset-cookie: id=abc; HttpOnly\nAccept: */*', `GET / HTTP/1.1\nset-cookie: ${hidden}\nAccept: */*`],
    ]
    for (const [value, without] of cases) expect(hideSecrets(value)).toEqual(without)
  })

  test('what only sounds like a secret stays', () => {
    const value: JsonObject = {
      author: 'person-2', authorizedAmount: '300.00', tokensUsed: 512, tokens: { input: 512, output: 80 }, maxTokens: 4096, pass: 3, bypass: 'gate 2', secretary: 'Mia Member', passwordChangedAt: '2026-12-04',
      hasPassword: true, name: 'order', value: 'open', fields: [{ name: 'colour', value: 'red' }, { name: 'tokens', value: 12 }], order: 'Cookies: 3 packs\nCookie: chocolate', keys: ['4711'], passengers: ['a'], passport: 'x',
    }
    expect(hideSecrets(value)).toEqual(value)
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

  test('a large event is looked at in pieces of time, and nothing in it is missed', async () => {
    const value = Array.from({ length: 40_000 }, (_, i) => ({ id: `inv-${i}`, note: i % 1_000 === 0 ? 'password=Qx7ppK' : `Main Street ${i}`, ...(i % 1_000 === 1 && { apiKey: 'Qx7ppK' }) }))
    let hidden: Json = null
    const stopped = await longestStop(async () => {
      hidden = await inTurns(secretsHidden(value), new Turns())
    })
    expect(Bun.deepEquals(hidden, hideSecrets(value))).toBe(true)
    expect([JSON.stringify(hidden).includes('Qx7ppK'), JSON.stringify(hidden).split('[REDACTED]').length - 1]).toEqual([false, 80])
    // 11 ms on a quiet machine, and about 100 in one piece
    expect(stopped).toBeLessThan(250)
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

  test('what is encrypted beside the program has the same form: each way opens what the other one made, and neither opens anything else', async () => {
    const caseKey = newCaseKey()
    for (const size of [0, 1, 15, 16, 17, 1024 * 1024]) {
      const clear = new Uint8Array(size).map((_, i) => i % 251)
      const [here, beside] = [encrypt(caseKey, 'a', clear), await encryptLarge(caseKey, 'a', clear)]
      expect(beside.length).toBe(here.length)
      for (const opened of [decrypt(caseKey, 'a', beside), await decryptLarge(caseKey, 'a', here), await decryptLarge(caseKey, 'a', beside)]) expect(Buffer.from(opened).equals(Buffer.from(clear))).toBe(true)
      expect(Buffer.from(beside).equals(Buffer.from(await encryptLarge(caseKey, 'a', clear)))).toBe(false)
      const changed = new Uint8Array(beside)
      changed[changed.length - 1]! ^= 1
      const cannot = (opening: Promise<unknown>) => expect(opening).rejects.toThrow(CannotDecrypt)
      await cannot(decryptLarge(caseKey, 'a', changed))
      await cannot(decryptLarge(caseKey, 'b', beside))
      await cannot(decryptLarge(newCaseKey(), 'a', beside))
      await cannot(decryptLarge(caseKey, 'a', beside.subarray(0, 28)))
      await cannot(decryptLarge(caseKey, 'a', new Uint8Array([2, ...beside.subarray(1, 40)])))
    }
  })
})
