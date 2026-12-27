/** The made-up GitHub of the local stack as a developer uses it: clones, commits and pushes. The repositories are those of the test organisation. */
import { createPrivateKey, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { StudioGit, StudioGitConnection } from '@nexgile/platform-client'
import { admin, owner, type Answer, type Person } from './people.ts'
import { must, short } from './scenario.ts'
import { at, atTheEnd, ORG, ROOT } from './studio.ts'

const HUB = process.env.NEXGILE_E2E_FAKE_GITHUB_URL ?? 'http://127.0.0.1:4110'
export const REPOSITORY = `${ORG}/hello-world`

const answer = async <T>(response: Response, what: string): Promise<T> => {
  must(response.ok, `the made-up GitHub answered ${response.status} to ${what}`)
  return (await response.json()) as T
}
let token: Promise<string> | undefined
/** A token of the App for the repositories of the organisation, as GitHub gives it. */
const tokenOf = () => (token ??= (async () => {
  const { app } = JSON.parse(readFileSync(join(ROOT, 'infra/dev/fake-github/fixtures.json'), 'utf8')) as { app: { clientId: string } }
  const now = Math.floor(Date.now() / 1000), part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const text = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: app.clientId, iat: now - 30, exp: now + 500 })}`
  const jwt = `${text}.${sign('RSA-SHA256', Buffer.from(text), createPrivateKey(readFileSync(join(ROOT, 'infra/.data/fake-github/app-key.pem')))).toString('base64url')}`
  const headers = { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' }
  for (let page = 1; ; page++) {
    const some = await answer<Array<{ id: number; account: { login: string } }>>(await fetch(`${HUB}/app/installations?per_page=100&page=${page}`, { headers }), 'the installations')
    const found = some.find(({ account }) => account.login.toLowerCase() === ORG)
    if (found) return (await answer<{ token: string }>(await fetch(`${HUB}/app/installations/${found.id}/access_tokens`, { method: 'POST', headers, body: '{}' }), 'a token')).token
    must(some.length === 100, `the App is not installed for ${ORG}`)
  }
})())
const hub = async <T>(path: string): Promise<T> => answer<T>(await fetch(`${HUB}/repos/${REPOSITORY}${path}`, { headers: { authorization: `token ${await tokenOf()}`, accept: 'application/vnd.github+json' } }), path)

/** One push at a time: two at once to one branch would refuse each other. */
let last: Promise<unknown> = Promise.resolve()
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const next = last.then(work, work)
  last = next.catch(() => {})
  return next
}
export type Clone = (...args: string[]) => string
/** Runs `work` in a new clone, which may push. */
export const inClone = <T>(work: (git: Clone, folder: string) => T | Promise<T>): Promise<T> => inTurn(async () => {
  const secret = await tokenOf(), folder = mkdtempSync(join(tmpdir(), 'scenario-git-'))
  const remote = new URL(`${HUB}/${REPOSITORY}.git`)
  Object.assign(remote, { username: 'x-access-token', password: secret })
  const git: Clone = (...args) => {
    const ran = Bun.spawnSync({ cmd: ['git', '-c', 'user.name=Somebody', '-c', 'user.email=somebody@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', ...args], cwd: folder, stdout: 'pipe', stderr: 'pipe' })
    must(ran.exitCode === 0, `git ${args[0]}: ${short(ran.stderr.toString().replaceAll(secret, '<token>'))}`)
    return ran.stdout.toString().trim()
  }
  try {
    git('clone', '--quiet', remote.toString(), '.')
    return await work(git, folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
/** Pushes these files as one commit, and GitHub tells of it. `null` deletes one. `justBefore` is done when the commit is there and the push is next. */
export async function push(files: Record<string, string | Uint8Array | null>, message = 'By hand', justBefore?: () => Promise<unknown>, again = 5): Promise<string> {
  const commit = await inClone(async (git, folder) => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) { rmSync(join(folder, path), { recursive: true }); continue }
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), content)
    }
    git('add', '-A')
    git('commit', '--quiet', '-m', message)
    await justBefore?.()
    git('push', '--quiet', 'origin', 'HEAD')
    return git('rev-parse', 'HEAD')
  }).catch((error: Error) => {
    // Studio wrote to the branch in the meantime, for another project: as everybody does, once more from the newest state
    if (again > 0 && /\[(?:remote )?rejected\]/.test(error.message)) return null
    throw error
  })
  if (commit === null) return push(files, message, undefined, again - 1)
  await tell()
  return commit
}
export const tell = async (): Promise<void> => void (await answer(await fetch(`${HUB}/_dev/webhooks/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo: REPOSITORY }) }), 'the message of a push'))
export const requests = () => hub<Array<{ number: number; state: string; title: string; head: { ref: string } }>>('/pulls?state=all&per_page=100')
export const merge = async (number: number): Promise<void> => void (await answer(await fetch(`${HUB}/_dev/pulls/${REPOSITORY}/${number}/merge`, { method: 'POST' }), 'a merge'))

let repository: Promise<string> | undefined
export const repositoryId = () => (repository ??= (async () => {
  const by = await owner()
  const { items } = await by.take<{ items: Array<{ id: string; fullName: string }> }>(`/api/v1/orgs/${by.org(ORG).orgId}/repositories?limit=100`)
  const found = items.find(({ fullName }) => fullName === REPOSITORY)
  must(found, `${REPOSITORY} is not connected with the organisation`)
  return found.id
})())
let count = 0
/** A folder that no other scenario has, also none of an earlier run. */
export const folderFor = (): string => `scenarios/${Date.now().toString(36)}-${++count}`
export const connecting = async (projectId: string, body: object, who: Person | Promise<Person> = admin()): Promise<Answer<StudioGit>> => {
  const answered = await (await who).ask<StudioGit>(await at(projectId, '/git'), { method: 'PUT', body: { repositoryId: await repositoryId(), ...body } })
  if (answered.status === 200) atTheEnd(async () => (await admin()).ask(await at(projectId, '/git'), { method: 'DELETE' }))
  return answered
}
export async function connect(projectId: string, folder: string, more: object = {}): Promise<void> {
  const { status, text } = await connecting(projectId, { folder, ...more })
  must(status === 200, `connecting answered ${status} ${short(text)}`)
}
export const connectionOf = async (projectId: string): Promise<StudioGitConnection> => {
  const { connection } = await (await owner()).take<StudioGit>(await at(projectId, '/git'))
  must(connection, 'the project is not connected')
  return connection
}
/** Looks until `enough` says so. A push has a minute. */
export async function until(projectId: string, what: string, enough: (now: StudioGitConnection) => boolean, limitMs = 75_000): Promise<StudioGitConnection> {
  for (const end = Date.now() + limitMs; ;) {
    const now = await connectionOf(projectId)
    if (enough(now)) return now
    must(Date.now() < end, `not after ${limitMs / 1000} seconds: ${what}. ${short({ state: now.state, version: now.version, problem: now.problem?.code })}`)
    await Bun.sleep(500)
  }
}
export const inStep = (projectId: string, version: number) => until(projectId, `version ${version} is in the folder`, (now) => now.state === 'in_step' && now.version === version)
