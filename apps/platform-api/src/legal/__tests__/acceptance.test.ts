/**
 * OPS-14 (#475): `requireLegalAcceptance` and its gate without PostgreSQL (acceptance.integration.ts has the table,
 * the routes and the gateway): who it applies to, what it remembers, a new version, and where the binder calls it.
 */
import { describe, expect, test } from 'bun:test'
import { ACCEPTED_DOCUMENTS, defineRoute, LEGAL_VERSIONS, LegalNotAcceptedDetails, ROUTES, type AcceptedDocument, type LegalVersion } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import { z } from 'zod'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { publicHandler, sessionWrite } from '../../../test/helpers/routes.ts'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { ALLOW_ALL_LEGAL_GATE, createLegalGate, LEGAL_EXEMPT_ROUTES, legalSubject, requireLegalAcceptance, withPages, type LegalGate } from '../acceptance.ts'

const CURRENT = '2026-12-02'

/** A Db over in-memory acceptances: `withUser` answers the person's rows, and counts each read. */
function acceptancesDb(rows: Array<{ userId: string; document: AcceptedDocument; version: string }>) {
  const reads: string[] = []
  const db = {
    reads,
    rows,
    async withUser<T>(userId: string, fn: (tx: unknown) => Promise<T>): Promise<T> {
      reads.push(userId)
      const tx = { sql: async () => rows.filter((r) => r.userId === userId).map(({ document, version }) => ({ document, version })) }
      return fn(tx)
    },
  }
  return db as typeof db & Db
}

const accepted = (userId: string, version = CURRENT) => ACCEPTED_DOCUMENTS.map((document) => ({ userId, document, version }))

const people: Record<string, Principal> = {
  user: { kind: 'user', userId: 'u1', sessionId: 's1' },
  oauth: { kind: 'oauth', userId: 'u2', clientId: 'c', clientName: 'An app', grantId: 'g', scopes: ['specs:read'], resource: 'http://x/mcp', expiresAt: 0 },
  personalToken: { kind: 'api_token', tokenId: 't1', orgId: 'o', tokenKind: 'personal', userId: 'u3', scopes: [], serviceRole: null },
}
const notPeople: Record<string, Principal> = {
  serviceToken: { kind: 'api_token', tokenId: 't2', orgId: 'o', tokenKind: 'service', userId: 'u4', scopes: [], serviceRole: 'editor' },
  runner: { kind: 'runner', runnerInstanceId: 'r', orgId: 'o', workspaceId: 'w', homeWorkspaceId: 'w', credentialId: 'c', credential: 'session' },
  operator: { kind: 'operator', name: 'ops' },
  anonymous: { kind: 'anonymous' },
}

async function refusal(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError)
    return err as ApiError
  }
  throw new Error('expected 403 legal_not_accepted')
}

describe('who it applies to', () => {
  test('a person: a session, an OAuth client for its person, a personal token; never a service token, runner, operator or anonymous caller', () => {
    expect(Object.fromEntries(Object.entries(people).map(([k, p]) => [k, legalSubject(p)]))).toEqual({ user: 'u1', oauth: 'u2', personalToken: 'u3' })
    for (const p of Object.values(notPeople)) expect(legalSubject(p)).toBeNull()
  })

  test('refuses each kind of person with 403 legal_not_accepted and the three documents; lets the others through without a read', async () => {
    const db = acceptancesDb([])
    const gate = createLegalGate({ db })
    for (const p of Object.values(people)) {
      const err = await refusal(requireLegalAcceptance(gate, p, 'me.get'))
      expect([err.status, err.code]).toEqual([403, 'legal_not_accepted'])
      expect(LegalNotAcceptedDetails.parse(err.details)).toEqual({
        required: [
          { document: 'terms', version: CURRENT, url: '/legal/terms' },
          { document: 'acceptable-use', version: CURRENT, url: '/legal/acceptable-use' },
          { document: 'privacy', version: CURRENT, url: '/legal/privacy' },
        ],
      })
    }
    expect(db.reads).toEqual(['u1', 'u2', 'u3'])
    for (const p of Object.values(notPeople)) await requireLegalAcceptance(gate, p, 'me.get')
    expect(db.reads).toHaveLength(3)
  })

  test('the routes of the acceptance screen and sign-out are exempt, and are session routes of ROUTES', async () => {
    expect([...LEGAL_EXEMPT_ROUTES].sort()).toEqual(['auth.signOut', 'legal.accept', 'legal.required', 'me.company.get'])
    const routes = ROUTES as Record<string, { auth: string; path: string }>
    for (const id of LEGAL_EXEMPT_ROUTES) expect({ id, auth: routes[id]?.auth }).toEqual({ id, auth: 'session' })
    expect([routes['legal.required']?.path, routes['legal.accept']?.path]).toEqual(['/api/v1/legal/required', '/api/v1/legal/accept'])
    const db = acceptancesDb([])
    const gate = createLegalGate({ db })
    for (const id of LEGAL_EXEMPT_ROUTES) await requireLegalAcceptance(gate, people.user!, id)
    expect(db.reads).toEqual([])
  })
})

describe('the gate', () => {
  test('remembers a person once they are up to date, never a refusal; forget() reads again', async () => {
    const db = acceptancesDb([])
    const gate = createLegalGate({ db })
    expect(await gate.required('u1')).toHaveLength(3)
    expect(await gate.required('u1')).toHaveLength(3)
    expect(db.reads).toEqual(['u1', 'u1'])
    db.rows.push(...accepted('u1'))
    expect(await gate.required('u1')).toEqual([])
    expect(await gate.required('u1')).toEqual([])
    expect(db.reads).toEqual(['u1', 'u1', 'u1'])
    gate.forget('u1')
    expect(await gate.required('u1')).toEqual([])
    expect(db.reads).toEqual(['u1', 'u1', 'u1', 'u1'])
  })

  test('remembers at most cacheSize people, dropping the one seen longest ago', async () => {
    const db = acceptancesDb([...accepted('a'), ...accepted('b'), ...accepted('c')])
    const gate = createLegalGate({ db, cacheSize: 2 })
    for (const id of ['a', 'b', 'a', 'c', 'a', 'b']) await gate.required(id)
    // a, b read; a remembered (now newest); c read, b dropped; a remembered; b read again
    expect(db.reads).toEqual(['a', 'b', 'c', 'b'])
  })

  test('only what is missing: a person who accepted the terms alone is asked for the other two', async () => {
    const gate = createLegalGate({ db: acceptancesDb([{ userId: 'u1', document: 'terms', version: CURRENT }]) })
    expect(await gate.required('u1')).toEqual(withPages([{ document: 'acceptable-use', version: CURRENT }, { document: 'privacy', version: CURRENT }]))
  })

  test('a new version with requiresReacceptance asks again for that document; one without asks nothing', async () => {
    const db = acceptancesDb([...accepted('u1')])
    const next = (requiresReacceptance: boolean): Record<AcceptedDocument, readonly LegalVersion[]> => ({
      ...LEGAL_VERSIONS,
      terms: [...LEGAL_VERSIONS.terms, { version: '2027-03-01', requiresReacceptance }],
    })
    expect(await createLegalGate({ db, versions: next(true) }).required('u1')).toEqual([{ document: 'terms', version: '2027-03-01', url: '/legal/terms' }])
    expect(await createLegalGate({ db, versions: next(false) }).required('u1')).toEqual([])
    // Someone who never accepted accepts the current version, whatever the earlier ones asked
    expect((await createLegalGate({ db, versions: next(false) }).required('new')).map((r) => [r.document, r.version])).toEqual([
      ['terms', '2027-03-01'],
      ['acceptable-use', CURRENT],
      ['privacy', CURRENT],
    ])
  })

  test('the allow-all gate of the test app refuses no one and has the published versions', async () => {
    expect(await ALLOW_ALL_LEGAL_GATE.required('anyone')).toEqual([])
    expect(ALLOW_ALL_LEGAL_GATE.versions).toBe(LEGAL_VERSIONS)
  })
})

describe('in the binder', () => {
  const refusingGate = (): LegalGate & { asked: string[] } => {
    const asked: string[] = []
    return {
      asked,
      versions: LEGAL_VERSIONS,
      required: async (userId) => {
        asked.push(userId)
        return withPages([{ document: 'terms', version: CURRENT }])
      },
      forget: () => {},
    }
  }
  const user = { authenticate: async () => ({ kind: 'user', userId: 'u1', sessionId: 's1' }) as Principal }
  const exempt = defineRoute({ id: 'legal.required', method: 'GET', path: '/api/v1/x-legal', response: z.strictObject({ ok: z.boolean() }), auth: 'session', scope: 'user' })
  const open = defineRoute({ id: 'things.open', method: 'GET', path: '/api/v1/x-open', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })
  const handler = publicHandler({ authz: async () => 'allow', rateLimit: { key: 'user', limit: 100, windowSeconds: 60 }, audit: null })

  test('refuses a session route with 403 legal_not_accepted before the body is read; exempt and public routes answer', async () => {
    const gate = refusingGate()
    let ran = 0
    const t = buildTestApp({
      routes: { 'things.update': sessionWrite, 'legal.required': exempt, 'things.open': open },
      handlers: {
        'things.update': { ...handler, audit: { none: 'test' }, handle: async () => ({ ok: !!++ran }) },
        'legal.required': handler,
        'things.open': publicHandler(),
      },
      deps: { authenticator: user, legal: gate, csrfVerifier: { verify: () => {} } as never },
    })
    // Not JSON, too: the refusal comes before the input is read
    const res = await t.request('/api/v1/session-things', { method: 'POST', body: 'not json', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5180' } })
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: { code: string; details: unknown } }
    expect(body.error.code).toBe('legal_not_accepted')
    expect(body.error.details).toEqual({ required: [{ document: 'terms', version: CURRENT, url: '/legal/terms' }] })
    expect(ran).toBe(0)
    expect((await t.request('/api/v1/x-legal')).status).toBe(200)
    expect((await t.request('/api/v1/x-open')).status).toBe(200)
    expect(gate.asked).toEqual(['u1'])
  })

  test('a signed-out caller gets 401, not 403: the principal is checked first', async () => {
    const gate = refusingGate()
    const t = buildTestApp({ routes: { 'things.update': sessionWrite }, handlers: { 'things.update': { ...handler, audit: { none: 'test' } } }, deps: { legal: gate } })
    expect((await t.request('/api/v1/session-things', { method: 'POST', body: '{"value":"a"}', headers: { 'Content-Type': 'application/json' } })).status).toBe(401)
    expect(gate.asked).toEqual([])
  })

  test('the test app passes the allow-all gate unless a test asks for the real one', () => {
    expect(buildTestApp().deps.legal).toBe(ALLOW_ALL_LEGAL_GATE)
    expect(buildTestApp({ legalAcceptance: true }).deps.legal).not.toBe(ALLOW_ALL_LEGAL_GATE)
  })
})
