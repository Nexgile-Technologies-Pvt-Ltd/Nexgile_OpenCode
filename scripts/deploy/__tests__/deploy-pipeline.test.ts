/**
 * OPS-03 M2 and M3 without a cloud account: the release manifest, the web app's upload order and rollback, the GitHub
 * deployment record, the promotion check of the code owner's approval against a fake GitHub API, and the deploy,
 * promotion and rollback plans with the commands they run.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DirectoryStore } from '../../release/store.ts'
import { waitForJob, applyPlan, checkApi, checkIndex, deployPlan, main as deployMain, productionRef, promotePlan, promotionChecks, route, readEnvironment, renderPlan, rollbackPlan, runnerPromotePlan, type Command, type EnvironmentSettings } from '../deploy.ts'
import { main as recordMain, currentDeployment, recordDeployment, successfulDeployment, type GitHubApi } from '../github-deployments.ts'
import { buildManifest, main as manifestMain, manifestProblems, migrationNames, readManifest, sameRelease, type ReleaseManifest } from '../manifest.ts'
import { checkPromotion, codeOwnersOf, codeOwnersPatternMatches } from '../promotion-check.ts'
import { buildFiles, goLive, headerDifferences, main as webMain, stageWithList, KEEP_RELEASES, RELEASES_INDEX } from '../web-publish.ts'

const SHA = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)
const digest = (c: string) => `sha256:${c.repeat(64)}`
const REGISTRY = '111122223333.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging'
const PROD_REGISTRY = '444455556666.dkr.ecr.us-east-2.amazonaws.com/nexgile-production'
const IMAGES = { 'platform-api': `${REGISTRY}/platform-api@${digest('1')}`, 'cloud-runner': `${REGISTRY}/cloud-runner@${digest('2')}`, backup: `${REGISTRY}/backup@${digest('3')}` }
const RUNNER_STABLE = `${REGISTRY}/cloud-runner@${digest('9')}`

let work: string

/** A small web build: hashed assets, other files, build files that are never uploaded, and the entry. */
function webDist(name: string, release: string, asset = 'index-AAAA.js'): string {
  const dist = join(work, name)
  mkdirSync(join(dist, 'assets'), { recursive: true })
  mkdirSync(join(dist, 'meta'), { recursive: true })
  writeFileSync(join(dist, 'index.html'), `<!doctype html><script type="module" src="/assets/${asset}"></script><!-- ${release} -->`)
  writeFileSync(join(dist, 'assets', asset), `console.log(${JSON.stringify(release)})`)
  writeFileSync(join(dist, 'assets', `${asset}.map`), '{}')
  writeFileSync(join(dist, 'favicon.svg'), '<svg/>')
  writeFileSync(join(dist, '_headers.json'), JSON.stringify({ '/*': { 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY' }, '/assets/*': { 'Cache-Control': 'public, max-age=31536000, immutable' } }))
  writeFileSync(join(dist, 'bundle-report.json'), '{}')
  writeFileSync(join(dist, 'meta', 'web-bundle.json'), '{}')
  return dist
}

function framesDist(name: string): string {
  const dist = join(work, name)
  mkdirSync(join(dist, 'kit'), { recursive: true })
  writeFileSync(join(dist, 'frame.html'), '<!doctype html><p>frame</p>')
  writeFileSync(join(dist, 'kit', 'kit.css'), 'p{}')
  return dist
}

function manifestFor(sha: string, asset = 'index-AAAA.js', images = IMAGES): ReleaseManifest {
  const publicEnv = { NEXGILE_WEB_PUBLIC_RELEASE: sha, NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example-frames.test' }
  return buildManifest({
    sha,
    createdAt: new Date('2026-12-10T00:00:00Z'),
    images,
    web: { staging: { dist: webDist(`web-staging-${sha.slice(0, 4)}`, sha, asset), publicEnv }, production: { dist: webDist(`web-production-${sha.slice(0, 4)}`, sha, asset), publicEnv } },
    frames: { staging: { dist: framesDist(`frames-staging-${sha.slice(0, 4)}`) }, production: { dist: framesDist(`frames-production-${sha.slice(0, 4)}`) } },
  })
}

function writeManifest(manifest: ReleaseManifest): string {
  const file = join(work, `manifest-${manifest.sha.slice(0, 6)}-${Math.random().toString(36).slice(2)}.json`)
  writeFileSync(file, JSON.stringify(manifest))
  return file
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'deploy-pipeline-'))
})

describe('manifest.ts (step 1)', () => {
  test('a build names both images by digest, both web builds with their index and values, and the migrations in order', () => {
    const m = manifestFor(SHA)
    expect(m.images).toEqual(IMAGES)
    expect(m.web.staging.prefix).toBe(`web/${SHA}/staging/`)
    expect(m.web.production.indexSha256).toBe(createHash('sha256').update(readFileSync(join(work, `web-production-${SHA.slice(0, 4)}`, 'index.html'))).digest('hex'))
    expect(m.frames?.staging.prefix).toBe(`frames/${SHA}/staging/`)
    expect(m.migrations).toEqual(migrationNames())
    expect(m.migrations[0]).toBe('0001_base')
    expect(m.sbom).toEqual({ 'platform-api': 'sbom-platform-api.cdx.json', 'cloud-runner': 'sbom-cloud-runner.cdx.json', backup: 'sbom-backup.cdx.json' })
    expect(manifestProblems(m)).toEqual([])
  })

  test('refuses tags, a short sha, a release value of another commit, and migrations out of order', () => {
    const m = manifestFor(SHA)
    expect(manifestProblems({ ...m, images: { ...m.images, 'platform-api': `${REGISTRY}/platform-api:latest` } })).toEqual([
      `images.platform-api must be pinned by digest: <registry>/<repository>@sha256:<64 hex> (got "${REGISTRY}/platform-api:latest")`,
    ])
    expect(manifestProblems({ ...m, sha: 'abc' })[0]).toBe('sha must be a full 40-character git SHA')
    expect(manifestProblems({ ...m, web: { ...m.web, staging: { ...m.web.staging, publicEnv: { NEXGILE_WEB_PUBLIC_RELEASE: SHA_B } } } })).toEqual([
      `web.staging.publicEnv.NEXGILE_WEB_PUBLIC_RELEASE must be the manifest's sha (got "${SHA_B}")`,
    ])
    expect(manifestProblems({ ...m, migrations: ['0002_b', '0001_a'] })).toEqual(['migrations must be in order'])
    expect(manifestProblems({ ...m, images: { ...m.images, 'fake-model': `${REGISTRY}/fake-model@${digest('4')}` } })).toEqual([
      'images names unknown images: fake-model (add them to infra/images.json and IMAGES)',
    ])
    // OPS-06's backup image is part of every release: a manifest without it is refused
    const { backup: _, ...withoutBackup } = m.images
    expect(manifestProblems({ ...m, images: withoutBackup })).toEqual(['images.backup must be pinned by digest: <registry>/<repository>@sha256:<64 hex> (got null)'])
  })

  test('sameRelease compares digests (not registries), builds and migrations', () => {
    const m = manifestFor(SHA)
    const copied = { ...m, images: { 'platform-api': `${PROD_REGISTRY}/platform-api@${digest('1')}`, 'cloud-runner': `${PROD_REGISTRY}/cloud-runner@${digest('2')}`, backup: `${PROD_REGISTRY}/backup@${digest('3')}` } }
    expect(sameRelease(m, copied)).toEqual([])
    expect(sameRelease(m, { ...m, images: { ...m.images, 'cloud-runner': `${REGISTRY}/cloud-runner@${digest('7')}` } })).toEqual([`images.cloud-runner: ${digest('2')} != ${digest('7')}`])
    expect(sameRelease(m, { ...m, migrations: [...m.migrations, '9999_extra'] })).toEqual(['migrations differ'])
  })

  test('the command builds from the web-env.ts lines and checks the file', () => {
    const envFile = join(work, 'web-env.txt')
    writeFileSync(envFile, `NEXGILE_WEB_PUBLIC_RELEASE=${SHA}\nNEXGILE_WEB_PUBLIC_SUPPORT_EMAIL=support@nexgile.com\nNEXGILE_FRAMES_APP_ORIGINS=https://app.example.test\n`)
    const out = join(work, 'deploy', 'manifests', `${SHA}.json`)
    const lines: string[] = []
    expect(manifestMain(['build', '--sha', SHA, '--image', `platform-api=${IMAGES['platform-api']}`, '--image', `cloud-runner=${IMAGES['cloud-runner']}`, '--image', `backup=${IMAGES.backup}`,
      '--web-staging', webDist('cmd-staging', SHA), '--web-staging-env', envFile, '--web-production', webDist('cmd-production', SHA), '--web-production-env', envFile, '--out', out], line => lines.push(line))).toBe(0)
    const written = readManifest(out)
    expect(written.web.staging.publicEnv).toEqual({ NEXGILE_WEB_PUBLIC_RELEASE: SHA, NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL: 'support@nexgile.com' })
    expect(manifestMain(['check', out], line => lines.push(line))).toBe(0)
    expect(lines[1]).toContain(`release ${SHA}`)
    expect(manifestMain(['build', '--sha', SHA, '--image', `platform-api=${REGISTRY}/platform-api:main`, '--web-staging', 'x', '--web-staging-env', envFile, '--web-production', 'x', '--web-production-env', envFile, '--out', out])).toBe(2)
  })
})

describe('web-publish.ts (steps 4.5 and 7)', () => {
  test('uploads assets first and the entry last, and never the maps, the headers table or build reports', () => {
    const items = buildFiles(webDist('order', SHA), 'web')
    expect(items.map(i => i.path)).toEqual(['assets/index-AAAA.js', 'favicon.svg', 'index.html'])
    expect(items.map(i => i.cacheControl)).toEqual(['public, max-age=31536000, immutable', 'no-cache', 'no-cache'])
    expect(items.at(-1)).toMatchObject({ kind: 'entry', contentType: 'text/html; charset=utf-8' })
    expect(buildFiles(framesDist('order-frames'), 'frames').map(i => i.path)).toEqual(['kit/kit.css', 'frame.html'])
  })

  test('stage, go live, keep the assets of the last releases, and roll back to one of them', async () => {
    const bucket = join(work, 'bucket')
    const store = new DirectoryStore(bucket)
    const log = { write: () => {} }
    const releases: ReleaseManifest[] = []
    for (let i = 0; i < KEEP_RELEASES + 2; i++) {
      // Each release's first characters differ, so each gets its own build folder
      const sha = `${i.toString(16)}${'c'.repeat(39)}`
      const m = manifestFor(sha, `index-${i}.js`)
      releases.push(m)
      await stageWithList(store, join(work, `web-staging-${sha.slice(0, 4)}`), m.web.staging.prefix, 'web', { log })
      const result = await goLive(store, m, 'staging', 'web', { log, now: () => new Date(Date.UTC(2026, 11, 10, i)) })
      expect(result.written.at(-1)).toBe('index.html')
      expect(readFileSync(join(bucket, 'index.html'), 'utf8')).toContain(`index-${i}.js`)
      expect(store.headers.get('index.html')?.cacheControl).toBe('no-cache')
      expect(store.headers.get(`assets/index-${i}.js`)?.cacheControl).toBe('public, max-age=31536000, immutable')
    }
    const index = JSON.parse(readFileSync(join(bucket, RELEASES_INDEX), 'utf8')) as { releases: Array<{ sha: string }> }
    expect(index.releases).toHaveLength(KEEP_RELEASES)
    // The two oldest releases' assets are gone; the last ten's stay for open tabs and rollbacks
    expect(existsSync(join(bucket, 'assets', 'index-0.js'))).toBe(false)
    expect(existsSync(join(bucket, 'assets', 'index-1.js'))).toBe(false)
    expect(existsSync(join(bucket, 'assets', 'index-2.js'))).toBe(true)
    // A rollback to release 5: only the entry changes, its assets are there
    const back = await goLive(store, releases[5]!, 'staging', 'web', { log })
    expect(back.removed).toEqual([])
    expect(readFileSync(join(bucket, 'index.html'), 'utf8')).toContain('index-5.js')
    expect(existsSync(join(bucket, 'assets', 'index-5.js'))).toBe(true)
  })

  test('refuses to put live a build the manifest does not name, or one never staged', async () => {
    const store = new DirectoryStore(join(work, 'bucket-refuse'))
    const m = manifestFor(SHA_B)
    const log = { write: () => {} }
    await expect(goLive(store, m, 'staging', 'web', { log })).rejects.toThrow('was never staged')
    await stageWithList(store, join(work, `web-staging-${SHA_B.slice(0, 4)}`), m.web.staging.prefix, 'web', { log })
    writeFileSync(join(work, 'bucket-refuse', ...m.web.staging.prefix.split('/'), 'index.html'), '<!doctype html>changed')
    await expect(goLive(store, m, 'staging', 'web', { log })).rejects.toThrow('is not the build the manifest names')
    expect(existsSync(join(work, 'bucket-refuse', 'index.html'))).toBe(false)
  })

  test('a dry run writes nothing; the command needs a bucket', async () => {
    const m = manifestFor(SHA)
    const file = writeManifest(m)
    const store = new DirectoryStore(join(work, 'bucket-dry'))
    const lines: string[] = []
    expect(await webMain(['stage', '--dist', join(work, `web-staging-${SHA.slice(0, 4)}`), '--prefix', m.web.staging.prefix, '--dry-run'], { env: { NEXGILE_DEPLOY_WEB_BUCKET: 'b' }, store: () => store, out: l => lines.push(l) })).toBe(0)
    expect(lines[0]).toStartWith('Would stage 3 files')
    expect(existsSync(join(work, 'bucket-dry'))).toBe(false)
    expect(await webMain(['live', '--manifest', file, '--env', 'staging', '--site', 'web'], { env: {}, store: () => store })).toBe(2)
  })

  test("check-headers compares what the CDN sends with the build's _headers.json", async () => {
    const dist = webDist('headers', SHA)
    const table = JSON.parse(readFileSync(join(dist, '_headers.json'), 'utf8'))
    expect(headerDifferences(table, '/index.html', new Headers({ 'cache-control': 'no-cache', 'x-frame-options': 'DENY' }))).toEqual([])
    expect(headerDifferences(table, '/', new Headers({ 'cache-control': 'max-age=60' }))).toEqual([
      '/: Cache-Control is "max-age=60", _headers.json says "no-cache"',
      '/: X-Frame-Options is null, _headers.json says "DENY"',
    ])
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('<!doctype html>', { headers: { 'cache-control': 'no-cache', 'x-frame-options': 'DENY' } }) })
    try {
      const lines: string[] = []
      expect(await webMain(['check-headers', '--url', `http://127.0.0.1:${server.port}`, '--dist', dist], { out: l => lines.push(l) })).toBe(0)
      expect(lines[0]).toContain('every header of _headers.json is served')
    } finally {
      server.stop(true)
    }
  })
})

/** A fake GitHub REST API: pull requests, files, reviews, contents and deployments, with the requests it got. */
function fakeGitHub(state: {
  pulls: Record<string, unknown[]>
  files: Record<number, unknown[]>
  reviews: Record<number, unknown[]>
  contents: Record<string, string>
  deployments: Array<{ id: number; sha: string; environment: string; payload: unknown; statuses: Array<{ state: string }> }>
}) {
  const requests: string[] = []
  let nextId = 900
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      requests.push(`${request.method} ${url.pathname}${url.search}`)
      if (request.headers.get('authorization') !== 'Bearer fake-token') return Response.json({ message: 'Bad credentials' }, { status: 401 })
      const page = Number(url.searchParams.get('page') ?? '1')
      const list = (items: unknown[]) => Response.json(page === 1 ? items : [])
      let m: RegExpMatchArray | null
      if ((m = url.pathname.match(/^\/repos\/o\/r\/commits\/([0-9a-f]{40})\/pulls$/))) return list(state.pulls[m[1]!] ?? [])
      if ((m = url.pathname.match(/^\/repos\/o\/r\/pulls\/(\d+)\/files$/))) return list(state.files[Number(m[1])] ?? [])
      if ((m = url.pathname.match(/^\/repos\/o\/r\/pulls\/(\d+)\/reviews$/))) return list(state.reviews[Number(m[1])] ?? [])
      if ((m = url.pathname.match(/^\/repos\/o\/r\/contents\/(.+)$/))) {
        const text = state.contents[decodeURIComponent(m[1]!)]
        return text === undefined ? Response.json({ message: 'Not Found' }, { status: 404 }) : Response.json({ content: Buffer.from(text).toString('base64'), encoding: 'base64' })
      }
      if (url.pathname === '/repos/o/r/deployments' && request.method === 'GET') {
        return list(state.deployments.filter(d => d.environment === url.searchParams.get('environment') && (!url.searchParams.get('sha') || d.sha === url.searchParams.get('sha'))).reverse())
      }
      if (url.pathname === '/repos/o/r/deployments' && request.method === 'POST') {
        const body = (await request.json()) as { ref: string; environment: string; payload: unknown }
        const deployment = { id: nextId++, sha: body.ref, environment: body.environment, payload: body.payload, statuses: [] as Array<{ state: string }> }
        state.deployments.push(deployment)
        return Response.json(deployment, { status: 201 })
      }
      if ((m = url.pathname.match(/^\/repos\/o\/r\/deployments\/(\d+)\/statuses$/))) {
        const deployment = state.deployments.find(d => d.id === Number(m![1]))
        if (!deployment) return Response.json({ message: 'Not Found' }, { status: 404 })
        if (request.method === 'POST') {
          const body = (await request.json()) as { state: string }
          deployment.statuses.unshift({ state: body.state })
          return Response.json({ state: body.state }, { status: 201 })
        }
        return list(deployment.statuses)
      }
      return Response.json({ message: 'Not Found' }, { status: 404 })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, requests, stop: () => server.stop(true) }
}

const CODEOWNERS = '# owners\n* @someone-else\n/deploy/promotions/** @nexgileweb\n'
const MERGE = 'd'.repeat(40)
const HEAD = 'e'.repeat(40)
const PROMOTION = `deploy/promotions/production/${SHA}.json`

function promotionState(overrides: { reviews?: unknown[]; files?: unknown[]; content?: string; deployments?: boolean } = {}) {
  const manifest = manifestFor(SHA)
  return {
    manifest,
    state: {
      pulls: { [MERGE]: [{ number: 41, merged_at: '2026-12-10T01:00:00Z', merge_commit_sha: MERGE, base: { ref: 'main' }, head: { sha: HEAD }, user: { login: 'dev39-bot' } }] },
      files: { 41: overrides.files ?? [{ filename: PROMOTION, status: 'added' }] },
      reviews: { 41: overrides.reviews ?? [{ user: { login: 'nexgileweb' }, state: 'APPROVED', commit_id: HEAD }] },
      contents: { [PROMOTION]: overrides.content ?? JSON.stringify({ sha: SHA, reason: 'staging green for a day' }) },
      deployments: overrides.deployments === false ? [] : [{
        id: 7,
        sha: SHA,
        environment: 'staging',
        payload: { manifest: { sha: SHA, images: manifest.images, migrations: manifest.migrations, web: { staging: { indexSha256: manifest.web.staging.indexSha256 }, production: { indexSha256: manifest.web.production.indexSha256 } } }, migrationsApplied: 2, storageCheck: 'passed' } as unknown,
        statuses: [{ state: 'inactive' }, { state: 'success' }],
      }],
    },
  }
}

describe('promotion-check.ts (step 6) against a fake GitHub API', () => {
  test("CODEOWNERS: the last matching line wins, and the promotions folder is Aryan's (@nexgileweb)", () => {
    expect(codeOwnersOf(CODEOWNERS, PROMOTION)).toEqual(['@nexgileweb'])
    expect(codeOwnersOf(CODEOWNERS, 'docs/x.md')).toEqual(['@someone-else'])
    expect(codeOwnersOf(readFileSync(join(import.meta.dir, '..', '..', '..', '.github', 'CODEOWNERS'), 'utf8'), PROMOTION)).toEqual(['@nexgileweb'])
    expect(codeOwnersPatternMatches('/deploy/promotions/**', 'deploy/promotions/production/x.json')).toBe(true)
    expect(codeOwnersPatternMatches('/deploy/promotions/**', 'deploy/other/x.json')).toBe(false)
    expect(codeOwnersPatternMatches('*.md', 'docs/a.md')).toBe(true)
  })

  const run = async (state: ReturnType<typeof promotionState>, commit = MERGE) => {
    const github = fakeGitHub(state.state)
    try {
      const { githubApi } = await import('../github-deployments.ts')
      return await checkPromotion(githubApi('fake-token', github.url), { repo: 'o/r', commit, manifest: state.manifest, codeowners: CODEOWNERS })
    } finally {
      github.stop()
    }
  }

  test("goes on when the code owner approved the last commit of a pull request that adds only the promotion file, and staging ran the release", async () => {
    expect(await run(promotionState())).toEqual({ ok: true, sha: SHA, pullRequest: 41, approvedBy: 'nexgileweb', problems: [] })
  })

  test('refuses a push that is not the merge of a pull request', async () => {
    const result = await run(promotionState(), 'f'.repeat(40))
    expect(result.ok).toBe(false)
    expect(result.problems[0]).toContain('is not the merge commit of a pull request into main')
  })

  test('refuses without an approval, with an approval of an earlier commit, with changes asked, or with only a non-owner approving', async () => {
    expect((await run(promotionState({ reviews: [] }))).problems).toEqual(['#41 has no approval from a code owner of deploy/promotions/production/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json (@nexgileweb) other than its author'])
    expect((await run(promotionState({ reviews: [{ user: { login: 'nexgileweb' }, state: 'APPROVED', commit_id: 'c'.repeat(40) }] }))).problems[0]).toContain('approved an earlier commit of #41')
    expect((await run(promotionState({ reviews: [{ user: { login: 'nexgileweb' }, state: 'APPROVED', commit_id: HEAD }, { user: { login: 'nexgileweb' }, state: 'CHANGES_REQUESTED', commit_id: HEAD }] }))).problems).toContain('code owner @nexgileweb asks for changes on #41')
    expect((await run(promotionState({ reviews: [{ user: { login: 'someone-else' }, state: 'APPROVED', commit_id: HEAD }] }))).ok).toBe(false)
  })

  test('refuses a pull request that changes more than the promotion file, or a file that names another release', async () => {
    const more = await run(promotionState({ files: [{ filename: PROMOTION, status: 'added' }, { filename: 'apps/platform-api/src/index.ts', status: 'modified' }] }))
    expect(more.problems[0]).toContain('must add exactly one file')
    const other = await run(promotionState({ content: JSON.stringify({ sha: SHA_B }) }))
    expect(other.problems).toEqual([`${PROMOTION} must hold {"sha": "${SHA}"}, the SHA of its own name`])
  })

  test('refuses a release that never passed staging, or a manifest whose digests differ from what staging ran', async () => {
    expect((await run(promotionState({ deployments: false }))).problems).toEqual([`${SHA} has no successful deployment to staging: only a release that passed staging is promoted`])
    const changed = promotionState()
    changed.manifest = { ...changed.manifest, images: { ...changed.manifest.images, 'platform-api': `${REGISTRY}/platform-api@${digest('5')}` } }
    expect((await run(changed)).problems).toEqual([`the manifest differs from what staging ran (deployment 7): images.platform-api: ${digest('5')} != ${digest('1')}`])
  })

  test('refuses a release whose staging deploy skipped steps that wait for other work', async () => {
    const waiting = promotionState()
    const deployment = waiting.state.deployments[0]!
    deployment.payload = { ...(deployment.payload as object), waiting: ["Smoke: one task end to end with the fake model (waits for OPS-08's staging fake model)"] }
    expect((await run(waiting)).problems).toEqual([`staging ran ${SHA} with steps that still wait (Smoke: one task end to end with the fake model (waits for OPS-08's staging fake model)): promotion stays blocked until they run`])
  })
})

describe('github-deployments.ts (step 4.8) against a fake GitHub API', () => {
  test('records the deployment with the manifest in its payload and a status; the promotion check finds it', async () => {
    const state = promotionState({ deployments: false })
    const github = fakeGitHub(state.state)
    try {
      const { githubApi } = await import('../github-deployments.ts')
      const api: GitHubApi = githubApi('fake-token', github.url)
      const id = await recordDeployment(api, { repo: 'o/r', manifest: state.manifest, environment: 'staging', state: 'success', migrationsApplied: 3, storageCheck: 'passed' })
      expect(state.state.deployments[0]).toMatchObject({ id, sha: SHA, environment: 'staging', statuses: [{ state: 'success' }] })
      expect((state.state.deployments[0]!.payload as { manifest: { images: unknown } }).manifest.images).toEqual(IMAGES)
      expect((state.state.deployments[0]!.payload as { waiting: string[] }).waiting).toEqual([])
      expect((await successfulDeployment(api, 'o/r', 'staging', SHA))?.id).toBe(id)
      // What staging serves now: the newest deployment whose newest status is success
      expect((await currentDeployment(api, 'o/r', 'staging'))?.sha).toBe(SHA)
      expect(await currentDeployment(api, 'o/r', 'production')).toBeNull()
      const output = join(work, 'current-output.txt')
      const said: string[] = []
      expect(await recordMain(['current', '--environment', 'staging', '--github-output', output], { GITHUB_TOKEN: 'fake-token', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: github.url }, undefined, l => said.push(l))).toBe(0)
      expect(readFileSync(output, 'utf8')).toBe(`sha=${SHA}\n`)
      expect(said).toEqual([`staging serves ${SHA} (deployment ${id})`])
      // The command records the steps that still wait; a --waiting that is not a list of names is refused
      expect(await recordMain(['record', '--manifest', writeManifest(state.manifest), '--environment', 'staging', '--state', 'success', '--waiting', '["Smoke: the fake model (waits for OPS-08)"]'], { GITHUB_TOKEN: 'fake-token', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: github.url }, undefined, () => {})).toBe(0)
      expect((state.state.deployments.at(-1)!.payload as { waiting: string[] }).waiting).toEqual(['Smoke: the fake model (waits for OPS-08)'])
      const quiet = console.error
      console.error = () => {}
      try {
        expect(await recordMain(['record', '--manifest', writeManifest(state.manifest), '--environment', 'staging', '--state', 'success', '--waiting', '{"a":1}'], { GITHUB_TOKEN: 'fake-token', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: github.url }, undefined, () => {})).toBe(1)
      } finally {
        console.error = quiet
      }
      expect(await successfulDeployment(api, 'o/r', 'production', SHA)).toBeNull()
      // The command, with a bad token: the error names the status and message, never the token
      const errors: string[] = []
      const original = console.error
      console.error = (line: string) => errors.push(line)
      try {
        expect(await recordMain(['record', '--manifest', writeManifest(state.manifest), '--environment', 'staging', '--state', 'success'], { GITHUB_TOKEN: 'wrong-token', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: github.url })).toBe(1)
      } finally {
        console.error = original
      }
      expect(errors.join('\n')).toContain('POST /repos/o/r/deployments answered 401: Bad credentials')
      expect(errors.join('\n')).not.toContain('wrong-token')
    } finally {
      github.stop()
    }
  })
})

describe('deploy.ts (steps 4, 6 and 7)', () => {
  const vars = {
    NEXGILE_STAGING_REGISTRY: REGISTRY, NEXGILE_STAGING_WEB_BUCKET: 'nexgile-staging-web-static', NEXGILE_STAGING_FRAMES_BUCKET: 'nexgile-staging-web-frames',
    NEXGILE_STAGING_DOMAIN: 'staging.nexgile.example', NEXGILE_STAGING_FRAMES_DOMAIN: 'staging.nexgile-frames.example',
    NEXGILE_PRODUCTION_REGISTRY: PROD_REGISTRY, NEXGILE_PRODUCTION_WEB_BUCKET: 'nexgile-production-web-static', NEXGILE_PRODUCTION_FRAMES_BUCKET: 'nexgile-production-web-frames',
    NEXGILE_PRODUCTION_DOMAIN: 'nexgile.example', NEXGILE_PRODUCTION_FRAMES_DOMAIN: 'nexgile-frames.example',
  }
  let staging: EnvironmentSettings
  let production: EnvironmentSettings
  beforeAll(() => {
    staging = readEnvironment('staging', vars)
    production = readEnvironment('production', vars)
  })
  const argvs = (steps: Array<{ commands: Command[] }>) => steps.flatMap(s => s.commands.map(c => c.argv.join(' ')))

  test("the environments' settings: names from the files, account values from the GitHub environment; production keeps 2 pods", () => {
    expect(staging).toMatchObject({ cluster: 'nexgile-staging', namespace: 'nexgile-platform-api', minAvailable: 1, appUrl: 'https://app.staging.nexgile.example' })
    expect(production.minAvailable).toBe(2)
    expect(() => readEnvironment('staging', {})).toThrow('needs NEXGILE_STAGING_DOMAIN, NEXGILE_STAGING_FRAMES_BUCKET, NEXGILE_STAGING_FRAMES_DOMAIN, NEXGILE_STAGING_REGISTRY, NEXGILE_STAGING_WEB_BUCKET')
  })

  test('staging: signatures, migrations as a Job of the new image, the rolling update, web live, the runner canary, smoke tests, the record', () => {
    const manifest = manifestFor(SHA)
    const steps = deployPlan({ env: 'staging', manifest, settings: staging, repo: 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode', runnerStable: RUNNER_STABLE, runId: '123', manifestFile: 'm.json' })
    expect(steps.map(s => s.name.split(':')[0])).toEqual([
      'Verify the image signatures', 'Migrations (79 files in the release, as a one-off task of the new image)'.replace(/\d+ files/, `${manifest.migrations.length} files`), 'platform-api',
      'Web app and frames', "The CDN serves each build's _headers.json", 'Runner image', 'Smoke', 'Smoke', 'Smoke', 'Smoke', "SPC-18's multi-person journey (@phase4) against staging", 'Record the GitHub deployment',
    ])
    const commands = argvs(steps)
    expect(commands[0]).toBe(`cosign verify ${IMAGES['platform-api']} --certificate-identity-regexp ^https://github\\.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/\\.github/workflows/cloud-deploy\\.yml@refs/heads/main$ --certificate-oidc-issuer https://token.actions.githubusercontent.com`)
    // Every image of the release is verified, OPS-06's backup image included
    expect(steps[0]!.commands.map(c => c.argv[2])).toEqual([IMAGES['platform-api'], IMAGES['cloud-runner'], IMAGES.backup])
    const job = JSON.parse(steps[1]!.commands[0]!.stdin!)
    expect(job.spec.template.spec.containers[0]).toMatchObject({ image: IMAGES['platform-api'], workingDir: '/app/apps/platform-api', command: ['bun', '../../packages/db/src/migrate.ts', 'up'] })
    expect(job.spec.template.spec.containers[0].env).toEqual([{ name: 'DATABASE_URL', valueFrom: { secretKeyRef: { name: 'platform-api-migrator', key: 'DATABASE_MIGRATOR_URL' } } }])
    expect(job.spec.backoffLimit).toBe(0)
    expect(commands).toContain('bun scripts/deploy/deploy.ts wait-job --namespace nexgile-platform-api --job migrate-123 --minutes 20')
    // Migrations finish before the new image serves
    expect(commands.findIndex(c => c.includes('--job migrate-123'))).toBeLessThan(commands.findIndex(c => c.startsWith('kubectl set image')))
    expect(commands).toContain(`kubectl set image --namespace nexgile-platform-api deployment/platform-api platform-api=${IMAGES['platform-api']}`)
    expect(JSON.parse(steps[2]!.commands[0]!.argv.at(-1)!)).toEqual({ spec: { strategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } }, minReadySeconds: 10 } })
    expect(commands).toContain('bun scripts/deploy/web-publish.ts live --manifest m.json --env staging --site web --bucket nexgile-staging-web-static')
    const canary = steps[5]!.commands[0]!.argv
    expect(canary.slice(0, 9)).toEqual(['kubectl', 'exec', '--namespace', 'nexgile-platform-api', 'deployment/platform-api', '--container', 'platform-api', '--', 'bun'])
    expect(JSON.parse(canary[canary.indexOf('runner_image') + 1]!)).toEqual({ image: RUNNER_STABLE, canaryImage: IMAGES['cloud-runner'], canaryPercent: 10 })
    expect(steps.filter(s => s.waitsFor).map(s => s.waitsFor)).toEqual(['OPS-04 (the nexgile-synthetic organisation) and the staging test accounts (#580 A)', "OPS-08's staging fake model", "the staging test accounts (#580 A), OPS-08's staging fake model and the test GitHub organisation with the staging GitHub App (#580); then the repository variable NEXGILE_STAGING_PHASE4=on"])
    // PLT-17's bucket settings and OPS-06's copy of objects in the backup region, with the service's own identity
    expect(commands.filter(c => c.includes('scripts/storage.ts'))).toEqual(['kubectl exec --namespace nexgile-platform-api deployment/platform-api --container platform-api -- bun scripts/storage.ts check --replication'])
    const record = steps.at(-1)!.commands[0]!.argv
    expect(record.slice(0, record.indexOf('--waiting')).join(' ')).toBe('bun scripts/deploy/github-deployments.ts record --manifest m.json --environment staging --state success --storage-check passed --environment-url https://app.staging.nexgile.example')
    // The steps that wait go into the record, which keeps promotion blocked until they run
    expect(JSON.parse(record.at(-1)!)).toEqual([
      'Smoke: the synthetic workspace wakes and answers ping (waits for OPS-04 (the nexgile-synthetic organisation) and the staging test accounts (#580 A))',
      "Smoke: one task end to end with the fake model (waits for OPS-08's staging fake model)",
      "SPC-18's multi-person journey (@phase4) against staging (waits for the staging test accounts (#580 A), OPS-08's staging fake model and the test GitHub organisation with the staging GitHub App (#580); then the repository variable NEXGILE_STAGING_PHASE4=on)",
    ])
  })

  test("with NEXGILE_STAGING_PHASE4=on, SPC-18's journey runs before the record, so a failed journey is a failed deploy", async () => {
    const manifest = manifestFor(SHA)
    const steps = deployPlan({ env: 'staging', manifest, settings: staging, repo: 'o/r', runnerStable: RUNNER_STABLE, runId: '1', manifestFile: 'm.json', phase4: true })
    const journey = steps.findIndex(s => s.name.startsWith("SPC-18's multi-person journey"))
    expect(steps[journey]).toEqual({ name: "SPC-18's multi-person journey (@phase4) against staging", commands: [{ argv: ['bun', 'scripts/deploy/staging-journey.ts', '--base-url', 'https://app.staging.nexgile.example'] }] })
    expect(journey).toBe(steps.length - 2)
    const record = steps.at(-1)!.commands[0]!.argv
    expect((JSON.parse(record.at(-1)!) as string[]).some(w => w.includes('@phase4'))).toBe(false)
    // Production's plan never has the journey, whatever the variable says
    const production = deployPlan({ env: 'production', manifest, settings: staging, repo: 'o/r', runnerStable: RUNNER_STABLE, runId: '1', manifestFile: 'm.json', phase4: true })
    expect(production.some(s => s.name.includes('@phase4'))).toBe(false)
  })

  test('the same runner image needs no canary; a tag is refused', () => {
    const manifest = manifestFor(SHA)
    const steps = deployPlan({ env: 'staging', manifest, settings: staging, repo: 'o/r', runnerStable: IMAGES['cloud-runner'], runId: '1', manifestFile: 'm.json' })
    expect(steps[5]).toEqual({ name: 'Runner image: unchanged, every wake already gets it', commands: [] })
    expect(() => deployPlan({ env: 'staging', manifest, settings: staging, repo: 'o/r', runnerStable: `${REGISTRY}/cloud-runner:stable`, runId: '1', manifestFile: 'm.json' })).toThrow('--runner-stable')
  })

  test("production: the promotion check, the staging signatures, a copy by digest with its referrers, then production's deploy with the copies and 2 pods", () => {
    const manifest = manifestFor(SHA)
    const steps = promotePlan({ manifest, settings: production, repo: 'o/r', runnerStable: `${PROD_REGISTRY}/cloud-runner@${digest('9')}`, runId: '7', manifestFile: 'm.json', commit: MERGE, promotionChecks: ['infra/deploy/promotion-checks/isolation-run.ts'] })
    const commands = argvs(steps)
    expect(commands[0]).toBe(`bun scripts/deploy/promotion-check.ts --commit ${MERGE} --manifest m.json`)
    expect(commands[1]).toBe('bun infra/deploy/promotion-checks/isolation-run.ts --manifest m.json')
    expect(commands[2]).toStartWith(`cosign verify ${IMAGES['platform-api']} --certificate-identity-regexp `)
    // OPS-06's backup image is verified and copied with the others (its digest is production's backups.image)
    expect(commands[4]).toStartWith(`cosign verify ${IMAGES.backup} --certificate-identity-regexp `)
    expect(commands[5]).toBe(`oras copy --recursive ${IMAGES['platform-api']} ${PROD_REGISTRY}/platform-api`)
    expect(commands[6]).toBe(`oras copy --recursive ${IMAGES['cloud-runner']} ${PROD_REGISTRY}/cloud-runner`)
    expect(commands[7]).toBe(`oras copy --recursive ${IMAGES.backup} ${PROD_REGISTRY}/backup`)
    // Then the copies verify, before migrations
    expect(commands[8]).toStartWith(`cosign verify ${PROD_REGISTRY}/platform-api@${digest('1')} `)
    expect(commands[10]).toStartWith(`cosign verify ${PROD_REGISTRY}/backup@${digest('3')} `)
    expect(commands).toContain(`kubectl set image --namespace nexgile-platform-api deployment/platform-api platform-api=${PROD_REGISTRY}/platform-api@${digest('1')}`)
    expect(commands).toContain('bun scripts/deploy/deploy.ts check-available --namespace nexgile-platform-api --deployment platform-api --min 2')
    // No fake-model task in production
    expect(steps.some(s => s.name.includes('fake model'))).toBe(false)
    expect(productionRef(IMAGES['cloud-runner'], PROD_REGISTRY)).toBe(`${PROD_REGISTRY}/cloud-runner@${digest('2')}`)
  })

  test('a migration that fails stops the deploy at once, and what it logged is shown', async () => {
    const answer = (stdout: string, status = 0) => ({ status, stdout, stderr: status === 0 ? '' : stdout })
    const job = (...types: string[]) => JSON.stringify({ status: { conditions: types.map(type => ({ type, status: 'True' })) } })
    const run = async (states: Array<ReturnType<typeof answer>>, minutes = 20) => {
      const [said, slept]: [string[], number[]] = [[], []]
      const problem = await waitForJob({ namespace: 'ns', job: 'migrate-1', minutes }, {
        kubectl: args => (args[0] === 'logs' ? answer('0400_x.sql: lock timeout') : (states.length > 1 ? states.shift()! : states[0]!)),
        out: line => said.push(line),
        sleep: async ms => void slept.push(ms),
      })
      return { problem, said, seconds: slept.reduce((n, ms) => n + ms, 0) / 1_000 }
    }
    expect(await run([answer('{}'), answer(job()), answer(job('SuccessCriteriaMet', 'Complete'))])).toEqual({ problem: null, said: ['0400_x.sql: lock timeout'], seconds: 10 })
    expect(await run([answer('{}'), answer(job('FailureTarget', 'Failed'))])).toEqual({ problem: 'job/migrate-1 failed; its log is above', said: ['0400_x.sql: lock timeout'], seconds: 5 })
    // one that never ends, and a cluster that does not answer in between
    expect(await run([answer('connection refused', 1), answer('{}')], 1)).toEqual({ problem: 'job/migrate-1 did not end within 1 minutes', said: ['0400_x.sql: lock timeout'], seconds: 60 })
    expect((await run([answer('connection refused', 1)], 1)).problem).toBe('job/migrate-1 did not end within 1 minutes: connection refused')
  })

  test('the pre-promotion checks are the .ts files of infra/deploy/promotion-checks/, sorted, tests aside', () => {
    const dir = join(work, 'promotion-checks')
    mkdirSync(dir, { recursive: true })
    for (const file of ['b-second.ts', 'a-first.ts', 'a-first.test.ts', 'README.md']) writeFileSync(join(dir, file), '')
    expect(promotionChecks(dir, work)).toEqual(['promotion-checks/a-first.ts', 'promotion-checks/b-second.ts'])
    expect(promotionChecks(join(work, 'none'), work)).toEqual([])
    const none = promotePlan({ manifest: manifestFor(SHA), settings: production, repo: 'o/r', runnerStable: `${PROD_REGISTRY}/cloud-runner@${digest('9')}`, runId: '7', manifestFile: 'm.json', commit: MERGE, promotionChecks: [] })
    expect(none[1]).toEqual({ name: 'Pre-promotion checks: none registered in infra/deploy/promotion-checks/', commands: [] })
  })

  test('rollback: the earlier images and web entries, the runners pinned with no canary, and never migrations', () => {
    const earlier = manifestFor(SHA_B)
    const steps = rollbackPlan({ env: 'production', manifest: earlier, settings: production, repo: 'o/r', runId: '9', manifestFile: 'earlier.json', images: { 'platform-api': productionRef(earlier.images['platform-api'], PROD_REGISTRY), 'cloud-runner': productionRef(earlier.images['cloud-runner'], PROD_REGISTRY), backup: productionRef(earlier.images.backup, PROD_REGISTRY) } })
    const commands = argvs(steps)
    expect(commands.some(c => c.includes('migrate'))).toBe(false)
    expect(commands).toContain(`kubectl set image --namespace nexgile-platform-api deployment/platform-api platform-api=${PROD_REGISTRY}/platform-api@${digest('1')}`)
    expect(commands).toContain('bun scripts/deploy/web-publish.ts live --manifest earlier.json --env production --site web --bucket nexgile-production-web-static')
    const pin = steps.find(s => s.name.startsWith('Runner image'))!.commands[0]!.argv
    expect(JSON.parse(pin[pin.indexOf('runner_image') + 1]!)).toEqual({ image: `${PROD_REGISTRY}/cloud-runner@${digest('2')}`, canaryPercent: 0 })
  })

  test('runner-promote asks for the runner alerts of the last 24 h, then moves every wake to the new image', () => {
    const steps = runnerPromotePlan({ env: 'staging', manifest: manifestFor(SHA), settings: staging, repo: 'o/r', runId: '5', manifestFile: 'm.json' })
    expect(steps[0]!.commands.map(c => c.argv.join(' '))).toEqual(['bun infra/observability/apply.ts runner-alerts --env staging --since 24h'])
    expect(steps[0]!.waitsFor).toBeUndefined()
    const set = steps[1]!.commands[0]!.argv
    expect(JSON.parse(set[set.indexOf('runner_image') + 1]!)).toEqual({ image: IMAGES['cloud-runner'], canaryPercent: 0 })
    // No alert: every wake moves
    const ran: string[] = []
    expect(applyPlan(steps, c => (ran.push(c.argv.join(' ')), { status: 0, output: '' }), () => {})).toEqual({ ok: true, skipped: [] })
    expect(ran).toHaveLength(2)
    // A runner alert fired (or the backend could not be asked): it stops there, no wake moves to an image that misbehaved
    const after: string[] = []
    const lines: string[] = []
    expect(applyPlan(steps, c => (after.push(c.argv.join(' ')), { status: c.argv.includes('runner-alerts') ? 1 : 0, output: '' }), l => lines.push(l))).toEqual({ ok: false, failedStep: steps[0]!.name, skipped: [] })
    expect(after).toEqual(['bun infra/observability/apply.ts runner-alerts --env staging --since 24h'])
    expect(lines.at(-1)).toContain('failed: bun infra/observability/apply.ts runner-alerts … exited 1')
    // A caller that names what the check waits for still stops there without running anything
    const waiting = runnerPromotePlan({ env: 'production', manifest: manifestFor(SHA), settings: staging, repo: 'o/r', runId: '5', manifestFile: 'm.json', waits: { runnerAlerts: 'the backend (#580 D)' } })
    expect(waiting[0]).toMatchObject({ waitsFor: 'the backend (#580 D)', gate: true })
    expect(applyPlan(waiting, () => ({ status: 0, output: '' }), () => {})).toEqual({ ok: false, failedStep: waiting[0]!.name, skipped: [] })
  })

  test("runner-promote and rollback in production use the copies in production's registry", async () => {
    const file = writeManifest(manifestFor(SHA))
    for (const what of ['runner-promote', 'rollback']) {
      const lines: string[] = []
      expect(await deployMain(['plan', what, '--env', 'production', '--manifest', file], { env: { ...vars, GITHUB_REPOSITORY: 'o/r' }, run: () => { throw new Error('nothing runs in a plan') }, out: l => lines.push(l) })).toBe(0)
      const text = lines.join('\n')
      expect(text).toContain(`${PROD_REGISTRY}/cloud-runner@${digest('2')}`)
      expect(text).not.toContain(`${REGISTRY}/`)
    }
  })

  test('route: a push that adds only a promotion file promotes that release; anything else deploys to staging', async () => {
    expect(route([PROMOTION])).toEqual({ kind: 'promote', sha: SHA })
    expect(route(['apps/web/src/main.tsx'])).toEqual({ kind: 'staging' })
    expect(route([PROMOTION, 'apps/web/src/main.tsx'])).toEqual({ kind: 'staging', note: `${PROMOTION} came with other changes: no promotion (a promotion pull request adds its file and nothing else)` })
    expect(route(['deploy/promotions/production/abc.json'])).toEqual({ kind: 'staging' })
    expect(route([`deploy/promotions/production/${SHA}.json`, `deploy/promotions/production/${SHA_B}.json`]).kind).toBe('staging')
    const files = join(work, 'changed.txt')
    const output = join(work, 'route-output.txt')
    writeFileSync(files, `${PROMOTION}\n`)
    const lines: string[] = []
    expect(await deployMain(['route', '--files', files, '--github-output', output], { out: l => lines.push(l) })).toBe(0)
    expect(readFileSync(output, 'utf8')).toBe(`kind=promote\nsha=${SHA}\n`)
    expect(lines).toEqual([`Promote ${SHA} to production`])
  })

  test('apply runs the commands in order, stops at the first failure and skips what waits', () => {
    const steps = deployPlan({ env: 'staging', manifest: manifestFor(SHA), settings: staging, repo: 'o/r', runnerStable: RUNNER_STABLE, runId: '1', manifestFile: 'm.json' })
    const ran: string[] = []
    const ok = applyPlan(steps, c => (ran.push(c.argv.join(' ')), { status: 0, output: '' }), () => {})
    expect(ok).toEqual({ ok: true, skipped: ['Smoke: the synthetic workspace wakes and answers ping', 'Smoke: one task end to end with the fake model', "SPC-18's multi-person journey (@phase4) against staging"] })
    expect(ran).toEqual(argvs(steps))
    const stopped: string[] = []
    const failed = applyPlan(steps, c => (stopped.push(c.argv[0]!), { status: c.argv.includes('wait-job') ? 1 : 0, output: '' }), () => {})
    expect(failed.ok).toBe(false)
    expect(failed.failedStep).toStartWith('Migrations')
    // The rollout never started
    expect(stopped.slice(-2)).toEqual(['kubectl', 'bun'])
    expect(stopped.filter(a => a === 'kubectl')).toHaveLength(1)
  })

  test('plan prints every step and runs nothing; production is reached only through promote', async () => {
    const file = writeManifest(manifestFor(SHA))
    const lines: string[] = []
    const run = () => { throw new Error('nothing runs in a plan') }
    expect(await deployMain(['plan', 'deploy', '--env', 'staging', '--manifest', file, '--runner-stable', RUNNER_STABLE, '--run-id', '42'], { env: { ...vars, GITHUB_REPOSITORY: 'o/r' }, run, out: l => lines.push(l) })).toBe(0)
    const text = lines.join('\n')
    expect(text).toStartWith(`Deploy ${SHA} to staging (plan: nothing runs)`)
    expect(text).toContain('     $ kubectl apply --namespace nexgile-platform-api -f - <<< <Kubernetes object>')
    expect(text).toContain('(waits for OPS-08\'s staging fake model)')
    expect(text).toContain('(@phase4) against staging (waits for')
    // The repository variable turns the journey into a step of the deploy
    const on: string[] = []
    expect(await deployMain(['plan', 'deploy', '--env', 'staging', '--manifest', file, '--runner-stable', RUNNER_STABLE, '--run-id', '42'], { env: { ...vars, GITHUB_REPOSITORY: 'o/r', NEXGILE_STAGING_PHASE4: 'on' }, run, out: l => on.push(l) })).toBe(0)
    expect(on.join('\n')).toContain('     $ bun scripts/deploy/staging-journey.ts --base-url https://app.staging.nexgile.example')
    expect(on.join('\n')).not.toContain('(@phase4) against staging (waits for')
    expect(renderPlan('t', [{ name: 'n', commands: [{ argv: ['echo', "it's"] }] }])).toBe("t\n1. n\n     $ echo 'it'\\''s'")
    expect(await deployMain(['plan', 'deploy', '--env', 'production', '--manifest', file, '--runner-stable', RUNNER_STABLE], { env: vars, run })).toBe(2)
  })

  test('check-index and check-api read what the CDN serves', async () => {
    const index = '<!doctype html>app'
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: request => new URL(request.url).pathname === '/'
        ? new Response(index)
        : Response.json({ error: { code: 'unauthenticated', message: 'Sign in to continue.' } }, { status: 401 }),
    })
    try {
      const base = `http://127.0.0.1:${server.port}`
      expect(await checkIndex(base, createHash('sha256').update(index).digest('hex'))).toBeNull()
      expect(await checkIndex(base, '0'.repeat(64))).toContain('the manifest names')
      expect(await checkApi(`${base}/api/v1/orgs`)).toBeNull()
      expect(await checkApi(base)).toContain("not platform-api's JSON 401")
      // As the plan runs them: the command, then its flags
      const lines: string[] = []
      expect(await deployMain(['check-index', '--url', base, '--sha256', createHash('sha256').update(index).digest('hex')], { out: l => lines.push(l) })).toBe(0)
      expect(await deployMain(['check-api', '--url', `${base}/api/v1/orgs`], { out: l => lines.push(l) })).toBe(0)
      expect(lines).toEqual([`${base} serves the release's index.html`, `${base}/api/v1/orgs: platform-api answers through the CDN`])
      const quiet = console.error
      console.error = () => {}
      try {
        expect(await deployMain(['check-index', '--url', base, '--sha256', '0'.repeat(64)], { out: () => {} })).toBe(2)
      } finally {
        console.error = quiet
      }
    } finally {
      server.stop(true)
    }
  })
})

afterAll(() => {})
