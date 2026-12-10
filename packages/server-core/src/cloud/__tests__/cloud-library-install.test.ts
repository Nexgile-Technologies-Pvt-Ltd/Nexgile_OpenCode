/**
 * SAG-03 step 7: Install for me on the desktop (`skills:libraryCatalog`, `skills:libraryInstallForMe`), against a
 * stand-in platform-api. The list is the organisation's active skills, sorted, with the cloud account's skills token;
 * an install or uninstall goes to the person's own route, then the library entries sync. Nothing is asked of an
 * organisation the account is not in, signed out, or for an id that is not one; each refusal is a code Settings words.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { CloudProfile } from '@nexgile/shared/cloud/types'
import { libraryCatalog, setLibraryInstallForMe, type LibraryInstallAccount, type LibraryInstallOptions } from '../cloud-library-install'
import { CloudNotSignedInError } from '../cloud-account'

const ORG = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
const OTHER = '01936f3c-7a2b-7c4d-8e5f-60718293a4b9'
const SKILL_A = '01936f3c-0000-7000-8000-0000000000aa'
const SKILL_B = '01936f3c-0000-7000-8000-0000000000ab'
const NOW = '2026-12-10T12:00:00.000Z'

interface Received { method: string; path: string; query: string; authorization: string | null }
const api = {
  received: [] as Received[],
  refuse: null as null | { status: number; code: string; details?: unknown },
}

const librarySkill = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, orgId: ORG, name, description: `How we ${name}.`, state: 'active', forEveryone: false, createdBy: null, createdAt: NOW,
  latestVersion: 1, approvedVersion: 1, pendingVersions: 0, installedForMe: false, workspaceInstalls: 0, ...extra,
})

let server: ReturnType<typeof Bun.serve>
let base = ''

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      api.received.push({ method: req.method, path: url.pathname, query: url.search, authorization: req.headers.get('authorization') })
      if (api.refuse) return Response.json({ error: { code: api.refuse.code, message: 'refused (stand-in)', requestId: 'r-1', ...(api.refuse.details ? { details: api.refuse.details } : {}) } }, { status: api.refuse.status })
      if (req.method === 'GET' && url.pathname === `/api/v1/orgs/${ORG}/skills`) {
        return Response.json({ skills: [librarySkill(SKILL_B, 'release-notes', { installedForMe: true }), librarySkill(SKILL_A, 'api-errors', { forEveryone: true, approvedVersion: null })] })
      }
      const install = /^\/api\/v1\/orgs\/([^/]+)\/me\/skills\/([^/]+)\/install$/.exec(url.pathname)
      if (install && req.method === 'POST') return Response.json({ install: { skillId: install[2], workspaceId: null, installedAt: NOW } }, { status: 200 })
      if (install && req.method === 'DELETE') return new Response(null, { status: 204 })
      return Response.json({ error: { code: 'not_found', message: 'no route', requestId: 'r-2' } }, { status: 404 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server.stop(true)
})

const PROFILE: CloudProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: ORG, slug: 'acme-dev', name: 'Acme Dev' }] }
let state: { address: string | null; signedIn: boolean; needsSignIn: boolean; profile?: CloudProfile }
let profileReads = 0
let tokenError: Error | null = null
const account: LibraryInstallAccount = {
  status: () => ({ ...state, signInPending: false }),
  getProfile: async () => {
    profileReads += 1
    return state.profile ?? null
  },
  getSkillsToken: async () => {
    if (tokenError) throw tokenError
    return 'ngat_api_skills'
  },
}

let syncs = 0
const logs: string[] = []
const options = (): LibraryInstallOptions => ({
  account,
  afterChange: async () => { syncs += 1 },
  log: { info: m => logs.push(m), warn: m => logs.push(m) },
})

beforeEach(() => {
  Object.assign(api, { received: [], refuse: null })
  state = { address: base, signedIn: true, needsSignIn: false, profile: PROFILE }
  profileReads = 0
  tokenError = null
  syncs = 0
  logs.length = 0
})

describe('Install for me: the list (skills:libraryCatalog)', () => {
  it('lists the organisation\'s active skills, sorted by name, with the account\'s skills token', async () => {
    const result = await libraryCatalog(options(), ORG)
    expect(result).toEqual({
      ok: true,
      orgId: ORG,
      skills: [
        { id: SKILL_A, name: 'api-errors', description: 'How we api-errors.', approvedVersion: null, forEveryone: true, installedForMe: false },
        { id: SKILL_B, name: 'release-notes', description: 'How we release-notes.', approvedVersion: 1, forEveryone: false, installedForMe: true },
      ],
    })
    expect(api.received).toEqual([{ method: 'GET', path: `/api/v1/orgs/${ORG}/skills`, query: '?state=active', authorization: 'Bearer ngat_api_skills' }])
  })

  it('asks nothing signed out, for another organisation or an id that is not one', async () => {
    expect(await libraryCatalog(options(), OTHER)).toEqual({ ok: false, code: 'not_found' })
    expect(profileReads).toBe(1)
    expect(await libraryCatalog(options(), 'not-an-id')).toEqual({ ok: false, code: 'not_found' })
    state = { address: base, signedIn: false, needsSignIn: true }
    expect(await libraryCatalog(options(), ORG)).toEqual({ ok: false, code: 'not_signed_in' })
    state = { address: null, signedIn: false, needsSignIn: false }
    expect(await libraryCatalog(options(), ORG)).toEqual({ ok: false, code: 'not_signed_in' })
    expect(api.received).toEqual([])
  })

  it('an organisation joined since the saved profile is found by reading the profile again', async () => {
    state = { address: base, signedIn: true, needsSignIn: false, profile: { ...PROFILE, organisations: [] } }
    let reads = 0
    const fresh: LibraryInstallAccount = { ...account, getProfile: async () => { reads += 1; return PROFILE } }
    expect((await libraryCatalog({ ...options(), account: fresh }, ORG)).ok).toBe(true)
    expect(reads).toBe(1)
  })

  it('each refusal is a code Settings words, and the log has no token', async () => {
    const cases: Array<[{ status: number; code: string; details?: unknown }, string]> = [
      [{ status: 401, code: 'unauthenticated' }, 'not_signed_in'],
      [{ status: 403, code: 'forbidden', details: { reason: 'insufficient_scope' } }, 'forbidden'],
      [{ status: 404, code: 'not_found' }, 'not_found'],
      [{ status: 503, code: 'unavailable' }, 'unreachable'],
      [{ status: 500, code: 'internal' }, 'failed'],
    ]
    for (const [refuse, code] of cases) {
      api.refuse = refuse
      expect(await libraryCatalog(options(), ORG)).toEqual({ ok: false, code: code as never })
    }
    tokenError = new CloudNotSignedInError()
    api.refuse = null
    expect(await libraryCatalog(options(), ORG)).toEqual({ ok: false, code: 'not_signed_in' })
    expect(logs.join('\n')).not.toContain('ngat_')
  })

  it('a cloud that does not answer is unreachable', async () => {
    state = { address: 'http://127.0.0.1:1', signedIn: true, needsSignIn: false, profile: PROFILE }
    expect(await libraryCatalog(options(), ORG)).toEqual({ ok: false, code: 'unreachable' })
  })
})

describe('Install for me: a change (skills:libraryInstallForMe)', () => {
  it('installs with the person\'s own route, then the library entries sync', async () => {
    expect(await setLibraryInstallForMe(options(), ORG, SKILL_B, true)).toEqual({ ok: true, installed: true })
    expect(api.received).toEqual([{ method: 'POST', path: `/api/v1/orgs/${ORG}/me/skills/${SKILL_B}/install`, query: '', authorization: 'Bearer ngat_api_skills' }])
    expect(syncs).toBe(1)
    expect(logs).toContain(`[skills-library] installed ${SKILL_B} for this person in ${ORG}`)
  })

  it('uninstalls the same way', async () => {
    expect(await setLibraryInstallForMe(options(), ORG, SKILL_B, false)).toEqual({ ok: true, installed: false })
    expect(api.received.map(r => `${r.method} ${r.path}`)).toEqual([`DELETE /api/v1/orgs/${ORG}/me/skills/${SKILL_B}/install`])
    expect(syncs).toBe(1)
  })

  it('a refused change does not sync: deprecated, library off, gone', async () => {
    api.refuse = { status: 409, code: 'conflict', details: { reason: 'skill_deprecated' } }
    expect(await setLibraryInstallForMe(options(), ORG, SKILL_B, true)).toEqual({ ok: false, code: 'deprecated' })
    api.refuse = { status: 403, code: 'feature_disabled' }
    expect(await setLibraryInstallForMe(options(), ORG, SKILL_B, true)).toEqual({ ok: false, code: 'feature_disabled' })
    api.refuse = { status: 404, code: 'not_found' }
    expect(await setLibraryInstallForMe(options(), ORG, SKILL_B, false)).toEqual({ ok: false, code: 'not_found' })
    expect(syncs).toBe(0)
  })

  it('nothing is sent for an id that is not one, another organisation or signed out', async () => {
    expect(await setLibraryInstallForMe(options(), ORG, '../../admin', true)).toEqual({ ok: false, code: 'not_found' })
    expect(await setLibraryInstallForMe(options(), OTHER, SKILL_B, true)).toEqual({ ok: false, code: 'not_found' })
    state = { address: base, signedIn: false, needsSignIn: false }
    expect(await setLibraryInstallForMe(options(), ORG, SKILL_B, true)).toEqual({ ok: false, code: 'not_signed_in' })
    expect(api.received).toEqual([])
    expect(syncs).toBe(0)
  })

  it('a sync that fails after the change still answers the change', async () => {
    const failing = { ...options(), afterChange: async () => { throw new Error('sync broke') } }
    expect(await setLibraryInstallForMe(failing, ORG, SKILL_B, true)).toEqual({ ok: true, installed: true })
    expect(logs.some(l => l.includes('sync after the change failed: sync broke'))).toBe(true)
  })
})
