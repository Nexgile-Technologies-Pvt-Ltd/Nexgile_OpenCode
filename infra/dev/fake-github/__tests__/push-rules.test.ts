/** #2305: a ruleset for the names of branches and for the message of each commit: a push with real Git is refused, as GitHub says it, and the next one goes through. */
import { afterEach, beforeEach, expect, it, setDefaultTimeout } from 'bun:test'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nameRefused } from '@nexgile/shared/threads/refused-name'
import { signAppJwt } from '../keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)
let gh: FakeGitHub
let dir: string
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'push-rules-'))
  gh = await startFakeGitHub({ port: 0 })
})
afterEach(async () => {
  await gh.stop()
  rmSync(dir, { recursive: true, force: true })
})

it('a branch of another name and a commit with another message do not get in, and a branch that goes is none', async () => {
  const post = async (path: string, body: unknown, auth = '') => (await fetch(`${gh.apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) })).json() as Promise<{ token: string }>
  const { token } = await post(`/app/installations/${gh.state.fixtures.installations[0]!.id}/access_tokens`, {}, `Bearer ${signAppJwt(gh.privateKeyPem, { iss: gh.appId })}`)
  const desk = join(dir, 'desk')
  // not in step: the server that answers runs in this process
  const git = (...args: string[]) => new Promise<string>((done) => {
    execFile('git', ['-c', 'user.name=Mia', '-c', 'user.email=mia@acme.test', '-c', 'credential.helper=', ...args], { cwd: args[0] === 'clone' ? dir : desk, encoding: 'utf8' }, (_error, out, said) => done(`${out}${said}`))
  })
  const address = new URL('/acme-dev/hello-world.git', gh.apiUrl)
  address.username = 'x-access-token'
  address.password = token
  await git('clone', '-q', address.href, desk)
  await post('/_dev/repos/acme-dev/hello-world/rulesets', {
    rulesets: [{ name: '*', rules: ['branch_name_pattern', 'commit_message_pattern'], parameters: { branch_name_pattern: { operator: 'regex', pattern: '^(main|feature/.+)$' }, commit_message_pattern: { operator: 'regex', pattern: '^[A-Z]+-[0-9]+: ' } } }],
  })
  await git('commit', '-q', '--allow-empty', '-m', 'Take it off')
  expect(nameRefused(await git('push', 'origin', 'HEAD:refs/heads/nexgile/thread-1/x'))).toBe('Branch name must match the pattern: ^(main|feature/.+)$')
  const message = await git('push', 'origin', 'HEAD:refs/heads/feature/x')
  expect(message).toContain('GH013: Repository rule violations found for refs/heads/feature/x')
  expect(message).toContain('- Commit message must match the pattern')
  expect(nameRefused(message)).toBeUndefined()
  await git('commit', '-q', '--amend', '--allow-empty', '-m', 'ABC-7: Take it off')
  await git('push', 'origin', 'HEAD:refs/heads/feature/x')
  expect(await git('ls-remote', 'origin', 'refs/heads/feature/x')).toContain((await git('rev-parse', 'HEAD')).trim())
  await git('push', 'origin', ':refs/heads/feature/x')
  expect(await git('ls-remote', 'origin', 'refs/heads/feature/x')).toBe('')
})
