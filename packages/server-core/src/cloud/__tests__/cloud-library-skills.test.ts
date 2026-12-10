/**
 * SAG-03 step 6 (desktop half): the cloud account's Skills Library entries against a stand-in platform-api on
 * 127.0.0.1 (`GET /api/v1/orgs/:orgId/me/library-skills`, the bundle route's redirect, and the signed address).
 *
 * - Signed in: one entry per organisation of the profile; the list is read with the account's token, the bundle through
 *   the signed address with no token; the skill loads with source `org` and its organisation.
 * - Signed out: the entries go at once, their checkouts at the next start (`prune`).
 * - Needs sign-in: the copies keep loading and nothing is requested.
 * - A download larger than the class's limit, a signed address that answers an error, or a token the account cannot
 *   give leaves the copy in use and records why.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CloudProfile } from '@nexgile/shared/cloud/types'
import {
  evaluateSkillsPolicy,
  getOrgSkillsState,
  invalidateSkillsCache,
  libraryEntryId,
  loadAllSkills,
  readLibraryEntries,
  setBuiltinSkillsDirForTests,
  setOrgSkillsEnvironmentForTests,
  type OrgSkillsEnvironment,
} from '@nexgile/shared/skills'
import { packLibraryBundle, sha256Hex } from '@nexgile/shared/skills/library-bundle'
import { CloudNotSignedInError } from '../cloud-account'
import { CloudLibrarySkills, LIBRARY_DOWNLOAD_MAX_BYTES, cloudLibraryAddress, type CloudLibraryAccount } from '../cloud-library-skills'

const ORG_A = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
const ORG_B = '01936f3c-7a2b-7c4d-8e5f-60718293a4b2'
const enc = new TextEncoder()

function bundleOf(name: string, description = `Use ${name} when asked.`): Uint8Array {
  return packLibraryBundle(name, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${name}\ndescription: ${description}\n---\nDo it.\n`) }])
}

// ---------------------------------------------------------------- the stand-in platform-api

interface LibrarySkill { skillId: string; name: string; version: number; bytes: Uint8Array }

const api = {
  /** The skills each organisation's library lists for the caller. */
  skills: {} as Record<string, LibrarySkill[]>,
  /** The Authorization header of every request, by path. */
  seen: [] as Array<{ path: string; authorization: string | null }>,
  /** Overrides what the signed address answers (status, or bytes). */
  signed: null as null | number | Uint8Array,
  listStatus: 200,
}

let server: ReturnType<typeof Bun.serve>
let base = ''

function listingOf(orgId: string) {
  const skills = (api.skills[orgId] ?? []).map(s => ({ skillId: s.skillId, name: s.name, version: s.version, sha256: sha256Hex(s.bytes), sizeBytes: s.bytes.length }))
  const revision = sha256Hex(enc.encode(skills.map(s => `${s.name}:${s.sha256}`).sort().join('\n')))
  return { revision, skills }
}

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const url = new URL(req.url)
      api.seen.push({ path: url.pathname, authorization: req.headers.get('authorization') })
      const list = /^\/api\/v1\/orgs\/([^/]+)\/me\/library-skills$/.exec(url.pathname)
      if (list) {
        if (req.headers.get('authorization') !== 'Bearer ngat_api_skills') return Response.json({ error: { code: 'unauthenticated', message: 'Sign in.', requestId: 'r-1' } }, { status: 401 })
        if (api.listStatus !== 200) return Response.json({ error: { code: 'internal', message: 'Down.', requestId: 'r-2' } }, { status: api.listStatus })
        return Response.json(listingOf(list[1]!))
      }
      const bundle = /^\/api\/v1\/orgs\/([^/]+)\/skills\/([^/]+)\/versions\/(\d+)\/bundle$/.exec(url.pathname)
      if (bundle) {
        const skill = (api.skills[bundle[1]!] ?? []).find(s => s.skillId === bundle[2] && s.version === Number(bundle[3]))
        if (!skill) return Response.json({ error: { code: 'not_found', message: 'No such version.', requestId: 'r-3' } }, { status: 404 })
        return new Response(null, { status: 302, headers: { location: `/objects/signed/${skill.skillId}-${skill.version}?sig=abc` } })
      }
      const signed = /^\/objects\/signed\/(.+)-(\d+)$/.exec(url.pathname)
      if (signed) {
        if (typeof api.signed === 'number') return new Response('denied', { status: api.signed })
        if (api.signed) return new Response(api.signed, { headers: { 'content-type': 'application/x-tar' } })
        const skill = Object.values(api.skills).flat().find(s => s.skillId === signed[1] && s.version === Number(signed[2]))
        return skill ? new Response(skill.bytes, { headers: { 'content-type': 'application/x-tar' } }) : new Response('gone', { status: 404 })
      }
      return new Response('not found', { status: 404 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server.stop(true)
})

// ---------------------------------------------------------------- the account

const PROFILE: CloudProfile = {
  email: 'editor@acme.test',
  name: 'Edith',
  organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev' }, { id: ORG_B, slug: 'acme-ops', name: 'Acme Ops' }],
}

let state: { address: string | null; signedIn: boolean; needsSignIn: boolean; profile?: CloudProfile }
let tokenError: Error | null
let profileReads: number

const account: CloudLibraryAccount = {
  status: () => ({ ...state, signInPending: false }),
  getProfile: async (address: string) => {
    profileReads++
    return state.address === address && state.signedIn ? state.profile ?? null : null
  },
  getSkillsToken: async () => {
    if (tokenError) throw tokenError
    return 'ngat_api_skills'
  },
}

// ---------------------------------------------------------------- the folders

let tmp: string
let workspaceRoot: string
let env: OrgSkillsEnvironment

afterAll(() => {
  setBuiltinSkillsDirForTests(undefined)
})

/** Library entries never run git. */
const noGit: OrgSkillsEnvironment['git'] = async () => { throw new Error('git is not for library entries') }

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sag03-desktop-'))
  workspaceRoot = join(tmp, 'workspace')
  mkdirSync(join(workspaceRoot, 'skills'), { recursive: true })
  mkdirSync(join(tmp, 'builtin'), { recursive: true })
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-sag03', name: 'SAG03', slug: 'sag03' }))
  setBuiltinSkillsDirForTests(join(tmp, 'builtin'))
  env = { root: join(tmp, 'org-skills'), home: tmp, git: noGit, now: () => Date.now(), policy: () => evaluateSkillsPolicy({ kind: 'policy', file: 'test', policy: {} }) }
  setOrgSkillsEnvironmentForTests(env)
  invalidateSkillsCache()
  Object.assign(api, { skills: {}, seen: [], signed: null, listStatus: 200 })
  state = { address: base, signedIn: true, needsSignIn: false, profile: PROFILE }
  tokenError = null
  profileReads = 0
})

afterEach(() => {
  setOrgSkillsEnvironmentForTests(undefined)
  rmSync(tmp, { recursive: true, force: true })
  invalidateSkillsCache()
})

const library = () => new CloudLibrarySkills({ account, env })
const orgSkills = () => {
  invalidateSkillsCache()
  return loadAllSkills(workspaceRoot).filter(s => s.source === 'org')
}

describe('the desktop\'s Skills Library entries', () => {
  it('signed in: one entry per organisation, the list read with the token, the bundle through the signed address without it', async () => {
    api.skills[ORG_A] = [{ skillId: '01936f3c-0000-7000-8000-000000000001', name: 'release-notes', version: 1, bytes: bundleOf('release-notes', 'How we write release notes.') }]
    await library().start()

    expect(readLibraryEntries(env.root).map(e => [e.orgName, e.shownUrl])).toEqual([
      ['Acme Dev', cloudLibraryAddress(base, 'acme-dev')],
      ['Acme Ops', cloudLibraryAddress(base, 'acme-ops')],
    ])
    expect(cloudLibraryAddress(`${base}/`, 'acme dev')).toBe(`${base}/o/acme%20dev/specs/skills-library`)
    const skills = orgSkills()
    expect(skills.map(s => s.slug)).toEqual(['release-notes'])
    expect(skills[0]!.metadata.description).toBe('How we write release notes.')
    expect(skills[0]!.org).toMatchObject({ id: libraryEntryId(ORG_A), repository: cloudLibraryAddress(base, 'acme-dev'), library: { orgId: ORG_A, orgName: 'Acme Dev' } })

    const lists = api.seen.filter(r => r.path.endsWith('/me/library-skills'))
    expect(lists.map(r => r.authorization)).toEqual(['Bearer ngat_api_skills', 'Bearer ngat_api_skills'])
    expect(api.seen.find(r => r.path.endsWith('/bundle'))?.authorization).toBe('Bearer ngat_api_skills')
    const download = api.seen.find(r => r.path.startsWith('/objects/signed/'))
    expect(download?.authorization).toBeNull()
    // The saved profile is used at start: no request for it
    expect(profileReads).toBe(0)

    const settings = getOrgSkillsState().repositories
    expect(settings.map(r => [r.kind, r.orgName, r.status, r.skills])).toEqual([
      ['library', 'Acme Dev', 'ok', ['release-notes']],
      ['library', 'Acme Ops', 'ok', []],
    ])
  })

  it('signed out: the entries go at once, their checkouts at the next start', async () => {
    api.skills[ORG_A] = [{ skillId: '01936f3c-0000-7000-8000-000000000001', name: 'release-notes', version: 1, bytes: bundleOf('release-notes') }]
    const first = library()
    await first.start()
    expect(orgSkills().map(s => s.slug)).toEqual(['release-notes'])

    state = { address: null, signedIn: false, needsSignIn: false }
    await first.accountChanged()
    expect(readLibraryEntries(env.root)).toEqual([])
    expect(orgSkills()).toEqual([])
    expect(existsSync(join(env.root, libraryEntryId(ORG_A)))).toBe(true)

    // The next start
    await library().start()
    expect(existsSync(join(env.root, libraryEntryId(ORG_A)))).toBe(false)
    expect(existsSync(join(env.root, libraryEntryId(ORG_B)))).toBe(false)
  })

  it('a sign-in reads the profile and syncs at once; Sync now reads the organisations again', async () => {
    state = { address: null, signedIn: false, needsSignIn: false }
    const lib = library()
    await lib.start()
    expect(readLibraryEntries(env.root)).toEqual([])

    api.skills[ORG_B] = [{ skillId: '01936f3c-0000-7000-8000-000000000002', name: 'on-call', version: 3, bytes: bundleOf('on-call') }]
    state = { address: base, signedIn: true, needsSignIn: false, profile: { ...PROFILE, organisations: [PROFILE.organisations[1]!] } }
    await lib.accountChanged()
    expect(profileReads).toBe(1)
    expect(orgSkills().map(s => [s.slug, s.org?.library?.orgName])).toEqual([['on-call', 'Acme Ops']])

    state.profile = PROFILE
    await lib.refresh()
    expect(profileReads).toBe(2)
    expect(readLibraryEntries(env.root).map(e => e.orgName)).toEqual(['Acme Dev', 'Acme Ops'])
  })

  it('needs a sign-in: the copies keep loading and nothing is requested', async () => {
    api.skills[ORG_A] = [{ skillId: '01936f3c-0000-7000-8000-000000000001', name: 'release-notes', version: 1, bytes: bundleOf('release-notes') }]
    const lib = library()
    await lib.start()
    state = { ...state, signedIn: false, needsSignIn: true }
    api.seen = []
    await lib.accountChanged()
    await library().start()
    expect(api.seen).toEqual([])
    expect(readLibraryEntries(env.root).map(e => e.orgName)).toEqual(['Acme Dev', 'Acme Ops'])
    expect(orgSkills().map(s => s.slug)).toEqual(['release-notes'])
  })

  it('a token the account cannot give, a list that fails, a signed address that refuses or a download past the limit keep the copy in use', async () => {
    const v1 = { skillId: '01936f3c-0000-7000-8000-000000000001', name: 'release-notes', version: 1, bytes: bundleOf('release-notes') }
    api.skills[ORG_A] = [v1]
    const lib = library()
    await lib.start()
    const revision = getOrgSkillsState().repositories[0]!.sha

    api.skills[ORG_A] = [{ ...v1, version: 2, bytes: bundleOf('release-notes', 'Version two.') }]
    const failed = async () => {
      await lib.sync()
      const repo = getOrgSkillsState().repositories[0]!
      expect(repo).toMatchObject({ status: 'error', sha: revision, skills: ['release-notes'] })
      expect(orgSkills().map(s => s.metadata.description)).toEqual(['Use release-notes when asked.'])
      return repo.error
    }

    tokenError = new CloudNotSignedInError('Sign in to Nexgile Cloud again to load your organisation\'s Skills Library.')
    expect((await failed())?.values?.reason).toContain('Skills Library')
    tokenError = null

    api.listStatus = 500
    expect((await failed())?.code).toBe('library')
    api.listStatus = 200

    api.signed = 403
    expect((await failed())?.values?.reason).toContain('HTTP 403')

    api.signed = new Uint8Array(LIBRARY_DOWNLOAD_MAX_BYTES + 1)
    expect((await failed())?.values?.reason).toContain(`larger than ${LIBRARY_DOWNLOAD_MAX_BYTES} bytes`)

    api.signed = null
    await lib.sync()
    expect(getOrgSkillsState().repositories[0]).toMatchObject({ status: 'ok' })
    expect(orgSkills().map(s => s.metadata.description)).toEqual(['Version two.'])
  })
})
