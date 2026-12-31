/**
 * "Try it" of a step `protect` (STP-1) on PostgreSQL through platform-api: who may, what comes back in each way, and that nothing of it is kept.
 * Run by `bun run test:platform studio/protect` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { LOCKED_PARTS, PROTECT_DOES, PROTECT_WAYS, SIGNATURE_FORMS, waysFor } from '@nexgile/agent-spec/protect'
import {
  ORG_ROLES, STUDIO_PROTECT_DOES, STUDIO_PROTECT_FORMS, STUDIO_PROTECT_LIMITS, STUDIO_PROTECT_PARTS, STUDIO_PROTECT_WAYS, StudioProject, type StudioProtectStep, StudioProtectTried, type StudioProtectTry,
} from '@nexgile/platform-client'
import { addMember, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const KEY = 'studio.gaps.flw'
let w: OrgsWorld
let c: TwoOrgContext
let project = ''
async function open(isOpen: boolean): Promise<void> {
  await w.t.admin`delete from feature_flags where key = ${KEY}`
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${KEY}, ${{ enabled: isOpen, ...(isOpen && { percent: 100 }) }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
}
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'protecttry')
  await open(true)
  const made = await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/projects`, { title: 'Salaries', files: [] })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  project = StudioProject.parse(made.body).id
}, 120_000)
beforeEach(() => { w.clock.now += 61_000 })
afterAll(() => w?.close(), 60_000)

const SAID = 'Contract 4711, until 31 December 2027, Jörg'
const NORTH: StudioProtectStep = { do: 'encrypt', way: 'aes-256-gcm', key: 'north' }
const send = (step: StudioProtectStep, more: Partial<StudioProtectTry> = {}, who: Person = c.members.A.editor, orgId = c.orgA.id) =>
  w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects/${project}/protect/try`, { step, clear: SAID, file: null, boundTo: null, isInside: false, theirs: null, ...more })
async function tried(step: StudioProtectStep, more: Partial<StudioProtectTry> = {}): Promise<StudioProtectTried> {
  const { status, body, text } = await send(step, more)
  expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioProtectTried.parse(body)
}
const why = async (...args: Parameters<typeof tried>) => (await tried(...args)).problem

test('knows the same names as the package format', () => {
  expect<readonly string[][]>([[...STUDIO_PROTECT_DOES], [...STUDIO_PROTECT_WAYS], [...STUDIO_PROTECT_FORMS].sort(), [...STUDIO_PROTECT_PARTS]]).toEqual([[...PROTECT_DOES], [...PROTECT_WAYS], [...SIGNATURE_FORMS].sort(), [...LOCKED_PARTS]])
})

describe('there and back', () => {
  for (const does of PROTECT_DOES) for (const way of waysFor(does)) test(`${does} with ${way}`, async () => {
    const { problem, made, clear, signature, keys } = await tried({ do: does, way, key: 'north' })
    expect(problem).toBeNull()
    expect(made!.length).toBeGreaterThan(20)
    expect(made).not.toContain('4711')
    expect(clear).toBe(does === 'encrypt' || does === 'decrypt' ? SAID : null)
    expect(signature).toEqual(does === 'encrypt' || does === 'decrypt' ? null : { valid: true, problem: null })
    expect(keys).toHaveLength(1)
    if (does === 'decrypt') expect((await tried({ do: does, way, key: 'north' }, { clear: '', theirs: made })).clear).toBe(SAID)
    if (does === 'check') expect((await tried({ do: does, way, key: 'north' }, { clear: `${SAID}!`, theirs: made })).signature).toEqual({ valid: false, problem: 'changed' })
  })

  test('a file, with the name that it has', async () => {
    const file = Buffer.from(new Uint8Array(50_000).map((_, at) => at % 253)).toString('base64')
    for (const way of ['aes-256-gcm', 'openpgp'] as const) {
      const first = await tried({ do: 'decrypt', way, key: 'north' }, { clear: file, file: 'contract.pdf' })
      expect([first.problem, first.clear === file]).toEqual([null, true])
      expect((await tried({ do: 'decrypt', way, key: 'north' }, { clear: '', file: 'contract.pdf.pgp', theirs: first.made })).clear === file).toBe(true)
      const signature = await tried({ do: 'sign', way: way === 'openpgp' ? way : 'ed25519', key: 'acme' }, { clear: file, file: 'contract.pdf' })
      expect(signature.signature?.valid).toBe(true)
      expect((await tried({ do: 'check', way: way === 'openpgp' ? way : 'ed25519', key: 'acme' }, { clear: file, file: 'contract.pdf', theirs: signature.made })).signature?.valid).toBe(true)
    }
    expect(await why(NORTH, { clear: 'not base64 at all!', file: 'contract.pdf' })).toMatchObject({ code: 'file' })
  })

  test('the layout of a partner, two who sign, and what it belongs to', async () => {
    const own: StudioProtectStep = { ...NORTH, do: 'decrypt', layout: { as: 'hex', order: ['nonce', 'tag', 'text'] } }
    const { made } = await tried(own, { boundTo: 'contract 7' })
    expect(made).toMatch(/^[0-9a-f]+$/)
    expect(await why(own, { boundTo: 'contract 8', theirs: made })).toEqual({ code: 'cannot_open', message: expect.stringContaining('cannot be opened') })
    const { signedBy, keys } = await tried({ do: 'encrypt', way: 'openpgp', key: 'north', more_keys: ['south'], sign_with: 'acme-sign' })
    expect(signedBy).toEqual(['acme-sign'])
    expect(keys.map(({ name, half }) => [name, half])).toEqual([['north', 'private'], ['south', 'private'], ['acme-sign', 'public']])
  })

  test('says the very text of the fields that are signed', async () => {
    const step: StudioProtectStep = { do: 'sign', way: 'hmac-sha256', key: 'north', fields: ['iban', 'person.name'] }
    const clear = JSON.stringify({ person: { name: 'Ada', age: 40 }, amount: 7, iban: 'DE00 0000' })
    const { signed, made } = await tried(step, { clear })
    expect(signed).toBe('{"iban":"DE00 0000","person.name":"Ada"}')
    expect(await tried({ ...step, do: 'check' }, { clear, theirs: made })).toMatchObject({ signature: { valid: true }, signed })
    expect(await why(step, { clear: '[1]' })).toMatchObject({ code: 'no_object' })
    expect(await why(step, { clear: '{"other": 1}' })).toMatchObject({ code: 'no_object', message: expect.stringContaining('iban, person.name') })
  })

  test('says what does not go together, in the words of the check of a package', async () => {
    expect(await why({ do: 'sign', way: 'aes-256-gcm', key: 'north' })).toMatchObject({ code: 'step', message: expect.stringContaining('"aes-256-gcm" encrypts, and signs nothing') })
    expect(await why({ ...NORTH, sign_with: 'acme' })).toMatchObject({ code: 'step' })
    expect(await why(NORTH, { theirs: 'x' })).toMatchObject({ code: 'step' })
    expect(await why({ ...NORTH, do: 'decrypt' }, { theirs: 'x' })).toMatchObject({ code: 'not_locked' })
    expect(await why({ ...NORTH, way: 'rsa-oaep-256', layout: { as: 'base64' } }, { clear: 'x'.repeat(2_000) })).toMatchObject({ code: 'too_large' })
  })
})

describe('who may, and how much', () => {
  test('whoever may change the package, and nobody of another organisation', async () => {
    for (const role of ORG_ROLES) {
      const who = await w.person(uniqueEmail(`protect-${role}`))
      await addMember(w, c.orgA.id, who, role)
      expect([role, (await send(NORTH, {}, who)).status]).toEqual([role, ['owner', 'admin', 'editor'].includes(role) ? 200 : 403])
    }
    expect((await send(NORTH, {}, c.members.B.owner)).status).toBe(404)
    expect((await send(NORTH, {}, c.members.B.owner, c.orgB.id)).status).toBe(404)
  })

  test('nothing while the switch is off', async () => {
    await open(false)
    const { status, body } = await send(NORTH)
    expect([status, body.error.code]).toEqual([403, 'feature_disabled'])
    await open(true)
    expect((await send(NORTH)).status).toBe(200)
  })

  test('exactly the limit, and one byte more', async () => {
    const most = STUDIO_PROTECT_LIMITS.bytes
    expect(await why(NORTH, { clear: 'x'.repeat(most) })).toBeNull()
    expect(await why(NORTH, { clear: 'x'.repeat(most + 1) })).toMatchObject({ code: 'too_large' })
    expect(await why(NORTH, { clear: Buffer.alloc(most).toString('base64'), file: 'zeros.bin' })).toBeNull()
    expect(await why(NORTH, { clear: Buffer.alloc(most + 1).toString('base64'), file: 'zeros.bin' })).toMatchObject({ code: 'too_large' })
    expect((await send(NORTH, { clear: 'x'.repeat(400_000) })).status).toBe(400)
    expect((await send(NORTH, { clear: 'x'.repeat(1_100_000) })).status).toBe(413)
    expect((await send({ ...NORTH, key: 'No Key' })).status).toBe(400)
  })

  test('nothing of it is kept', async () => {
    const mark = 'kfzqt-made-up-mark'
    await tried(NORTH, { clear: mark })
    const tables = await w.t.admin<{ name: string }[]>`select quote_ident(schemaname) || '.' || quote_ident(tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`
    expect(tables.length).toBeGreaterThan(50)
    const found = (await Promise.all(tables.map(async ({ name }) => ((await w.t.admin.unsafe(`select 1 from ${name} t where t::text like '%${mark}%' limit 1`)).length > 0 ? [name] : [])))).flat()
    expect(found).toEqual([])
  })
})
