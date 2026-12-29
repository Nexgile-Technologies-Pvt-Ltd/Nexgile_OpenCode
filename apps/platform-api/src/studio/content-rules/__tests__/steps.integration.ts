/**
 * SAF-1 on PostgreSQL: somebody writes a version of the organisation's content rules, somebody else approves it, and it is signed. Who may do
 * what, what happens when two people are at it at once, and what nobody gets to see. Run by `bun run test:platform studio/content-rules/__tests__/steps`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync, sign as signWithNode, type KeyObject } from 'node:crypto'
import { changesOfRules, type OrganizationRules, readRulesFile, verifyRules } from '@nexgile/agent-spec/content-rules'
import { ORG_ROLES, STUDIO_CONTENT_RULES_LIMITS as L, STUDIO_CONTENT_RULES_ROUTES, StudioContentRulesAt, StudioContentRulesList, StudioContentRulesStatement, StudioSigning } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { closePackageReading } from '../../reading/index.ts'
import { rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)

let s: RulesWorld
let A: RulesWorld['A']
beforeAll(async () => {
  s = await rulesWorld('rules-steps')
  A = s.A
  await s.r.haveKey()
})
beforeEach(() => s.empty())
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.close()
})

const NOBODY = '00000000-0000-7000-8000-000000000000'
const db = () => s.r.m.w.t.admin
const states = async (): Promise<Array<{ number: number; state: string }>> => [...(await db()`select number, state from studio_content_rules order by number`)]
const orgA = () => s.r.m.c.orgA
const NAMES: OrganizationRules = { content: { places: { to_model: { iban: 'hide', email: 'hide' } } } }
const STRICTER: OrganizationRules = { content: { places: { to_model: { iban: 'refuse', email: 'hide' } } }, models: { names: ['claude-*'] } }
const SECRET: OrganizationRules = {
  content: {
    own: [
      { name: 'Names of projects', words: ['Falcon-Seven', 'Kestrel-Nine'], then: 'refuse', secret: true },
      { name: 'Numbers of contracts', pattern: 'CONTRACT-[0-9]{6}', then: 'hide' },
    ],
  },
}
const idOfDraft = async () => ({ id: (await s.draft()).id })
const audit = async () => ((await db()`select action, actor_id, details from audit_events where org_id = ${orgA().id} and action like 'studio.rules.%' order by occurred_at, id`) as Array<{ action: string; actor_id: string; details: unknown }>)

/** An Editor who may approve releases, until they leave. */
async function approver(): Promise<Person> {
  const kim = await s.r.m.w.signIn(`kim-${crypto.randomUUID().slice(0, 8)}@a.test`)
  await addMember(s.r.m.w, orgA().id, kim, 'editor')
  await db()`update memberships set studio_approver = true where user_id = ${kim.userId}`
  return kim
}
const leaves = (who: Person) => db()`delete from memberships where user_id = ${who.userId}`

describe('who may do what', () => {
  type Row = { method: string; rest: string; body?: object; ok: number; may: 'all' | 'write' | 'approve'; before?: () => Promise<unknown> }
  const asked = async () => {
    await s.save(STRICTER, A.bea)
    await s.step(A.bea, 'ask')
  }
  const CALLS: Record<keyof typeof STUDIO_CONTENT_RULES_ROUTES, Row> = {
    'studio.contentRules.page': { method: 'GET', rest: '', ok: 200, may: 'all' },
    'studio.contentRules.versions': { method: 'GET', rest: '/versions', ok: 200, may: 'all' },
    'studio.contentRules.version': { method: 'GET', rest: '/versions/1', ok: 200, may: 'all' },
    'studio.contentRules.file': { method: 'GET', rest: '/versions/1/file', ok: 200, may: 'write' },
    'studio.contentRules.save': { method: 'PUT', rest: '/draft', body: { draft: null, newest: 1, rules: STRICTER }, ok: 200, may: 'write' },
    'studio.contentRules.goBack': { method: 'POST', rest: '/draft/back', body: { to: 1 }, ok: 409, may: 'write' },
    'studio.contentRules.discard': { method: 'POST', rest: '/draft/discard', body: {}, ok: 200, may: 'write', before: () => s.save(STRICTER) },
    'studio.contentRules.ask': { method: 'POST', rest: '/draft/ask', body: { words: 'Because.' }, ok: 200, may: 'write', before: () => s.save(STRICTER, A.bea) },
    'studio.contentRules.withdraw': { method: 'POST', rest: '/draft/withdraw', body: {}, ok: 200, may: 'write', before: asked },
    'studio.contentRules.approve': { method: 'POST', rest: '/draft/approve', body: { words: 'Yes.' }, ok: 200, may: 'approve', before: asked },
    'studio.contentRules.refuse': { method: 'POST', rest: '/draft/refuse', body: { words: 'No.' }, ok: 200, may: 'approve', before: asked },
    'studio.contentRules.statement': { method: 'GET', rest: '/draft/statement', ok: 404, may: 'write' },
    'studio.contentRules.sign': { method: 'POST', rest: '/draft/sign', body: { keyId: NOBODY }, ok: 409, may: 'write', before: () => s.save(STRICTER) },
  }
  /** Every step names the draft that is there. */
  const bodyOf = async ({ rest, body }: Row): Promise<object | undefined> => {
    if (!body || !/draft\/(?!back)/.test(rest)) return body
    const { draft } = await s.page()
    const { id, revision } = draft?.version ?? { id: NOBODY, revision: 1 }
    return { id, ...(!rest.endsWith('sign') && { revision }), ...body }
  }
  for (const [route, call] of Object.entries(CALLS) as Array<[keyof typeof CALLS, Row]>) {
    test(`${route}: each role, another organisation 404, signed out 401`, async () => {
      expect(STUDIO_CONTENT_RULES_ROUTES[route].method).toBe(call.method as never)
      for (const role of ORG_ROLES) {
        await s.empty()
        await s.signed(NAMES)
        await call.before?.()
        const body = await bodyOf(call)
        const before = await db()`select id, state, revision from studio_content_rules order by number`
        const foreign = await s.call(s.r.m.c.members.B[role], call.method, call.rest, body)
        expect([role, 'of B', foreign.status, foreign.body?.error?.code]).toEqual([role, 'of B', 404, 'not_found'])
        const may = call.may === 'all' || role === 'owner' || role === 'admin'
        const who = await s.r.fresh(A[role])
        if (!may) {
          expect([role, ...(await s.refused(s.call(who, call.method, call.rest, body)))]).toEqual([role, 403, 'forbidden', null])
          expect(await db()`select id, state, revision from studio_content_rules order by number`).toEqual(before)
          continue
        }
        const answer = await s.call(who, call.method, call.rest, body)
        expect([role, answer.status, answer.text.slice(0, 500)]).toEqual([role, call.ok, expect.any(String)])
      }
      expect((await s.call(null, call.method, call.rest, await bodyOf(call))).status).toBe(401)
    })
  }

  test('an Editor who may approve releases approves the rules too, and writes none', async () => {
    const kim = await approver()
    expect(await s.refused(s.call(kim, 'PUT', '/draft', { draft: null, newest: null, rules: NAMES }))).toEqual([403, 'forbidden', null])
    await s.save(SECRET)
    await s.step(A.admin, 'ask')
    // who approves has to read what they approve
    expect(JSON.stringify((await s.page(kim)).draft!.rules)).toContain('Falcon-Seven')
    expect(await s.page(kim)).toMatchObject({ mayWrite: false, mayNotReview: null })
    const { newest } = await s.step(kim, 'approve')
    expect(newest!.version).toMatchObject({ number: 1, state: 'signed', approved: { by: { id: kim.userId } } })
    await leaves(kim)
  })

  test('approving and signing need a sign-in of the last 15 minutes, and writing does not', async () => {
    const olivia = await s.r.fresh(A.owner)
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    s.r.m.w.clock.now += (L.recentMinutes + 1) * 60_000
    expect(await s.refused(s.call(olivia, 'POST', '/draft/approve', { ...await s.draft(), words: 'Yes.' }))).toEqual([401, 'reauth_required', null])
    expect((await s.page()).draft!.version.state).toBe('asked')
    expect(await s.refused(s.call(olivia, 'POST', '/draft/sign', { ...await idOfDraft(), keyId: NOBODY }))).toEqual([401, 'reauth_required', null])
    await s.step(olivia, 'refuse')
    await s.save(STRICTER, olivia)
  })

  test('behind its switch: while it is off, nothing of it is there', async () => {
    await s.signed(NAMES)
    const source = staticFlagSource()
    source.rows.set('studio.enabled', { enabled: true, percent: 100 })
    const flags = new FlagService({ env: 'test', source, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger })
    await flags.start()
    const app = s.r.m.w.app({ deps: { flags } })
    for (const call of Object.values(CALLS)) {
      const { method, rest } = call
      const { status, body: answer } = await app.call(A.owner, method, `/api/v1/orgs/${orgA().id}/studio/content-rules${rest}`, await bodyOf(call))
      expect([rest, status, answer.error.code]).toEqual([rest, 403, 'feature_disabled'])
    }
    expect((await s.page()).newest!.version.number).toBe(1)
  })
})

describe('from the first word to the signature', () => {
  test('one writes, another one approves, and the file is right for somebody who has only the public key', async () => {
    expect(await s.page(A.viewer)).toMatchObject({ newest: null, draft: null, runtimes: [], isPersonal: false, mayWrite: false, key: { heldBy: 'studio' }, mayNotReview: null })
    const written = await s.save(NAMES)
    expect(written).toMatchObject({ newest: null, mayWrite: true, mayNotReview: 'edited_by_you', draft: { hasHidden: false, since: null, moreChanges: 0, rules: NAMES, version: { number: 1, state: 'draft', revision: 1, id: expect.any(String), backTo: null, asked: null, writers: [{ id: A.admin.userId }] } } })
    expect(written.draft!.changes).toEqual([
      { part: 'kind', what: 'iban', place: 'to_model', before: null, after: 'hide' },
      { part: 'kind', what: 'email', place: 'to_model', before: null, after: 'hide' },
    ])
    // Olivia, Bea and nobody else could approve it
    expect(written.approvers).toBe(2)
    const asked = await s.step(A.admin, 'ask', { words: 'Bank details never leave us.' })
    expect(asked.draft!.version).toMatchObject({ state: 'asked', asked: { by: { id: A.admin.userId }, words: 'Bank details never leave us.' } })
    expect(await s.page(A.viewer)).toMatchObject({ mayNotReview: 'role' })
    const olivia = await s.r.fresh(A.owner)
    expect((await s.page(olivia)).mayNotReview).toBeNull()
    const { newest, draft } = await s.step(olivia, 'approve', { words: 'I looked at both.' })
    expect(draft).toBeNull()
    expect(newest!.version).toMatchObject({ number: 1, state: 'signed', approved: { by: { id: A.owner.userId }, words: 'I looked at both.' }, signed: { by: { id: A.owner.userId }, key: 'Acme releases', digest: expect.stringMatching(/^[0-9a-f]{64}$/) } })

    const file = await s.file(1, A.admin)
    expect(file.length).toBe(newest!.version.signed!.bytes)
    const { key } = await s.r.key()
    const read = await verifyRules(file, { keys: [{ name: 'Acme', public_key: key!.publicKey, state: 'active' }], now: new Date(s.r.m.w.clock.now), has: null })
    if (!read.ok) throw new Error(read.message)
    expect(read.version).toMatchObject({
      organization: { id: orgA().id }, number: 1, digest: newest!.version.signed!.digest, reason: 'Bank details never leave us.', rules: NAMES,
      written_by: [`person:${A.admin.email}`], approved_by: `person:${A.owner.email}`, notKnown: [],
    })
    // with another key it is nothing
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) as string
    expect(await verifyRules(file, { keys: [{ name: 'Acme', public_key: other, state: 'active' }], now: new Date(s.r.m.w.clock.now), has: null })).toMatchObject({ ok: false })
  })

  test('the next version says what is different from the one before', async () => {
    await s.signed(NAMES)
    const second = await s.signed(STRICTER)
    expect(second).toMatchObject({ since: 1, version: { number: 2 } })
    expect(second.changes).toEqual([
      { part: 'kind', what: 'iban', place: 'to_model', before: 'hide', after: 'refuse' },
      { part: 'model', what: 'claude-*', before: null, after: expect.any(String) },
    ])
    const list = StudioContentRulesList.parse((await s.call(A.viewer, 'GET', '/versions')).body)
    expect(list.versions.map(({ number }) => number)).toEqual([2, 1])
    expect(StudioContentRulesList.parse((await s.call(A.viewer, 'GET', '/versions?limit=1')).body)).toMatchObject({ versions: [{ number: 2 }], next: 2 })
    expect(StudioContentRulesList.parse((await s.call(A.viewer, 'GET', '/versions?limit=1&before=2')).body)).toMatchObject({ versions: [{ number: 1 }], next: null })
    expect(StudioContentRulesAt.parse((await s.call(A.viewer, 'GET', '/versions/1')).body)).toMatchObject({ rules: NAMES, since: null, version: { state: 'signed' } })
    for (const none of ['3', '0', 'x']) expect([none, (await s.call(A.viewer, 'GET', `/versions/${none}`)).status]).toEqual([none, none === '3' ? 404 : 400])
  })

  test('everybody who wrote in it is out, and so is whoever asked: also through the API', async () => {
    const kim = await approver()
    await s.save(NAMES, A.admin)
    await s.save(STRICTER, A.owner)
    const { draft } = await s.step(A.bea, 'ask')
    expect(draft!.version.writers.map((one) => one.id)).toEqual([A.owner.userId, A.admin.userId])
    for (const [who, why] of [[A.admin, 'edited_by_you'], [A.owner, 'edited_by_you'], [A.bea, 'asked_by_you']] as const) {
      const now = await s.r.fresh(who)
      expect(await s.page(now)).toMatchObject({ mayNotReview: why, approvers: 1 })
      expect(await s.refused(s.call(now, 'POST', '/draft/approve', { ...await s.draft(), words: 'Yes.' }))).toEqual([403, 'forbidden', 'edited_by_you'])
    }
    expect(await states()).toEqual([{ number: 1, state: 'asked' }])
    expect((await s.step(kim, 'approve')).newest!.version.number).toBe(1)
    await leaves(kim)
  })

  test('whoever changes it more than once is named once, and whoever changed it last stands first', async () => {
    for (const [then, who] of [['hide', A.admin], ['ask', A.bea], ['refuse', A.admin]] as const) await s.save({ content: { places: { to_model: { iban: then } } } }, who)
    expect((await s.page()).draft!.version.writers.map(({ id }) => id)).toEqual([A.admin.userId, A.bea.userId])
  })
  test('the page says how many others could approve what this person would write, and that a draft is not asked for yet', async () => {
    // Olivia, Adam and Bea may approve; whoever writes the next version is none of them
    expect([(await s.page(A.admin)).approvers, (await s.page(A.viewer)).approvers]).toEqual([2, 3])
    await s.save(NAMES, A.admin)
    expect(await s.page(A.owner)).toMatchObject({ mayNotReview: 'not_open', draft: { version: { state: 'draft' } } })
    await s.step(A.admin, 'ask')
    expect(await s.page(A.owner)).toMatchObject({ mayNotReview: null })
    await s.step(await s.r.fresh(A.owner), 'refuse')
    expect(await s.page(A.owner)).toMatchObject({ mayNotReview: 'not_open' })
  })

  test('of more differences than a page shows it says how many more there are', async () => {
    const many = (what: string, length: number) => Array.from({ length }, (_, at) => `${what}-${at}`)
    const about = (what: string) => ({
      models: { names: many(`model-${what}`, 200) },
      content: {
        own: many(`List ${what}`, 50).map((name) => ({ name, words: [name], then: 'hide' })),
        topics: many(`Subject ${what}`, 20).map((name) => ({ name, about: 'Something that nobody wants to hear about', then: 'note' })),
      },
    }) as OrganizationRules
    await s.signed(about('one'))
    const { draft } = await s.save(about('two'))
    const all = changesOfRules(about('one'), about('two')).length
    expect(all).toBeGreaterThan(L.changes)
    expect([draft!.changes.length, draft!.moreChanges]).toEqual([L.changes, all - L.changes])
  })

  test('nobody asks when nobody else could say yes', async () => {
    await s.save(NAMES, A.admin)
    await s.save(STRICTER, A.owner)
    // Bea wrote nothing yet, but whoever asks does not say yes either
    expect(await s.conflict(s.call(A.bea, 'POST', '/draft/ask', { ...await s.draft(), words: 'x' }))).toMatchObject({ reason: 'nobody_else' })
    await s.save({ ...STRICTER, models: { names: ['gpt-*'] } }, A.bea)
    expect(await s.conflict(s.call(A.bea, 'POST', '/draft/ask', { ...await s.draft(), words: 'x' }))).toMatchObject({ reason: 'nobody_else' })
  })

  test('a personal space: one may write, and nobody can approve', async () => {
    const ada = await s.r.m.w.signIn(`ada-${Date.now().toString(36)}@example.test`)
    const space = (await s.r.m.w.call(ada, 'POST', '/api/v1/me/personal-space')).body.org.id as string
    expect((await s.call(ada, 'GET', '', undefined, space)).body).toMatchObject({ isPersonal: true, approvers: 0, key: null })
    const { body } = await s.call(ada, 'PUT', '/draft', { draft: null, newest: null, rules: NAMES }, space)
    expect(body).toMatchObject({ mayNotReview: 'personal_space', draft: { version: { number: 1 } } })
    const seen = { id: body.draft.version.id, revision: 1 }
    // nothing can be signed there either
    expect(await s.conflict(s.call(ada, 'POST', '/draft/ask', { ...seen, words: 'x' }, space))).toMatchObject({ reason: 'no_key' })
  })

  test('a version that says nothing new is none', async () => {
    expect(await s.conflict(s.call(A.admin, 'PUT', '/draft', { draft: null, newest: null, rules: {} }))).toMatchObject({ reason: 'no_change', message: 'This says nothing yet.' })
    await s.signed(NAMES)
    expect(await s.conflict(s.call(A.admin, 'PUT', '/draft', { draft: null, newest: 1, rules: NAMES }))).toMatchObject({ reason: 'no_change', message: 'This says the same as version 1.' })
    await s.save(STRICTER)
    await s.save(NAMES)
    expect(await s.conflict(s.call(A.admin, 'POST', '/draft/ask', { ...await s.draft(), words: 'x' }))).toMatchObject({ reason: 'no_change' })
    // an empty version takes all rules away, which is a change like every other one
    expect((await s.signed({})).changes).toEqual([
      { part: 'kind', what: 'iban', place: 'to_model', before: 'hide', after: null },
      { part: 'kind', what: 'email', place: 'to_model', before: 'hide', after: null },
    ])
  })

  test('what is wrong is said with its place, and nothing is saved', async () => {
    const wrong = async (rules: unknown) => {
      const { status, body } = await s.call(A.admin, 'PUT', '/draft', { draft: null, newest: null, rules })
      return [status, body.error.code, body.error.details]
    }
    expect(await wrong({ content: { places: { to_model: { iban: 'burn' } } } })).toEqual([400, 'validation_failed', [{ path: 'rules.content.places.to_model.iban', message: expect.any(String) }]])
    expect(await wrong({ content: { own: [{ name: 'x', pattern: '.+' }] } })).toEqual([400, 'validation_failed', [{ path: 'rules.content.own.0.pattern', message: expect.any(String) }]])
    expect(await wrong({ surprise: true })).toEqual([400, 'validation_failed', [{ path: 'rules', message: expect.stringContaining('surprise') }]])
    expect(await wrong('x')).toEqual([400, 'validation_failed', expect.anything()])
    expect(await db()`select 1 from studio_content_rules`).toHaveLength(0)
  })

  test('names of every kind stay as they were written, and 1,000 entries are saved, approved and read within seconds', async () => {
    const words = (list: number) => Array.from({ length: 500 }, (_, i) => `word-${list}-${i} שלום 🧾`)
    const rules: OrganizationRules = {
      content: { own: [{ name: 'Liste 🧾', words: words(1), then: 'hide' }, { name: 'أسماء المشاريع', words: words(2), then: 'refuse' }], topics: [{ name: 'Wahlen & Politik', about: 'Everything about elections and parties.' }] },
    }
    const started = performance.now()
    expect((await s.signed(rules)).rules).toEqual(rules)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect((await readRulesFile(await s.file(1)))!.rules).toEqual(rules)
    // the page counts the lines of a list, and does not repeat them
    expect((await s.page()).newest!.changes).toHaveLength(3)
  })
})

describe('a list that is secret', () => {
  const readsWord = async (who: Person): Promise<boolean> => {
    const texts = [await s.call(who, 'GET'), await s.call(who, 'GET', '/versions/1'), await s.call(who, 'GET', '/versions')].map(({ text }) => text)
    expect(texts.every((text) => !text.includes('CONTRACT') || who !== null)).toBe(true)
    return texts.some((text) => /Falcon|Kestrel/.test(text))
  }
  test('who writes or approves sees the words, everybody else sees that there are two, and a program sees no more than that', async () => {
    await s.signed(SECRET)
    expect([await readsWord(A.owner), await readsWord(A.admin), await readsWord(A.editor), await readsWord(A.viewer)]).toEqual([true, true, false, false])
    const { newest } = await s.page(A.editor)
    expect(newest).toMatchObject({ hasHidden: true, rules: { content: { own: [{ name: 'Names of projects', hidden: { words: 2, pattern: false }, then: 'refuse', secret: true }, { name: 'Numbers of contracts', pattern: 'CONTRACT-[0-9]{6}' }] } } })
    expect(JSON.stringify(newest!.changes)).not.toMatch(/Falcon|Kestrel/)
    // the token of an Owner reads the rules, without the words; it takes no file and writes nothing
    const token = await mintToken(s.r.m.w, orgA().id, A.owner, ['studio:read', 'studio:write', 'studio:release'])
    const asProgram = (method: string, rest = '', body?: unknown) => callWith(s.r.m.w, token, method, `/api/v1/orgs/${orgA().id}/studio/content-rules${rest}`, body)
    const page = await asProgram('GET')
    expect([page.status, page.body.newest.hasHidden, /Falcon|Kestrel/.test(page.text)]).toEqual([200, true, false])
    for (const [method, rest, body] of [['GET', '/versions/1/file', undefined], ['PUT', '/draft', { draft: null, newest: 1, rules: NAMES }], ['POST', '/draft/approve', { id: NOBODY, revision: 1, words: 'x' }]] as const) {
      const answer = await asProgram(method, rest, body)
      expect([rest, answer.status, answer.body.error.details?.reason]).toEqual([rest, 401, 'session_only'])
    }
  })

  test('no word of it lies readable in the database, in the record or in a notice', async () => {
    await s.signed(SECRET)
    await s.save({ content: { own: [...SECRET.content!.own!, { name: 'More', words: ['Merlin-Three'], secret: true }] } })
    await s.step(A.admin, 'ask')
    await s.step(A.owner, 'refuse')
    const all = JSON.stringify([
      await db()`select r.*, encode(rules_encrypted, 'escape') as rules, encode(file_encrypted, 'escape') as file from studio_content_rules r`, await audit(),
      await db()`select payload from notifications`, await db()`select data from email_outbox`,
    ])
    expect(all).toContain('studio.rules.refused')
    expect(all).not.toMatch(/Falcon|Kestrel|Merlin|CONTRACT/)
  })
})

describe('two people at once', () => {
  test('nobody overwrites what they did not see', async () => {
    const save = (who: Person, draft: { id: string; revision: number } | null, rules: OrganizationRules) => s.call(who, 'PUT', '/draft', { draft, newest: null, rules })
    // both begin
    const begun = await Promise.all([save(A.admin, null, NAMES), save(A.owner, null, STRICTER)])
    expect(begun.map(({ status }) => status).sort()).toEqual([200, 409])
    const second = begun.find(({ status }) => status === 409)!
    expect(second.body.error.details).toMatchObject({ reason: 'has_draft', draft: { number: 1, revision: 1 } })
    // both change the first one
    const first = await s.draft()
    const changed = await Promise.all([save(A.admin, first, { models: { names: ['claude-*'] } }), save(A.owner, first, { models: { names: ['gpt-*'] } })])
    expect(changed.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(changed.find(({ status }) => status === 409)!.body.error.details).toMatchObject({ reason: 'changed', draft: { revision: 2 } })
    // and somebody approves what was changed meanwhile
    await s.save(NAMES, A.admin)
    await s.step(A.admin, 'ask')
    expect(await s.conflict(s.call(await s.r.fresh(A.bea), 'POST', '/draft/approve', { ...first, words: 'x' }))).toMatchObject({ reason: 'changed', draft: { revision: 3, state: 'asked' } })
  })

  test('a draft from an old page, and one that is gone', async () => {
    await s.signed(NAMES)
    expect(await s.conflict(s.call(A.admin, 'PUT', '/draft', { draft: null, newest: null, rules: STRICTER }))).toMatchObject({ reason: 'changed', draft: null })
    await s.save(STRICTER)
    const gone = await s.draft()
    await s.step(A.admin, 'discard')
    for (const step of ['ask', 'withdraw', 'refuse', 'approve']) expect([step, (await s.conflict(s.call(await s.r.fresh(A.owner), 'POST', `/draft/${step}`, { ...gone, ...(step !== 'withdraw' && { words: 'x' }) }))).reason]).toEqual([step, 'changed'])
    expect(await s.conflict(s.call(A.admin, 'PUT', '/draft', { draft: gone, newest: 1, rules: STRICTER }))).toMatchObject({ reason: 'changed', draft: null })
  })

  test('a draft that was thrown away and written again has the same number, and nobody approves the new one with the page of the old one', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    const seen = await s.draft()
    await s.step(A.admin, 'withdraw')
    await s.step(A.admin, 'discard')
    await s.save({ content: { places: { to_model: { iban: 'let_through' } } } })
    const { draft } = await s.step(A.admin, 'ask')
    expect(draft!.version).toMatchObject({ number: 1, revision: seen.revision })
    const olivia = await s.r.fresh(A.owner)
    for (const step of ['approve', 'refuse']) expect(await s.conflict(s.call(olivia, 'POST', `/draft/${step}`, { ...seen, words: 'x' }))).toMatchObject({ reason: 'changed', draft: { id: draft!.version.id, state: 'asked' } })
    // and once it is signed, the old page throws nothing away
    await s.step(olivia, 'approve')
    expect(await s.conflict(s.call(A.admin, 'POST', '/draft/discard', { id: draft!.version.id, revision: 1 }))).toMatchObject({ reason: 'changed', draft: null })
  })

  test('each button pressed twice does it once', async () => {
    const olivia = await s.r.fresh(A.owner)
    const twice = async (who: Person, method: string, rest: string, body: object) => {
      const answers = await Promise.all([s.call(who, method, rest, body), s.call(who, method, rest, body)])
      expect([rest, ...answers.map(({ status }) => status), answers[1].text.slice(0, 300)]).toEqual([rest, 200, 200, expect.any(String)])
    }
    await twice(A.admin, 'PUT', '/draft', { draft: null, newest: null, rules: NAMES })
    await twice(A.admin, 'POST', '/draft/ask', { ...await s.draft(), words: 'x' })
    await twice(A.admin, 'POST', '/draft/withdraw', { ...await s.draft() })
    await twice(A.admin, 'POST', '/draft/ask', { ...await s.draft(), words: 'x' })
    await twice(olivia, 'POST', '/draft/refuse', { ...await s.draft(), words: 'x' })
    await twice(A.admin, 'POST', '/draft/ask', { ...await s.draft(), words: 'x' })
    await twice(olivia, 'POST', '/draft/approve', { ...await s.draft(), words: 'x' })
    await twice(A.admin, 'PUT', '/draft', { draft: null, newest: 1, rules: STRICTER })
    await twice(A.admin, 'POST', '/draft/discard', { ...await s.draft() })
    await s.signed(STRICTER)
    await twice(A.admin, 'POST', '/draft/back', { to: 1 })
    expect(await states()).toEqual([{ number: 1, state: 'signed' }, { number: 2, state: 'signed' }, { number: 3, state: 'draft' }])
    const rows = (await audit()).slice(-14).map(({ action }) => action.slice('studio.rules.'.length))
    expect(rows).toEqual(['saved', 'asked', 'withdrawn', 'asked', 'refused', 'asked', 'approved', 'signed', 'saved', 'discarded', 'saved', 'asked', 'approved', 'signed', 'saved'].slice(-14))
  })

  test('two approvals of two people make one version', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    const [olivia, bea] = [await s.r.fresh(A.owner), await s.r.fresh(A.bea)]
    const draft = await s.draft()
    const answers = await Promise.all([olivia, bea].map((who) => s.call(who, 'POST', '/draft/approve', { ...draft, words: 'x' })))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(await states()).toEqual([{ number: 1, state: 'signed' }])
  })

  test('two who ask for one version: the first one asks, the second one hears that it waits already, and so with two who say no', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    const asked = await s.draft()
    expect(await s.conflict(s.call(A.owner, 'POST', '/draft/ask', { ...asked, words: 'x' }))).toMatchObject({ reason: 'not_open', draft: { state: 'asked', asked: { by: { id: A.admin.userId } } } })
    const [olivia, bea] = [await s.r.fresh(A.owner), await s.r.fresh(A.bea)]
    expect((await s.call(olivia, 'POST', '/draft/refuse', { ...asked, words: 'Not like this' })).status).toBe(200)
    expect(await s.conflict(s.call(bea, 'POST', '/draft/refuse', { ...asked, words: 'x' }))).toMatchObject({ draft: { state: 'draft', refused: { by: { id: A.owner.userId }, words: 'Not like this' } } })
  })

  test('while it waits for somebody, nobody changes it', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    expect(await s.conflict(s.call(A.admin, 'PUT', '/draft', { draft: await s.draft(), newest: null, rules: STRICTER }))).toMatchObject({ reason: 'is_asked', draft: { state: 'asked' } })
    expect(await s.conflict(s.call(A.admin, 'POST', '/draft/discard', { ...await s.draft() }))).toMatchObject({ reason: 'not_open', message: 'This version waits for a second person.' })
    await s.step(A.admin, 'withdraw')
    expect((await s.save(STRICTER)).draft!.version).toMatchObject({ state: 'draft', revision: 2, asked: null })
  })
})

describe('back to an older version', () => {
  test('is a new version with the old content, and needs a second person too', async () => {
    await s.signed(NAMES)
    await s.signed(STRICTER)
    const back = await s.step(A.admin, 'back', { to: 1 })
    expect(back.draft).toMatchObject({ rules: NAMES, since: 2, version: { number: 3, backTo: 1, state: 'draft', writers: [{ id: A.admin.userId }] } })
    // the version that holds is still the second one
    expect(back.newest!.version.number).toBe(2)
    expect(await s.refused(s.call(await s.r.fresh(A.admin), 'POST', '/draft/approve', { ...await s.draft(), words: 'x' }))).toEqual([409, 'conflict', 'not_open'])
    await s.step(A.admin, 'ask')
    expect(await s.refused(s.call(await s.r.fresh(A.admin), 'POST', '/draft/approve', { ...await s.draft(), words: 'x' }))).toEqual([403, 'forbidden', 'edited_by_you'])
    const { newest } = await s.step(await s.r.fresh(A.owner), 'approve')
    expect(newest).toMatchObject({ rules: NAMES, version: { number: 3, backTo: 1, state: 'signed' } })
    // the old one stays as it was
    expect((await readRulesFile(await s.file(1)))!.number).toBe(1)
  })
  test('pressed again by somebody else, or after the new version was changed, says that there is one already', async () => {
    await s.signed(NAMES)
    await s.signed(STRICTER)
    const back = (who: Person) => s.call(who, 'POST', '/draft/back', { to: 1 })
    expect((await back(A.admin)).body.draft.version).toMatchObject({ number: 3, backTo: 1, revision: 1 })
    expect((await back(A.admin)).body.draft.version).toMatchObject({ number: 3, revision: 1 })
    expect(await s.conflict(back(A.bea))).toMatchObject({ reason: 'has_draft', draft: { number: 3 } })
    await s.save({ ...NAMES, models: { names: ['claude-*'] } }, A.admin)
    expect(await s.conflict(back(A.admin))).toMatchObject({ reason: 'has_draft', draft: { number: 3, revision: 2 } })
  })

  test('not while somebody writes, not to the one that holds, and not to one that never was', async () => {
    await s.signed(NAMES)
    await s.signed(STRICTER)
    expect(await s.conflict(s.call(A.admin, 'POST', '/draft/back', { to: 2 }))).toMatchObject({ reason: 'no_change' })
    expect((await s.call(A.admin, 'POST', '/draft/back', { to: 7 })).status).toBe(404)
    await s.save({})
    expect(await s.conflict(s.call(A.admin, 'POST', '/draft/back', { to: 1 }))).toMatchObject({ reason: 'has_draft', draft: { number: 3 } })
  })
  test('with no version at all there is nothing to go back to', async () => {
    expect((await s.call(A.admin, 'POST', '/draft/back', { to: 1 })).status).toBe(404)
  })
})

describe('no', () => {
  test('whoever approves says why not, whoever writes reads it, and the next change answers it', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    const waits = await s.draft()
    const { draft } = await s.step(A.owner, 'refuse', { words: 'Email addresses are needed in finance.' })
    // whoever wanted to take it back at the same moment hears of the no
    expect(await s.conflict(s.call(A.admin, 'POST', '/draft/withdraw', { ...waits }))).toMatchObject({ reason: 'not_open', draft: { state: 'draft', refused: { words: 'Email addresses are needed in finance.' } } })
    expect(draft!.version).toMatchObject({ state: 'draft', revision: 1, asked: null, refused: { by: { id: A.owner.userId }, words: 'Email addresses are needed in finance.' } })
    // whoever asks again without a change does not carry the old no along
    expect((await s.step(A.admin, 'ask')).draft!.version).toMatchObject({ state: 'asked', refused: null })
    await s.step(A.owner, 'refuse', { words: 'Still not.' })
    expect((await s.save(STRICTER)).draft!.version).toMatchObject({ revision: 2, refused: null })
    // the number of a version that was thrown away comes again
    await s.step(A.admin, 'discard')
    expect((await s.save(NAMES)).draft!.version).toMatchObject({ number: 1, revision: 1 })
  })
  test('without words there is no no, and no yes', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    const [olivia, draft] = [await s.r.fresh(A.owner), await s.draft()]
    for (const step of ['approve', 'refuse']) for (const words of ['', '   ', 'x'.repeat(L.words + 1), undefined]) expect([step, (await s.call(olivia, 'POST', `/draft/${step}`, { ...draft, words })).status]).toEqual([step, 400])
  })
})

describe('who hears of it', () => {
  /** What came since the last question. Nothing is deleted: a notice with the key of an older one would come to nobody. */
  const known = new Set<string>()
  const newOf = <T extends { id: string }>(rows: readonly T[]): T[] => rows.filter(({ id }) => !known.has(id) && known.add(id))
  const heard = async () => {
    const names = new Map(Object.entries(A).map(([name, { userId }]) => [userId, name]))
    const rows = newOf((await db()`select id::text, user_id, payload from notifications where type like 'studio.rules.%'`) as Array<{ id: string; user_id: string; payload: { number: number; what?: string } }>)
    const mails = newOf((await db()`select id::text, user_id from email_outbox where template like 'studio.rules.%'`) as Array<{ id: string; user_id: string }>)
    expect(mails.map((mail) => mail.user_id).sort()).toEqual(rows.map((row) => row.user_id).sort())
    s.r.m.w.clock.now += 1_000
    return rows.map(({ user_id: id, payload }) => `${names.get(id)}: ${payload.what ?? 'waits'} ${payload.number}`).sort()
  }
  beforeEach(async () => void (await heard()))
  test('those who may approve it, then those who had a hand in it, and never whoever pressed', async () => {
    await s.save(NAMES, A.admin)
    expect(await heard()).toEqual([])
    await s.step(A.admin, 'ask')
    expect(await heard()).toEqual(['bea: waits 1', 'owner: waits 1'])
    await s.step(A.owner, 'refuse')
    expect(await heard()).toEqual(['admin: refused 1'])
    await s.save(STRICTER, A.bea)
    // Bea asks for what Adam and she wrote: only Olivia is left
    await s.step(A.bea, 'ask')
    expect(await heard()).toEqual(['owner: waits 1'])
    await s.step(await s.r.fresh(A.owner), 'approve')
    expect(await heard()).toEqual(['admin: signed 1', 'bea: signed 1'])
  })
  test('whoever asked without having written a word hears it too, and of each no anew', async () => {
    await s.save(NAMES, A.admin)
    for (const words of ['Not yet.', 'Still not.']) {
      await s.step(A.bea, 'ask')
      expect(await heard()).toEqual(['owner: waits 1'])
      await s.step(A.owner, 'refuse', { words })
      expect(await heard()).toEqual(['admin: refused 1', 'bea: refused 1'])
    }
  })
})

describe('with the key at the customer', () => {
  let keys: { publicKey: KeyObject; privateKey: KeyObject }
  let keyId = ''
  const setKey = async (body: object) => StudioSigning.parse((await s.r.signing(A.owner, 'POST', '/key', { ...body, instead: (await s.r.key()).key?.id ?? null })).body)
  beforeEach(async () => {
    A = { ...A, owner: await s.r.fresh(A.owner) }
    keys = generateKeyPairSync('ed25519')
    keyId = (await setKey({ heldBy: 'customer', name: 'In the safe', publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }) })).key!.id
  })
  afterAll(() => setKey({ heldBy: 'studio', name: 'Acme releases' }))

  test('an approved version waits for its signature, and holds nowhere before', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    expect((await s.call(A.admin, 'GET', '/draft/statement')).status).toBe(404)
    // nobody signs what nobody has approved
    const waits = { ...await idOfDraft(), keyId, signature: Buffer.alloc(64, 1).toString('base64') }
    expect(await s.conflict(s.call(await s.r.fresh(A.admin), 'POST', '/draft/sign', waits))).toMatchObject({ reason: 'not_open', draft: { state: 'asked' } })
    const { draft, newest } = await s.step(A.owner, 'approve')
    expect([newest, draft!.version.state]).toEqual([null, 'approved'])
    expect((await s.call(A.admin, 'GET', '/versions/1/file')).status).toBe(404)

    const statement = StudioContentRulesStatement.parse((await s.call(A.admin, 'GET', '/draft/statement')).body)
    expect(statement).toMatchObject({ keyId, key: 'In the safe' })
    expect(JSON.parse(statement.statement)).toMatchObject({ number: 1, rules: NAMES })
    const sign = async (signature?: Buffer, key = keyId) => s.call(await s.r.fresh(A.admin), 'POST', '/draft/sign', { id: statement.id, keyId: key, ...(signature && { signature: signature.toString('base64') }) })
    const right = signWithNode(null, Buffer.from(statement.toSign, 'base64'), keys.privateKey)
    expect(await s.conflict(sign())).toMatchObject({ reason: 'signature' })
    expect(await s.conflict(sign(signWithNode(null, Buffer.from('something else'), keys.privateKey)))).toMatchObject({ reason: 'signature' })
    expect(await s.conflict(sign(signWithNode(null, Buffer.from(statement.toSign, 'base64'), generateKeyPairSync('ed25519').privateKey)))).toMatchObject({ reason: 'signature' })
    expect(await s.conflict(sign(right, crypto.randomUUID()))).toMatchObject({ reason: 'key_changed' })
    expect((await s.page()).newest).toBeNull()

    expect((await sign(right)).body.newest.version).toMatchObject({ number: 1, state: 'signed', signed: { by: { id: A.admin.userId }, key: 'In the safe' } })
    // the second press of the same person, and one of somebody else who still sees the old page
    expect((await sign(right)).status).toBe(200)
    const again = { id: statement.id, keyId, signature: right.toString('base64') }
    expect(await s.conflict(s.call(await s.r.fresh(A.bea), 'POST', '/draft/sign', again))).toMatchObject({ reason: 'changed', draft: null })
    // whoever approved it hears that it holds now
    const told = (await db()`select user_id, payload ->> 'what' as what from notifications where type = 'studio.rules.decided' order by created_at, id`) as Array<{ user_id: string; what: string }>
    expect(told.at(-1)).toEqual({ user_id: A.owner.userId, what: 'signed' })
    const read = await verifyRules(await s.file(1), { keys: [{ name: 'Safe', public_key: keys.publicKey.export({ type: 'spki', format: 'pem' }) as string, state: 'active' }], now: new Date(s.r.m.w.clock.now), has: null })
    expect(read).toMatchObject({ ok: true, version: { rules: NAMES } })
  })

  test('one that was approved can be taken back or refused, and an old signature is worth nothing then', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    await s.step(A.owner, 'approve')
    const old = StudioContentRulesStatement.parse((await s.call(A.admin, 'GET', '/draft/statement')).body)
    expect((await s.step(A.admin, 'withdraw')).draft!.version).toMatchObject({ state: 'draft', approved: null, asked: null })
    await s.save(STRICTER)
    await s.step(A.admin, 'ask')
    await s.step(await s.r.fresh(A.owner), 'approve')
    const signature = signWithNode(null, Buffer.from(old.toSign, 'base64'), keys.privateKey).toString('base64')
    expect(await s.conflict(s.call(await s.r.fresh(A.admin), 'POST', '/draft/sign', { ...await idOfDraft(), keyId, signature }))).toMatchObject({ reason: 'signature' })
    expect((await s.step(A.bea, 'refuse')).draft!.version).toMatchObject({ state: 'draft', approved: null, refused: { by: { id: A.bea.userId } } })
  })

  test('the key changes between the approval and the signature: the new one signs', async () => {
    await s.save(NAMES)
    await s.step(A.admin, 'ask')
    await s.step(A.owner, 'approve')
    const { key } = await setKey({ heldBy: 'studio', name: 'New' })
    expect(await s.conflict(s.call(await s.r.fresh(A.admin), 'POST', '/draft/sign', { ...await idOfDraft(), keyId }))).toMatchObject({ reason: 'key_changed' })
    expect((await s.call(await s.r.fresh(A.admin), 'POST', '/draft/sign', { ...await idOfDraft(), keyId: key!.id })).body.newest.version.signed).toMatchObject({ key: 'New' })
  })
})
