/**
 * SAG-03 step 5: Publish to organisation from the desktop (`skills:publishToLibrary`), against a stand-in platform-api
 * on 127.0.0.1 that reads the tar it is sent.
 *
 * - The workspace skill's folder goes as the raw body (`application/x-tar`, the canonical bundle, with its files and
 *   executable bit), with the account's token and an `Idempotency-Key`; the answer is the version and its review.
 * - Refused here, with nothing sent: not signed in, an organisation that is not the account's, a skill of another
 *   source, a link in the folder, a tar past 10 MB.
 * - The library's refusals keep their meaning: `scan_blocked` with its findings, `bundle_invalid` with its rule,
 *   `feature_disabled`, and a cloud that does not answer.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CloudProfile } from '@nexgile/shared/cloud/types'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import { invalidateSkillsCache, setBuiltinSkillsDirForTests, setOrgSkillsEnvironmentForTests } from '@nexgile/shared/skills'
import { readLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import type { SkillPublishRequest } from '@nexgile/shared/skills/library-publish-types'
import { loadWorkspaceConfig, saveWorkspaceConfig } from '@nexgile/shared/workspaces'
import { exportSkillBundle, publishSkillToLibrary, skillExportFolders, type PublishAccount } from '../cloud-library-publish'

const ORG = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
const OTHER = '01936f3c-7a2b-7c4d-8e5f-60718293a4b9'
const SKILL_ID = '01936f3c-0000-7000-8000-0000000000aa'
const USER_ID = '01936f3c-0000-7000-8000-0000000000bb'
const NOW = '2026-12-10T12:00:00.000Z'

// ---------------------------------------------------------------- the stand-in platform-api

interface Received { source: string | null; contentType: string | null; authorization: string | null; key: string | null; bytes: Uint8Array }
const api = {
  received: [] as Received[],
  /** Set: the answer instead of a 201. */
  refuse: null as null | { status: number; code: string; message: string; details?: unknown },
  review: 'pending' as 'pending' | 'approved',
}

function published(bytes: Uint8Array) {
  const bundle = readLibraryBundle(bytes)
  return {
    skill: {
      id: SKILL_ID, orgId: ORG, name: bundle.name, description: bundle.description, state: 'active', forEveryone: false,
      createdBy: USER_ID, createdAt: NOW, latestVersion: 1, approvedVersion: api.review === 'approved' ? 1 : null,
      pendingVersions: api.review === 'pending' ? 1 : 0, installedForMe: false, workspaceInstalls: 0,
    },
    version: {
      skillId: SKILL_ID, version: 1, sha256: 'a'.repeat(64), sizeBytes: bytes.length, fileCount: bundle.files.length,
      scan: { files: bundle.files.length, bytes: bundle.unpackedBytes, counts: { high: 0, medium: 1, low: 0 }, findings: [], truncated: false, level: 'block-high' },
      review: api.review, reviewedBy: null, reviewedAt: null, publishedBy: USER_ID,
      publishedFrom: { kind: 'desktop', source: 'workspace' }, publishedAt: NOW,
    },
  }
}

let server: ReturnType<typeof Bun.serve>
let base = ''

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const match = /^\/api\/v1\/orgs\/([^/]+)\/skills$/.exec(url.pathname)
      if (!match || req.method !== 'POST') return new Response('not found', { status: 404 })
      const bytes = new Uint8Array(await req.arrayBuffer())
      api.received.push({
        source: url.searchParams.get('source'),
        contentType: req.headers.get('content-type'),
        authorization: req.headers.get('authorization'),
        key: req.headers.get('idempotency-key'),
        bytes,
      })
      if (api.refuse) return Response.json({ error: { code: api.refuse.code, message: api.refuse.message, requestId: 'r-1', ...(api.refuse.details ? { details: api.refuse.details } : {}) } }, { status: api.refuse.status })
      return Response.json(published(bytes), { status: 201 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server.stop(true)
  setBuiltinSkillsDirForTests(undefined)
})

// ---------------------------------------------------------------- the account and the workspace

const PROFILE: CloudProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: ORG, slug: 'acme-dev', name: 'Acme Dev' }] }
let state: { address: string | null; signedIn: boolean; needsSignIn: boolean; profile?: CloudProfile }
const account: PublishAccount = {
  status: () => ({ ...state, signInPending: false }),
  getProfile: async () => state.profile ?? null,
  getSkillsToken: async () => 'ngat_api_skills',
}

let tmp: string
let workspaceRoot: string

function writeSkill(name: string, extra: Record<string, string> = {}): string {
  const folder = join(workspaceRoot, 'skills', name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: How we write ${name}.\n---\nDo it.\n`)
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  return folder
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sag03-publish-'))
  workspaceRoot = join(tmp, 'workspace')
  mkdirSync(join(workspaceRoot, 'skills'), { recursive: true })
  mkdirSync(join(tmp, 'builtin'), { recursive: true })
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-publish', name: 'Publish', slug: 'publish' }))
  setBuiltinSkillsDirForTests(join(tmp, 'builtin'))
  // No organisation skills here
  setOrgSkillsEnvironmentForTests({ root: join(tmp, 'org-skills'), home: tmp, git: async () => { throw new Error('no git') }, now: () => Date.now(), policy: () => ({ failedClosed: { file: 'x', reason: 'test' } }) as never })
  invalidateSkillsCache()
  Object.assign(api, { received: [], refuse: null, review: 'pending' })
  state = { address: base, signedIn: true, needsSignIn: false, profile: PROFILE }
})

afterEach(() => {
  setOrgSkillsEnvironmentForTests(undefined)
  rmSync(tmp, { recursive: true, force: true })
  invalidateSkillsCache()
})

const publish = (request: Partial<SkillPublishRequest> = {}, key?: string) => publishSkillToLibrary({
  account,
  workspaceRoot,
  request: { slug: 'release-notes', source: 'workspace', orgId: ORG, ...request },
  ...(key ? { idempotencyKey: key } : {}),
})

describe('Publish to organisation (skills:publishToLibrary)', () => {
  it('sends the folder as the canonical tar with the token and an Idempotency-Key, and answers the version and its review', async () => {
    const folder = writeSkill('release-notes', { 'scripts/check.sh': '#!/bin/sh\necho ok\n', 'templates/notes.md': '# Notes\n' })
    chmodSync(join(folder, 'scripts/check.sh'), 0o755)
    writeFileSync(join(folder, '.DS_Store'), 'finder')

    expect(await publish()).toEqual({ ok: true, orgId: ORG, orgName: 'Acme Dev', skillId: SKILL_ID, version: 1, review: 'pending', scan: { high: 0, medium: 1, low: 0 } })
    expect(api.received).toHaveLength(1)
    const sent = api.received[0]!
    expect(sent).toMatchObject({ source: 'workspace', contentType: 'application/x-tar', authorization: 'Bearer ngat_api_skills' })
    expect(sent.key).toMatch(/^[0-9a-f-]{36}$/)
    const bundle = readLibraryBundle(sent.bytes)
    expect(bundle.name).toBe('release-notes')
    expect(bundle.files.map(f => [f.path, f.executable])).toEqual([['SKILL.md', false], ['scripts/check.sh', true], ['templates/notes.md', false]])

    // Approved at once where the organisation does not review
    api.review = 'approved'
    expect(await publish({}, 'fixed-key')).toMatchObject({ ok: true, review: 'approved' })
    expect(api.received[1]!.key).toBe('fixed-key')
  })

  it('refuses here, sending nothing: not signed in, another organisation, no such skill, a link, a tar past 10 MB', async () => {
    writeSkill('release-notes')
    state = { address: base, signedIn: false, needsSignIn: true, profile: PROFILE }
    expect(await publish()).toMatchObject({ ok: false, code: 'not_signed_in', message: 'Sign in to Nexgile Cloud again to publish.' })
    state = { address: null, signedIn: false, needsSignIn: false }
    expect(await publish()).toMatchObject({ ok: false, code: 'not_signed_in' })
    state = { address: base, signedIn: true, needsSignIn: false, profile: PROFILE }

    expect(await publish({ orgId: OTHER })).toMatchObject({ ok: false, code: 'not_found', message: 'You are not a member of that organisation.' })
    expect(await publish({ orgId: 'not-an-id' })).toMatchObject({ ok: false, code: 'not_found' })
    expect(await publish({ slug: 'missing' })).toMatchObject({ ok: false, code: 'not_found' })
    expect(await publish({ source: 'global' })).toMatchObject({ ok: false, code: 'not_found' })
    expect(await publish({ source: 'builtin' as never })).toMatchObject({ ok: false, code: 'not_found' })

    const linked = writeSkill('linked')
    symlinkSync(join(tmp, 'builtin'), join(linked, 'elsewhere'))
    invalidateSkillsCache()
    expect(await publish({ slug: 'linked' })).toMatchObject({ ok: false, code: 'bundle_invalid', rule: 'symlink', file: 'elsewhere' })

    const big = writeSkill('big-skill')
    writeFileSync(join(big, 'data.bin'), new Uint8Array(10 * 1024 * 1024))
    invalidateSkillsCache()
    expect(await publish({ slug: 'big-skill' })).toMatchObject({ ok: false, code: 'bundle_too_large' })

    expect(api.received).toEqual([])
  })

  it('keeps the library\'s refusals: scan_blocked with its findings, bundle_invalid with its rule, feature_disabled, a cloud that does not answer', async () => {
    writeSkill('release-notes')
    api.refuse = {
      status: 422,
      code: 'scan_blocked',
      message: 'The scan found 1 high finding, which this organisation blocks.',
      details: { findings: [{ severity: 'high', ruleId: 'injection.ignore-instructions', file: 'SKILL.md', line: 7, reason: 'x', match: 'y' }] },
    }
    expect(await publish()).toEqual({
      ok: false,
      code: 'scan_blocked',
      message: 'The scan found 1 high finding, which this organisation blocks.',
      findings: ['injection.ignore-instructions (SKILL.md:7)'],
    })

    api.refuse = { status: 422, code: 'bundle_invalid', message: 'config/.env holds a secret.', details: { rule: 'secret', file: 'config/.env' } }
    expect(await publish()).toMatchObject({ ok: false, code: 'bundle_invalid', rule: 'secret', file: 'config/.env' })

    api.refuse = { status: 403, code: 'feature_disabled', message: 'Off.' }
    expect(await publish()).toMatchObject({ ok: false, code: 'feature_disabled', message: 'Your organisation has turned the Skills Library off.' })

    api.refuse = { status: 403, code: 'forbidden', message: 'You may not publish skills in this organisation.' }
    expect(await publish()).toMatchObject({ ok: false, code: 'forbidden', message: 'You may not publish skills in this organisation.' })

    state = { ...state, address: 'http://127.0.0.1:9' }
    expect(await publish()).toMatchObject({ ok: false, code: 'unreachable' })
  })
})

describe('A cloud runner\'s skills:exportBundle', () => {
  /** A folder skill in a repository's checkout, outside the workspace's own folder, as on a runner. */
  function checkoutWithSkill(name: string): string {
    const checkout = join(tmp, 'repos', 'hello-world')
    const folder = join(checkout, '.agents', 'skills', name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: The deploy checklist.\n---\nCheck it.\n`)
    // A runner trusts each repository's checkout once its owner trusts it (RUN-05); folder skills load only then
    addTrustedFolder(checkout)
    trusted.push(checkout)
    return checkout
  }
  const trusted: string[] = []
  afterEach(() => {
    for (const folder of trusted.splice(0)) removeTrustedFolder(folder)
  })
  const reasonOf = (error: unknown) => (error as { data?: { reason?: string } }).data?.reason

  it('packs a folder skill of one of the workspace\'s projects, whose folder is outside the workspace\'s own', async () => {
    const checkout = checkoutWithSkill('deploy-checklist')
    const exported = await exportSkillBundle(workspaceRoot, { slug: 'deploy-checklist', source: 'project', workingDirectory: checkout }, [checkout])
    expect(exported.name).toBe('deploy-checklist')
    const bundle = readLibraryBundle(new Uint8Array(Buffer.from(exported.tarBase64, 'base64')))
    expect(bundle.files.map(f => f.path)).toEqual(['SKILL.md'])
  })

  it('packs a folder skill of the folder the workspace\'s chats start in', async () => {
    const start = checkoutWithSkill('operator-guide')
    expect(await skillExportFolders(workspaceRoot)).toEqual([])
    const config = loadWorkspaceConfig(workspaceRoot) ?? { id: 'w', name: 'W', slug: 'w', createdAt: 0, updatedAt: 0 }
    saveWorkspaceConfig(workspaceRoot, { ...config, defaults: { ...config.defaults, workingDirectory: start } })
    const folders = await skillExportFolders(workspaceRoot)
    expect(folders).toEqual([start])
    const exported = await exportSkillBundle(workspaceRoot, { slug: 'operator-guide', source: 'project', workingDirectory: start }, folders)
    expect(exported.name).toBe('operator-guide')
  })

  it('refuses a folder that is neither in the workspace\'s folder nor a project\'s (skill_not_found), and a project skill without its folder', async () => {
    const checkout = checkoutWithSkill('deploy-checklist')
    expect(reasonOf(await exportSkillBundle(workspaceRoot, { slug: 'deploy-checklist', source: 'project', workingDirectory: checkout }).catch(e => e))).toBe('skill_not_found')
    expect(reasonOf(await exportSkillBundle(workspaceRoot, { slug: 'deploy-checklist', source: 'project', workingDirectory: checkout }, [join(tmp, 'repos', 'other')]).catch(e => e))).toBe('skill_not_found')
    expect(reasonOf(await exportSkillBundle(workspaceRoot, { slug: 'deploy-checklist', source: 'project' }, [checkout]).catch(e => e))).toBe('skill_not_found')
  })

  it('packs a workspace skill', async () => {
    writeSkill('release-notes', { 'templates/notes.md': '## Changes\n' })
    const exported = await exportSkillBundle(workspaceRoot, { slug: 'release-notes', source: 'workspace' })
    expect(readLibraryBundle(new Uint8Array(Buffer.from(exported.tarBase64, 'base64'))).files.map(f => f.path)).toEqual(['SKILL.md', 'templates/notes.md'])
  })
})
