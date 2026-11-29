#!/usr/bin/env bun
/**
 * RUN-03's long push run: the real runner in `platform` mode against the fake platform and OPS-01's fake GitHub,
 * with installation tokens that expire `--token-ttl` seconds after minting (the fake GitHub refuses them after
 * that too), and a commit pushed as the runner's user (uid 65534 when started as root) every `--every` minutes for
 * `--minutes` minutes, plus one push `--first-push-after` minutes after the first token was minted.
 *
 *   bun run apps/cloud-runner/scripts/github-push-soak.ts --minutes 120 --every 10 --token-ttl 360 \
 *     --first-push-after 2 --out /tmp/push-soak.jsonl
 *
 * Each push is one JSON line (`ok`, `ms`, how many tokens the platform had minted, whether this push came after a
 * new token, and Git's stderr when it failed); the last line is `{"summary": ...}` with the failed count. Exits 1
 * when a push failed, a push did not get a new token after the previous one expired, or the runner stopped.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { startFakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { startFakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { giveToChild, isRoot, NOBODY, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { runnerDirs, spawnRunner } from '../src/__tests__/helpers/runner-process.ts'

const { values } = parseArgs({
  options: {
    minutes: { type: 'string', default: '120' },
    every: { type: 'string', default: '10' },
    'token-ttl': { type: 'string', default: '360' },
    'first-push-after': { type: 'string', default: '2' },
    out: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
})
const minutes = Number(values.minutes)
const every = Number(values.every)
const ttl = Number(values['token-ttl'])
const firstAfter = Number(values['first-push-after'])
if (![minutes, every, ttl, firstAfter].every(n => Number.isFinite(n) && n > 0) || ttl < 60) {
  console.error('--minutes, --every, --first-push-after must be positive and --token-ttl at least 60')
  process.exit(2)
}
const out = values.out ?? join(tmpdir(), `github-push-soak-${Date.now()}.jsonl`)
const REPO = 'acme-dev/hello-world'
const BRANCH = 'soak/run-03'
const HELPERS = resolve(import.meta.dir, '../../../infra/runner/bin')
const write = (line: Record<string, unknown>) => {
  const text = JSON.stringify({ at: new Date().toISOString(), ...line })
  appendFileSync(out, `${text}\n`)
  console.log(text)
}

const gh = await startFakeGitHub({ port: 0 })
const dirs = runnerDirs()
const runnerTmp = join(dirs.root, 'tmp')
mkdirSync(runnerTmp, { recursive: true })
const socket = join(dirs.root, 'git.sock')
const minted: Array<{ token: string; mintedAt: number; expiresAt: number }> = []
const platform = await startFakePlatform({
  onBootstrapReissued: () => {},
  github: {
    apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem,
    installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace, tokenTtlSeconds: ttl,
    onToken: (token, expiresAt) => {
      // The fake GitHub refuses the token at the same time the platform says it expires
      const t = gh.state.installationToken(token)
      if (t) t.expiresAt = expiresAt
      minted.push({ token, mintedAt: Date.now(), expiresAt })
    },
  },
})
const credDir = mkdtempSync(join(tmpdir(), 'soak-cred-'))
const credential = join(credDir, 'runner-credential')
platform.writeCredentialFile(credential)
giveToChild(credDir)
const bunDir = dirname(unprivilegedBun())
const runner = await spawnRunner({
  mode: 'platform',
  dirs,
  unprivileged: true,
  env: {
    PATH: `${bunDir}${delimiter}${process.env.PATH ?? ''}`,
    NEXGILE_WORKSPACE_ID: platform.workspaceId,
    NEXGILE_RUNNER_ID: platform.runnerId,
    NEXGILE_PLATFORM_URL: platform.url,
    NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
    NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
    NEXGILE_RUNNER_CREDENTIAL_FILE: credential,
    GITHUB_API_URL: gh.apiUrl,
    GITHUB_WEB_URL: gh.webUrl,
    NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
    NO_PROXY: 'localhost,127.0.0.1,::1',
    TMPDIR: runnerTmp,
  },
})

let stopping = false
const finish = async (code: number) => {
  stopping = true
  if (runner.proc.exitCode === null) await runner.stop()
  await platform.stop()
  await gh.stop()
  if (!values.keep) rmSync(dirs.root, { recursive: true, force: true })
  rmSync(credDir, { recursive: true, force: true })
  process.exit(code)
}
void runner.exited.then(code => {
  if (stopping) return
  write({ error: 'runner_exited', code, output: runner.output().slice(-2000) })
  void finish(1)
})

await runner.waitReady(120_000)
const checkout = join(dirs.workspace, ...REPO.split('/'))
const start = Date.now()
const firstMint = minted[0]?.mintedAt ?? start
write({ event: 'ready', out, tokenTtlSeconds: ttl, every, minutes, checkout })

/** Runs git as the runner's user with what an agent's command gets: HOME, PATH with the helpers, the socket. */
function asAgent(args: string[]): Promise<{ code: number | null; stderr: string; ms: number }> {
  const env = {
    PATH: `${HELPERS}${delimiter}${bunDir}${delimiter}${process.env.PATH ?? ''}`,
    HOME: dirs.home,
    NEXGILE_ENV: 'test',
    NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
    GIT_TERMINAL_PROMPT: '0',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    TMPDIR: runnerTmp,
  }
  const argv = isRoot() ? ['setpriv', `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', 'git', ...args] : ['git', ...args]
  const started = performance.now()
  return new Promise(done => {
    let stderr = ''
    const child = spawn(argv[0]!, argv.slice(1), { cwd: checkout, env, stdio: ['ignore', 'ignore', 'pipe'] })
    child.stderr.on('data', (c: Buffer) => { stderr += c.toString() })
    child.on('close', code => done({ code, stderr: stderr.trim(), ms: Math.round(performance.now() - started) }))
  })
}

await asAgent(['checkout', '-q', '-b', BRANCH])
let pushes = 0
let failed = 0
let staleTokens = 0
let lastToken = ''
const push = async (label: string) => {
  pushes++
  const file = join(checkout, 'soak.txt')
  writeFileSync(file, `${new Date().toISOString()}\n`, { flag: 'a' })
  giveToChild(file)
  await asAgent(['add', 'soak.txt'])
  await asAgent(['commit', '-q', '-m', `soak push ${pushes}`])
  const before = minted.length
  const r = await asAgent(['push', '-q', 'origin', BRANCH])
  const newest = minted.at(-1)
  // The push must have used a token that was valid when it ran: after a previous token expired, a new one
  const usedNew = !!newest && newest.token !== lastToken
  const previousExpired = !!lastToken && (minted.find(m => m.token === lastToken)?.expiresAt ?? 0) <= Date.now()
  if (previousExpired && !usedNew) staleTokens++
  if (r.code !== 0) failed++
  write({
    push: pushes, label, ok: r.code === 0, ms: r.ms, minutesSinceStart: Math.round((Date.now() - start) / 600) / 100,
    minutesSinceFirstMint: Math.round((Date.now() - firstMint) / 600) / 100, tokensMinted: minted.length, mintedForThisPush: minted.length - before,
    newToken: usedNew, ...(r.code === 0 ? {} : { stderr: r.stderr.slice(0, 500) }),
  })
  if (newest) lastToken = newest.token
}

const sleepUntil = async (at: number) => {
  while (Date.now() < at) await Bun.sleep(Math.min(5_000, at - Date.now()))
}
await sleepUntil(firstMint + firstAfter * 60_000)
await push(`${firstAfter} minutes after the first token was minted`)
for (let t = every; t <= minutes; t += every) {
  await sleepUntil(start + t * 60_000)
  await push(`minute ${t}`)
}
const refreshes = runner.output().split('\n').filter(l => l.includes(' github.token_refresh ') && l.includes('"result":"ok"')).length
const tokens = minted.map(m => m.token)
const leaked = tokens.filter(token => runner.output().includes(token)).length
write({ summary: { pushes, failed, staleTokens, tokensMinted: minted.length, refreshesLogged: refreshes, tokensInRunnerLog: leaked, minutes: Math.round((Date.now() - start) / 60_000) } })
await finish(failed === 0 && staleTokens === 0 && leaked === 0 ? 0 : 1)
