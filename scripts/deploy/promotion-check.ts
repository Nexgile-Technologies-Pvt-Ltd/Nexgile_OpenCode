#!/usr/bin/env bun
/**
 * The production promotion's own approval check (OPS-03 step 6; docs/cloud/deploy.md "Production promotion"). The
 * production deploy job runs from a push to `main`, and goes on only when that push is the merge of a promotion pull
 * request that a code owner approved. The check runs in the job itself, so loosening the ruleset alone lets nothing
 * through:
 *
 * 1. The pushed commit is the merge commit of a merged pull request into `main`.
 * 2. That pull request adds exactly one file, `deploy/promotions/production/<sha>.json`, and changes nothing else.
 *    The file holds `{ "sha": "<sha>" }` (and optionally a `reason`), with the same SHA as its name.
 * 3. A code owner of that path (`.github/CODEOWNERS`, the last matching line, as GitHub reads it) approved the pull
 *    request's last commit, is not its author, and no code owner's latest review asks for changes.
 * 4. The release `<sha>` has a successful GitHub deployment to `staging`, and the manifest the job is about to
 *    deploy (`--manifest`) names the same digests and builds as that deployment recorded. A staging deployment that
 *    skipped steps waiting for other work (its payload's `waiting`: the synthetic workspace, the fake model) does
 *    not count: promotion stays blocked until they run.
 *
 *   bun scripts/deploy/promotion-check.ts --commit <pushed sha> --manifest <file> [--codeowners .github/CODEOWNERS] [--github-output <file>]
 *
 * GITHUB_TOKEN (`contents: read`, `pull-requests: read`, `deployments: read`) and GITHUB_REPOSITORY come from the
 * environment. Exit 0 when promotion may go on (and `sha=<sha>` is appended to --github-output), 1 when it may not,
 * with every reason, 2 for usage.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { allPages, checkRepo, githubApi, successfulDeployment, type DeploymentPayload, type GitHubApi } from './github-deployments.ts'
import { readManifest, type ReleaseManifest, sameRelease } from './manifest.ts'

export const ROOT = resolve(import.meta.dir, '..', '..')
export const PROMOTION_DIR = 'deploy/promotions/production/'
const PROMOTION_FILE = /^deploy\/promotions\/production\/([0-9a-f]{40})\.json$/

/** CODEOWNERS owners of a path: the last line whose pattern matches wins (GitHub's rule). */
export function codeOwnersOf(codeowners: string, path: string): string[] {
  let owners: string[] = []
  for (const raw of codeowners.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const [pattern, ...names] = line.split(/\s+/)
    if (pattern && codeOwnersPatternMatches(pattern, path)) owners = names
  }
  return owners
}

/** The CODEOWNERS patterns this repository uses: `/dir/**`, `/dir/file`, `*.ext`, `dir/`. */
export function codeOwnersPatternMatches(pattern: string, path: string): boolean {
  let p = pattern
  const anchored = p.startsWith('/')
  if (anchored) p = p.slice(1)
  if (p.endsWith('/')) p = `${p}**`
  const source = p
    .split('/')
    .map(part => (part === '**' ? '.*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')))
    .join('/')
    .replace(/\/\.\*$/, '(/.*)?')
  return new RegExp(anchored || pattern.includes('/') ? `^${source}$` : `(^|/)${source}$`).test(path)
}

interface PullRequest {
  number: number
  merged_at: string | null
  merge_commit_sha: string | null
  base: { ref: string }
  head: { sha: string }
  user: { login: string }
}

interface PullFile {
  filename: string
  status: string
}

interface Review {
  user: { login: string } | null
  state: string
  commit_id: string
  submitted_at?: string
}

export interface PromotionResult {
  ok: boolean
  sha: string | null
  pullRequest: number | null
  approvedBy: string | null
  problems: string[]
}

export async function checkPromotion(api: Pick<GitHubApi, 'get'>, input: { repo: string; commit: string; manifest: ReleaseManifest; codeowners: string }): Promise<PromotionResult> {
  const repo = checkRepo(input.repo)
  const problems: string[] = []
  const result = (extra: Partial<PromotionResult> = {}): PromotionResult => ({ ok: problems.length === 0, sha: null, pullRequest: null, approvedBy: null, problems, ...extra })
  if (!/^[0-9a-f]{40}$/.test(input.commit)) {
    problems.push(`--commit must be a full git sha (got ${JSON.stringify(input.commit)})`)
    return result()
  }

  // 1. The pushed commit is the merge of a pull request into main
  const pulls = await allPages<PullRequest>(api, `/repos/${repo}/commits/${input.commit}/pulls`)
  const pull = pulls.find(p => p.merged_at && p.merge_commit_sha === input.commit && p.base.ref === 'main')
  if (!pull) {
    problems.push(`${input.commit} is not the merge commit of a pull request into main: production deploys run only from a merged promotion pull request`)
    return result()
  }

  // 2. It adds exactly one promotion file, and nothing else
  const files = await allPages<PullFile>(api, `/repos/${repo}/pulls/${pull.number}/files`)
  const promotion = files.length === 1 ? PROMOTION_FILE.exec(files[0]!.filename) : null
  if (!promotion || files[0]!.status !== 'added') {
    problems.push(`pull request #${pull.number} must add exactly one file, ${PROMOTION_DIR}<sha>.json, and change nothing else (it changes ${files.map(f => `${f.filename} (${f.status})`).join(', ') || 'nothing'})`)
    return result({ pullRequest: pull.number })
  }
  const sha = promotion[1]!
  const content = (await api.get(`/repos/${repo}/contents/${files[0]!.filename}?ref=${input.commit}`)) as { content?: string; encoding?: string }
  let declared: unknown = null
  try {
    declared = JSON.parse(Buffer.from(content.content ?? '', (content.encoding as BufferEncoding) ?? 'base64').toString('utf8'))
  } catch {
    // reported below
  }
  if (!declared || typeof declared !== 'object' || (declared as { sha?: unknown }).sha !== sha) {
    problems.push(`${files[0]!.filename} must hold {"sha": "${sha}"}, the SHA of its own name`)
  }

  // 3. A code owner approved the last commit, and no code owner asks for changes
  const owners = codeOwnersOf(input.codeowners, files[0]!.filename)
  const people = owners.filter(o => /^@[\w-]+$/.test(o)).map(o => o.slice(1).toLowerCase())
  if (owners.length === 0) problems.push(`.github/CODEOWNERS names no owner of ${files[0]!.filename}: nobody can approve a promotion`)
  for (const team of owners.filter(o => !/^@[\w-]+$/.test(o))) problems.push(`CODEOWNERS owner ${team} is not a person: this check reads people's reviews only`)
  const reviews = (await allPages<Review>(api, `/repos/${repo}/pulls/${pull.number}/reviews`))
    .filter(r => r.user && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state))
  const latest = new Map<string, Review>()
  for (const review of reviews) latest.set(review.user!.login.toLowerCase(), review) // the list is oldest first
  let approvedBy: string | null = null
  for (const person of people) {
    const review = latest.get(person)
    if (!review) continue
    if (review.state === 'CHANGES_REQUESTED') problems.push(`code owner @${review.user!.login} asks for changes on #${pull.number}`)
    if (review.state === 'APPROVED' && review.commit_id === pull.head.sha && person !== pull.user.login.toLowerCase()) approvedBy ??= review.user!.login
  }
  if (!approvedBy && people.length) {
    const stale = people.map(p => latest.get(p)).find(r => r?.state === 'APPROVED' && r.commit_id !== pull.head.sha)
    problems.push(stale
      ? `@${stale.user!.login} approved an earlier commit of #${pull.number} (${stale.commit_id.slice(0, 12)}), not its last (${pull.head.sha.slice(0, 12)})`
      : `#${pull.number} has no approval from a code owner of ${files[0]!.filename} (${owners.join(', ')}) other than its author`)
  }

  // 4. Staging ran exactly this release
  if (input.manifest.sha !== sha) problems.push(`the manifest is of ${input.manifest.sha}, the promotion names ${sha}`)
  const staging = await successfulDeployment(api, repo, 'staging', sha)
  if (!staging) {
    problems.push(`${sha} has no successful deployment to staging: only a release that passed staging is promoted`)
  } else {
    const payload = staging.payload as Partial<DeploymentPayload> | null
    const ran = payload?.manifest
    if (payload?.waiting?.length) problems.push(`staging ran ${sha} with steps that still wait (${payload.waiting.join('; ')}): promotion stays blocked until they run`)
    if (!ran) problems.push(`the staging deployment ${staging.id} of ${sha} recorded no manifest`)
    else {
      const differences = sameRelease(input.manifest, {
        ...input.manifest,
        ...ran,
        web: Object.fromEntries(Object.entries(ran.web ?? {}).map(([env, b]) => [env, { ...input.manifest.web[env as 'staging'], indexSha256: b.indexSha256 }])) as ReleaseManifest['web'],
        ...(ran.frames && input.manifest.frames ? { frames: Object.fromEntries(Object.entries(ran.frames).map(([env, b]) => [env, { ...input.manifest.frames![env as 'staging'], indexSha256: b.indexSha256 }])) as ReleaseManifest['frames'] } : {}),
      } as ReleaseManifest)
      for (const difference of differences) problems.push(`the manifest differs from what staging ran (deployment ${staging.id}): ${difference}`)
    }
  }
  return result({ sha, pullRequest: pull.number, approvedBy })
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, api?: Pick<GitHubApi, 'get'>, out: (line: string) => void = console.log): Promise<number> {
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!
    const value = argv[i + 1]
    if (!flag.startsWith('--') || value === undefined) {
      console.error(`error: ${flag} needs a value`)
      return 2
    }
    flags[flag.slice(2)] = value
  }
  if (!flags.commit || !flags.manifest) {
    console.error('usage: bun scripts/deploy/promotion-check.ts --commit <pushed sha> --manifest <file> [--codeowners .github/CODEOWNERS] [--github-output <file>]')
    return 2
  }
  try {
    const codeownersFile = flags.codeowners ?? join(ROOT, '.github', 'CODEOWNERS')
    if (!existsSync(codeownersFile)) throw new Error(`${codeownersFile} not found`)
    if (!api && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is not set')
    const check = await checkPromotion(api ?? githubApi(env.GITHUB_TOKEN!, env.GITHUB_API_URL || undefined), {
      repo: env.GITHUB_REPOSITORY ?? '',
      commit: flags.commit,
      manifest: readManifest(flags.manifest),
      codeowners: readFileSync(codeownersFile, 'utf8'),
    })
    if (!check.ok) {
      for (const problem of check.problems) console.error(`refused: ${problem}`)
      out(`Promotion refused (${check.problems.length} reasons)`)
      return 1
    }
    out(`Promotion of ${check.sha} approved by @${check.approvedBy} on #${check.pullRequest}; staging ran the same release`)
    if (flags['github-output']) appendFileSync(flags['github-output'], `sha=${check.sha}\npull_request=${check.pullRequest}\napproved_by=${check.approvedBy}\n`)
    return 0
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
