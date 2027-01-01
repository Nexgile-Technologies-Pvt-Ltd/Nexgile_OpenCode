/** EVR-5: the language of the app for a person and for an organisation, behind `cloud.languages`. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { APP_LANGUAGE_CODES } from '@nexgile/platform-client'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'

let w: OrgsWorld
let made = 0
beforeAll(async () => { w = await orgsWorld() })
afterAll(() => w?.close())

/** On for everybody, for these organisations only, or off. */
async function flag(on: 'all' | 'off' | string[], not: string[] = []): Promise<void> {
  const rules = on === 'off' ? { enabled: false } : on === 'all' ? { enabled: true, percent: 100, ...(not.length > 0 && { denyOrgs: not }) } : { enabled: true, allowOrgs: on }
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.languages', ${rules}, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await w.deps.flags.refresh()
}
const languages = async (who: Person) => (await w.call(who, 'GET', '/api/v1/me')).body.languages
const choose = (who: Person, body: Record<string, unknown>) => w.call(who, 'PATCH', '/api/v1/me', body)
const standardOf = (orgId: string) => `/api/v1/orgs/${orgId}/settings/language`
async function company() {
  const [owner, admin, viewer] = [await w.signIn(uniqueEmail('lang-owner')), await w.signIn(uniqueEmail('lang-admin')), await w.signIn(uniqueEmail('lang-viewer'))]
  const org = await createOrg(w, owner, 'Languages', `lang-${++made}-${Date.now().toString(36)}`)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, viewer, 'viewer')
  return { owner, admin, viewer, org }
}
beforeEach(() => flag('all'))

describe('the person', () => {
  test('chooses a language and takes it back; only they get it, and nothing is said about it to anybody', async () => {
    const { owner, viewer, org } = await company()
    expect(await languages(owner)).toEqual({ mine: null, browser: null, orgs: { [org.id]: null } })
    const saved = await choose(owner, { language: 'de' })
    expect(saved.status).toBe(200)
    expect(saved.body.language).toBe('de')
    expect((await languages(owner)).mine).toBe('de')
    expect((await languages(viewer)).mine).toBeNull()
    // the name that comes alone leaves it as it is
    expect((await choose(owner, { displayName: 'Ada' })).body).not.toHaveProperty('language')
    expect((await languages(owner)).mine).toBe('de')
    expect((await choose(owner, { language: null })).body.language).toBeNull()
    expect((await languages(owner)).mine).toBeNull()
    for (const code of APP_LANGUAGE_CODES) expect((await choose(owner, { language: code })).body.language).toBe(code)
  })

  test('a code that is no language of the app is refused, and nothing changes', async () => {
    const { owner } = await company()
    await choose(owner, { language: 'fr' })
    for (const bad of ['ar', 'DE', 'de-AT', 'zh', '', ' de', 'de;', '__proto__', 'constructor', 5, {}, ['de']]) expect([bad, (await choose(owner, { language: bad })).status]).toEqual([bad, 400])
    expect((await choose(owner, { browserLanguage: null })).status).toBe(400)
    expect((await languages(owner)).mine).toBe('fr')
  })

  test('the app says what the browser speaks, and it is no choice', async () => {
    const { owner } = await company()
    const said = await choose(owner, { browserLanguage: 'ja' })
    expect(said.status).toBe(200)
    expect(said.body).not.toHaveProperty('language')
    expect(await languages(owner)).toMatchObject({ mine: null, browser: 'ja' })
  })

  test('a stored code that the app no longer has counts as none', async () => {
    const { owner, org } = await company()
    await w.t.admin`update users set language = 'xx', browser_language = 'yy' where id = ${owner.userId}`
    await w.t.admin`update organizations set settings = jsonb_set(settings, '{language}', '"zz"') where id = ${org.id}`
    expect(await languages(owner)).toEqual({ mine: null, browser: null, orgs: { [org.id]: null } })
    expect((await w.call(owner, 'GET', standardOf(org.id))).body).toEqual({ language: null })
  })
})

describe('the organisation', () => {
  test('an owner or admin sets its standard, once in the audit log; every member gets it; a viewer and a stranger are refused', async () => {
    const { owner, admin, viewer, org } = await company()
    const stranger = await w.signIn(uniqueEmail('lang-stranger'))
    const path = standardOf(org.id)
    expect((await w.call(viewer, 'GET', path)).body).toEqual({ language: null })
    expect((await w.call(admin, 'PUT', path, { language: 'de' })).body).toEqual({ language: 'de' })
    expect((await w.call(owner, 'PUT', path, { language: 'de' })).status).toBe(200)
    expect((await languages(viewer)).orgs).toEqual({ [org.id]: 'de' })
    expect((await w.call(viewer, 'PUT', path, { language: 'fr' })).status).toBe(403)
    for (const method of ['GET', 'PUT'] as const) expect((await w.call(stranger, method, path, method === 'PUT' ? { language: 'fr' } : undefined)).status).toBe(404)
    for (const bad of ['ar', '', "de'; drop table users; --", 5, undefined]) expect((await w.call(admin, 'PUT', path, { language: bad })).status).toBe(400)
    expect((await w.call(admin, 'PUT', path, { language: null })).body).toEqual({ language: null })
    const rows = await w.t.admin<{ details: unknown }[]>`select details from audit_events where org_id = ${org.id} and action = 'org.language_changed' order by id`
    expect(rows.map(({ details }) => details)).toEqual([{ language: 'de' }, { language: null }])
  })

  test('two people set it at the same moment: one of them is last, and each change stands in the audit log', async () => {
    const { owner, admin, org } = await company()
    const answers = await Promise.all([w.call(owner, 'PUT', standardOf(org.id), { language: 'it' }), w.call(admin, 'PUT', standardOf(org.id), { language: 'ko' })])
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    const rows = await w.t.admin<{ details: { language: string } }[]>`select details from audit_events where org_id = ${org.id} and action = 'org.language_changed' order by id`
    expect(rows).toHaveLength(2)
    expect((await w.call(owner, 'GET', standardOf(org.id))).body.language).toBe(rows[1]!.details.language)
  })

  test('two people who both saw the same one: the second is told and changes nothing, until they have seen the new one', async () => {
    const { owner, admin, org } = await company()
    const set = (who: typeof owner, language: string | null, was: string | null) => w.call(who, 'PUT', standardOf(org.id), { language, was })
    const answers = await Promise.all([set(owner, 'it', null), set(admin, 'ko', null)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    const late = answers.find(({ status }) => status === 409)!
    expect(late.body.error).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict' } })
    const first = answers.find(({ status }) => status === 200)!.body.language as string
    expect((await w.call(owner, 'GET', standardOf(org.id))).body.language).toBe(first)
    expect(await w.t.admin`select 1 from audit_events where org_id = ${org.id} and action = 'org.language_changed'`).toHaveLength(1)
    // the same choice as somebody else's is no conflict; a choice after a look at the new one counts
    expect((await set(admin, first, null)).status).toBe(200)
    expect((await set(admin, 'fr', first)).body).toEqual({ language: 'fr' })
    expect((await set(admin, null, 'fr')).body).toEqual({ language: null })
    expect((await w.call(owner, 'PUT', standardOf(org.id), { language: 'fr', was: 'xx' })).status).toBe(400)
  })
})

describe('the switch', () => {
  test('off: me.get says nothing about languages, nobody chooses one, the routes are refused, and what was chosen is there again later', async () => {
    const { owner, org } = await company()
    await choose(owner, { language: 'es' })
    await w.call(owner, 'PUT', standardOf(org.id), { language: 'de' })
    await flag('off')
    expect(await languages(owner)).toBeUndefined()
    for (const answer of [await choose(owner, { language: 'fr' }), await choose(owner, { browserLanguage: 'fr' }), await choose(owner, { displayName: 'Not kept', language: 'fr' }), await w.call(owner, 'GET', standardOf(org.id)), await w.call(owner, 'PUT', standardOf(org.id), { language: 'fr' })]) {
      expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
    }
    expect((await w.call(owner, 'GET', '/api/v1/me')).body.user.displayName).not.toBe('Not kept')
    expect((await choose(owner, { displayName: 'Kept' })).status).toBe(200)
    expect((await w.call(owner, 'GET', '/api/v1/auth/methods')).body).not.toHaveProperty('languages')
    await flag('all')
    expect(await languages(owner)).toEqual({ mine: 'es', browser: null, orgs: { [org.id]: 'de' } })
    expect((await w.call(owner, 'GET', '/api/v1/auth/methods')).body.languages).toBe(true)
  })

  test('on for one of two organisations: only that one is named', async () => {
    const { owner, org } = await company()
    const other = await createOrg(w, owner, 'Other', `lang-other-${++made}-${Date.now().toString(36)}`)
    await flag([org.id])
    expect((await languages(owner)).orgs).toEqual({ [org.id]: null })
    expect((await w.call(owner, 'PUT', standardOf(other.id), { language: 'de' })).status).toBe(403)
    expect((await choose(owner, { language: 'de' })).status).toBe(200)
    const nobody = await w.signIn(uniqueEmail('lang-outside'))
    expect(await languages(nobody)).toBeUndefined()
    expect((await choose(nobody, { language: 'de' })).status).toBe(403)
  })

  test('on for everybody and off for one organisation: who is only in that one reads English, who is in another one as well, or in none yet, chooses', async () => {
    const { owner, viewer, org } = await company()
    await choose(viewer, { language: 'de' })
    await flag('all', [org.id])
    expect(await languages(viewer)).toBeUndefined()
    expect((await choose(viewer, { language: 'fr' })).status).toBe(403)
    const other = await createOrg(w, owner, 'Other', `lang-other-${++made}-${Date.now().toString(36)}`)
    expect((await languages(owner)).orgs).toEqual({ [other.id]: null })
    expect((await choose(owner, { language: 'es' })).status).toBe(200)
    expect((await languages(await w.signIn(uniqueEmail('lang-outside')))).orgs).toEqual({})
    await flag('all')
    expect((await languages(viewer)).mine).toBe('de')
  })
})
