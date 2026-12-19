/**
 * RUN-19: `support/gitlab.ts`, the web suite's view of the stack's fake GitLab, against the stack's own server
 * (`startDevGitLab`, as `cloud:dev --gitlab=fake` starts it) over HTTPS with its own certificate: the project and file
 * names match the server's, the health check reads false for anything but that server with that certificate, and the
 * merge request list is the token's, with no token in any error.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureTlsCert } from '../../../../../infra/dev/fake-github/tls.ts'
import { DEV_GITLAB_PROJECT, startDevGitLab, type DevGitLab } from '../../../../../infra/dev/fake-gitlab/server.ts'
import { checkSignature } from '../../../../platform-api/src/modules/git/gitlab-webhook-signature.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabFiles, fakeGitlabGet, fakeGitlabMergeRequests, fakeGitlabRequest, fakeGitlabToken, newGitlabSigningToken, signedGitlabDelivery } from '../gitlab.ts'

const dir = mkdtempSync(join(tmpdir(), 'web-e2e-gitlab-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('names', () => {
  test("the project is the dev server's, and the files are under the stack's data folder or the override", () => {
    expect(FAKE_GITLAB_PROJECT).toBe(DEV_GITLAB_PROJECT.fullPath)
    // join(): the paths use the system's separator (backslashes on Windows)
    expect(fakeGitlabFiles({}, '/repo')).toEqual({ certFile: join('/repo/infra/.data/fake-gitlab/tls/cert.pem'), tokenFile: join('/repo/infra/.data/fake-gitlab/token') })
    expect(fakeGitlabFiles({ NEXGILE_E2E_FAKE_GITLAB_DATA_DIR: '/data' }, '/repo')).toEqual({ certFile: join('/data/fake-gitlab/tls/cert.pem'), tokenFile: join('/data/fake-gitlab/token') })
  })

  test('an empty token file is refused, naming the file only', () => {
    const empty = join(dir, 'empty-token')
    writeFileSync(empty, '\n')
    expect(() => fakeGitlabToken({ certFile: join(dir, 'none.pem'), tokenFile: empty })).toThrow(`the fake GitLab's token file is empty (${empty})`)
  })
})

describe('SYNC-6: a signed delivery', () => {
  test("PLT-06's check accepts it with the key, and refuses another key or a changed body", () => {
    const token = newGitlabSigningToken()
    expect(token.text).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    const now = Date.parse('2026-12-19T10:00:00Z')
    const d = signedGitlabDelivery('Merge Request Hook', { object_kind: 'merge_request', object_attributes: { iid: 3 } }, token.key, now)
    expect(d.headers['x-gitlab-event']).toBe('Merge Request Hook')
    const check = (key: Uint8Array, body: string) => checkSignature({ key, webhookId: d.headers['webhook-id']!, timestamp: d.headers['webhook-timestamp']!, signature: d.headers['webhook-signature']!, body: new TextEncoder().encode(body), nowMs: now })
    expect(check(token.key, d.body)).toBe('valid')
    expect(check(newGitlabSigningToken().key, d.body)).toBe('mismatch')
    expect(check(token.key, d.body.replace('3', '4'))).toBe('mismatch')
  })
})

describe("against the stack's fake GitLab over HTTPS", () => {
  const data = join(dir, 'data')
  const files = fakeGitlabFiles({ NEXGILE_E2E_FAKE_GITLAB_DATA_DIR: data })
  let dev: DevGitLab | undefined
  let skip: string | null = null

  beforeAll(() => {
    mkdirSync(data, { recursive: true })
    try {
      dev = startDevGitLab({ port: 0, dataDir: data })
    } catch (error) {
      skip = error instanceof Error ? error.message : String(error)
    }
  })
  afterAll(() => dev?.gitlab.stop())

  test('the files are where the server writes them', () => {
    if (skip) return console.warn(`[gitlab support] skipped: ${skip}`)
    expect(files).toEqual({ certFile: dev!.certFile, tokenFile: dev!.tokenFile })
    expect(fakeGitlabToken(files)).toMatch(/^glpat-[\w-]{20,}$/)
  })

  test('answers its health check trusting its own certificate; another certificate, none, or nothing listening reads false', async () => {
    if (skip) return console.warn(`[gitlab support] skipped: ${skip}`)
    const base = dev!.baseUrl
    expect(base).toMatch(/^https:\/\/localhost:\d+$/)
    expect(await fakeGitlabAnswers({ base, files })).toBe(true)
    const other = ensureTlsCert(join(dir, 'other-tls'))
    if (!('error' in other)) expect(await fakeGitlabAnswers({ base, files: { ...files, certFile: other.certFile } })).toBe(false)
    expect(await fakeGitlabAnswers({ base, files: { ...files, certFile: join(dir, 'missing.pem') } })).toBe(false)
    // plain HTTP to the HTTPS port, and a port nothing listens on
    expect(await fakeGitlabAnswers({ base: base.replace('https:', 'http:'), files })).toBe(false)
    expect(await fakeGitlabAnswers({ base: 'https://localhost:1', files })).toBe(false)
  })

  test("lists the project's merge requests as the token sees them; a refused token is an error without the token", async () => {
    if (skip) return console.warn(`[gitlab support] skipped: ${skip}`)
    const base = dev!.baseUrl
    const token = fakeGitlabToken(files)
    const opened = dev!.gitlab.openMergeRequest(DEV_GITLAB_PROJECT.id, { source: 'nexgile/thread-abc/notes', title: 'Release notes', description: 'Body.\n\nWritten by Nexgile OpenCode.' })
    const mrs = await fakeGitlabMergeRequests(token, FAKE_GITLAB_PROJECT, { base, files })
    expect(mrs.find(m => m.iid === opened.iid)).toMatchObject({ title: 'Release notes', state: 'opened', source_branch: 'nexgile/thread-abc/notes', target_branch: 'main' })

    const refused = `glpat-${'x'.repeat(20)}`
    const error = await fakeGitlabMergeRequests(refused, FAKE_GITLAB_PROJECT, { base, files }).then(() => null, (e: Error) => e)
    expect(error?.message).toBe(`the fake GitLab answered the merge requests of ${FAKE_GITLAB_PROJECT} with 401`)
    expect(error?.message).not.toContain(refused)
    // a project the token does not reach
    expect((await fakeGitlabGet(`/api/v4/projects/${encodeURIComponent('other/project')}`, { base, files, token })).status).toBe(404)
  })
})
