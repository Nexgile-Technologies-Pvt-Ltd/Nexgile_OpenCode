/**
 * The rules for messages, against PostgreSQL (CTL-13): who may make and change one, a checking service of the organisation, "Try it", and the record. What is found
 * in a text is tested alone in packages/agent-runtime/src/content-checks/messages. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { describe, expect, test } from 'bun:test'
import { MESSAGE_RULE_LIMITS, MessageRulesForAll, MESSAGE_RULE_ROUTES } from '@nexgile/platform-client'
import { mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { packEncrypted } from '../../../notifications/email-data.ts'
import { EXCERPT_LABEL } from '../hits.ts'
import { MESSAGE_RULES_SWEEP_JOB, registerMessageRuleJobs } from '../jobs.ts'
import { insertHits, type NewHit } from '../store.ts'
import { A, app, B, change, create, ctx, EMAIL, events, HERON, isSigned, list, make, makeSet, openMessagesWorld, ownService, path, provider, service, shown, tried, turnMessages, w } from './messages-world.ts'

openMessagesWorld()

const DAY = 86_400_000

describe('the rules', () => {
  test('one is made, changed, switched off and deleted; each step stands in the audit log, and no word that it looks for does', async () => {
    const { rule, secret } = await make({ name: '  Secret names  ', what: HERON, then: 'refuse' })
    expect(rule).toMatchObject({ name: 'Secret names', what: HERON, then: 'refuse', on: true, set: null, week: 0, service: null, version: 1, createdBy: { id: ctx.members.A.admin.userId } })
    expect(secret).toBeNull()
    const asks = (await change(rule, { looks: { what: { kind: 'words', words: ['Project Heron', 'Egret'] }, then: 'ask' } }, ctx.members.A.owner)).body.rule
    expect(asks).toMatchObject({ version: 2, then: 'ask', what: { words: ['Project Heron', 'Egret'] }, updatedBy: { id: ctx.members.A.owner.userId } })
    const off = (await change(asks, { on: false, name: 'Birds' })).body.rule
    expect(off).toMatchObject({ version: 3, on: false, name: 'Birds' })
    expect((await change(off, { setId: Bun.randomUUIDv7() })).body.error).toMatchObject({ code: 'not_found', details: { reason: 'set_not_found' } })
    // the same again is no change
    expect((await change(off, { on: false, looks: { then: 'ask', what: { words: ['Project Heron', 'Egret'], kind: 'words' } } })).body.rule.version).toBe(3)
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${rule.id}?expectedVersion=3`))).status).toBe(204)
    expect((await list()).items).toEqual([])
    const all = await events()
    expect(all.map(({ action, target_type, target_id, details }) => ({ action, target_type, target_id, details }))).toEqual([
      { action: 'message_rule.created', target_type: 'message_rule', target_id: rule.id, details: { rule: 'Secret names', kind: 'words', then: 'refuse', on: true, set: null } },
      { action: 'message_rule.changed', target_type: 'message_rule', target_id: rule.id, details: { rule: 'Secret names', kind: 'words', then: 'ask', on: true, set: null, changed: ['what', 'then'] } },
      { action: 'message_rule.changed', target_type: 'message_rule', target_id: rule.id, details: { rule: 'Birds', rule_before: 'Secret names', kind: 'words', then: 'ask', on: false, set: null, changed: ['name', 'on'] } },
      { action: 'message_rule.deleted', target_type: 'message_rule', target_id: rule.id, details: { rule: 'Birds' } },
    ])
    expect(JSON.stringify(all)).not.toMatch(/Heron|Egret/)
  })

  test('two people who change the same rule, and two who take the same name: the second one hears it', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const both = await Promise.all([change(rule, { on: false }), change(rule, { name: 'Post' }, ctx.members.A.owner)])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(both.find((a) => a.status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict', currentVersion: 2 } })
    const names = await Promise.all(['Keys', 'KEYS', 'keys'].map((name) => create({ name, what: { kind: 'keys' } })))
    expect(names.map((a) => a.status).sort()).toEqual([201, 409, 409])
    expect(names.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'name_taken' })
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${rule.id}?expectedVersion=1`))).body.error.details).toMatchObject({ reason: 'version_conflict', currentVersion: 2 })
  })

  test('what cannot be a rule is refused with the field that is wrong', async () => {
    const wrong: Array<[string, object]> = [
      ['body.name', { name: '', what: EMAIL }], ['body.name', { name: 'a\nb', what: EMAIL }], ['body.name', { name: 'x'.repeat(201), what: EMAIL }],
      ['body.what', { name: 'X' }], ['body.what.kind', { name: 'X', what: { kind: 'telepathy' } }], ['body.what.kinds', { name: 'X', what: { kind: 'personal', kinds: [] } }],
      ['body.what.words.0', { name: 'X', what: { kind: 'words', words: ['a'] } }], ['body.what.words', { name: 'X', what: { kind: 'words', words: ['Heron', 'Heron'] } }],
      ['body.what.pattern', { name: 'X', what: { kind: 'pattern', pattern: '(' } }], ['body.what.pattern', { name: 'X', what: { kind: 'pattern', pattern: '.+' } }],
      ['body.what.names.0', { name: 'X', what: { kind: 'files', names: ['*'] } }], ['body.what.seconds', { name: 'X', what: { ...ownService(), seconds: 60 }, then: null }],
      ['body.then', { name: 'X', what: EMAIL, then: null }], ['body.then', { name: 'X', what: ownService(), then: 'hide' }], ['body.then', { name: 'X', what: EMAIL, then: 'delete' }],
      ['body.more', { name: 'X', what: EMAIL, more: 1 }],
    ]
    for (const [field, body] of wrong) {
      const answer = await app.call(ctx.members.A.admin, 'POST', path(), { then: 'hide', ...body })
      expect({ body, status: answer.status }).toEqual({ body, status: 400 })
      expect((answer.body.error.details as Array<{ path: string }>).map((one) => one.path)).toContain(field)
    }
    expect((await create({ name: 'X', what: EMAIL, setId: Bun.randomUUIDv7() })).body.error).toMatchObject({ code: 'not_found', details: { reason: 'set_not_found' } })
    expect((await list()).items).toEqual([])
  })

  test('an organisation has at most as many as the limit says, and names in any letters stay as they were typed', async () => {
    const name = `<b>ü漢👩🏽‍💻 אבג${'x'.repeat(150)}`
    expect((await make({ name, what: EMAIL })).rule.name).toBe(name)
    const now = new Date(w.clock.now)
    await w.t.admin`insert into org_message_rules (org_id, id, name, what, action, created_at, updated_at) select ${A()}, gen_random_uuid(), 'Rule ' || n, '{"kind":"keys"}', 'hide', ${now}, ${now} from generate_series(1, ${MESSAGE_RULE_LIMITS.rules - 1}) n`
    expect((await list()).items).toHaveLength(MESSAGE_RULE_LIMITS.rules)
    expect((await create({ name: 'One more', what: EMAIL })).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'message_rules', max: MESSAGE_RULE_LIMITS.rules } })
  })

  test('one belongs to a set of rules, says so, and goes with it', async () => {
    const set = await makeSet('Strict', {})
    const { rule } = await make({ name: 'Emails', what: EMAIL, setId: set.id })
    const { rule: everywhere } = await make({ name: 'Keys', what: { kind: 'keys' } })
    expect(rule.set).toEqual({ id: set.id, name: 'Strict' })
    expect((await list()).sets).toEqual([{ id: set.id, name: 'Strict' }])
    expect(shown((await tried({ text: 'a@b.test' })).text)).toBe('a@b.test')
    expect(shown((await tried({ text: 'a@b.test', setId: set.id })).text)).toBe('<email 1>')
    await app.call(ctx.members.A.admin, 'DELETE', `/api/v1/orgs/${A()}/rule-sets/${set.id}?expectedVersion=1`)
    expect((await list()).items.map(({ id }) => id)).toEqual([everywhere.id])
    // who reads the audit log sees that this rule holds no more, and why
    expect((await events()).slice(-1).map(({ action, target_id, details }) => ({ action, target_id, details }))).toEqual([{ action: 'message_rule.deleted', target_id: rule.id, details: { rule: 'Emails' } }])
  })

  test('what a newer version wrote is not shown, is not looked for, and nobody writes over it', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    await w.t.admin`update org_message_rules set what = '{"kind":"smell"}' where id = ${rule.id}`
    expect((await list()).items).toEqual([])
    expect((await tried({ text: 'a@b.test' })).then).toBe('pass')
    expect((await change(rule, { on: false })).status).toBe(404)
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${rule.id}?expectedVersion=1`))).status).toBe(204)
  })

  test('what holds for all of them is changed by one person at a time, and the audit log has numbers of it', async () => {
    const set = (body: object, who?: Person) => app.call(who ?? ctx.members.A.admin, 'PUT', path('-for-all'), { contact: '', exceptions: [], excerpts: false, ...body })
    expect((await list()).forAll).toEqual({ contact: '', exceptions: [], excerpts: false, version: 0 })
    const first = await Promise.all([set({ expectedVersion: 0, contact: 'Ask Petra in room 4' }), set({ expectedVersion: 0, exceptions: ['@acme.test'] }, ctx.members.A.owner)])
    expect(first.map((a) => a.status).sort()).toEqual([200, 409])
    const { version } = (await list()).forAll
    const now = MessageRulesForAll.parse((await set({ expectedVersion: version, contact: 'Ask Petra', exceptions: ['@acme.test'], excerpts: true })).body)
    expect(now).toEqual({ contact: 'Ask Petra', exceptions: ['@acme.test'], excerpts: true, version: version + 1 })
    // the same again is no change
    const before = (await events()).length
    expect((await set({ expectedVersion: version + 1, contact: 'Ask Petra', exceptions: ['@acme.test'], excerpts: true })).body.version).toBe(version + 1)
    expect((await events()).length).toBe(before)
    expect((await events()).at(-1)).toMatchObject({ action: 'message_rules.changed_for_all', target_type: 'organization', target_id: A(), details: { exceptions: 1, excerpts: true } })
    expect(JSON.stringify(await events())).not.toMatch(/Petra|acme\.test/)
    await make({ name: 'Emails', what: EMAIL })
    expect(shown((await tried({ text: 'info@acme.test and a@b.test' })).text)).toBe('info@acme.test and <email 1>')
  })
})

describe('who may', () => {
  const asked = async (who: Person, ruleId: string, orgId = A()) => {
    const all = await Promise.all([
      app.call(who, 'GET', path('', orgId)), app.call(who, 'POST', path('', orgId), { name: `X ${who.userId}`, what: EMAIL, then: 'hide' }), app.call(who, 'PATCH', path(`/${ruleId}`, orgId), { expectedVersion: 1, on: false }),
      app.call(who, 'DELETE', path(`/${ruleId}?expectedVersion=99`, orgId)), app.call(who, 'POST', path(`/${ruleId}/new-secret`, orgId), { expectedVersion: 99 }),
      app.call(who, 'PUT', path('-for-all', orgId), { expectedVersion: 99, contact: '', exceptions: [], excerpts: false }), app.call(who, 'POST', path('-try', orgId), { text: 'Hello' }), app.call(who, 'GET', `/api/v1/orgs/${orgId}/message-rule-hits`),
    ])
    return all.map((a) => a.status)
  }

  test('only who manages rules sees, tries and changes them; another organisation finds nothing; without the switch nobody does', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    for (const who of [ctx.members.A.editor, ctx.members.A.viewer]) expect(await asked(who, rule.id)).toEqual(Array(8).fill(403))
    expect(await asked(ctx.members.B.owner, rule.id)).toEqual(Array(8).fill(404))
    // the owner of the other organisation, in theirs: the rule is not there
    expect(await asked(ctx.members.B.owner, rule.id, B())).toEqual([200, 201, 404, 404, 404, 409, 200, 200])
    await turnMessages(false)
    try {
      const answers = await asked(ctx.members.A.owner, rule.id)
      expect(answers).toEqual(Array(8).fill(403))
      expect((await app.call(ctx.members.A.owner, 'GET', path())).body.error.code).toBe('feature_disabled')
    } finally {
      await turnMessages(true)
    }
    expect((await list()).items).toMatchObject([{ name: 'Emails', version: 1 }])
  })

  test('a token with the scope of rules reads and writes them; one without it hears which scope is missing; and none tries, reads the record or gets a secret', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const [able, other, robot] = [
      await mintToken(w, A(), ctx.members.A.admin, ['rules:write']), await mintToken(w, A(), ctx.members.A.admin, ['org:read']), await mintToken(w, A(), ctx.members.A.admin, ['rules:write'], { service: 'admin' }),
    ]
    const call = (token: string, method: string, to: string, body?: object) =>
      app.request(to, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
    expect((await call(able.token, 'GET', path())).status).toBe(200)
    expect((await call(robot.token, 'POST', path(), { name: 'By a program', what: { kind: 'keys' }, then: 'hide' })).status).toBe(201)
    expect((await list()).items.at(-1)).toMatchObject({ name: 'By a program', createdBy: null })
    const refused = await call(other.token, 'GET', path())
    expect({ status: refused.status, text: await refused.text() }).toMatchObject({ status: 403, text: expect.stringContaining('rules:write') })
    for (const [method, to, body] of [['POST', path('-try'), { text: 'x' }], ['GET', `/api/v1/orgs/${A()}/message-rule-hits`], ['POST', path(`/${rule.id}/new-secret`), { expectedVersion: 1 }]] as const) {
      expect([401, 403]).toContain((await call(able.token, method, to, body)).status)
    }
  })
})

describe('a checking service of the organisation', () => {
  test('gets each text signed with a secret that is shown once, and says yes, no or another text', async () => {
    const { rule, secret } = await make({ name: 'Ours', what: ownService() })
    expect(secret).toMatch(/^whsec_/)
    expect(rule.service).toEqual({ calls: 0, failed: 0, averageMs: null, secretEnds: secret!.slice(-4) })
    expect(JSON.stringify(await list())).not.toContain(secret!)
    await make({ name: 'Emails', what: EMAIL })
    expect(await tried({ text: 'Mail a@b.test' })).toMatchObject({ then: 'hide', services: [{ rule: 'Ours', said: 'yes', problem: null }] })
    const [asked] = service.asked
    expect(asked!.body).toMatchObject({ type: 'message.check', organization: A(), rule: { id: rule.id, name: 'Ours' }, place: 'message', person: { id: ctx.members.A.admin.userId, email: ctx.members.A.admin.email }, workspace: null })
    expect(asked!.body.text).toMatch(/^Mail \[email 1 [a-z]{5}\]$/)
    expect(isSigned(asked!, secret!)).toBe(true)
    service.answer = () => Response.json({ answer: 'no', reason: 'ignored' })
    expect(await tried({ text: 'Hello' })).toMatchObject({ then: 'refuse', found: [{ rule: { name: 'Ours' }, kind: 'service', did: 'refuse' }], gaps: [] })
    service.answer = ({ body }) => Response.json({ answer: 'changed', text: body.text.toUpperCase() })
    expect(await tried({ text: 'Hello' })).toMatchObject({ then: 'hide', text: ['HELLO'] })
    // what somebody only tries is in no number
    expect((await list()).items[0]!.service).toMatchObject({ calls: 0, failed: 0 })
  })

  test('one that is slow, answers nonsense, a redirect or an error is away: the text stops or goes on, as the rule says', async () => {
    const { rule } = await make({ name: 'Ours', what: ownService({ seconds: 1 }) })
    const answers: Array<[string, () => Response | Promise<Response>]> = [
      ['no answer in time', () => Bun.sleep(1_500).then(() => Response.json({ answer: 'yes' }))], ['an answer that is not one of yes, no and changed', () => new Response('perhaps')],
      ['an answer that is not one of yes, no and changed', () => Response.json({ answer: 'changed' })], ['it answered with the status 500', () => Response.json({ answer: 'yes' }, { status: 500 })],
      ['a redirect, which is not followed', () => Response.redirect('http://127.0.0.1:1/', 302)],
    ]
    for (const [problem, answer] of answers) {
      service.answer = answer
      expect(await tried({ text: 'Hello' })).toMatchObject({ then: 'refuse', services: [{ said: 'away', problem }], gaps: [{ gap: 'service', rule: 'Ours' }] })
    }
    await change(rule, { looks: { what: ownService({ away: 'go_on', url: 'http://127.0.0.1:9/' }), then: null } })
    expect(await tried({ text: 'Hello' })).toMatchObject({ then: 'pass', text: ['Hello'], services: [{ said: 'away', problem: 'it could not be reached' }], gaps: [{ gap: 'service', rule: 'Ours' }] })
  })

  test('a new secret signs beside the old one for a day; a service on another host gets one of its own', async () => {
    const { rule, secret } = await make({ name: 'Ours', what: ownService() })
    const again = await app.call(ctx.members.A.owner, 'POST', path(`/${rule.id}/new-secret`), { expectedVersion: 1 })
    expect(again.body.secret).not.toBe(secret)
    await tried({ text: 'Hello' })
    expect([secret!, again.body.secret as string].map((one) => isSigned(service.asked[0]!, one))).toEqual([true, true])
    w.clock.now += DAY + 1
    await tried({ text: 'Hello' })
    expect([secret!, again.body.secret as string].map((one) => isSigned(service.asked[1]!, one))).toEqual([false, true])
    expect((await events()).at(-1)).toMatchObject({ action: 'message_rule.secret_renewed', details: { rule: 'Ours' } })
    const [rule2] = (await list()).items
    expect((await change(rule2!, { looks: { what: ownService({ url: `${service.url}/v2` }), then: null } })).body.secret).toBeNull()
    expect((await change({ ...rule2!, version: rule2!.version + 1 }, { looks: { what: ownService({ url: 'https://check.example.com/' }), then: null } })).body.secret).toMatch(/^whsec_/)
    // a rule that has no service any more has no secret either
    await change({ ...rule2!, version: rule2!.version + 2 }, { looks: { what: EMAIL, then: 'hide' } })
    expect((await w.t.admin`select secret_encrypted, secret_ends, old_secret_encrypted from org_message_rules where id = ${rule.id}`)[0]).toEqual({ secret_encrypted: null, secret_ends: null, old_secret_encrypted: null })
    expect((await app.call(ctx.members.A.owner, 'POST', path(`/${rule.id}/new-secret`), { expectedVersion: rule2!.version + 3 })).body.error.details).toEqual({ reason: 'no_service' })
  })

  test('an address that leads into a network, has a password or is no address is refused with the field', async () => {
    for (const url of ['check.example.com', 'ftp://check.example.com', 'https://10.0.0.1/', 'https://169.254.169.254/latest', 'https://service.internal/', 'https://me:pw@check.example.com/', 'http://check.example.com/']) {
      const answer = await create({ name: 'Ours', what: ownService({ url }) })
      expect({ url, status: answer.status, path: answer.body.error.details?.[0]?.path }).toEqual({ url, status: 400, path: 'body.what.url' })
    }
  })
})

describe('Try it', () => {
  test('shows the text as a model would get it, and says which rule did what', async () => {
    await make({ name: 'Emails', what: EMAIL })
    await make({ name: 'Keys', what: { kind: 'keys' }, then: 'ask' })
    await make({ name: 'Off', what: { kind: 'personal', kinds: ['phone'] }, then: 'refuse', on: false })
    const key = `ghp_${'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'}`
    const seen = await tried({ text: `Mail a@b.test or c@d.test, not a@b.test, call +49 171 1234567, key ${key}` })
    expect(seen.then).toBe('ask')
    expect(shown(seen.text)).toBe('Mail <email 1> or <email 2>, not <email 1>, call +49 171 1234567, key <secret 1>')
    // Two different addresses, one of them twice: the count is of values, not of places.
    expect(seen.found.map(({ rule, kind, did, count }) => ({ rule: rule.name, kind, did, count }))).toEqual([{ rule: 'Emails', kind: 'email', did: 'hide', count: 2 }, { rule: 'Keys', kind: 'secret', did: 'ask', count: 1 }])
    expect(seen.file).toBeNull()
    // what somebody typed like a sign is their text, and no sign
    expect((await tried({ text: 'Not [email 1 abcde], but a@b.test' })).text).toEqual(['Not [email 1 abcde], but ', { kind: 'email', number: '1' }])
  })

  test('reads a file: its text, its name, and says when nobody looks into it', async () => {
    await make({ name: 'Emails', what: EMAIL })
    await make({ name: 'Customers', what: { kind: 'files', names: ['customers*.csv'] }, then: 'refuse' })
    const table = await tried({ text: 'See c@d.test', file: { name: 'people.csv', content: 'name,email\nAnna,a@b.test\nBert,c@d.test\n' } })
    expect({ text: shown(table.text), file: shown(table.file!.text), more: table.file!.more }).toEqual({ text: 'See <email 1>', file: 'name,email\nAnna,<email 2>\nBert,<email 1>\n', more: false })
    expect(await tried({ file: { name: 'Customers 2026.CSV', content: 'a@b.test' } })).toMatchObject({ then: 'refuse', text: [], file: { text: [expect.stringContaining('left out')] }, found: [{ rule: { name: 'Customers' }, kind: 'file', did: 'refuse' }] })
    expect(await tried({ file: { name: 'photo.png', content: new Uint8Array([137, 80, 78, 71]) } })).toMatchObject({ then: 'pass', file: { name: 'photo.png', text: null }, gaps: [{ gap: 'picture', rule: null }] })
    expect(await tried({ file: { name: 'broken.docx', content: 'this is none' } })).toMatchObject({ file: { text: null }, gaps: [{ gap: 'not_readable', rule: null }] })
    const long = await tried({ file: { name: 'long.txt', content: `${'word '.repeat(220_000)} a@b.test` } })
    expect(long).toMatchObject({ file: { more: true }, gaps: [{ gap: 'too_large', rule: null }] })
    expect(shown(long.file!.text).length).toBeLessThanOrEqual(20_000)
  })

  test('a subject is asked of the model of the organisation; without an answer the rule holds, and the page hears it', async () => {
    await make({ name: 'Prices', what: { kind: 'subject', about: 'What a customer pays', everywhere: false }, then: 'refuse' })
    expect(await tried({ text: 'Our prices rise by 4 %' })).toMatchObject({ then: 'refuse', found: [{ rule: { name: 'Prices' }, kind: 'subject' }], gaps: [] })
    expect(await tried({ text: 'The weather is nice' })).toMatchObject({ then: 'pass', found: [], gaps: [] })
    expect(provider.asked).toHaveLength(2)
    expect(provider.asked[0]).toContain('Prices: What a customer pays')
    provider.isAway = true
    expect(await tried({ text: 'The weather is nice' })).toMatchObject({ then: 'refuse', gaps: [{ gap: 'subject', rule: 'Prices' }] })
  })

  test('nothing, too much and nonsense are refused, and nothing of a text is kept or logged', async () => {
    const send = (body: object) => app.call(ctx.members.A.admin, 'POST', path('-try'), body)
    for (const body of [{}, { text: '  ' }, { text: 'x'.repeat(MESSAGE_RULE_LIMITS.tryText + 1) }, { file: { name: 'a.txt', content: '%%%' } }, { file: { name: '', content: '' } }, { text: 'x', more: 1 }]) expect((await send(body)).status).toBe(400)
    expect((await send({ text: 'x', setId: Bun.randomUUIDv7() })).body.error.details).toEqual({ reason: 'set_not_found' })
    await make({ name: 'Emails', what: EMAIL })
    await tried({ text: 'only-tried@b.test' })
    expect((await w.t.admin`select 1 from message_rule_hits`)).toHaveLength(0)
    expect((await list()).items[0]!.week).toBe(0)
  })
})

describe('the record', () => {
  const hit = (over: Partial<NewHit> & { ruleId: string }): NewHit => ({
    id: Bun.randomUUIDv7(), at: new Date(w.clock.now), ruleName: 'Emails', kind: 'email', count: 2, outcome: 'hidden', place: 'message', userId: ctx.members.A.editor.userId, workspaceId: null, excerpt: null, ...over,
  })
  const write = (hits: NewHit[]) => w.t.db.withOrg(A(), (tx) => insertHits(tx, hits), { name: 'test.hits' })
  const hits = async (query = '') => (await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/message-rule-hits${query}`)).body

  test('has each thing once, with the person and what came of it, and the page counts the last seven days', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const one = hit({ ruleId: rule.id })
    await write([one])
    // a runner that did not hear the answer sends it again
    await Promise.all([write([one]), write([one])])
    await write([hit({ ruleId: rule.id, at: new Date(w.clock.now - 6 * DAY), outcome: 'refused', place: 'file' }), hit({ ruleId: rule.id, at: new Date(w.clock.now - 8 * DAY) })])
    expect((await list()).items[0]!.week).toBe(2)
    const found = await hits()
    expect(found.total).toBe(2)
    expect(found.items[0]).toEqual({ id: one.id, at: one.at.toISOString(), rule: { id: rule.id, name: 'Emails' }, kind: 'email', count: 2, outcome: 'hidden', place: 'message', person: { id: ctx.members.A.editor.userId, name: expect.any(String) }, workspace: null, excerpt: null })
    expect((await hits('?days=30')).total).toBe(3)
    expect((await hits(`?ruleId=${rule.id}`)).total).toBe(2)
    // a rule that is not there, and one of another organisation: neither says "nothing was found"
    const theirs = await app.call(ctx.members.B.owner, 'POST', path('', B()), { name: 'Emails', what: EMAIL, then: 'hide' })
    expect(theirs.status).toBe(201)
    for (const id of [Bun.randomUUIDv7(), (theirs.body as { rule: { id: string } }).rule.id]) expect((await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/message-rule-hits?ruleId=${id}`)).status).toBe(404)
  })

  test('keeps the name of a rule that was deleted, and shows the new one of a rule that was renamed', async () => {
    const [a, b] = [(await make({ name: 'Emails', what: EMAIL })).rule, (await make({ name: 'Keys', what: { kind: 'keys' } })).rule]
    await write([hit({ ruleId: a.id }), hit({ ruleId: b.id, ruleName: 'Keys', kind: 'secret' }), hit({ ruleId: Bun.randomUUIDv7(), ruleName: 'Gone before' })])
    await change(a, { name: 'Post' })
    await app.call(ctx.members.A.admin, 'DELETE', path(`/${b.id}?expectedVersion=1`))
    expect(((await hits()).items as Array<{ rule: object }>).map((one) => one.rule)).toEqual(expect.arrayContaining([{ id: a.id, name: 'Post' }, { id: null, name: 'Keys' }, { id: null, name: 'Gone before' }]))
  })

  test('a long one comes in pages without a gap, and is searched by rule and person', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const all = Array.from({ length: 60 }, (_, i) => hit({ ruleId: rule.id, at: new Date(w.clock.now - Math.floor(i / 3) * 1_000), ...(i % 10 === 0 && { userId: ctx.members.A.viewer.userId }) }))
    await write(all)
    const seen: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page = await hits(`?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(page.total).toBe(60)
      seen.push(...(page.items as Array<{ id: string }>).map(({ id }) => id))
      cursor = page.nextCursor
    }
    expect(seen).toHaveLength(60)
    expect(new Set(seen)).toEqual(new Set(all.map(({ id }) => id)))
    const [viewer] = await w.t.admin<{ name: string }[]>`select coalesce(nullif(trim(display_name), ''), primary_email::text) as name from users where id = ${ctx.members.A.viewer.userId}`
    expect((await hits(`?q=${encodeURIComponent(viewer!.name)}`)).total).toBe(6)
    expect((await hits('?q=mails')).total).toBe(60)
    expect((await hits('?q=%25')).total).toBe(0)
    for (const wrong of ['?cursor=x', '?days=0', '?days=91', '?limit=101', '?ruleId=1']) expect((await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/message-rule-hits${wrong}`)).status).toBe(400)
  })

  test('an excerpt is encrypted in the database, opened for the page, and gone after 30 days; the rest after 90', async () => {
    const { rule } = await make({ name: 'Emails', what: EMAIL })
    const ids = [1, 31, 91].map((days) => ({ id: Bun.randomUUIDv7(), at: new Date(w.clock.now - days * DAY) }))
    for (const { id, at } of ids) {
      const excerpt = await w.t.db.withOrg(A(), async (tx) => packEncrypted(await w.deps.keys.encryptForOrg(tx, { label: EXCERPT_LABEL, id }, 'Please mail [email 1 kfzqt] today')), { name: 'test.seal' })
      await write([hit({ ruleId: rule.id, id, at, excerpt })])
    }
    expect((await hits()).items[0].excerpt).toBe('Please mail [email 1 kfzqt] today')
    expect((await w.t.admin`select encode(excerpt_encrypted, 'escape') as v from message_rule_hits where id = ${ids[0]!.id}`)[0]!.v).not.toContain('Please')
    const jobs = new JobRegistry()
    registerMessageRuleJobs(jobs)
    await jobs.get(MESSAGE_RULES_SWEEP_JOB)!.handler({}, { db: w.t.db, now: () => new Date(w.clock.now) } as never)
    const left = await w.t.admin<{ id: string; words: boolean }[]>`select id::text as id, excerpt_encrypted is not null as words from message_rule_hits order by at desc`
    expect(left).toEqual([{ id: ids[0]!.id, words: true }, { id: ids[1]!.id, words: false }])
  })
})

test('every route of the rules is in a test above', () => {
  expect(Object.keys(MESSAGE_RULE_ROUTES).sort()).toEqual(['messageRules.create', 'messageRules.delete', 'messageRules.forAll', 'messageRules.get', 'messageRules.hits', 'messageRules.newSecret', 'messageRules.try', 'messageRules.update'])
})
