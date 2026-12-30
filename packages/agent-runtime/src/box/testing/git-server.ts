/**
 * The Git of this machine as a server, for tests: `git http-backend` over a folder with bare repositories (https://git-scm.com/docs/git-http-backend). So the
 * door for repositories meets the real thing, with every form of the protocol.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { SourceFetch } from '../packages.ts'

const BACKEND = Bun.which('git') === null ? '' : join(Bun.spawnSync(['git', '--exec-path']).stdout.toString().trim(), 'git-http-backend')
export const hasGitServer = BACKEND !== '' && existsSync(BACKEND)

export function git(folder: string, ...args: string[]): string {
  const { success, stdout, stderr } = Bun.spawnSync(['git', ...args], { cwd: folder, env: { ...process.env, GIT_AUTHOR_NAME: 'Someone', GIT_AUTHOR_EMAIL: 'someone@example.test', GIT_COMMITTER_NAME: 'Someone', GIT_COMMITTER_EMAIL: 'someone@example.test', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } })
  if (!success) throw new Error(stderr.toString())
  return stdout.toString().trim()
}

/** `site`: the address below which the folder `root` stands. */
export const gitServer = (root: string, site: string, heard: (request: { url: string; headers: Record<string, string> }) => void = () => {}): SourceFetch => async (address, { method = 'GET', headers, body, signal }) => {
  heard({ url: address, headers })
  const url = new URL(address)
  const small = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]))
  const child = Bun.spawn([BACKEND], {
    stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', signal,
    env: {
      PATH: process.env.PATH, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', REQUEST_METHOD: method, PATH_INFO: decodeURIComponent(url.pathname.slice(new URL(site).pathname.replace(/\/$/, '').length)), QUERY_STRING: url.search.slice(1),
      CONTENT_TYPE: small['content-type'] ?? '', HTTP_CONTENT_ENCODING: small['content-encoding'] ?? '', GIT_PROTOCOL: small['git-protocol'] ?? '', REMOTE_ADDR: '127.0.0.1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    },
  })
  if (body) child.stdin.write(body)
  void child.stdin.end()
  const reader = child.stdout.getReader()
  let kept = Buffer.alloc(0)
  let end = -1
  while (end < 0) {
    const { value, done } = await reader.read()
    if (done) return new Response('', { status: 502 })
    kept = Buffer.concat([kept, value])
    end = kept.indexOf('\r\n\r\n')
  }
  const said = kept.subarray(0, end).toString('latin1').split('\r\n').map((one): [string, string] => [one.slice(0, one.indexOf(':')).toLowerCase(), one.slice(one.indexOf(':') + 1).trim()])
  const status = Number(said.find(([name]) => name === 'status')?.[1].slice(0, 3) ?? 200)
  const rest = kept.subarray(end + 4)
  const stream = new ReadableStream<Uint8Array>({
    start: (to) => void (rest.byteLength > 0 && to.enqueue(rest)),
    async pull(to) {
      const { value, done } = await reader.read()
      if (done) to.close()
      else to.enqueue(value)
    },
    cancel: () => child.kill(),
  })
  return new Response(stream, { status, headers: said.filter(([name]) => name !== 'status') })
}
